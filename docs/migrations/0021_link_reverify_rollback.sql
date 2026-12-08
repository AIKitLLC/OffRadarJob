-- Rollback for 0021_link_reverify.sql. Not in migrations/, so Wrangler will not apply it.
-- Run only with Tony's MIG-PROD-GO if production was migrated.

DROP INDEX IF EXISTS idx_jobs_link_recheck;
ALTER TABLE jobs DROP COLUMN last_dead_at;
