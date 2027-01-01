# OffRadarJob Public Roadmap, Governance & Attribution

> **Live vs `main` boundary (2026-12-30 UTC)**
> - **Deployed production Worker** (`https://jobs.ai-kit.net`): `6ba6651` (10 free automated channels live; `/api/stats`: `5,474` companies, `4,811` curated jobs, `5,846` open jobs, `createdLast24h: 585`, `midwestPercent: 35%`).
> - **`main` HEAD** (`d62199d`): includes PRs `#152` (cross-repo `github_issues_board` fallback), `#153` (`get_source_provenance` MCP tool & trust summary), and `#154` (per-source empty-gather preservation guard). Production deploy requires explicit owner approval on GitHub Environment `production`.

---

## 1. Public Mind-Map Roadmap

```mermaid
flowchart LR
  Root["OffRadarJob Roadmap"]

  Root --> Playbook["#121 Ecosystem Strategy Playbook"]
  Root --> Lean["#40 Lean Wave Priority"]
  Root --> DocsCore["Core Specs"]

  Lean --> W1["#11 CV Strategy"]
  Lean --> W2["#24 Applications"]
  Lean --> W3["#33 Community & Employer Intake"]

  DocsCore --> PRD["#51 docs/PRD.md (planned)"]
  DocsCore --> Arch["#52 docs/ARCHITECTURE.md (planned)"]
  DocsCore --> ReproSpec["reproducibility/SPEC.md (merged #142)"]
  DocsCore --> Labs["labs/README.md (merged #145)"]

  Playbook --> Corpus["#124 Corpus Quality P1 (geo #137, seniority #139, D1 OR-tree #143; dedup open)"]
  Playbook --> Repro["#125 Reproducible Builds (SPEC + CycloneDX SBOM #142)"]
  Playbook --> MicroLabs["#126 2x2 Micro-Labs (rul-sqlite 9.0x #145)"]
  Playbook --> Growth["#127 Roadmap & Hygiene (this doc)"]
  Playbook --> Trust["#128 Source Trust Feed (16/16 VERIFIED in source-trust-v1.json)"]
  Playbook --> Replay["#129 Live ATS Replay-Verify (CI gate #144)"]
  Playbook --> Graph["#130 Provenance Graph & MCP (CLOSED; shipped via #153)"]
  Playbook --> Watch["#131 Weekly Ops-Watch (planned)"]
  Playbook --> Show["#122 Showcases & SLA Badges (planned)"]
  Playbook --> Lens["#123 CI Lens & 90d Trends (planned)"]
```

| Issue | Status | Notes |
| --- | --- | --- |
| `#40` | OPEN | Lean wave ordering across `#11` (CV strategy), `#24` (applications), `#33` (community & employer intake). |
| `#51` | OPEN | `docs/PRD.md` template normalization. |
| `#52` | OPEN | `docs/ARCHITECTURE.md` (C4-lite, secret locations only). |
| `#122` | OPEN | Living curated lists & freshness SLA badges. |
| `#123` | OPEN | Zero-secret CI Lens summary & 90+ day quality trend store. |
| `#124` | OPEN (partial shipped) | Geo/Midwest raw-HTML & US-only remote (`#137`), seniority/non-job guards (`#139`), D1 balanced OR tree (`#143`). Live `midwestPercent` moved `94% -> 35%`; cross-source duplicate collapse remains open. |
| `#125` | OPEN (offline scope shipped) | `reproducibility/SPEC.md`, `npm run trust:repro`, CycloneDX 1.5 SBOM (`#142`). |
| `#126` | OPEN (core shipped) | Deterministic 2x2 micro-labs (`#145`, `npm run labs:run`). |
| `#127` | OPEN (this PR) | Public mind-map roadmap, `v1.x.y` policy, Open-vs-Hosted boundary, 16-source attribution, read-only repo-metadata proposals. |
| `#128` | OPEN (16/16 snapshot live) | `data/trust/source-trust-v1.json` (`16/16 VERIFIED`, `3` Scorecard-verified; snapshot `2026-12-29T13:34:59.967Z`). |
| `#129` | OPEN (CI gate shipped) | SSRF-safe live ATS `replayVerify` promotion gate (`#144`, `npm run trust:replay-verify`). |
| `#130` | **CLOSED** | Worker-safe provenance graph, public read-only `get_source_provenance` MCP tool, additive `trustSummary` (`#153`). Per-row D1 `sourceId` linkage remains a future enhancement. |
| `#131` | OPEN | Scheduled weekly OSS/ATS/MCP spec watcher workflow. |

