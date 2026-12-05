# OffRadarJob cutover to the aikit account

The zone `ai-kit.net` is in Cloudflare account aikit (`6aba7bfe73cb96bea80233da0160bee3`). This cutover makes CI migrate and deploy the Worker, D1, queues, and KV in that same account. The source Worker and its D1 stay in place as a backup.

Do not change DNS. Do not delete the source Worker or the source D1 database.

| Resource | Target (aikit) | Backup (leave in place) |
| --- | --- | --- |
| Account | `6aba7bfe73cb96bea80233da0160bee3` | `05130ca1f0bdabbab4d08a5d75544e92` |
| Worker | `off-radar-jobs` at `https://off-radar-jobs.tony-6ab.workers.dev` | `https://off-radar-jobs.tuannx87.workers.dev` |
| D1 `off_radar_db` | `8c9d4b56-51d7-47ad-8ce7-050a0243820e` | `884e70ab-0716-4303-bbfd-3e0d4d1a6571` |
| KV `off_radar_cache` | `de2a8df5aa8245ec87b8c1d477b34ed3` | unchanged |
| Dead-letter queue | `off-radar-jobs-dlq` | unchanged |

Durable Object counters for `ADMIN_AUTH_LIMITER` and `MATCH_SCAN_LIMITER` start empty on the first aikit deploy. That is expected.

## Pre-check

1. Architecture ACK and a security review PASS on the exact head SHA that will be merged.
2. Create the queue `off-radar-jobs-dlq` in aikit before the merge. Deploy fails until it exists. The producer binding stays `DLQ`. These queues must also already exist in aikit, by name: `discovery-queue`, `profile-queue`, `career-hunt-queue`, `job-extract-queue`.
3. Repository secrets `CLOUDFLARE_API_TOKEN_6ABA` and `CLOUDFLARE_ACCOUNT_ID_6ABA` are set. The token needs D1 write, Workers Scripts write, and Queues write on aikit. CI runs `wrangler whoami` and `wrangler d1 list` before migrations and fails if `off_radar_db` is not visible.

## Delta resync

Take a fresh read-only export of the source D1, recreate the target tables, and re-import with the same parent-first load. Verify per-table parity.

Drop the 43 orphan `jobs` rows whose `career_page_id` points at a `career_pages` row that no longer exists, and drop the 6 `job_quality_decisions` rows that reference those jobs. Do not insert stub career pages. This is a data step, not a code change.

Writes on the source D1 after that export are not copied. That includes new crawl data, plus 7 users and 7 sessions. Compare those by hand.

The target `d1_migrations` history should already contain `0001` through `0016`. Do not apply `0017` or `0018` by hand.

## Merge

Squash-merge with `--match-head-commit` so the reviewed SHA is the commit that lands. A push to `main` runs CI. Approve the `production` environment when it waits.

CI checks that `CLOUDFLARE_ACCOUNT_ID_6ABA` matches `account_id` in `wrangler.jsonc`, runs the preflight, applies migrations `0017` and `0018` on the target D1, then deploys `off-radar-jobs` to aikit. `0017` marks broken email-protection links and adds the reject triggers. `0018` adds listing indexes. If either secret is missing, the deploy job fails. It does not skip.

## Smoke test the new Worker

Before switching the public hostname:

- `https://off-radar-jobs.tony-6ab.workers.dev/` returns 200
- `https://off-radar-jobs.tony-6ab.workers.dev/api/stats` returns 200, and the counts match the target database

## Worker secrets

Set these on the new Worker by name before switching public traffic. Do not write the values into git, logs, or this runbook. `wrangler secret put <NAME>` against the aikit Worker is enough. `wrangler deploy` keeps secrets that are already set.

| Name | Needed |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Yes, before the hostname switch. The bot and alerts do not run without it. The webhook stays on `https://jobs.ai-kit.net/api/telegram/webhook`. |
| `TELEGRAM_WEBHOOK_SECRET` | Yes for the webhook. At least 16 characters. Without it the webhook returns 400. |
| `ADMIN_TOKEN` | Yes for the admin UI and admin API. They fail closed without it. |
| `ADMIN_SESSION_SECRET` | Yes for the admin UI and admin API. At least 32 characters. |
| `TELEGRAM_ADMIN_IDS` | Optional |
| `TELEGRAM_ADMIN_CHAT_ID` | Optional |

## Switch traffic

Run **Edge proxy deploy** with `workflow_dispatch` and `clear_conflicting_records=false`. No DNS change is required. The edge proxy keeps `jobs.ai-kit.net` and forwards it to `off-radar-jobs.tony-6ab.workers.dev`.

## Verification

- `https://jobs.ai-kit.net/` returns 200 from the new Worker
- `https://jobs.ai-kit.net/api/stats` returns 200
- The stats counts match the target D1

## Pause the source crons

Once `https://jobs.ai-kit.net/` returns 200 from the new Worker, pause the cron triggers on the source Worker `off-radar-jobs` (`off-radar-jobs.tuannx87.workers.dev`). Leave that Worker and its D1 database in place as the backup. Do not delete them. Do not run `wrangler deploy` from this repository to change the source Worker: this config now targets aikit. Until those crons are paused, the source Worker keeps crawling into the source D1.

## Rollback

Revert the `jobs.ai-kit.net` line in `ops/edge-proxy/src/host-route-table.ts` to `off-radar-jobs.tuannx87.workers.dev` and rerun Edge proxy deploy with `clear_conflicting_records=false`.
