-- Presence penalty and reasoning-call sampling overrides on text models
-- (2026-12-17). A thinking_* value replaces its base value on a call that runs
-- with a reasoning effort other than none. NULL means not set; existing rows
-- keep NULL, so their calls are unchanged.
ALTER TABLE text_models ADD COLUMN presence_penalty REAL
  CHECK (presence_penalty BETWEEN -2 AND 2);
ALTER TABLE text_models ADD COLUMN thinking_temperature REAL
  CHECK (thinking_temperature BETWEEN 0 AND 2);
ALTER TABLE text_models ADD COLUMN thinking_top_p REAL
  CHECK (thinking_top_p BETWEEN 0 AND 1);
ALTER TABLE text_models ADD COLUMN thinking_presence_penalty REAL
  CHECK (thinking_presence_penalty BETWEEN -2 AND 2);
