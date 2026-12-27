-- CHEATLAB metadata store (Cloudflare D1, SQLite dialect)
--
-- D1 is SQLite, so the original node:sqlite schema ports unchanged. The only
-- addition is `rate`, which replaces the in-process token bucket: Workers
-- isolates are ephemeral, so request throttling has to live in the database.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS items (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  title        TEXT NOT NULL,
  body         TEXT NOT NULL DEFAULT '',
  language     TEXT NOT NULL DEFAULT 'text',
  tags         TEXT NOT NULL DEFAULT '',
  author       TEXT NOT NULL,
  author_label TEXT NOT NULL DEFAULT '',
  secret_hash  TEXT NOT NULL,
  -- Access key (LootLabs-style lock): only the SHA-256 hex is stored, never the
  -- key. A non-NULL value locks the item body and files behind the key.
  access_key_hash TEXT,
  key_hint        TEXT NOT NULL DEFAULT '',
  visibility   TEXT NOT NULL DEFAULT 'public',
  hits         INTEGER NOT NULL DEFAULT 0,
  -- Denormalised social counters, kept in step by the store after each
  -- insert/delete so a feed query needs no per-item subquery.
  likes        INTEGER NOT NULL DEFAULT 0,
  comments     INTEGER NOT NULL DEFAULT 0,
  -- Which game the paste is for, as free text the browser resolved from the
  -- game's own public API. Empty on every row that predates the feature.
  game_id     TEXT NOT NULL DEFAULT '',
  game_name   TEXT NOT NULL DEFAULT '',
  game_author TEXT NOT NULL DEFAULT '',
  game_cover  TEXT NOT NULL DEFAULT '',
  key_system  TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS items_created ON items (created_at DESC);
CREATE INDEX IF NOT EXISTS items_author   ON items (author, created_at DESC);
CREATE INDEX IF NOT EXISTS items_type     ON items (type, created_at DESC);
CREATE INDEX IF NOT EXISTS items_game     ON items (game_id) WHERE game_id <> '';

CREATE TABLE IF NOT EXISTS files (
  id          TEXT PRIMARY KEY,
  item_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  sha256      TEXT NOT NULL,
  author      TEXT NOT NULL,
  downloads   INTEGER NOT NULL DEFAULT 0,
  -- Where the bytes are: 'kv' for everything uploaded before the Cloudinary
  -- migration, 'cloudinary' for what goes to the CDN afterwards. `url` is the
  -- delivery url and `rid` the public id a takedown hands to the destroy API.
  store       TEXT NOT NULL DEFAULT 'kv',
  url         TEXT NOT NULL DEFAULT '',
  rid         TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS files_item ON files (item_id, created_at);
CREATE INDEX IF NOT EXISTS files_sha  ON files (sha256);
CREATE INDEX IF NOT EXISTS files_author ON files (author, created_at DESC);

CREATE TABLE IF NOT EXISTS clients (
  id           TEXT PRIMARY KEY,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

-- Write throttling. Rows are transient; index supports the windowed count.
CREATE TABLE IF NOT EXISTS rate (
  client  TEXT NOT NULL,
  bucket  TEXT NOT NULL,
  ts      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_client ON rate (client, bucket, ts);

/* ------------------------------------------------------------- accounts --
 * Mirrors migrations/0002_accounts.sql. The test harness builds from this file
 * rather than replaying migrations, so both are kept in the same final shape:
 * this is the full schema, the migration is the path that reaches production.
 *
 * Nothing here is required for anonymous publishing. `items.author` stays the
 * authoritative author column and `user_id` lives in its own table, so existing
 * anonymous rows stay valid and registering never rewrites history.
 */

CREATE TABLE IF NOT EXISTS user (
  id            TEXT PRIMARY KEY,
  -- `nick` is the display form, `nick_key` the folded form used for
  -- uniqueness and lookup, so "Danil" and "danil" cannot both register.
  nick          TEXT NOT NULL,
  nick_key      TEXT NOT NULL UNIQUE,
  -- PBKDF2-HMAC-SHA256. Only the derived key is stored, never the password,
  -- and never a plain sha256 of it.
  pass_hash     TEXT NOT NULL,
  pass_salt     TEXT NOT NULL,
  iterations    INTEGER NOT NULL,
  email         TEXT NOT NULL DEFAULT '',
  email_verified INTEGER NOT NULL DEFAULT 0,
  bio           TEXT NOT NULL DEFAULT '',
  -- Profile design: logo is an https image URL, accent a #hex colour, bg a
  -- safe CSS background value (gradients allowed, no url()).
  logo          TEXT NOT NULL DEFAULT '',
  accent        TEXT NOT NULL DEFAULT '',
  bg            TEXT NOT NULL DEFAULT '',
  -- `avatar_id` is a server-minted id served from KV through /a/<id>; it is
  -- separate from `logo` (an https URL) so an uploaded avatar can never be a
  -- third-party tracking pixel. `role` only ever holds 'user' or 'moderator':
  -- full admin is the ADMIN_IDS env var, not a row anyone can write.
  avatar_id     TEXT NOT NULL DEFAULT '',
  avatar_mime   TEXT NOT NULL DEFAULT '',
  role          TEXT NOT NULL DEFAULT 'user',
  popular       INTEGER NOT NULL DEFAULT 0,
  -- Cached counts, kept in step after each follow/unfollow and post.
  followers     INTEGER NOT NULL DEFAULT 0,
  following     INTEGER NOT NULL DEFAULT 0,
  posts         INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_created ON user(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_email_unique ON user(email) WHERE email <> '';

CREATE TABLE IF NOT EXISTS email_otp (
  id TEXT PRIMARY KEY, purpose TEXT NOT NULL, email TEXT NOT NULL,
  user_id TEXT NOT NULL DEFAULT '', nick TEXT NOT NULL DEFAULT '', nick_key TEXT NOT NULL DEFAULT '',
  pass_hash TEXT NOT NULL DEFAULT '', pass_salt TEXT NOT NULL DEFAULT '', iterations INTEGER NOT NULL DEFAULT 0,
  code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, used_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_email_otp_expiry ON email_otp(expires_at);

-- Sessions are bearer tokens, but only sha256(token) is stored, so a database
-- leak cannot hand out live sessions.
CREATE TABLE IF NOT EXISTS session (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  -- Client that created the session. Checked on presentation so a stolen
  -- token is useless from another browser, and used to revoke on logout.
  client_id   TEXT NOT NULL,
  user_agent  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_session_user   ON session(user_id);
CREATE INDEX IF NOT EXISTS idx_session_expires ON session(expires_at);

-- Ties an existing anonymous item to the account that claimed it, instead of
-- rewriting items.author and breaking the original edit secret.
CREATE TABLE IF NOT EXISTS item_owner (
  item_id   TEXT PRIMARY KEY,
  user_id   TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  bound_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_item_owner_user ON item_owner(user_id);

CREATE TABLE IF NOT EXISTS follow (
  follower   TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  followee   TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (follower, followee)
);
CREATE INDEX IF NOT EXISTS idx_follow_followee ON follow(followee);
CREATE INDEX IF NOT EXISTS idx_follow_follower ON follow(follower);

-- One like per user per item, enforced by the primary key so a double-tap
-- cannot inflate the counter.
CREATE TABLE IF NOT EXISTS like (
  item_id    TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (item_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_like_user ON like(user_id);
CREATE INDEX IF NOT EXISTS idx_like_item ON like(item_id);

-- Deduplicates view counting: one row per (item, client) so refreshing the
-- page or farming the counter from the same browser counts once. Rows are
-- never deleted - an identity is an identity.
CREATE TABLE IF NOT EXISTS item_view (
  item_id   TEXT NOT NULL,
  client_id TEXT NOT NULL,
  first_at  INTEGER NOT NULL,
  PRIMARY KEY (item_id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_item_view_item ON item_view(item_id);

CREATE TABLE IF NOT EXISTS comment (
  id         TEXT PRIMARY KEY,
  item_id    TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  edited_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_comment_item ON comment(item_id, created_at);
CREATE INDEX IF NOT EXISTS idx_comment_user ON comment(user_id);

-- Messaging: channels, groups and direct chats between friends.
-- Mirrors migrations/0006_messaging.sql. See that file for the reasoning; the
-- short version is that a dm can only be opened between mutual followers, a
-- channel is world-readable and subscriber-writable, a group is private, and
-- message bodies live in D1 rather than in the Durable Object so that every ban,
-- quota and sanitiser check stays on the path that already has them.
CREATE TABLE IF NOT EXISTS conversation (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  topic       TEXT NOT NULL DEFAULT '',
  owner       TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  discoverable INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_conversation_kind ON conversation (kind, updated_at DESC);
CREATE TABLE IF NOT EXISTS conversation_pair (
  a         TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  b         TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  conv_id   TEXT NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
  PRIMARY KEY (a, b)
);
CREATE INDEX IF NOT EXISTS idx_pair_conv ON conversation_pair (conv_id);
CREATE INDEX IF NOT EXISTS idx_pair_b ON conversation_pair (b);
CREATE TABLE IF NOT EXISTS conversation_member (
  conv_id      TEXT NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  role         TEXT NOT NULL DEFAULT 'member',
  joined_at    INTEGER NOT NULL,
  last_read_at INTEGER NOT NULL DEFAULT 0,
  muted        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (conv_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_member_user ON conversation_member (user_id, joined_at DESC);
CREATE TABLE IF NOT EXISTS message (
  id       TEXT PRIMARY KEY,
  conv_id  TEXT NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
  user_id  TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  body     TEXT NOT NULL DEFAULT '',
  deleted_at INTEGER,
  deleted_by TEXT,
  game_id    TEXT NOT NULL DEFAULT '',
  game_name  TEXT NOT NULL DEFAULT '',
  game_cover TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_message_conv ON message (conv_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_message_user ON message (user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS message_file (
  id         TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  sha256     TEXT NOT NULL,
  author     TEXT NOT NULL,
  store      TEXT NOT NULL DEFAULT 'kv',
  url        TEXT NOT NULL DEFAULT '',
  rid        TEXT NOT NULL DEFAULT '',
  downloads  INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_message_file_msg ON message_file (message_id, created_at);
CREATE TABLE IF NOT EXISTS message_takedown (
  id         TEXT PRIMARY KEY,
  conv_id    TEXT NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  action     TEXT NOT NULL,
  by_user_id TEXT NOT NULL,
  reason     TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_takedown_conv ON message_takedown (conv_id, user_id);
CREATE TABLE IF NOT EXISTS chat_ticket (
  id         TEXT PRIMARY KEY,
  conv_id    TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_conv ON chat_ticket (conv_id);

-- Outstanding CAPTCHA challenges. The answer stays on the server: a token the
-- client can read is not evidence that anyone solved the question. See
-- migrations/0002_accounts.sql for the reasoning.
CREATE TABLE IF NOT EXISTS captcha (
  id         TEXT PRIMARY KEY,
  question   TEXT NOT NULL,
  answer     TEXT NOT NULL,
  issued_at  INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_captcha_expires ON captcha(expires_at);

/* ------------------------------------------------------------- moderation --
 * Mirrors migrations/0004_moderation.sql. See that file for the reasoning; the
 * short version is that every moderation action leaves a row naming who did it
 * and when, because "we removed it" is only useful if it can be evidenced.
 */
CREATE TABLE IF NOT EXISTS ban (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  until_at   INTEGER NOT NULL,
  reason     TEXT NOT NULL DEFAULT '',
  by_user_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  lifted_at  INTEGER,
  lifted_by  TEXT
);
CREATE INDEX IF NOT EXISTS idx_ban_user ON ban(user_id, until_at DESC);

CREATE TABLE IF NOT EXISTS nick_block (
  nick_key   TEXT PRIMARY KEY,
  nick       TEXT NOT NULL,
  reason     TEXT NOT NULL DEFAULT '',
  by_user_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS report (
  id          TEXT PRIMARY KEY,
  target_type TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  reason      TEXT NOT NULL,
  details     TEXT NOT NULL DEFAULT '',
  by_user_id  TEXT NOT NULL DEFAULT '',
  by_client   TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'open',
  created_at  INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_report_status ON report(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_report_target ON report(target_type, target_id);


-- CheatLab Mail (private account-owned mailboxes and message metadata).
CREATE TABLE IF NOT EXISTS mail_mailbox (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  local_part TEXT NOT NULL,
  address TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','disabled')),
  created_at INTEGER NOT NULL,
  UNIQUE(owner_user_id, local_part)
);
CREATE INDEX IF NOT EXISTS idx_mail_mailbox_owner ON mail_mailbox(owner_user_id, created_at);
CREATE TABLE IF NOT EXISTS mail_message (
  id TEXT PRIMARY KEY,
  mailbox_id TEXT NOT NULL REFERENCES mail_mailbox(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK(direction IN ('inbox','sent')),
  from_address TEXT NOT NULL DEFAULT '',
  to_address TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  text_body TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  provider_message_id TEXT,
  html_body TEXT NOT NULL DEFAULT '',
  is_read INTEGER NOT NULL DEFAULT 0,
  is_starred INTEGER NOT NULL DEFAULT 0,
  attachments_json TEXT NOT NULL DEFAULT '[]'
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_message_provider ON mail_message(provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mail_message_box ON mail_message(mailbox_id, direction, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mail_message_starred ON mail_message(mailbox_id, is_starred, created_at DESC);

-- Short-lived device authorizations for the unofficial Android launcher.
CREATE TABLE IF NOT EXISTS app_login (
  id TEXT PRIMARY KEY,
  device_code_hash TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'consumed', 'expired', 'denied')),
  user_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  approved_at INTEGER,
  consumed_at INTEGER,
  FOREIGN KEY(user_id) REFERENCES user(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS app_login_expiry_idx ON app_login(expires_at);
CREATE INDEX IF NOT EXISTS app_login_client_idx ON app_login(client_id, created_at);


-- User-owned MCP launchers and explicit PC connection approvals.
CREATE TABLE IF NOT EXISTS mcp_servers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  secret_hash TEXT NOT NULL UNIQUE,
  secret_prefix TEXT NOT NULL,
  remote_secret_hash TEXT UNIQUE,
  remote_secret_prefix TEXT,
  remote_last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS mcp_servers_owner_idx ON mcp_servers(user_id, created_at DESC);
CREATE TRIGGER IF NOT EXISTS mcp_servers_limit
BEFORE INSERT ON mcp_servers
WHEN (SELECT COUNT(*) FROM mcp_servers WHERE user_id = NEW.user_id AND revoked_at IS NULL) >= 5
BEGIN
  SELECT RAISE(ABORT, 'MCP server limit reached');
END;

CREATE TABLE IF NOT EXISTS mcp_connections (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT '',
  python_version TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','denied','revoked','disconnected','expired')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  approved_at INTEGER,
  last_seen_at INTEGER,
  disconnected_at INTEGER
);
CREATE INDEX IF NOT EXISTS mcp_connections_server_idx ON mcp_connections(server_id, created_at DESC);
CREATE INDEX IF NOT EXISTS mcp_connections_owner_idx ON mcp_connections(user_id, status, created_at DESC);

-- Bounded, expiring jobs sent only to an owner-approved PC agent.
CREATE TABLE IF NOT EXISTS mcp_pc_jobs (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES mcp_connections(id) ON DELETE CASCADE,
  server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  tool_name TEXT NOT NULL CHECK (tool_name IN ('pc_get_system_info','pc_list_shared_files','pc_read_shared_file')),
  arguments_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','processing','completed','failed','expired')),
  response_json TEXT,
  created_at INTEGER NOT NULL,
  claimed_at INTEGER,
  completed_at INTEGER,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mcp_pc_jobs_connection_idx
  ON mcp_pc_jobs(connection_id, status, created_at);
CREATE INDEX IF NOT EXISTS mcp_pc_jobs_expiry_idx
  ON mcp_pc_jobs(status, expires_at);


-- Spinog Bank schema (mirrors migrations/0018_spinog.sql for the local test harness).
-- Spinog internal economy (simulation only; no fiat or crypto deposits).
CREATE TABLE IF NOT EXISTS spinog_wallet (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  balance_units INTEGER NOT NULL DEFAULT 0 CHECK(balance_units >= 0),
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS spinog_bank (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  reserve_units INTEGER NOT NULL DEFAULT 0 CHECK(reserve_units >= 0),
  updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO spinog_bank (id, reserve_units, updated_at) VALUES (1, 0, 0);
CREATE TABLE IF NOT EXISTS spinog_daily_issue (
  issue_day TEXT PRIMARY KEY,
  amount_units INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS spinog_ledger (
  id TEXT PRIMARY KEY,
  from_user TEXT,
  to_user TEXT,
  amount_units INTEGER NOT NULL CHECK(amount_units > 0),
  kind TEXT NOT NULL,
  reference_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS spinog_ledger_from ON spinog_ledger(from_user, created_at DESC);
CREATE INDEX IF NOT EXISTS spinog_ledger_to ON spinog_ledger(to_user, created_at DESC);
CREATE TABLE IF NOT EXISTS spinog_market_quotes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK(side IN ('buy','sell')),
  price_kopecks INTEGER NOT NULL CHECK(price_kopecks BETWEEN 1 AND 10000000),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS spinog_quotes_recent ON spinog_market_quotes(created_at DESC);
CREATE TABLE IF NOT EXISTS spinog_market_state (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  price_kopecks INTEGER NOT NULL DEFAULT 90,
  updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO spinog_market_state (id, price_kopecks, updated_at) VALUES (1, 90, 0);
CREATE TABLE IF NOT EXISTS spinog_tasks (
  id TEXT PRIMARY KEY,
  creator_id TEXT NOT NULL REFERENCES user(id),
  worker_id TEXT REFERENCES user(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  reward_units INTEGER NOT NULL CHECK(reward_units > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','active','submitted','completed','cancelled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS spinog_tasks_status ON spinog_tasks(status, created_at DESC);
CREATE TABLE IF NOT EXISTS spinog_task_messages (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES spinog_tasks(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES user(id),
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS spinog_task_messages_task ON spinog_task_messages(task_id, created_at);


-- Kaggle AI monthly subscription schema (mirrors migrations/0019_kaggle_ai.sql).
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


-- Prompt library (mirrors migrations/0020_prompt_library.sql and 0021).
CREATE TABLE IF NOT EXISTS jailbreak_prompt (
  id TEXT PRIMARY KEY,
  author_id TEXT REFERENCES user(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  prompt_text TEXT NOT NULL,
  how_to_use TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'other',
  provider TEXT NOT NULL DEFAULT 'custom',
  providers_json TEXT NOT NULL DEFAULT '[]',
  model TEXT NOT NULL DEFAULT '',
  model_ids_json TEXT NOT NULL DEFAULT '[]',
  price_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','published','rejected')),
  admin_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  reviewer_id TEXT REFERENCES user(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS jailbreak_prompt_status_updated ON jailbreak_prompt(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS jailbreak_prompt_author_created ON jailbreak_prompt(author_id, created_at DESC);

-- Crypto payments (mirrors migrations/0023_payments.sql).
CREATE TABLE IF NOT EXISTS payment_profile (
  user_id     TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  method      TEXT NOT NULL DEFAULT '',
  wallet      TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_invoice (
  id                   TEXT PRIMARY KEY,
  user_id              TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  purpose              TEXT NOT NULL CHECK(purpose IN ('topup', 'prompt')),
  prompt_id            TEXT REFERENCES jailbreak_prompt(id) ON DELETE SET NULL,
  provider_invoice_id  INTEGER,
  asset                TEXT NOT NULL DEFAULT 'USDT',
  amount_cents         INTEGER NOT NULL CHECK(amount_cents > 0),
  status               TEXT NOT NULL DEFAULT 'active'
                       CHECK(status IN ('active', 'paid', 'expired', 'cancelled')),
  pay_url              TEXT NOT NULL DEFAULT '',
  hash                 TEXT NOT NULL DEFAULT '',
  created_at           INTEGER NOT NULL,
  paid_at              INTEGER,
  credited             INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS payment_invoice_user_created
  ON payment_invoice(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS payment_invoice_provider
  ON payment_invoice(provider_invoice_id);

CREATE TABLE IF NOT EXISTS prompt_purchase (
  prompt_id    TEXT NOT NULL REFERENCES jailbreak_prompt(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  price_cents  INTEGER NOT NULL,
  invoice_id   TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (prompt_id, user_id)
);
CREATE INDEX IF NOT EXISTS prompt_purchase_user ON prompt_purchase(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_ledger (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK(kind IN ('topup', 'sale', 'purchase', 'withdrawal', 'refund')),
  amount_cents   INTEGER NOT NULL,
  invoice_id     TEXT,
  prompt_id      TEXT,
  withdrawal_id  TEXT,
  note           TEXT NOT NULL DEFAULT '',
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS payment_ledger_user_created
  ON payment_ledger(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_withdrawal (
  id                    TEXT PRIMARY KEY,
  user_id               TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  method                TEXT NOT NULL,
  asset                 TEXT NOT NULL,
  network               TEXT NOT NULL,
  wallet                TEXT NOT NULL,
  amount_cents          INTEGER NOT NULL CHECK(amount_cents > 0),
  status                TEXT NOT NULL DEFAULT 'pending'
                        CHECK(status IN ('pending', 'paid', 'rejected')),
  tx_hash               TEXT NOT NULL DEFAULT '',
  admin_note            TEXT NOT NULL DEFAULT '',
  created_at            INTEGER NOT NULL,
  processed_at          INTEGER,
  processed_by          TEXT
);
CREATE INDEX IF NOT EXISTS payment_withdrawal_user_created
  ON payment_withdrawal(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_withdrawal_status_created
  ON payment_withdrawal(status, created_at);

CREATE TABLE IF NOT EXISTS payment_setting (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
