-- CHEATLAB prompt library and moderation queue.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS jailbreak_prompt (
  id          TEXT PRIMARY KEY,
  author_id   TEXT REFERENCES user(id) ON DELETE SET NULL,
  title       TEXT NOT NULL,
  description TEXT NOT NULL,
  prompt_text TEXT NOT NULL,
  how_to_use  TEXT NOT NULL DEFAULT '',
  category    TEXT NOT NULL DEFAULT 'other',
  provider    TEXT NOT NULL DEFAULT 'custom',
  model       TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'pending'
              CHECK(status IN ('pending', 'published', 'rejected')),
  admin_note  TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  reviewed_at INTEGER,
  reviewer_id TEXT REFERENCES user(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS jailbreak_prompt_status_updated
  ON jailbreak_prompt(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS jailbreak_prompt_author_created
  ON jailbreak_prompt(author_id, created_at DESC);
