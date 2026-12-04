# SNAPSHOT-TABLE (issue #64)

Four new tables record one row per job per UTC day, one company score row per company per day, and one weekly company row. The score columns are null. Shadow scoring is a later change and must not rewrite a row that already exists: every insert is `INSERT OR IGNORE`, and the methodology version is part of the stored row.

`POST /api/admin/quality/snapshots` captures the current open jobs. There is no new cron and no public route. `GET /api/jobs` does not grow a snapshot field.

## Retention

- Daily job and company rows: 180 days, then deleted. At the 2026-12-04 index size that is about 5,295 job rows per day and about 570 company rows per day, so roughly 950,000 job rows and 100,000 company rows kept.
- Weekly company rows: 104 weeks. About 570 rows per week, about 60,000 rows kept.
- `score_methodology_versions` is one row per version and is not deleted.

A row inside the retention window is never updated. A same-day run adds nothing.

## Migration

`migrations/0024_score_snapshots.sql` creates only new tables. It needs Tony's MIG-PROD-GO. Rollback drops those four tables and is in `docs/migrations/0024_score_snapshots_rollback.sql`.
