# NON-JOB-FILTER (issue #60)

Articles, FAQ headings, and page labels are not jobs. A rejected row is stored with `status = 'rejected'` and `rejected_reason`, so it is absent from `/api/jobs` and can be restored.

## Rules

- Title equals department (normalized).
- Title ends with `?`.
- Apply URL path segment is one of: blog, culture, news, article(s), press, stories, insights, podcast(s), resources, learn, faq, about, including the plural and hyphenated forms of those words (`about-us`, `newsroom`, `blog-posts`).
- Company name is a generic page label and there is no domain to repair from.

A tagline company name (more than three words, a `|`, or a generic label) is replaced with the domain stem (`doist.com` + "About Us" → "Doist"). The previous name is kept in `companies.previous_name`. Real postings under that company stay listed. `quality_allowlist` (`job_id`, `title`, `company_name`) forces a false positive to stay open.

## Migration

`migrations/0020_non_job_filter.sql` needs Tony's MIG-PROD-GO. Rollback: `docs/migrations/0020_non_job_filter_rollback.sql`.

Admin backfill: `POST /api/admin/quality/non-job`.