---

## 2. Operating Guardrails

- **No Local Deploy (`#9`)**: Contributors and autonomous agents NEVER run live `wrangler deploy` from local machines (only `npx wrangler deploy --dry-run`). Production deploys run exclusively through GitHub Actions CI after explicit owner approval on GitHub Environment `production`.
- **Zero Fabrication**: Missing, stale, `401`, `403`, `404`, `429`, or unreachable upstream evidence MUST be emitted honestly as `WARN`, `FAIL`, `RATE_LIMITED`, `UNATTESTED`, or `UNKNOWN` — never synthesized into `PASS` or `VERIFIED`.
- **Zero PII & Secret Hygiene**: Public datasets, logs, checkpoints, and CI summaries strip personal emails, phone numbers, and secret-like tokens; all commits pass `gitleaks`.
- **No Unapproved External Publishing**: LinkedIn posting, email outreach, ads spend, OAuth/secret changes, and repository metadata mutations require explicit owner approval.

---

## 3. Open-vs-Hosted Boundary

Core code, datasets, schemas, verification tooling, and offline MCP stay 100% open source. Hosted tiers only cover always-on edge operations.

| Capability | Open Source (MIT / CC0-1.0) | Hosted (`jobs.ai-kit.net`) |
| --- | --- | --- |
| Source registry (`data/registry/sources.json`) | 100% open in repo | Reads pinned snapshots |
| Dataset compiler, SPDX gate & empty-source guard (`src/public-data/builder.ts`) | 100% open (`npm run public-data:build`) | Scheduled via `Public Data Sync` PR workflow |
| Published open corpus (`data/published/*.ndjson`, `manifest.json`) | 100% open (SHA-256 checksummed, `< 4 MiB`) | Served read-only via `/api/public-data/*` |
| Reproducibility spec & CycloneDX 1.5 SBOM (`reproducibility/SPEC.md`) | 100% open (`npm run trust:repro`) | Verified in CI |
| Deterministic 2x2 micro-labs (`labs/`) | 100% open (`npm run labs:run`) | Not required at runtime |
| Offline stdio MCP (`rul-sqlite-wasm` v0.3.0) | 100% open (`npm run mcp:offline`) | Hosted stateless MCP at `/mcp` (`27` tools post-`b4ba40a`) |
| Provenance graph & trust summary (`src/public-data/provenance-graph.ts`) | 100% open (zero network calls) | Exposed publicly via `get_source_provenance` |
| Contribution validator & schemas (`data/schemas/`, `npm run contribute:validate`) | 100% open | Enforced on contributor PRs |
| Live crawlers, queues, D1 SQLite, Workers AI, Cron triggers | Source code open in `src/` | Operated by AI Kit LLC on Cloudflare edge |
| Telegram alerts (`@OffRadarJobBot`) & opt-in GA4/GSC analytics | Source code open; analytics opt-in only | Managed secrets & edge runtime |

---

## 4. Semantic Release Tagging Policy (`v1.x.y`)

No git release tags have been cut yet (current `package.json` version: `1.0.0`). Going forward, releases follow SemVer across two artifact streams:

