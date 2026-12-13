# DEDUP (issue #59)

Job seekers should not see the same posting twice. A repeat copy is hidden with `status = 'duplicate'` and `canonical_job_id` pointing at the earliest row. The row stays in D1 so the hide can be reversed.

## Identity

- Posting key: `company id` + normalized title + normalized location.
- Normalization is lowercase, punctuation removed, whitespace collapsed.
- Same company, same title, and the same apply URL at several locations become one open row. `locations_json` lists the locations. The other rows are duplicates (`reason = multi_location`).
- The same apply URL with different titles is not merged. Those rows get `apply_url_conflict = 1` for APPLY-URL-FIX.

The earliest `first_seen_at` is the original. Ingest of a copy updates `last_seen_at` on that row and does not insert another job.

## Visibility

`/api/jobs` and `/api/stats` already count `status = 'open'` only, so a duplicate is absent from both and the totals match.

## Migration

`migrations/0019_canonical_posting_dedup.sql` adds columns only. It needs Tony's MIG-PROD-GO. The rollback is `docs/migrations/0019_canonical_posting_dedup_rollback.sql`.

Admin backfill: `POST /api/admin/quality/dedup` (existing admin auth). Running it twice does not create or delete rows.
