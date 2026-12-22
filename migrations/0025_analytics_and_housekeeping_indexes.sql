-- Migration: 0025_analytics_and_housekeeping_indexes.sql
-- Strictly additive, non-destructive indexes supporting rul-sqlite analytics snapshots
-- and bounded age-cutoff housekeeping on crawl_tasks.
-- Note: idx_crawl_logs_created (0001) and idx_auth_sessions_created (0008) already exist.
-- Note: crawl_tasks uses created_at / completed_at (no updated_at column).

CREATE INDEX IF NOT EXISTS idx_jobs_open_analytics ON jobs(status, is_tech_role, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_crawl_tasks_status_completed ON crawl_tasks(status, completed_at);
