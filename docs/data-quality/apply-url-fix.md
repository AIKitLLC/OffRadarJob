# APPLY-URL-FIX (issue #62)

An apply target is stored only when a seeker can use it without us publishing a personal mailbox or a Cloudflare obfuscation URL.

- A Cloudflare `/cdn-cgi/l/email-protection` value is decoded only when the address is a shared role mailbox (`jobs@`, `careers@`, and the same words with a suffix). Anything else, including an undecodable payload, is stored as `email-only` with `link_status = email_only`. The address is not kept.
- `mailto:` and plain email targets follow the same rule.
- Greenhouse `#<id>` is rewritten to `/jobs/<id>`. Other ATS boards without a job id, career landings, and list segments (`industries`, `open-roles`, `job-collections`, and the rest in `apply-target-class.ts`) are `apply_target_quality = listing`. `/api/jobs` does not list `listing` rows. A shared listing stays `listing`.
- A job-specific URL shared by different titles is `suspect` and stays on the list. The URL is not rewritten, because this pass does not fetch the posting.
- `/api/jobs` reads through `publicApplyTarget`, which will not emit a `cdn-cgi` URL or a personal mailbox even if a raw row still has one.
- The SQL trigger stays anchored on `%/cdn-cgi/l/email-protection%`. It is not widened.
- Seed SQL (`harvest-newgrad`, `comprehensive-updater`, `seed-regional-studios`) and the SMB harvester go through the same classifier. They do not add the new column, so they still run before the migration; `POST /api/admin/quality/apply-targets` fills the column.

## Migration

`migrations/0022_apply_target_quality.sql` adds nullable `jobs.apply_target_quality`. It needs Tony's MIG-PROD-GO. Rollback: `docs/migrations/0022_apply_target_quality_rollback.sql`.
