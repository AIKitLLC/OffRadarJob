-- Rollback for 0024_score_snapshots.sql. Not in migrations/, so Wrangler will not apply it.
-- Drops only the tables that migration created. No existing table is changed.
-- Run only with Tony's MIG-PROD-GO if production was migrated.

DROP TABLE IF EXISTS company_weekly_snapshots;
DROP TABLE IF EXISTS company_score_snapshots;
DROP TABLE IF EXISTS job_score_snapshots;
DROP TABLE IF EXISTS score_methodology_versions;
