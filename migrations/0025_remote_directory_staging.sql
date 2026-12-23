-- Seed catalogue only. Publishing a job requires the existing extraction pipeline.
CREATE TABLE IF NOT EXISTS remote_directory_snapshots (
  id TEXT PRIMARY KEY,
  upstream_version TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  retrieved_at INTEGER NOT NULL,
  imported_at INTEGER NOT NULL,
  rows_count INTEGER NOT NULL CHECK (rows_count > 0),
  UNIQUE(upstream_version, sha256)
);

CREATE TABLE IF NOT EXISTS remote_directory_rows (
  snapshot_id TEXT NOT NULL REFERENCES remote_directory_snapshots(id),
  seed_key TEXT NOT NULL,
  table_name TEXT NOT NULL CHECK (table_name IN ('remote_companies','remote_job_boards')),
  section TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  source_name TEXT NOT NULL,
  raw_url TEXT NOT NULL,
  description TEXT NOT NULL,
  host_hint TEXT,
  url_key TEXT,
  review_state TEXT NOT NULL CHECK (review_state IN ('pending','board_review','identity_review','quarantined')),
  reason TEXT,
  PRIMARY KEY(snapshot_id, seed_key)
);

-- Stable, separate lifecycle; never update from snapshot import.
CREATE TABLE IF NOT EXISTS remote_directory_seed_state (
  seed_key TEXT PRIMARY KEY,
  company_id TEXT REFERENCES companies(id),
  verified_url TEXT,
  last_checked_at INTEGER,
  next_check_at INTEGER,
  last_success_at INTEGER,
  failure_count INTEGER NOT NULL DEFAULT 0,
  last_dispatch_attempt_at INTEGER,
  lease_until INTEGER
);
CREATE INDEX IF NOT EXISTS idx_remote_directory_due
  ON remote_directory_seed_state(next_check_at, lease_until);
CREATE INDEX IF NOT EXISTS idx_remote_directory_attempt ON remote_directory_seed_state(last_dispatch_attempt_at);
