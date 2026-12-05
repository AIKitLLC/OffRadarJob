# SHADOW-SCORE (issue #65)

Job Score v0.1 and Company Hiring Score v0.1 run in the admin snapshot. They are not on `/api/jobs`, not in a badge, and not named on a company page. An anonymous request to `GET /api/admin/quality/scores` is 401. An authenticated admin gets the day's grade counts, the mean, the median, and the average of each component. `?jobId=` adds that job's components, caps, and flags.

`POST /api/admin/quality/snapshots` writes the score into the tables from issue #64. There is no new migration, no new cron, and no model call. A same-day rerun does not rewrite a row. The next UTC day inserts a new row. Old scores stay as they were.

Methodology version is `0.1`.

## What is not an input

These fields are not score inputs: `usRegion`, `isMidwest`, `isTechRole`, `salaryCurrency`, `techCategory`, `seniorityLevel`, `isRemote`, company industry, and company headcount. `department` is not a point category. It is compared with the title only so a title that is just the department name can be flagged as not a posting.

## Measured on the 2026-12-04 06:36 CT pull

The engine matches the dry-run anchors that are exact counts:

| Check | Spec | Engine |
| --- | --- | --- |
| Scored | 4,601 | 4,601 |
| Not enough data | 694 | 694 |
| Mean | 50.1 | 50.1 |
| Median | 55 | 55 |
| Min / max | 10 / 96 | 10 / 96 |
| Grade A | 2 | 2 |
| Score exactly 10 | 359 | 359 |
| Score ≥ 80 | 30 | 30 |
| Score ≥ 90 | 2 | 2 |
| Companies with 3+ verifiable roles | 148 | 148 |

Grade buckets that the dry-run printed and this engine does not reproduce: B 274 (spec 280), C 2,141 (spec 2,204), D 1,097 (spec 1,017), E 1,087 (spec 1,098). The worked examples in the spec do match: Andon Labs 96 and 92, and the cap for each rule is covered by a unit test. The gap is the same definition gap already reported on the duplicate and non-job issues: the published repeat-copy count is 910 and the company-scoped rule finds 912; the published non-posting count is 344 and the title, question, and path rules find 319.

A repeat copy is a later row with the same company, title, and location, or the same company and the same http apply URL. The earliest `firstSeenAt` is the original. The same URL at two companies is not one posting. That is the rule that reproduces the spec funnel step "not a repeat copy: 2,627".

Age is unknown only for a Chicago day with at least 150 jobs first seen, and only when that day is inside the last 60 days. On this pull that is 6 November 2026. Those jobs do not get age points and do not get the 30-day or 60-day age caps.

## Company score

A company with fewer than 3 verifiable open roles is "not enough data". Velocity is phase 1 (share of known-age roles first seen in 14 days, full marks at 20% of roles or 3 jobs). Phase 2, the four-week change in verified-open roles, waits until four weekly snapshot rows exist. This capture does not invent that formula.
