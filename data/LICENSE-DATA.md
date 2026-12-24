# Open Data Licensing & Attribution

The published dataset in `data/published/` aggregates **only** open, permissively licensed records plus community contributions dedicated to the public domain.

## Allowed SPDX License Allowlist

The data pipeline (`src/public-data/github-gather.ts` and `src/public-data/builder.ts`) enforces a **fail-closed** allowlist. Any upstream source with `NOASSERTION`, `null`, GPL/AGPL/LGPL, non-commercial, or unclear terms is rejected automatically.

Allowed identifiers:
- `CC0-1.0`
- `MIT`
- `Apache-2.0`
- `ISC`
- `BSD-2-Clause`
- `BSD-3-Clause`
- `Unlicense`
- `CC-BY-4.0`

## Per-Record Attribution

Every line in `data/published/companies.ndjson` and `data/published/jobs.ndjson` carries:
- `sourceId` — ID matching `data/registry/sources.json` (or `community-contributions`)
- `sourceRepo` — upstream `owner/repo` or `AIKitLLC/OffRadarJob`
- `sourceUrl` — direct link to the source listing or upstream file
- `license` — verified SPDX license identifier for that record
- `attribution` — human-readable credit line

When redistributing or building downstream tools on `data/published/`, retain the `attribution` and `license` fields for records licensed under `CC-BY-4.0`, `MIT`, `Apache-2.0`, `ISC`, or BSD licenses.

## Active Verified Sources

See `data/registry/sources.json` for pinned commit SHAs and adapter configs.

| Source ID | Repository | SPDX License | Attribution |
|---|---|---|---|
| `awesome-remote-job` | `lukasz-madon/awesome-remote-job` | `CC0-1.0` | Verbatim CC0-1.0 waiver in upstream README.md & `vendor/jobs-offline-api/LICENSE.txt` |
| `hiring-without-whiteboards` | `poteto/hiring-without-whiteboards` | `MIT` | poteto/hiring-without-whiteboards contributors (MIT) |
| `awesome-italia-remote` | `italiaremote/awesome-italia-remote` | `MIT` | italiaremote/awesome-italia-remote contributors (MIT) |
| `remote-jobs-germany` | `danielbayerlein/remote-jobs-germany` | `MIT` | danielbayerlein/remote-jobs-germany contributors (MIT) |
| `dreamworkhq-open-internships-2027` | `dreamworkhq/Open-Tech-Internships-2027` | `MIT` | dreamworkhq/Open-Tech-Internships-2027 (MIT) |
| `ricsign-new-grad-2027` | `ricsign/Ricsign-New-Grads-Jobs-2027` | `MIT` | ricsign/Ricsign-New-Grads-Jobs-2027 (MIT) |
| `zshah101-internships-2027` | `zshah101/Automated-List-Of-Summer-2027-and-Fall-2026-Tech-Internships` | `MIT` | zshah101/Automated-List-Of-Summer-2027-and-Fall-2026-Tech-Internships (MIT) |
| `backend-br-vagas` | `backend-br/vagas` | `MIT` | backend-br/vagas contributors (MIT) |
| `frontendbr-vagas` | `frontendbr/vagas` | `MIT` | frontendbr/vagas contributors (MIT) |
| `devops-brasil-vagas` | `DevOps-Brasil/Vagas` | `MIT` | DevOps-Brasil/Vagas contributors (MIT) |
| `dotnetdevbr-vagas` | `dotnetdevbr/vagas` | `MIT` | dotnetdevbr/vagas contributors (MIT) |
| `offradarjob-live-api` | `AIKitLLC/OffRadarJob` | `MIT` | OffRadarJob first-party public API (MIT) |

## Community Contributions

All community-submitted JSON files under `data/contributions/jobs/` and `data/contributions/companies/` are dedicated under **`CC0-1.0`** (Public Domain Dedication) so anyone can reuse, remix, and share the open dataset freely.

## Privacy & Copyright Boundaries

- Only factual metadata (company name, job title, location, remote scope, employment type, salary range when disclosed, direct apply URL) and concise plain-text summaries (max 320 chars) are published.
- Full copyrighted job-description HTML is never copied into this repository.
- Personal emails, phone numbers, tracking parameters (`utm_*`, `gclid`, `fbclid`), and credentials/tokens are stripped or rejected during gathering and validation.
- Role-based hiring mailboxes (e.g. `jobs@company.com`, `careers@company.com`) are permitted only when explicitly published on an open issue/listing.

## Takedown / Correction Requests

If you represent an employer and want a listing updated or removed, open a GitHub issue referencing the record `id` and `companyDomain`.
