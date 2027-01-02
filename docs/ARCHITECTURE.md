# OffRadarJob architecture

## Context

Candidates search jobs in the web UI, save matching preferences and receive alerts. MCP clients call the same Worker through `POST /mcp`. Operators manage ingestion through the admin interface. Employers' career sites and public feeds supply listings. Telegram handles bot interactions and notifications.

## Containers

The [Worker entry point](../src/index.ts) exposes three entry points in one deployment. The [Wrangler configuration](../wrangler.jsonc) binds the services below.

| Component | Responsibility |
| --- | --- |
| Worker `fetch` | Serves the UI, HTTP API, Telegram webhook and MCP requests. |
| Worker `scheduled` and `queue` | Schedule crawls and link checks, then process work in bounded stages. |
| Cloudflare Queues | Carry discovery, company profiling, career-page hunting and extraction tasks. Failed work can be routed to the dead-letter queue. See the [message schemas](../src/types/queues.ts). |
| D1 (`DB`) | Stores companies, jobs, crawl tasks, candidate profiles, filters and match alerts. |
| KV (`CACHE`) | Caches responses and holds short-lived Telegram sign-in state. |
| Durable Objects | `ADMIN_AUTH_LIMITER` counts failed admin sign-ins. `MATCH_SCAN_LIMITER` limits scans per user. |
| Workers AI (`AI`) | Provides model inference to the Worker. |

## Data flow

1. **Ingestion.** Scheduled or operator-triggered work enters the pipeline. Discovery identifies companies, profiling adds context, hunting locates career pages, and extraction turns postings into job records. Quality checks determine which jobs qualify for matching.
2. **Matching.** After extraction and on the daily scan, the Worker compares eligible jobs with saved profiles and filters. D1 deduplicates alerts by profile, job and content hash. A changed posting can trigger a new alert.
3. **Public dataset.** [Public Data Sync](../.github/workflows/public-data-sync.yml) runs separately in GitHub Actions. It gathers permitted sources, builds and validates NDJSON, and proposes changes through a PR. This path does not require an export of candidate profiles from D1.

## Deploy

[CI](../.github/workflows/ci.yml) installs dependencies, checks types and runs tests on pull requests. After checks pass on a push to main or a manual run from main, the deployment job verifies Cloudflare access, applies remote D1 migrations and then deploys the Worker. A failed migration stops deployment. Use CI for production changes. The [edge proxy](../.github/workflows/edge-proxy-deploy.yml) has a separate manual workflow.

## Secrets

These are configuration names and intended storage locations from the public code. The table does not attest to which optional integrations are enabled.

| Storage | Names |
| --- | --- |
| Cloudflare Worker secrets (Wrangler) | `ADMIN_TOKEN`, `ADMIN_SESSION_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` |
| Cloudflare Worker secrets for optional integrations | `LINKEDIN_ACCESS_TOKEN`, `AIKIT_STUDIO_MCP_TOKEN` |
| GitHub Actions secrets | `CLOUDFLARE_API_TOKEN_6ABA`, `CLOUDFLARE_ACCOUNT_ID_6ABA` |
| GitHub Actions, generated per job | `GITHUB_TOKEN` |

## Observability

- **Availability.** [Uptime](../.github/workflows/uptime.yml) probes the public jobs homepage every ten minutes and updates a tracking issue on state changes. The Worker's separate `GET /healthz` route reports liveness and a timestamp. A successful response alone does not establish that D1 or the queues are healthy.
- **Ingestion.** For stale listings, compare crawl task records and logs in D1 with queue backlog and dead-letter traffic. A healthy homepage can serve older records.
- **Changes.** Check the CI job summary for test results and [Ops Watch](../.github/workflows/ops-watch.yml) for weekly upstream checks.

## Architecture decisions

- [0001 — CV and job matching](adr/0001-cv-job-matching.md)
- [0002 — Job quality](adr/0002-job-quality-decision.md)
- [0003 — Continuous filters and alert deduplication](adr/0003-continuous-new-match-filters.md)
- [0004 — WASM analytics](adr/0004-rul-sqlite-wasm-analytics.md)
- [0005 — Public data and contributions](adr/0005-public-github-job-data-and-contributions.md)

## Last Security PASS

No dated approval was found in the repository documentation. [Issue #52](https://github.com/AIKitLLC/OffRadarJob/issues/52) requires CTO GO and Security PASS before merge. Record the date and review link here when available.
