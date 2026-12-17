-- CHEATLAB Kaggle AI monthly subscription, encrypted endpoint settings and hashed user tokens.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ai_kaggle_config (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  tunnel_url TEXT NOT NULL DEFAULT '',
  api_key_encrypted TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS ai_kaggle_access (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  purchased_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_kaggle_access_expiry ON ai_kaggle_access(expires_at);

CREATE TABLE IF NOT EXISTS ai_kaggle_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS ai_kaggle_tokens_owner ON ai_kaggle_tokens(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_kaggle_tokens_expiry ON ai_kaggle_tokens(expires_at);

CREATE TABLE IF NOT EXISTS ai_kaggle_purchases (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  amount_units INTEGER NOT NULL CHECK(amount_units = 100000),
  key_hash TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, request_id)
);
CREATE INDEX IF NOT EXISTS ai_kaggle_purchases_owner ON ai_kaggle_purchases(user_id, created_at DESC);

-- The debit, ledger entry, 30-day extension, and one-time API key issuance are
-- a single SQLite transaction: the purchase row is the transaction boundary.
CREATE TRIGGER IF NOT EXISTS ai_kaggle_purchase_before
BEFORE INSERT ON ai_kaggle_purchases
BEGIN
  SELECT CASE WHEN NEW.amount_units != 100000
    THEN RAISE(ABORT, 'INVALID_KAGGLE_AI_PRICE') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM ai_kaggle_access
     WHERE user_id = NEW.user_id AND expires_at > NEW.created_at
  ) THEN RAISE(ABORT, 'ACCESS_ALREADY_ACTIVE') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM spinog_wallet
     WHERE user_id = NEW.user_id AND balance_units >= NEW.amount_units
  ) THEN RAISE(ABORT, 'INSUFFICIENT_SPN') END;
END;

CREATE TRIGGER IF NOT EXISTS ai_kaggle_purchase_after
AFTER INSERT ON ai_kaggle_purchases
BEGIN
  UPDATE spinog_wallet
     SET balance_units = balance_units - NEW.amount_units,
         updated_at = NEW.created_at
   WHERE user_id = NEW.user_id AND balance_units >= NEW.amount_units;

  INSERT INTO spinog_ledger(id,from_user,to_user,amount_units,kind,reference_id,created_at)
  VALUES(NEW.id,NEW.user_id,NULL,NEW.amount_units,'kaggle_ai_monthly',NEW.id,NEW.created_at);

  INSERT INTO ai_kaggle_access(user_id,purchased_at,expires_at)
  VALUES(NEW.user_id,NEW.created_at,NEW.created_at + 2592000000)
  ON CONFLICT(user_id) DO UPDATE SET
    purchased_at = excluded.purchased_at,
    expires_at = NEW.created_at + 2592000000;

  DELETE FROM ai_kaggle_tokens WHERE user_id = NEW.user_id;

  INSERT INTO ai_kaggle_tokens(id,user_id,key_hash,key_prefix,created_at,expires_at)
  SELECT NEW.id,NEW.user_id,NEW.key_hash,NEW.key_prefix,NEW.created_at,expires_at
    FROM ai_kaggle_access WHERE user_id = NEW.user_id;
END;