1. **Runtime & Offline MCP (`v1.x.y`)**:
   - **MAJOR (`v2.0.0`)**: Breaking changes to MCP `2026-07-28` tool schemas, CLI flags, or public REST JSON contracts.
   - **MINOR (`v1.x.0`)**: Backwards-compatible new MCP tools (e.g., `get_source_provenance`), new harvester channels, or new optional manifest fields.
   - **PATCH (`v1.x.y`)**: Bug fixes, classifier/dedup precision improvements, empty-source guards, or dependency/WASM patches.
   - Every tag MUST reference the exact `main` commit SHA, CI test counts, and `npm run mcp:offline` smoke verification.
2. **Pinned Dataset Snapshots (`data-v1.x.y-YYYYMMDD`)**:
   - Tagged only from a green `main` commit whose `data/published/manifest.json` passes `npm run contribute:validate` and `npm run trust:repro`.
   - Release notes MUST include exact SHA-256 checksums, byte totals (`<= 3,145,728` bytes), and record counts.
   - Current published snapshot (`2026-12-29T13:50:36.111Z`):
     - `data/published/companies.ndjson`: `1,334` records, `1,009,776` bytes, SHA-256 `aefb3591392520804ca7010ba552cda9f59b6667af9554fd378a7d6ae06d04a2`
     - `data/published/jobs.ndjson`: `1,872` records, `1,891,466` bytes, SHA-256 `d8ed33746b18a4651b416c14141727d7aea5ecfcf3bafeacf457e300cd8cfcfc`
     - Deduplicated: `65` companies / `294` jobs; pruned stale jobs: `199`.

---

## 5. Upstream Attribution Hygiene (`16` Permissive Sources)

Cross-checked against `data/registry/sources.json` (`1 CC0-1.0` + `15 MIT`, all enabled) and `data/trust/source-trust-v1.json` (`generatedAt: 2026-12-29T13:34:59.967Z`, `16/16 VERIFIED`, `3` OpenSSF Scorecard-verified).

