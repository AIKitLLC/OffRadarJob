# LINK-REVERIFY (issue #61)

A dead link is hidden only after two `dead` results at least 24 hours apart. `unverifiable` (bot wall, timeout class 403/429) does not count and does not clear the streak. `ok` clears the streak and, when the job was hidden for `closed_reason = link_check`, puts it back on the list.

Every check writes `last_verified_at`, including failures. `last_dead_at` is the start of the current dead streak and is not moved by a recheck that arrives too early, so the 20-hour cron interval can still satisfy the 24-hour gap. A row that is already `dead` and has `link_checked_at` uses that time as the first of the two results. A dead row with no check time starts the clock on the next dead result.

Email applies are `link_status = email_only` and are not fetched. URL or form jobs with no status become `pending` until the existing cron checks them. The cron still runs 18 times a day (`15,35,55 2-7 * * *`), batch 20, at most 4 checks per host per run (72 per host per day). That spreads the stale backlog without a new schedule.

`POST /api/admin/quality/link-status` runs the status backfill only. It does not fetch apply URLs.

## Migration

`migrations/0021_link_reverify.sql` adds `jobs.last_dead_at`. It needs Tony's MIG-PROD-GO. Rollback: `docs/migrations/0021_link_reverify_rollback.sql`.
