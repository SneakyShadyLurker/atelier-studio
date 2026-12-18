-- NULL keeps the configured MOSS step counts. Only 1 (enabled) is stored.
ALTER TABLE user_preferences ADD COLUMN moss_fast_mode INTEGER CHECK (moss_fast_mode = 1);
