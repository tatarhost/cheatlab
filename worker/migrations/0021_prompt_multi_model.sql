-- Multi-model support for the prompt library.
ALTER TABLE jailbreak_prompt ADD COLUMN providers_json TEXT NOT NULL DEFAULT '[]';
UPDATE jailbreak_prompt SET providers_json = '["' || provider || '"]' WHERE providers_json = '[]';
