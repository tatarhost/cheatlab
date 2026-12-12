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
