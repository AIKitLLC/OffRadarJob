# ADR 0005: Public GitHub Job Data, Permissive Licensing & Community Contributions

## Status
Accepted (2026-12-24)

## Context
OffRadarJob aims to make hidden, direct-employer tech jobs and remote-friendly companies freely discoverable both over the web/MCP (`https://jobs.ai-kit.net`, `npm run mcp:offline`) and as a verifiable, versioned open dataset committed inside this repository (`data/published/`).

At the same time, many popular GitHub job repositories lack a license file (`null`), report ambiguous mixed licenses (`NOASSERTION`), use copyleft licenses (`GPL-3.0`, `AGPL-3.0`), funnel clicks through tracking/aggregator proxies (`go.vansh.nyc`, `applyguy.ai`, `dreamworkhq.com`), contain stale 2023–2025 listings, or mix non-job artifacts and personal contact emails into records.

This ADR defines our fail-closed source allowlist, attribution and privacy boundaries, deduplication and expiration policies, GitHub Actions contributor workflows, and contributor credit design.

## Decision

### 1. Strict Permissive SPDX License Allowlist (Fail-Closed)
Every automated upstream source in `data/registry/sources.json` must carry a verified permissive SPDX license from this allowlist:

`CC0-1.0`, `MIT`, `Apache-2.0`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`, `Unlicense`, `CC-BY-4.0`.

- Any source reporting `NOASSERTION`, `null`, copyleft (`GPL-*`, `AGPL-*`, `LGPL-*`), or an unclear license is **rejected automatically** by `src/public-data/github-gather.ts`.
- **Documented waiver exception:** `lukasz-madon/awesome-remote-job` returns `null` from the GitHub License API because it has no root `LICENSE` file, but its `README.md` carries an explicit verbatim `CC0-1.0` public-domain waiver (verified in `vendor/jobs-offline-api/LICENSE.txt` and `manifest.json`).
- **Why permissive-only:** Allows downstream researchers, job seekers, local MCP tools, and open-source forks to redistribute and query `data/published/*.ndjson` with clear attribution and zero copyleft contamination or unclear copyright liability.
- Every automated `pinnedSha` bump must re-verify `repos/{owner}/{repo}/license` before merging.
- **Branch-following exception:** `hiring-without-whiteboards` has no `pinnedSha`, so the daily sync reads the current default branch. `gatherAllSources` re-verifies the license of every unpinned source on each run; if that check fails, the source is skipped and its previously published rows are kept. Upstream edits are reviewed in the daily sync PR.

### 2. Verified Permissive-License Sources (Audited 2026-12-24)
Live audit performed via `gh api`, raw file host inspection, and live `https://jobs.ai-kit.net/api` probes:

| Source ID | Repository / Origin | Pinned SHA | Pushed | Stars | SPDX | Adapter | Kind | Approx. Count | Link Quality & Notes |
|---|---|---|---|---:|---|---|---|---|---|
| `awesome-remote-job` | `lukasz-madon/awesome-remote-job` | `d7c1d773841358f72212c4c1a123adff6af56c78` | 2026-09-21 | 56,604 | `CC0-1.0` *(README waiver)* | `awesome_remote_tsv` | companies | 232 | Direct employer (`vendor/jobs-offline-api/canonical.tsv`; excludes 74 boards + 15 aggregators). |
| `hiring-without-whiteboards` | `poteto/hiring-without-whiteboards` | `main` *(follows branch)* | 2026-12-22 | 54,570 | `MIT` | `markdown_table_or_list` | companies | ~770 | Direct employer & ATS links (`README.md` letter headings; skips intro bullets). |
| `awesome-italia-remote` | `italiaremote/awesome-italia-remote` | `3484750b0a9ce7e559e4adffd35f19a42a2b847d` | 2026-10-12 | 2,672 | `MIT` | `json_listings` | companies | ~324 | Direct employer (`outputs.json`, 143 KB). |
| `dreamworkhq-open-internships-2027` | `dreamworkhq/Open-Tech-Internships-2027` | `ab424f5fc91c7e9ce695a1ae5ec8f64b5951a6d4` | 2026-12-23 | 14 | `MIT` | `json_listings` | jobs | ~1,880 | Direct ATS (Greenhouse, Ashby, Lever, SmartRecruiters, iCIMS, SuccessFactors). |
| `ricsign-new-grad-2027` | `ricsign/Ricsign-New-Grads-Jobs-2027` | `e51373866a16d628b89a813507cbbdb842c7b698` | 2026-11-04 | 5 | `MIT` | `json_listings` | jobs | ~502 | Direct ATS / employer (`data/v1/jobs.json`, 380 KB). |
| `zshah101-internships-2027` | `zshah101/Automated-List-Of-Summer-2027-and-Fall-2026-Tech-Internships` | `89f601c03ddcc2e4d38f2698c8aadce39e06fd17` | 2026-12-24 | 998 | `MIT` | `json_listings` | jobs | ~1,127 | Direct ATS (`docs/api/jobs.json`, 889 KB). |
| `remote-jobs-germany` | `danielbayerlein/remote-jobs-germany` | `be4933da98fd236c194221f6dfc7f9263f8c41c0` | 2026-03-05 | 482 | `MIT` | `markdown_table_or_list` | companies | — | Direct employer markdown table (`README.md`). |
| `backend-br-vagas` | `backend-br/vagas` | `090d6099be21d873b08c299b332837b8c054a386` | 2026-11-30 | 8,121 | `MIT` | `github_issues_board` | jobs | ~34 | Open issues (`per_page=30`; skips PRs, redacts personal emails). |
| `frontendbr-vagas` | `frontendbr/vagas` | `a91ff66cac18a03f72cc2f1001b00fea49e881ec` | 2026-10-09 | 15,518 | `MIT` | `github_issues_board` | jobs | ~10 | Open issues (`per_page=30`; filters recruiter/platform domains). |
| `devops-brasil-vagas` | `DevOps-Brasil/Vagas` | `26a20098dac3ba9eece0e6bc1c29f944444f8ff1` | 2026-03-30 | 178 | `MIT` | `github_issues_board` | jobs | ~7 | Open issues (`per_page=20`). |
| `dotnetdevbr-vagas` | `dotnetdevbr/vagas` | `a5899377c3934df1abf7ab9290cdb11f057d83ce` | 2026-08-31 | 511 | `MIT` | `github_issues_board` | jobs | ~3 | Open issues (`per_page=10`). |
| `offradarjob-live-api` | `AIKitLLC/OffRadarJob` (`https://jobs.ai-kit.net/api`) | `main` | live | — | `MIT` | `offradar_public_api` | both | ~4,705 | First-party public API; requires `nonJobReason()`, HTML stripping, and `contactEmail` stripping. |

Optional lower-priority permissive candidates remain `enabled: false` until reviewed: `rebase-network/who-is-hiring` (`CC0-1.0`, SHA `a1e93689c54127655160cc3829930a73f23cf683`; avoid multi-MB raw JSON dumps), `remotejobsbr/design-ux-vagas` (`MIT`, SHA `2ddaac21c6e060c7fb2eeac27637901e55c8057a`), `nodejsdevbr/vagas` (`MIT`, SHA `787ee1e2e0efd71e57744dd13a29e4949110a7f9`), and `emredurukn/awesome-job-boards` (`CC0-1.0`, meta-list of boards).

### 3. Rejected / Excluded Sources Matrix

| Repository / Source | API `spdx_id` | Pushed | Stars | Exclusion Reason |
|---|---|---|---:|---|
| `remoteintech/remote-jobs` | `NOASSERTION` | 2026-12-23 | 41,456 | Mixed root `LICENSE` (ISC + MIT + SIL OFL 1.1 fonts) fails automated strict SPDX gate unless legal carve-out confirms `src/companies/*.md` is ISC-only. |
| `SimplifyJobs/Summer2027-Internships` | `null` | 2026-12-24 | 48,728 | No license file (`null`). |
| `SimplifyJobs/New-Grad-Positions` | `null` | 2026-12-24 | 18,496 | No license file (`null`). |
| `yanirs/established-remote` | `null` | 2026-10-22 | 9,028 | No license file (`null`). |
| `remote-es/remotes` | `null` | 2026-11-15 | 2,859 | No license file (`null`). |
| `react-brasil/vagas` | `null` | 2024-01-09 | 3,131 | No license file (`null`) and stale (2024). |
| `thatmlopsguy/remote-pt` | `null` | 2026-12-02 | 16 | No license file (`null`). |
| `timqian/open-source-jobs` | `null` | 2026-12-05 | 3,119 | No license file (`null`). |
| `speedyapply/2027-SWE-College-Jobs` | `null` | 2026-12-23 | 9,749 | No license file (`null`). |
| `remote-jp/remote-in-japan` | `null` | 2026-12-03 | 2,177 | No license file (`null`). |
| `zapplyjobs/New-Grad-Jobs-2027` (+ siblings) | `NOASSERTION` | 2026-12-24 | 1,598 | Ambiguous license (`NOASSERTION`). |
| `pogopaule/awesome-sustainability-jobs` | `NOASSERTION` | 2026-12-22 | 516 | Ambiguous license (`NOASSERTION`). |
| `rishilahoti/ashby-job-scraper` | `NOASSERTION` | 2026-12-24 | 78 | Ambiguous license (`NOASSERTION`) + aggregator dump scale. |
| `SuryaHarikrishnan/2027-internship-tracker` | `NOASSERTION` | 2026-12-24 | 103 | Ambiguous license (`NOASSERTION`). |
| `raghavendra81422-boop/remote-jobs-open-to-india` | `NOASSERTION` | 2026-12-24 | 0 | Ambiguous license (`NOASSERTION`). |
| `SouJunior/vagas-webapp` & `SouJunior/vagas-api` | `GPL-3.0` | 2026-03-02 | 257 | Copyleft (`GPL-3.0`) rejected. |
| `hasgeek/hasjob` | `AGPL-3.0` | 2026-12-21 | 246 | Copyleft (`AGPL-3.0`) rejected. |
| `vanshb03/Summer2027-Internships` | `MIT` | 2026-12-24 | 9,252 | Proxy/tracking shortlinks (`2,990/2,990` rows use `go.vansh.nyc/*`). |
| `vanshb03/New-Grad-2027` | `MIT` | 2026-12-24 | 2,725 | Proxy/tracking shortlinks (`935/935` rows use `go.vansh.nyc/*`). |
| `ApplyGuy/2027-Internships` | `CC-BY-4.0` | 2026-12-24 | 50 | Aggregator proxy (`304/307` rows point to `applyguy.ai`). |
| `ApplyGuy/2027-New-Grad-Jobs` | `CC-BY-4.0` | 2026-12-24 | 37 | Aggregator proxy (`189/196` rows point to `applyguy.ai`). |
| `dreamworkhq/Remote-Tech-Jobs` | `MIT` | 2026-12-23 | 9 | Aggregator proxy (`600/600` rows point to `www.dreamworkhq.com`). |
| `dreamworkhq/Tech-Internships-2027` | `MIT` | 2026-12-23 | 167 | Aggregator proxy (`100%` rows point to `www.dreamworkhq.com`; use `Open-Tech-Internships-2027` instead). |
| `vuejs-br/vagas`, `phpdevbr/vagas`, `qa-brasil/vagas`, `androiddevbr/vagas`, `developersRJ/vagas` | `MIT` | 2023–2026 | 76–968 | Stale repositories or stale open issues (latest issues 2023–2025). |
| `golangbr/vagas` / `golang-br/vagas` / `go-br/vagas` | `404` | — | — | Repository not found. |
| `jaegeral/companies-hiring-security-remote` | `MIT` | 2025-05-26 | 458 | Job-board/aggregator links (`remoteok.io`, `himalayas.app`, `ninjajobs.org`). |
| `hiring-lab/remote-tracker` | `CC-BY-4.0` | 2026-12-16 | 3 | Macro CSV stats only, not company/job listings. |
| `speedyapply/JobSpy`, `career-ops`, `Jobs_Applier_AI_Agent` | `MIT` | 2026-12 | — | Scraper/automation tooling with LinkedIn/Indeed/Glassdoor ToS risk, not open data. |

### 4. Attribution, Copyright, PII & SSRF Boundaries
- **Row-level attribution:** Every NDJSON record preserves `sourceId`, `sourceRepo`, `sourceUrl`, `license`, and `attribution`, plus `data/LICENSE-DATA.md` for full upstream notices and waivers.
- **No full copyrighted descriptions:** Never copy full HTML/markdown job descriptions from external sources. Store only original or stripped factual `summary` strings (<= 320 chars).
- **Zero PII & secret leaks:**
  - Strip `contactEmail` and internal fields completely from `data/published/companies.ndjson` and `GET /api/public-data/companies.ndjson`.
  - For job email apply targets, allow only role-based addresses via `isRoleBasedEmail()`; otherwise redact to `"email-only"`.
  - Reject personal phone numbers and secret prefixes (`ghp_`, `orp_`, `AKIA`, etc.).
- **SSRF & aggregator policy:** Every URL passes `validateApplyUrl()` (`src/services/apply-url-guard.ts` — blocks localhost, private IPs, IP literals, `.nip.io`/`.sslip.io`, LinkedIn, `/cdn-cgi/l/email-protection`, generic `/careers` paths without job-ID query) and `isIgnoredSourceDomain()` (`src/utils/source-policy.ts` — blocks `indeed.com`, `linkedin.com`, `remoteok.com`, `weworkremotely.com`, `github.com`, etc.). Tracking parameters (`utm_*`, `gclid`, `fbclid`, `ref`, `gh_src`) are stripped while job-ID query parameters (`gh_jid`, `jobid`, `jid`, `id`, `pid`, `posting`) are preserved.
- **Non-job hygiene:** Apply `nonJobReason()` (`src/quality/non-job-rules.ts`) when ingesting live API/feed records so news headlines or UI tab artifacts never enter the published dataset.

### 5. Staleness, Expiration, Deduplication & Size Budget
- **Job expiration (TTL):** Prune jobs with `postedAt` older than **90 days** (or **60 days** for GitHub Issue boards). When `postedAt` is absent, fall back to `verifiedAt` / `issue.created_at` with a 90-day cutoff.
- **GitHub Issue boards:** Query only `state=open`, ignore pull requests, and bound `per_page <= 30` to respect rate limits.
- **Repository size cap:** Keep `data/published/` under **4 MiB total** (raised from 3 MB on 2027-01-01 to fit the full `hiring-without-whiteboards` list) so git clones and CI remain fast.
- **Deduplication keys & precedence:**
  - **Companies:** `normalizeDomain(websiteUrl)` (stripping `www.`, with employers on shared ATS hosts such as `jobs.lever.co` keyed by host + board slug). Precedence: `offradarjob-live-api` & community `CC0-1.0` contributions > `awesome-remote-job` > `hiring-without-whiteboards` > regional directories.
  - **Jobs:** Canonicalized `applyTarget` (lowercase host + path, tracking params removed, trailing slash trimmed, job-ID params preserved). Secondary key: `(normalizeDomain(companyDomain), normalizeTitle(title), normalizeLocation(location))`.
- **Integrity manifest:** `data/published/manifest.json` (`schemaVersion: 1`, `format: "offradar-open-data/v1"`) records SHA-256 checksums, byte sizes, record counts, and breakdowns by source, license, remote scope, and employment type.

### 6. Contributor Flows & Hardened GitHub Workflows
Community participation uses three minimal-privilege GitHub Actions workflows — **all actions pinned to full 40-char commit SHAs**, top-level `permissions: {}`, zero direct shell interpolation of untrusted issue metadata (always passed through `env:`), and strict adherence to our P0 deployment policy (no `wrangler deploy` or remote D1 migrations):

1. **Issue Forms (`.github/ISSUE_TEMPLATE/`):**
   - `submit-job.yml` (`submission`, `submission:job`) — CC0-1.0 waiver, direct apply URL, canonical remote/employment/seniority/tech dropdowns.
   - `submit-company.yml` (`submission`, `submission:company`) — CC0-1.0 waiver, official homepage & careers URL.
   - `submit-github-source.yml` (`submission`, `submission:source`) — SPDX allowlist dropdown, adapter selection, license verification checkbox.
2. **Automated Issue Validation (`.github/workflows/contributor-submission.yml`):**
   - Triggers on `issues: [opened, edited, labeled]` when labeled `submission`.
   - Passes `ISSUE_TITLE`, `ISSUE_BODY`, `ISSUE_LABELS`, `ISSUE_AUTHOR`, and `ISSUE_NUMBER` exclusively via `env:` to `npm run contribute:validate -- --parse-issue --write-submission --result-file ...`.
   - Opens a scoped PR (`add-paths: data/contributions`) for valid job/company submissions, posts a maintainer-review JSON block (`enabled: false`) for valid source proposals, or comments actionable validation errors so contributors can edit and re-trigger validation.
3. **PR Validation (`.github/workflows/validate-contributions.yml`):**
   - Triggers on pull requests touching `data/contributions/**`, `data/registry/**`, `data/published/**`, or `data/schemas/**` (and `workflow_dispatch`).
   - Runs `npm ci`, `npm run typecheck`, and `npm run contribute:validate` with read-only permissions.
4. **Scheduled Open-Data Sync (`.github/workflows/public-data-sync.yml`):**
   - Runs daily (`cron: "17 6 * * *"`) and via `workflow_dispatch` with a `concurrency` guard.
   - Executes `npm run public-data:gather`, `npm run public-data:build`, and `npm run contribute:validate`.
   - Opens a PR (`add-paths: data/published`, branch `data/public-sync`) **only when `data/published/` changed** — never pushes directly to `main`.

### 7. Contributor Credit & Incentive Design
To reward genuine, high-signal contributions without monetizing spam or candidate data:
- **Public attribution:** Validated submissions record the contributor's GitHub handle in the `contributor` field of `data/published/*.ndjson` (optional; never personal email/PII) and link the merged PR to the originating issue (`Closes #<number>`).
- **GitHub contributor graph:** Every merged Issue Form PR or JSON PR credits the contributor in repository history and `data/contributions/`.
- **Quality-first recognition:** We prioritize direct employer links, early-stage/micro-company discovery, and verified permissive source nominations rather than raw submission volume. No paid placement, pay-to-rank boosts, or tracking/referral links are accepted.

## Consequences
- **Positive:** Legal clarity (strict permissive SPDX allowlist), deterministic reproducible open datasets under 4 MiB, zero-login offline MCP enrichment (`npm run mcp:offline`), and low-friction Issue Form contributions protected by automated CI checks.
- **Trade-offs:** High-star repositories lacking a license (`SimplifyJobs/*`, `yanirs/established-remote`) or reporting `NOASSERTION` (`remoteintech/remote-jobs`) are excluded from automated ingestion until upstream clarifies SPDX licensing. Daily sync runs open PRs for review rather than auto-merging to `main`, trading slight latency for auditability.

## References
- [ADR 0004: `rul-sqlite` v0.3.0 WASM Columnar Analytics & MCP `2026-07-28`](0004-rul-sqlite-wasm-analytics.md)
- [CONTRIBUTING.md](../../CONTRIBUTING.md)
- `data/LICENSE-DATA.md`, `data/registry/sources.json`, `data/schemas/*.json`
