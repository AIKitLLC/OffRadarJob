# Community Contributions (`data/contributions/`)

Submit open direct-apply jobs or remote-friendly companies as individual JSON files under:
- `data/contributions/jobs/<slug>.json` (schema: `data/schemas/job-submission.schema.json`)
- `data/contributions/companies/<slug>.json` (schema: `data/schemas/company-submission.schema.json`)

## Quick Start

1. Scaffold a template:
   ```bash
   npm run contribute:scaffold -- job
   npm run contribute:scaffold -- company
   ```
2. Fill in verified, factual fields (direct employer apply URL, zero tracking params, summary <= 320 chars, zero personal emails/phones).
3. Validate locally:
   ```bash
   npm run contribute:validate
   ```
4. Open a pull request — or use the GitHub Issue Forms (`submit-job.yml` / `submit-company.yml`) and the bot will open a validated PR automatically.

All community contributions are dedicated under **CC0-1.0**.
