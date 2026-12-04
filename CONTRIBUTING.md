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

## Branch and pull-request flow

1. Branch from `main` (or fork, then branch). Use a short, descriptive branch name.
2. Keep the change scoped to the issue you are closing.
3. Title the pull request `feat(scope): …`, `fix(scope): …`, or `test(scope): …`, matching the issue convention in [AGENTS.md](AGENTS.md).
4. Fill in the pull-request template. Mention `Closes #<number>` so the issue closes on merge.
5. Confirm `npm run typecheck` and `npm test` pass locally. Pull-request CI runs `npm ci`, `npm run typecheck`, and `npm test`. First-time contributors may see workflow runs waiting for a maintainer to approve them; that is expected.
6. Do not change GitHub Actions workflows unless the issue explicitly asks for it.

Maintainers review and merge. Agents do not merge.

## Pull-request review and the red-team doctrine

Reviewers score substantive pull requests against the red-team doctrine in [`third_party/redteam-doctrine/`](third_party/redteam-doctrine/) when that directory is present on the branch under review. The doctrine is being added in a separate open pull request ([#85](https://github.com/AIKitLLC/OffRadarJob/pull/85)) and may not be on `main` yet. Verdicts are `pass`, `warn`, or `block`, and claims should map to evidence in the diff. You do not need to vendor or edit those files in a typical contribution.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
