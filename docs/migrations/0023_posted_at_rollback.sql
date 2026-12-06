-- Rollback for 0023_posted_at.sql. Not in migrations/, so Wrangler will not apply it.
-- Run only with Tony's MIG-PROD-GO if production was migrated.

ALTER TABLE jobs DROP COLUMN posted_at;