| # | Source ID | Upstream Repo | Adapter | License | Attribution Credit | Pinned SHA | Trust | Scorecard |
| ---: | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `awesome-remote-job` | `lukasz-madon/awesome-remote-job` | `awesome_remote_tsv` | `CC0-1.0` | Lukasz Madon (awesome-remote-job, CC0-1.0; pack f66ca29ab1) | `d7c1d77` | `VERIFIED` | `VERIFIED` |
| 2 | `hiring-without-whiteboards` | `poteto/hiring-without-whiteboards` | `markdown_table_or_list` | `MIT` | poteto/hiring-without-whiteboards contributors (MIT) | `cb5d123` | `VERIFIED` | `UNATTESTED` |
| 3 | `awesome-italia-remote` | `italiaremote/awesome-italia-remote` | `json_listings` | `MIT` | italiaremote/awesome-italia-remote contributors (MIT) | `3484750` | `VERIFIED` | `UNATTESTED` |
| 4 | `remote-jobs-germany` | `danielbayerlein/remote-jobs-germany` | `markdown_table_or_list` | `MIT` | danielbayerlein/remote-jobs-germany contributors (MIT) | `be4933d` | `VERIFIED` | `UNATTESTED` |
| 5 | `dreamworkhq-open-internships-2027` | `dreamworkhq/Open-Tech-Internships-2027` | `json_listings` | `MIT` | dreamworkhq/Open-Tech-Internships-2027 (MIT) | `ab424f5` | `VERIFIED` | `UNATTESTED` |
| 6 | `ricsign-new-grad-2027` | `ricsign/Ricsign-New-Grads-Jobs-2027` | `json_listings` | `MIT` | ricsign/Ricsign-New-Grads-Jobs-2027 (MIT) | `e513738` | `VERIFIED` | `UNATTESTED` |
| 7 | `zshah101-internships-2027` | `zshah101/Automated-List-Of-Summer-2027-and-Fall-2026-Tech-Internships` | `json_listings` | `MIT` | zshah101/Automated-List-Of-Summer-2027-and-Fall-2026-Tech-Internships (MIT) | `89f601c` | `VERIFIED` | `UNATTESTED` |
| 8 | `backend-br-vagas` | `backend-br/vagas` | `github_issues_board` | `MIT` | backend-br/vagas contributors (MIT) | `090d609` | `VERIFIED` | `VERIFIED` |
| 9 | `frontendbr-vagas` | `frontendbr/vagas` | `github_issues_board` | `MIT` | frontendbr/vagas contributors (MIT) | `a91ff66` | `VERIFIED` | `VERIFIED` |
| 10 | `devops-brasil-vagas` | `DevOps-Brasil/Vagas` | `github_issues_board` | `MIT` | DevOps-Brasil/Vagas contributors (MIT) | `26a2009` | `VERIFIED` | `UNATTESTED` |
| 11 | `dotnetdevbr-vagas` | `dotnetdevbr/vagas` | `github_issues_board` | `MIT` | dotnetdevbr/vagas contributors (MIT) | `a589937` | `VERIFIED` | `UNATTESTED` |
| 12 | `resumax-new-grad-tech-jobs` | `resumax/new-grad-tech-jobs` | `markdown_table_or_list` | `MIT` | resumax/new-grad-tech-jobs contributors (MIT) | `1402b2c` | `VERIFIED` | `UNATTESTED` |
| 13 | `jobbie-summer-2027-internships` | `jobbie-bot/Summer-2027-Tech-Internships` | `markdown_table_or_list` | `MIT` | jobbie-bot/Summer-2027-Tech-Internships contributors (MIT) | `0ee2bd4` | `VERIFIED` | `UNATTESTED` |
| 14 | `vagas-junior-estagio-companies` | `alinebastos/vagas-junior-estagio` | `markdown_table_or_list` | `MIT` | alinebastos/vagas-junior-estagio contributors (MIT) | `4acf82e` | `VERIFIED` | `UNATTESTED` |
| 15 | `remotejobsbr-design-ux-vagas` | `remotejobsbr/design-ux-vagas` | `github_issues_board` | `MIT` | remotejobsbr/design-ux-vagas contributors (MIT) | `2ddaac2` | `VERIFIED` | `UNATTESTED` |
| 16 | `offradarjob-live-api` | `AIKitLLC/OffRadarJob` | `offradar_public_api` | `MIT` | OffRadarJob first-party public API (MIT) | `n/a` | `VERIFIED` | `UNATTESTED` |

### Credit Format & Takedown / Removal Process

- **Credit format**: Every published NDJSON record carries `sourceId`, `sourceRepo`, `sourceUrl`, `license`, and `attribution` verbatim from `data/registry/sources.json`. Downstream consumers redistributing records MUST preserve these fields.
- **Removal / takedown**:
  1. Maintainers or employers may open a GitHub issue on `AIKitLLC/OffRadarJob` requesting removal or license correction (no personal email publication required).
  2. Disable or remove the entry in `data/registry/sources.json` via PR, then rebuild with `npm run public-data:build -- --allow-empty-source` so previously published rows retire cleanly (intentional retirement bypasses the PR `#154` empty-source preservation guard).
  3. Re-run `npm run contribute:validate` and `npm run trust:repro` before merge; affected source entries marked `LICENSE_CHANGE` or non-permissive are rejected fail-closed.

---

## 6. Repository Metadata Proposals (Read-Only — Owner Approval Required)

Current repository settings (`gh repo view AIKitLLC/OffRadarJob`, not modified by this PR):
- `homepageUrl`: *(empty)*
- Current topics (`15`): `ai-agents`, `cloudflare`, `cloudflare-workers`, `d1`, `good-first-issue`, `hiring`, `job-board`, `job-discovery`, `job-search`, `model-context-protocol`, `open-source`, `remote-jobs`, `startup-jobs`, `typescript`, `web-scraping`.

Proposed updates for owner review:
- Set `homepageUrl` to `https://jobs.ai-kit.net`.
- Consider adding `open-data`, `reproducible-builds`, and `mcp-server` (or swapping redundant `cloudflare` if keeping within topic limits) to improve discoverability among open-data and MCP researchers.
