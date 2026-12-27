-- Persist exact selected AI model ids on each prompt card.
ALTER TABLE jailbreak_prompt ADD COLUMN model_ids_json TEXT NOT NULL DEFAULT '[]';
