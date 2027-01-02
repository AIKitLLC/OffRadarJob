# OffRadarJob (Off-Radar Job Gatherer) 🚀

[![Live Production](https://img.shields.io/badge/Production-jobs.ai--kit.net-10b981.svg?style=flat&logo=cloudflare)](https://jobs.ai-kit.net)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue.svg)](https://www.typescriptlang.org/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020.svg)](https://workers.cloudflare.com/)
[![Cloudflare D1](https://img.shields.io/badge/Cloudflare-D1-F38020.svg)](https://developers.cloudflare.com/d1/)
[![Workers AI](https://img.shields.io/badge/Cloudflare-Workers%20AI-orange.svg)](https://developers.cloudflare.com/workers-ai/)
[![Model Context Protocol](https://img.shields.io/badge/MCP-Compatible-green.svg)](https://modelcontextprotocol.io/)

> **Decoupled, edge-native agent pipeline for harvesting, reranking, and optimizing applications for hidden tech jobs at high-potential micro-companies, startups, and US-Midwest tech hubs.**

---

## 🌐 Live Production Site

The platform is deployed live on Cloudflare's global edge network:
- **🚀 Main Production Portal**: [https://jobs.ai-kit.net](https://jobs.ai-kit.net)
- **🔌 MCP Endpoint**: [https://jobs.ai-kit.net/mcp](https://jobs.ai-kit.net/mcp)
- **🤖 Telegram Bot**: [@OffRadarJobBot](https://t.me/OffRadarJobBot)

---

## 📖 Overview

Standard job boards are saturated with ghost jobs, recruiter spam, and massive enterprise listings. **OffRadarJob** discovers off-the-beaten-path tech roles directly from primary sources: micro-company career pages, early-stage pitch sites, Y Combinator startup directories, GitHub repositories, and local regional tech ecosystems.

Built natively on the **Cloudflare Serverless Stack** (Workers, D1 SQLite, Queues, Vectorize, and Workers AI), OffRadarJob runs 24/7 with minimal latency, low edge resource costs, and zero external database maintenance.

---

## ✨ Key Capabilities

### 1. ⚡ `rul-sqlite` v0.3.0 WASM Columnar Analytics & Continuous JD Reranking
Job descriptions (JDs) are continuously evaluated via multi-factor heuristics and aggregated inside the Worker isolate using **vendored `AIKitLLC/rul-sqlite` v0.3.0 WebAssembly** (`docs/adr/0004-rul-sqlite-wasm-analytics.md`):
- **5 Native Frame Shapes**: `count_sum`, `filter_count_sum`, `range_count_sum` (PK-indexed salary bands & score tiers), `point` (`O(log N)` metric lookups), and `group_by` (region, tech category, seniority, target group).
- **Plan Cache Reuse**: Isolate-level `RulJobAnalyticsCache` fingerprints open job snapshots (60s TTL) and releases WASM memory cleanly on invalidation/eviction.
- **Public Analytics Endpoint**: `GET /api/analytics/market` supports bounded `min_score`, `salary_min`, `salary_max`, `region`, `tech_category`, and `limit` filters with `X-Analytics-Engine: rul-sqlite-wasm/0.3.0`.
- **Composite Scoring**: Demand (35%), Freshness (25%), Transparency (20%), Employer Credibility (20%).
- **Real-Time Pulse Report**: `GET /api/reports/realtime-jd-ranking` aggregates trending skills, target-group breakdowns, and embedded `analytics`.

### 2. 🧠 Cloudflare Decision API for Multi-Version US Resume & CV Optimization
Tailors candidate US resumes and CVs to match specific US job archetypes and target employer groups using Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct` / `@cf/deepseek-ai/deepseek-r1-distill-qwen-32b`) with deterministic edge fallback:
- **Actionable Additions**: Highlights relevant technical achievements, quantifiable metrics, and edge/distributed systems terminology aligned with the target group.
- **Strategic Removals**: Eliminates outdated legacy technologies (jQuery, SVN, PHP 5), fluffy corporate buzzwords ("team player", "synergy"), and non-US EEO/ATS anti-patterns (DOB, marital status, headshot/photo, "References available upon request").
- **Multiple Target Group Profiles**: Generates specialized CV versions for:
  - 🤖 **AI-First Innovators** (`ai_first_innovators`): LLMs, autonomous agents, MCP tools, vector search.
  - 📈 **High-Growth Scale-Ups** (`scaleups_growth`): High concurrency, microservices, Kubernetes, Kafka, reliability.
  - 🌱 **Early-Stage Startups** (`early_stage_startups`): 0-to-1 velocity, full-stack versatility, product iteration.
  - 📍 **US-Midwest Regional Tech** (`midwest_regional`): Regional ecosystems across IL, OH, MI, IN, MN, WI, etc.
  - 🎓 **New Grad & Early Career** (`new_grad_junior`): Strong fundamentals, internship impact, fast learning.
  - 🌍 **Remote-First Boutiques** (`remote_first_boutique`): Asynchronous communication, documentation rigor.

### 3. 🔌 Native Model Context Protocol (MCP `2026-07-28` Stateless Dual-Era) Server
OffRadarJob exposes a stateless MCP `2026-07-28` server with full backward compatibility for `2025-*` and `2024-11-05` clients:
- **Server Card**: `GET /.well-known/mcp/server-card.json` (`stateless: true`, `sessionManagement: "none"`).
- **Stateless Discovery**: `server/discover`, `ttlMs`, `cacheScope: "public"`, `resultType: "complete"`, `MCP-Protocol-Version` headers, `-32022` on unsupported versions, and tool `annotations`.
- **No-Login Public Read-Only Access**: `initialize`, `server/discover`, `tools/list`, `prompts/list`, `prompts/get`, `search_jobs`, `get_job_details`, `list_companies`, `list_target_groups`, `get_realtime_jd_ranking_report`, `query_market_analytics`, and public `batch_execute` work on `POST /mcp` without a Bearer token. Invalid credentials and `?token=` (when disabled) still fail closed with `401`, and personal/write tools return `401` (`-32001`).
- **100% Offline Local Stdio MCP (`rul-sqlite` v0.3.0 WASM)**: Run `npm run mcp:offline` (zero network, zero login) with built-in verified remote directory + curated seed catalogue, or load local snapshots via `--snapshot ./jobs.json` or `--sqlite ./offradar.sqlite` (check readiness with `npm run mcp:offline -- --info`).
- **Payload & Round-Trip Optimization**: `batch_execute` (1..16 calls, per-item error isolation, fail-closed `read_only: true`), post-redaction dot-path `fields` projection (rejecting prototype & secret segments with `-32602`), and `compact: true`.
- **Key Tools**: `query_market_analytics` (`rul-sqlite` WASM), `batch_execute`, `get_realtime_jd_ranking_report`, `optimize_cv_with_decision_api`, `list_target_groups`, `search_jobs`, `get_daily_digest`, `manage_job_subscription`, `rank_jobs_for_profile`, `save_candidate_profile`, `save_job_filter`, `list_new_match_alerts`.

### 3b. 🌍 All Remote Work Types, Feeds & AX Discovery
- **Canonical Remote Taxonomy (`src/utils/remote-classifier.ts`)**: `all_remote`, `worldwide`, `us_only`, `americas`, `emea_eu`, `apac`, `timezone_bound`, `hybrid`, and `onsite`, plus `isAsyncFriendly` detection and `employment_type` (`full-time`, `part-time`, `contract`, `internship`, `other`).
- **Public Remote Feeds Harvester (`src/harvesters/remote-feeds-harvester.ts`)**: Bounded, Zod-validated, SSRF-guarded ingestion from Remotive and Arbeitnow (`POST /api/admin/harvest/remote`, returns `202 Accepted`).
- **Global Remote Seed Expansion**: 20+ additional remote-first employers in `src/seeds/seed-catalogue.ts` (`category: "remote_global"`).
- **Agent Experience (AX)**: `/llms.txt`, `/llms-full.txt`, `/openapi.json` (OpenAPI 3.1.0), `/agents.html`, RFC 8288 `Link` discovery headers, and canonical `https://jobs.ai-kit.net/mcp` endpoint advertising.
- **UX/UI/a11y**: Skip link, `<main>`, accessible `<button>` region & remote-type chips, `role="tablist"`, `aria-live="polite"` result summary, shimmer loading skeletons, URL filter sync, local bookmarks, copy-link, keyboard shortcuts (`/` & `Escape`), zero-result recovery, and `prefers-reduced-motion`.

### 3c. 🌍 Open Job Data, Browsable Tables, Curated Feeds & Weekly Digest
OffRadarJob publishes deterministic, permissive-licensed job and company datasets alongside live public APIs, browsable GitHub Markdown tables, RSS/JSON feeds, and community digests:
- **Browsable Markdown Tables (`data/lists/`)**: Human- and LLM-friendly tables regenerated deterministically on every build — start at [`data/lists/README.md`](data/lists/README.md) with live counts, license breakdowns, and 1-click Submit/Download links:
  - [`WORLDWIDE-REMOTE.md`](data/lists/WORLDWIDE-REMOTE.md) — open roles explicitly marked remote worldwide
  - [`ALL-REMOTE.md`](data/lists/ALL-REMOTE.md) — all remote scopes (`worldwide`, `us_only`, `americas`, `emea_eu`, `apac`, `timezone_bound`)
  - [`MIDWEST-TECH.md`](data/lists/MIDWEST-TECH.md) — US-Midwest technical roles
  - [`NEW-GRAD-AND-INTERN.md`](data/lists/NEW-GRAD-AND-INTERN.md) — internships, co-ops, and new-grad positions
  - [`CONTRACT-AND-ASYNC.md`](data/lists/CONTRACT-AND-ASYNC.md) — contract, freelance, and async-friendly roles
- **In-Repo Open Data (`data/published/`)**: `companies.ndjson`, `jobs.ndjson`, and `manifest.json` (SHA-256 checksums, source/license/scope breakdowns, staleness pruning, zero PII). Refreshed daily via PR by `.github/workflows/public-data-sync.yml` from verified sources in `data/registry/sources.json` (including multi-cohort `offradar_public_api` pagination) plus merged entries in `data/contributions/`.
- **Curated `/lists` Hub, RSS & JSON Feeds (Issue #34)**: Live curated list pages with OpenGraph metadata and machine-readable syndication at `/lists`, `/lists/<slug>`, `/lists/<slug>/feed.xml`, `/api/lists`, and `/api/lists/<slug>`.
- **Weekly Community Digest (Issue #38)**: Deterministic LinkedIn Markdown, Telegram HTML/Markdown, and `rul-sqlite`-backed hiring insight summaries (available via the `generate_weekly_digest` MCP tool).
- **Public Read-Only Endpoints (no auth required)**:
  - `GET /api/public-data/manifest` — dataset metadata, counts, license summary, checksums, and contribution links.
  - `GET /api/public-data/jobs.ndjson` — open jobs in canonical NDJSON (`remote_scope`, `region`, `tech_only`, `limit` 1..500).
  - `GET /api/public-data/companies.ndjson` — public companies in canonical NDJSON (`region`, `limit` 1..500, no internal fields or contact emails).
- **Zero-Network Offline MCP**: `npm run mcp:offline` automatically loads `data/published/*.ndjson` and `data/contributions/{companies,jobs}/*.json` into `rul-sqlite` v0.3.0 WASM alongside the built-in catalogue (`npm run mcp:offline -- --info` to inspect loaded counts).
- **Contribute Data**: Open a structured [Submit a Job](https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-job.yml), [Submit a Company](https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-company.yml), or [Suggest a GitHub Source](https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-github-source.yml) issue, or submit a validated JSON PR under `data/contributions/`. See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/adr/0005-public-github-job-data-and-contributions.md](docs/adr/0005-public-github-job-data-and-contributions.md).

### 3d. 🧹 Automated D1 & Durable Object Housekeeping
- `migrations/0025_analytics_and_housekeeping_indexes.sql` adds non-destructive indexes for analytics queries and bounded task pruning.
- Daily cron invokes `runDatabaseHousekeeping()` to prune aged `crawl_logs`, `auth_sessions`, and **terminal-only** `crawl_tasks` (`completed`, `failed` — never `pending`, `queued`, or `running`).
- `AdminAuthLimiter` and `MatchScanLimiter` Durable Objects automatically prune expired SQLite windows every 32 writes.

### 4. 📱 Dynamic Telegram Bot & Personal Auth
- Fast interactive commands (`/jobs`, `/newgrad`, `/midwest`, `/cv`, `/status`).
- One-time magic login tokens generating private bearer tokens for MCP integrations.
- Role-based administration dashboard (`/admin`) for crawler controls.

---

## 🛠️ Tech Stack & Architecture

```
                      ┌──────────────────────────────────────┐
                      │    Primary Sources / Web Scrapers    │
                      │  (YC, GitHub, Micro-Companies, SMB)  │
                      └──────────────────┬───────────────────┘
                                         │
                                         ▼
                      ┌──────────────────────────────────────┐
                      │    Decoupled Harvester Agents       │
                      │  (Seed, CareerHunter, JobExtractor)  │
                      └──────────────────┬───────────────────┘
                                         │
                                         ▼
                      ┌──────────────────────────────────────┐
                      │    Cloudflare D1 & Queues Pipeline   │
                      └─────────────┬──────────────────┬─────┘
                                    │                  │
                Continuous Rerank   │                  │  CV Optimization
                                    ▼                  ▼
             ┌─────────────────────────────┐   ┌─────────────────────────────┐
             │    JdRerankerService        │   │    DecisionApiService       │
             │  - Composite Scoring        │   │  - Cloudflare Workers AI    │
             │  - Real-time Reports        │   │  - Additions & Removals     │
             │  - Target Group Fits        │   │  - Multi-version CVs        │
             └──────────────┬──────────────┘   └──────────────┬──────────────┘
                            │                                 │
                            └────────────────┬────────────────┘
                                             ▼
             ┌───────────────────────────────────────────────────────────────┐
             │       Web UI Dashboard & REST API & MCP Server Engine         │
             └───────────────────────────────────────────────────────────────┘
```

- **Runtime**: Cloudflare Workers (Edge V8)
- **Database**: Cloudflare D1 (SQLite at the edge)
- **AI Inference**: Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct`)
- **Queue & Storage**: Cloudflare Queues, Vectorize
- **Language**: TypeScript (Strict Mode, `exactOptionalPropertyTypes: true`)
- **Test Framework**: Vitest (automated unit, integration, and red-team tests)

---

## Candidate profiles and continuous filters

A profile is CV text or structured fields: skills, seniority, locations, remote preference (`required`, `preferred`, `any`), and sponsorship preference (`required`, `not_needed`, `any`). Matching is deterministic. Each open job gets a 0–100 score and a reason for skills, seniority, location, remote, and visa-sponsorship wording. Design notes are in [docs/adr/0001-cv-job-matching.md](docs/adr/0001-cv-job-matching.md), [docs/adr/0002-job-quality-decision.md](docs/adr/0002-job-quality-decision.md), and [docs/adr/0003-continuous-new-match-filters.md](docs/adr/0003-continuous-new-match-filters.md).

Apply the storage migration before use:

```bash
npx wrangler d1 execute DB --local --file=migrations/0016_candidate_profiles_quality_and_match_alerts.sql
```

Authenticate with the user API token (`Authorization: Bearer orp_...`), then save a profile and a filter. The sample below is synthetic.

```bash
curl -X POST "$ORIGIN/api/user/candidate-profiles" \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "label": "Edge platform profile",
    "text": "Jordan Hale\nSenior Software Engineer\nLocation: Chicago, IL\nOpen to remote.\nRequires visa sponsorship.\nSkills: TypeScript, Cloudflare Workers, PostgreSQL, React"
  }'

curl -X POST "$ORIGIN/api/user/job-filters" \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "profileId": "PROFILE_ID",
    "keywords": ["TypeScript"],
    "seniorityLevels": ["senior"],
    "locations": ["Chicago"],
    "remote": "preferred",
    "sponsorship": "required",
    "minScore": 70
  }'
```

`POST /api/match` with `{ "profileId": "..." }` or `{ "profile": { "text": "..." } }` returns the ranked jobs and reasons. `POST /api/user/match-alerts/scan` runs the saved filters against recent open jobs and returns only new alerts. Repeating the scan does not create a second alert for the same profile, job, and content hash. `GET /api/user/match-alerts` lists them.

Gathered jobs are also classified on the extract queue and the daily cron. Rules drop spam, duplicates, and stale postings, keep complete postings, and enrich sparse skill lists from the posting text. A Workers AI judge (`@cf/meta/llama-3.1-8b-instruct`, temperature 0) runs only for the review band, and the decision is stored in `job_quality_decisions`. `POST /api/admin/quality/run` runs a bounded pass with the admin token. MCP tools: `rank_jobs_for_profile`, `save_candidate_profile`, `save_job_filter`, `list_new_match_alerts`.

## 🚀 Getting Started

### Prerequisites
- Node.js >= 20.0.0
- npm >= 10.0.0
- Wrangler CLI (`npm install -g wrangler`)
- Cloudflare Account (for production deployment)

### Installation
```bash
git clone https://github.com/AIKitLLC/OffRadarJob.git
cd OffRadarJob
npm install
```

### Database Initialization
Run the initial schema and migrations locally:
```bash
# Execute initial schema
npm run cf-db:init

# Apply subsequent migrations
for file in migrations/*.sql; do
  npx wrangler d1 execute DB --local --file="$file"
done
```

### Running Locally & CI-Only Deployment
```bash
# Start local development server
npm run dev
# Open http://localhost:8787
```

> **P0 Deployment Policy:** Never run `wrangler deploy` or `wrangler d1 migrations apply --remote` from a local workstation. Production deployments and remote D1 migrations run exclusively through GitHub Actions CI/CD after merging to `main`.

### Testing & Type Checking
```bash
# Run full Vitest suite
npm test

# Verify strict TypeScript types
npm run typecheck
```

### Continuous integration

Pull requests run `npm ci`, `npm run typecheck`, and `npm test`. A failure fails the workflow.

A push to `main`, or a manual run of the CI workflow from `main`, repeats those checks, applies remote D1 migrations (`wrangler d1 migrations apply off_radar_db --remote`), then runs `npm run deploy`. Migrations run first. A migration failure stops the deploy. The deploy job uses the GitHub Environment `production` and a concurrency group of the same name, so production deploys do not overlap. Manual runs from any other branch run the checks only.

The deploy job reads the existing repository secrets below for the aikit account (`6aba7bfe73cb96bea80233da0160bee3`). Do not commit the values. If either secret is missing, the job fails. It does not skip.

| Secret | Role |
| --- | --- |
| `CLOUDFLARE_API_TOKEN_6ABA` | Authenticates Wrangler for the aikit account. |
| `CLOUDFLARE_ACCOUNT_ID_6ABA` | Must equal `account_id` in `wrangler.jsonc`. The job fails when they differ. |

Create the token for the aikit account only. This Wrangler config needs these permissions:

- **Account → Workers Scripts → Edit** — deploy the Worker, cron triggers, the Durable Object migration, and the Workers AI, KV, and queue-producer bindings.
- **Account → D1 → Edit** — apply migrations to the remote `off_radar_db` database.
- **Account → Queues → Edit** — confirm the configured queues exist and create or update their consumers, including the dead-letter queue `off-radar-jobs-dlq`.

Workers AI, KV, and Durable Objects are attached as bindings on the script upload, so they do not add token permissions. The queues named in `wrangler.jsonc` must already exist in aikit, including `off-radar-jobs-dlq`. The app Worker has no custom domain. `jobs.ai-kit.net` stays on the edge proxy, so this deploy does not need Zone → Workers Routes.

Before migrations, the job runs `wrangler whoami` and `wrangler d1 list`, and fails unless `off_radar_db` is visible. Before the first deploy from `main`, confirm the remote database's `d1_migrations` history matches `migrations/` through `0016`. Schema that was loaded with `wrangler d1 execute` is not recorded there, and the first apply will fail closed instead of deploying. CI then applies `0017` and `0018`. `wrangler deploy` keeps Worker secrets and replaces plain-text vars with the `vars` in `wrangler.jsonc`. It publishes the Worker on `workers.dev` and does not attach `jobs.ai-kit.net`.

---

## 🤖 Contributing & Agent Guidelines

Autonomous coding agents and human contributors are welcome! Start with [CONTRIBUTING.md](CONTRIBUTING.md) for setup, tests, and the pull-request flow, see the [Public Roadmap, Open-vs-Hosted Boundaries & 16-Source Attribution](docs/roadmap/README.md), and please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

### Golden Rule for Agents: Check for Duplicates First
Before creating any GitHub issue, bug report, or feature request, you **must** query GitHub to verify whether an equivalent issue already exists:

```bash
# Search for related existing issues
gh issue list --search "<keyword>" --state all --limit 20

# Check open pull requests
gh pr list --search "<keyword>" --state all --limit 20
```

Read [AGENTS.md](AGENTS.md) for full instructions, templates, and safety doctrines.

---

## More from AI Kit

- [Game & Product Design Skills](https://aikitllc.github.io/game-product-design-skills/): an open skill pack that gives coding agents (Claude Code, Cursor, Codex) game tactics, player psychology, economy, polish, map and 3D design knowledge. Install with `npx skills add AIKitLLC/game-product-design-skills`.

## 📄 License

This project is open-source under the terms of the [MIT License](LICENSE).
Copyright (c) 2026 AIKit LLC & Tuan Nguyen.
