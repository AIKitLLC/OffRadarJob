# QUALITY-SCRIPT (issue #66)

`scripts/quality_scoreboard.py` reads a local snapshot and prints two lines:

1. One CSV row, no header: `pull_date,clean_pct,duplicate_pct,non_job_pct,unverified_14d_pct,dead_link_pct`
2. A short regression and next-fix line.

It does not call a model. It does not read credentials. It does not write to Google Sheets. A separate routine can append the CSV row. There is no new workflow.

`--now` is required so the same snapshot always prints the same bytes. `--previous` is an earlier CSV row, used only to name a regression. `--previous-date` flags a gap of more than one day (scoreboard rule R4).

On the 2026-12-04 06:36 CT pull the row is:

```
2026-12-04,47.2,17.2,6.0,27.0,6.8
regression: none. next_fix: #59 #60 #61 #62 clean
```

Dead link 6.8, unverified within 14 days 27.0, and duplicate 17.2 match the published one-decimal baseline. Clean is 47.2 against the published 47.3, and non-job is 6.0 against the published 6.5. Those two use the same title, question, path, and company-scoped copy rules as the shadow score. The published 344 non-postings and 910 repeat copies are not reproduced by those rules (319 and 912).

`next_fix` names the owner of the unmet metric with the highest urgency. Urgency is the scoreboard priority times the remaining gap to the 21 December target. On this pull that metric is clean, owned by the P0 bundle #59 #60 #61 #62.
