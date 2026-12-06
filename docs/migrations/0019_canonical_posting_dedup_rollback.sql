-- Rollback for 0019_canonical_posting_dedup.sql
-- Not in migrations/ so Wrangler will not apply it.
-- Run only against a copy, and only with Tony's MIG-PROD-GO if production was migrated.
-- Restores duplicate rows to open, then drops the columns this migration added.

UPDATE jobs SET status = 'open', canonical_job_id = NULL WHERE status = 'duplicate';

DROP INDEX IF EXISTS idx_jobs_canonical_job;
DROP INDEX IF EXISTS idx_jobs_posting_key;

ALTER TABLE jobs DROP COLUMN apply_url_conflict;
ALTER TABLE jobs DROP COLUMN locations_json;
ALTER TABLE jobs DROP COLUMN posting_key;
ALTER TABLE jobs DROP COLUMN canonical_job_id;
