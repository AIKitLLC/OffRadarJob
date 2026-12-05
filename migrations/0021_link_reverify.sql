-- Migration: 0021_link_reverify.sql
-- Additive. last_dead_at is the first dead result in the current streak.
-- A later dead at least 24 hours after it hides the job. An ok result clears it.
--
-- NEEDS TONY MIG-PROD-GO before this file is applied to production D1.
-- Do not run `wrangler d1 migrations apply --remote` from a workstation.
-- Rollback (not applied by CI): docs/migrations/0021_link_reverify_rollback.sql

ALTER TABLE jobs ADD COLUMN last_dead_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_jobs_link_recheck ON jobs(apply_type, status, link_checked_at);
