# awesome-remote-job seed catalogue (#108)

Pin pack commit f66ca29ab1db83181e6e613975884e54c4cd0759 and upstream
commit d7c1d773841358f72212c4c1a123adff6af56c78. Canonical TSV sha256:
fdf0c6f36ac30ddfd423e575840a177af0115db3defc52b5ffd8ffd8e9f232c5.
Pack: https://github.com/AIKitLLC/jobs-offline-api/tree/f66ca29ab1db83181e6e613975884e54c4cd0759
Data license: CC0-1.0, see LICENSE.txt. Keep source rows verbatim.
321 rows (232 companies, 74 boards, 15 aggregators), 49,712 bytes raw,
15,383 bytes gzip (pack manifest); zero proof diffs. Directory entries
are discovery candidates, not live jobs.

## Rollout and rollback

Migration 0025 is additive. The daily 04:05 UTC cron is inert unless
REMOTE_DIRECTORY_ENABLED is exactly "true" (false by default). No remote
snapshot fetch, new binding, or deployment credentials. Enable only through
reviewed configuration and the repository's CI workflow.
The first enabled run stages original rows atomically: 220 pending company
seeds, 10 identity-review, 78 board-review, 13 quarantined. Shared ATS and
boards are never automatically dispatched. Employer-host-only HTTPS policy
applies to every directory pipeline fetch and redirect, with at most one
redirect, two career candidates, and existing response-size limits.
A company or career page already owned by another company is not overwritten.
The reserved source cannot be selected by admin single/batch tasks or the
synchronous pipeline; every directory queue message validates its complete schema
and current pinned claim. Hunt/extract enforce persisted employer and career-page
ownership before outbound fetch.
Directory-only profiles are excluded from generic bulk/weekly/cohort selection;
independently discovered employers and existing jobs remain intact.

Extraction fails closed before writes for pages with over 20 recognized jobs.
Directory queue handling processes at most 10 messages per invocation, 500
D1 statement attempts (including batch entries), 40 external fetches (10 × 2
career targets × 2 HTTP hops), and does not invoke immediate AI matching.
The existing scheduled matcher still considers published jobs. This is an
incremental source budget, not a bound on mixed legacy work in the same invocation.
Activation requires Workers Paid (D1 per-invocation query limit 1000 vs 50 Free);
verify the account plan and aggregate invocation limits before enabling.
Retries or a large existing dedup cohort can reach the D1 cap; queue retries
remain bounded by the existing binding configuration. A page rejected for size
requires review before activation. No production CPU/heap/usage data is claimed.

At most 10 new discovery claims per UTC day, atomically across isolates.
The seven-day cooldown and lease are based on dispatch attempts, not verified
jobs; ambiguous queue failures consume budget. Queue retries and normal
downstream pipeline behavior are additional. At 220 eligible seeds the first
pass takes at least 22 days. Staging never publishes jobs or closes existing
listings. The existing extractor and job/match policies remain responsible
for publication; cross-host ATS identity resolution and board adapters are
follow-up work. Fields for successful checks in seed state remain reserved
for a future verified-outcome integration, not populated by the importer.

Monitor [RemoteDirectory] claimed/sent/failed and normal queue/DLQ metrics.
Rollback by disabling the flag via CI; queued directory messages are acked
without new work. Already-running messages may finish; previously published jobs remain visible.
Directory-only companies stay outside generic bulk/weekly/cohort dispatch. Keep additive tables for audit,
do not delete discovered jobs. No live D1/crawl validation is claimed here.

## Reproducible update and tests

For a new snapshot, replace vendor TSV/manifest/license only after upstream
proof and license review, regenerate the Worker projection, update version and
hash pins in the runner and standalone tests, and review classification deltas.
No mutable main branch or runtime network dependency.

    node scripts/generate-remote-directory.mjs
    node --experimental-sqlite --test scripts/test-remote-directory.mjs
    npm run typecheck
    npm test

Node version matches CI (22.23.3); standalone tests use local SQLite with a D1
batch adapter, not deployed D1. The Worker data projection duplicates a small
vendored file to preserve exact bytes without changing the bundler configuration.
