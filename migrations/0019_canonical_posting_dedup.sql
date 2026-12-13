-- Migration: 0019_canonical_posting_dedup.sql
-- Additive columns for soft dedup. No existing column is changed or dropped.
-- Repeat copies are status = 'duplicate' (reversible). Rows are never deleted.
--
-- NEEDS TONY MIG-PROD-GO before this file is applied to production D1.
-- Do not run `wrangler d1 migrations apply --remote` from a workstation.
-- Rollback (not applied by CI): docs/migrations/0019_canonical_posting_dedup_rollback.sql

ALTER TABLE jobs ADD COLUMN canonical_job_id TEXT;
ALTER TABLE jobs ADD COLUMN posting_key TEXT;
ALTER TABLE jobs ADD COLUMN locations_json TEXT;
ALTER TABLE jobs ADD COLUMN apply_url_conflict INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_jobs_posting_key ON jobs(posting_key, status);
CREATE INDEX IF NOT EXISTS idx_jobs_canonical_job ON jobs(canonical_job_id);
