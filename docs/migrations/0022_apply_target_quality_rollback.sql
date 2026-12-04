-- Rollback for 0022_apply_target_quality.sql. Not in migrations/, so Wrangler will not apply it.
-- Run only with Tony's MIG-PROD-GO if production was migrated.

DROP INDEX IF EXISTS idx_jobs_apply_target_quality;
ALTER TABLE jobs DROP COLUMN apply_target_quality;
