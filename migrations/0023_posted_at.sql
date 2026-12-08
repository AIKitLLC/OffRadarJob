-- Migration: 0023_posted_at.sql
-- Additive. posted_at is the ATS published or created time in epoch milliseconds.
-- Null means the source did not provide a date. It is never the crawl time.
--
-- NEEDS TONY MIG-PROD-GO before this file is applied to production D1.
-- Do not run `wrangler d1 migrations apply --remote` from a workstation.
-- Rollback (not applied by CI): docs/migrations/0023_posted_at_rollback.sql

ALTER TABLE jobs ADD COLUMN posted_at INTEGER;
