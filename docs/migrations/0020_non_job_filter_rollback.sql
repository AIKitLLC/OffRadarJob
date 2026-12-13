-- Rollback for 0020_non_job_filter.sql. Not in migrations/, so Wrangler will not apply it.
-- Restores rejected rows to open and company names that this migration's backfill replaced.
-- Run only with Tony's MIG-PROD-GO if production was migrated.

UPDATE jobs SET status = 'open', rejected_reason = NULL WHERE status = 'rejected';
UPDATE companies SET name = previous_name WHERE previous_name IS NOT NULL;

DROP INDEX IF EXISTS idx_jobs_rejected_reason;
DROP INDEX IF EXISTS idx_quality_allowlist_kind_value;
DROP TABLE IF EXISTS quality_allowlist;

ALTER TABLE companies DROP COLUMN previous_name;
ALTER TABLE jobs DROP COLUMN rejected_reason;
