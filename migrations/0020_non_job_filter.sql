-- Migration: 0020_non_job_filter.sql
-- Additive only. Rejected jobs stay in the table (status = 'rejected').
--
-- NEEDS TONY MIG-PROD-GO before this file is applied to production D1.
-- Do not run `wrangler d1 migrations apply --remote` from a workstation.
-- Rollback (not applied by CI): docs/migrations/0020_non_job_filter_rollback.sql

ALTER TABLE jobs ADD COLUMN rejected_reason TEXT;
ALTER TABLE companies ADD COLUMN previous_name TEXT;

CREATE TABLE IF NOT EXISTS quality_allowlist (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                 -- 'job_id', 'title', 'company_name'
  value TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_quality_allowlist_kind_value ON quality_allowlist(kind, value);
CREATE INDEX IF NOT EXISTS idx_jobs_rejected_reason ON jobs(status, rejected_reason);
