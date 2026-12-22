# ADR 0004: `rul-sqlite` v0.3.0 WASM Columnar Analytics & MCP `2026-07-28` Stateless Dual-Era

## Status
Accepted (2026-12-21)

## Context
OffRadarJob previously computed real-time JD reranking breakdowns and market summaries via ad-hoc JavaScript loops on every request, exposed only legacy MCP `2024-11-05` handshakes without stateless discovery or batching/projection controls, and had no automated bounded retention pruning for D1 (`crawl_logs`, `auth_sessions`, terminal `crawl_tasks`) or Durable Object rate-limiter SQLite tables.

## Decision

### 1. Vendored `rul-sqlite` v0.3.0 WASM (`--target web` + `initSync`)
We vendor the exact release artifacts from `AIKitLLC/rul-sqlite` tag `v0.3.0` (`e9f8ac9`, `docs/wasm/`, 369,672 bytes raw WASM) under `src/vendor/rul-sqlite-wasm/` with SHA-256 provenance documented in `PROVENANCE.md`.

- **Why `--target web` + `initSync({ module })`:** Avoids the Wrangler `workerd` runtime failure (`__wbindgen_start is not a function`) seen with `--target bundler`.
- **Same binary in tests:** `vitest.config.ts` loads `.wasm` imports as real `WebAssembly.Module` instances via Node `readFileSync` — zero mocks.
- **Graceful degradation:** `ensureRulSqliteReady()` captures initialization errors cleanly and `RulJobAnalyticsCache` falls back to `computeMarketAnalyticsReference()` if WASM is ever unavailable.

### 2. Columnar SoA Layout & Frame Shapes (`src/analytics/rul-job-analytics.ts`)
Primary table `jobs` stores 15 equal-length `Float64Array` columns (PK-indexed on column `0` `jobOrdinal`), paired with two secondary PK-indexed tables:
- `jobs_score` (`[compositeScore, salaryMidUsd]`) for `O(log N)` score-tier `range_count_sum`.
- `jobs_salary` (`[salaryMidUsd, compositeScore]`, disclosed-USD rows only) for `O(log N)` salary-band and custom `[salaryMin, salaryMax)` `range_count_sum`.

All 5 `rul-sqlite` v0.3.0 frame shapes are used directly:
1. `count_sum` — total open job count and composite score sum.
2. `filter_count_sum` — high-conviction (`>= 80`), remote, senior+, salary-disclosed, freshness (`<= 24h`, `<= 168h`), and optional `min_score`.
3. `range_count_sum` — salary bands (`<$100k`, `$100k–$150k`, `$150k–$200k`, `$200k+`), custom `[salaryMin, salaryMax)`, and score tiers (`80–100`, `60–79`, `<60`).
4. `point` — `O(log N)` metric lookup by ordinal or job ID.
5. `group_by` — single-pass breakdowns across `region`, `techCategory`, `seniority`, and `targetGroup`.

### 3. Isolate-Level Snapshot Cache & Invalidation
`RulJobAnalyticsCache` caches the warm `RulJobAnalyticsSnapshot` per isolate using a deterministic fingerprint over `(length, minLastSeen, maxLastSeen, firstId, lastId, mixedScores)` with a 60s TTL, releasing WASM memory via `dispose()` (`engine.free()`) on replacement or explicit `invalidate()`. Warm queries reuse compiled `rul` plans (`planBuilds` delta = 0).

Cache invalidation runs on:
- `PATCH /api/admin/jobs/:id/status`
- `DELETE /api/admin/jobs/:id`
- `POST /api/admin/rerank`
- End of daily cron sweep

### 4. MCP `2026-07-28` Stateless Dual-Era (`src/mcp/`)
- `supportedVersions`: `["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]` (default `2026-07-28`).
- Unknown declared versions return JSON-RPC `-32022` (`UnsupportedProtocolVersionError`).
- `GET /.well-known/mcp/server-card.json` publishes the public stateless server card (`stateless: true`, `sessionManagement: "none"`).
- `server/discover` supports stateless single-call discovery with `ttlMs`, `cacheScope: "public"`, `resultType: "complete"`, and tool `annotations`.
- `ping` is removed in `2026-07-28` (`-32601`) and preserved only for legacy versions.
- New tools: `query_market_analytics` (`rul-sqlite` WASM) and `batch_execute` (1..16 calls, per-item error isolation, nested rejection, fail-closed `read_only: true` enforcement).
- `src/mcp/payload-projection.ts` enforces **redaction strictly before dot-path projection**, rejects `__proto__` / `constructor` / `prototype` and redacted secret keys (`-32602`), and supports `compact: true`.

### 5. Storage Longevity & Housekeeping
- `migrations/0025_analytics_and_housekeeping_indexes.sql` adds `idx_jobs_open_analytics` and `idx_crawl_tasks_status_completed` (non-destructive, additive).
- `runDatabaseHousekeeping()` performs bounded `LIMIT ?` pruning of aged `crawl_logs`, `auth_sessions`, and **terminal-only** `crawl_tasks` (`completed`, `failed` — never `pending`, `queued`, or `running`).
- `AdminAuthLimiterCore` and `MatchScanLimiterCore` run bounded `pruneExpired()` every 32 writes.

## Verification
Measured benchmark (5,000 open job rows, Node v24.19.0, Apple Silicon, warm cached snapshot):
- `rul-sqlite-wasm` v0.3.0: **0.91 ms** (build: `10.71 ms`, `planBuilds`: `13`, warm `planBuilds` delta: `0`)
- Pure TypeScript reference: **7.49 ms**
- Speedup: **8.2x faster** with exact numerical parity across all summaries, breakdowns, salary bands, score bands, and custom range/filter queries.

Verified via:
- `tests/rul-job-analytics.test.ts` (bit-exact parity vs JS reference, PK `point`, `range_count_sum`, warm plan-cache reuse, 5,000-row benchmark, HTTP route checks).
- `tests/mcp-2026-07-28.test.ts` (server card, `server/discover`, version negotiation, `-32022`, era-gated `ping`, `batch_execute` + `read_only` enforcement, post-redaction projection, `-32700` parse errors).
- `tests/housekeeping.test.ts` (`InMemoryD1Database` + real `node:sqlite` with full migrations `0001..0025`, DO `pruneExpired`).
- `npm run typecheck`, `npm test`, and `npx wrangler deploy --dry-run --outdir /tmp/offradar-dry-run`.
