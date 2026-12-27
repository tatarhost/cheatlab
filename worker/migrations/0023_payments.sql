-- CHEATLAB crypto payments: prompt prices, balances, CryptoBot invoices,
-- prompt purchases and withdrawal requests.
PRAGMA foreign_keys = ON;

-- 0 means a free prompt; positive values are USD cents (1 USDT = 100 cents).
ALTER TABLE jailbreak_prompt ADD COLUMN price_cents INTEGER NOT NULL DEFAULT 0;

-- Payout details. A withdrawal is accepted only after the seller has saved a
-- wallet address for one of the supported networks.
CREATE TABLE IF NOT EXISTS payment_profile (
  user_id     TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  method      TEXT NOT NULL DEFAULT '',
  wallet      TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL
);

-- Invoices created through Crypto Pay API. `id` is ours and travels to the
-- provider inside `payload`, so a webhook can find the row even if the provider
-- never returns our invoice back to us.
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

-- Access to a paid prompt is granted once and never revoked when the prompt is
-- edited, so a purchase is keyed by (prompt, buyer).
CREATE TABLE IF NOT EXISTS prompt_purchase (
  prompt_id    TEXT NOT NULL REFERENCES jailbreak_prompt(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  price_cents  INTEGER NOT NULL,
  invoice_id   TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (prompt_id, user_id)
);
CREATE INDEX IF NOT EXISTS prompt_purchase_user ON prompt_purchase(user_id, created_at DESC);

-- Double-entry-free ledger: the balance is SUM(amount_cents) for a user.
-- Positive is a credit (top-up, sale, refund), negative is a debit (purchase,
-- withdrawal request). Deterministic ids make every credit idempotent.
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

-- Withdrawal requests are debited immediately; an admin marks them paid (with a
-- transaction hash) or rejects them, which refunds the ledger.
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
