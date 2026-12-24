# Contributing to OffRadarJob

Thank you for contributing. Human contributors and autonomous coding agents are welcome. This guide covers setup, tests, and the pull-request flow. Agent-specific rules (duplicate checks, issue templates, safety doctrines) live in [AGENTS.md](AGENTS.md) and are not copied here.

Please also read the [Code of Conduct](CODE_OF_CONDUCT.md).

## Finding work

Browse issues labeled [`good first issue`](https://github.com/AIKitLLC/OffRadarJob/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) or [`help wanted`](https://github.com/AIKitLLC/OffRadarJob/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22). Search existing issues and pull requests before opening a new one (see [AGENTS.md](AGENTS.md)).

Questions and roadmap ideas can go in [GitHub Discussions](https://github.com/AIKitLLC/OffRadarJob/discussions).

## Setup

Prerequisites: **Node.js >= 20** (see `engines` in `package.json`) and npm.

```bash
git clone https://github.com/AIKitLLC/OffRadarJob.git
cd OffRadarJob
npm install
npm run typecheck
npm test
```

`npm test` runs Vitest and enables Node's `--experimental-sqlite` flag, matching the `test` script in `package.json`.

Optional local development (does not publish anything):

```bash
npm run cf-db:init    # local D1 schema only (`wrangler d1 execute DB --local`)
npm run dev           # `wrangler dev`, typically http://localhost:8787
```

### P0 deployment policy

Never run `wrangler deploy` or `wrangler d1 migrations apply --remote` from your machine. Production deploys and remote D1 migrations run only in GitHub Actions after a merge to `main`. See the same policy in the README.

## Data and secrets

Do not put secrets, API tokens, session cookies, or real candidate, employer, or customer data in issues, tests, fixtures, or commits. Sample data in this repository is synthetic.

## Contributing open job, company, and source data

OffRadarJob publishes a community-maintained, permissive-licensed open dataset under `data/published/` (`companies.ndjson`, `jobs.ndjson`, and `manifest.json`). You can contribute in two ways — no Cloudflare account or local deployment required:

### Option A: GitHub Issue Forms (no git required)

1. Open an issue using one of the structured forms:
   - [Submit a Job](https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-job.yml) (`submission:job`) — direct employer career pages only.
   - [Submit a Company](https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-company.yml) (`submission:company`) — official homepage and careers page.
   - [Suggest a GitHub Source](https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-github-source.yml) (`submission:source`) — permissive SPDX-licensed upstream datasets only.
2. Tick the required `CC0-1.0` public-domain waiver (or license verification checkbox for sources).
3. Our `Contributor Submission` workflow automatically validates your issue, comments actionable feedback if anything needs fixing, and opens a pull request under `data/contributions/` for valid job/company entries. Source proposals are emitted as `enabled: false` JSON for maintainer review.

### Option B: Pull request with JSON

1. Add a JSON file under `data/contributions/jobs/<slug>.json` or `data/contributions/companies/<slug>.json` matching the schemas in `data/schemas/`.
2. Alternatively, scaffold a template with `npm run contribute:scaffold`.
3. Run checks locally before opening your PR:
   ```bash
   npm run typecheck
   npm run contribute:validate
   ```
4. Never add aggregators, tracking parameters (`utm_*`, `gclid`, `fbclid`), copied copyrighted job descriptions (keep summaries concise, <= 320 chars), or personal emails/phone numbers.
5. Upstream source proposals in `data/registry/sources.json` must use a verified permissive SPDX license: `CC0-1.0`, `MIT`, `Apache-2.0`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`, `Unlicense`, or `CC-BY-4.0`.

See [docs/adr/0005-public-github-job-data-and-contributions.md](docs/adr/0005-public-github-job-data-and-contributions.md) and `data/LICENSE-DATA.md` for full licensing, attribution, and deduplication policies.

## Branch and pull-request flow

1. Branch from `main` (or fork, then branch). Use a short, descriptive branch name.
2. Keep the change scoped to the issue you are closing.
3. Title the pull request `feat(scope): …`, `fix(scope): …`, or `test(scope): …`, matching the issue convention in [AGENTS.md](AGENTS.md).
4. Fill in the pull-request template. Mention `Closes #<number>` so the issue closes on merge.
5. Confirm `npm run typecheck` and `npm test` pass locally. Pull-request CI runs `npm ci`, `npm run typecheck`, and `npm test`. First-time contributors may see workflow runs waiting for a maintainer to approve them; that is expected.
6. Do not change GitHub Actions workflows unless the issue explicitly asks for it.

Maintainers review and merge. Agents do not merge.

## Pull-request review doctrine

Reviewers score substantive pull requests against the public ArcadeAttest review loop described in [AGENTS.md](AGENTS.md#review-doctrine). Verdicts are `pass`, `warn`, or `block`, and claims should map to evidence in the diff. You do not need to copy or edit any doctrine text in a typical contribution.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
