-- Per-provider concurrency limit and idle-unload window (2026-12-11).
-- NULL means unlimited concurrency and no idle warm-up. Existing rows keep NULL.
ALTER TABLE text_providers ADD COLUMN max_concurrency INTEGER
  CHECK (max_concurrency IS NULL OR max_concurrency BETWEEN 1 AND 64);
ALTER TABLE text_providers ADD COLUMN idle_unload_seconds INTEGER
  CHECK (idle_unload_seconds IS NULL OR idle_unload_seconds BETWEEN 30 AND 86400);
