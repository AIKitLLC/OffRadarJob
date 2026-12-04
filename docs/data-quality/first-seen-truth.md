# FIRST-SEEN-TRUTH (issue #63)

`firstSeenAt` is when our crawler first stored the row. `postedAt` is the time the ATS says the role was published. A missing `postedAt` stays null. Nothing in this path copies `firstSeenAt`, `lastSeenAt`, or the clock into `postedAt`.

Re-ingest updates `lastSeenAt` and fills `postedAt` only when the new row has a source time. It does not move `firstSeenAt`.

## What each ATS already returns

Checked against the public JSON our harvester already fetches, on 2026-12-04:

| ATS | Field | Where | Documentation |
| --- | --- | --- | --- |
| Greenhouse | `first_published` (ISO). `updated_at` is ignored. | `GET https://boards-api.greenhouse.io/v1/boards/{token}/jobs` and the job detail. A live Airbnb board had `first_published` 2026-11-10 and `updated_at` 2026-12-03. | https://developers.greenhouse.io/job-board.html |
| Ashby | `publishedAt` (ISO) | `GET https://api.ashbyhq.com/posting-api/job-board/{token}` | https://developers.ashbyhq.com/docs/public-job-posting-api |
| Lever | `createdAt` (epoch milliseconds) | `GET https://api.lever.co/v0/postings/{token}` | https://github.com/lever/postings-api |

Other sources (email, a company career page, a seed SQL row) have no equivalent field. Those jobs stay age-unknown until a source provides a date.

## Migration

`migrations/0023_posted_at.sql` adds nullable `jobs.posted_at`. It needs Tony's MIG-PROD-GO. Rollback: `docs/migrations/0023_posted_at_rollback.sql`.
