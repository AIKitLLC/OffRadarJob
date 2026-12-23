-- Migration: 0026_remote_job_filter_indexes.sql
-- Strictly additive composite index accelerating remote_scope + employment_type filtering.

CREATE INDEX IF NOT EXISTS idx_jobs_remote_scope_emp
  ON jobs(status, is_remote, remote_scope, employment_type, first_seen_at DESC);
