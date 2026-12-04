-- Migration: 0022_apply_target_quality.sql
-- Additive. apply_target_quality is posting, listing, suspect, email_role, or email_withheld.
-- Null means the row has not been classified yet.
--
-- NEEDS TONY MIG-PROD-GO before this file is applied to production D1.
-- Do not run `wrangler d1 migrations apply --remote` from a workstation.
-- Rollback (not applied by CI): docs/migrations/0022_apply_target_quality_rollback.sql

ALTER TABLE jobs ADD COLUMN apply_target_quality TEXT;

CREATE INDEX IF NOT EXISTS idx_jobs_apply_target_quality ON jobs(apply_target_quality);
