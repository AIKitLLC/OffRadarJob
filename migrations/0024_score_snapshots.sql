-- Migration: 0024_score_snapshots.sql
-- New tables only. No ALTER of an existing table.
-- Daily rows keep a null score until shadow scoring fills one.
-- A same-day rerun uses INSERT OR IGNORE, so an existing row is not rewritten.
--
-- NEEDS TONY MIG-PROD-GO before this file is applied to production D1.
-- Do not run `wrangler d1 migrations apply --remote` from a workstation.
-- Rollback (not applied by CI): docs/migrations/0024_score_snapshots_rollback.sql

CREATE TABLE IF NOT EXISTS score_methodology_versions (
  version TEXT PRIMARY KEY,
  notes TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS job_score_snapshots (
  job_id TEXT NOT NULL,
  snapshot_date TEXT NOT NULL,
  score INTEGER,
  grade TEXT,
  components_json TEXT,
  caps_json TEXT,
  flags_json TEXT,
  methodology_version TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (job_id, snapshot_date)
);

CREATE TABLE IF NOT EXISTS company_score_snapshots (
  company_id TEXT NOT NULL,
  snapshot_date TEXT NOT NULL,
  score INTEGER,
  grade TEXT,
  components_json TEXT,
  methodology_version TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (company_id, snapshot_date)
);

CREATE TABLE IF NOT EXISTS company_weekly_snapshots (
  company_id TEXT NOT NULL,
  week_start TEXT NOT NULL,
  verified_open_roles INTEGER NOT NULL,
  new_in_7_days INTEGER NOT NULL,
  dead_share_bps INTEGER NOT NULL,
  methodology_version TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (company_id, week_start)
);
