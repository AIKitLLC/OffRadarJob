#!/usr/bin/env python3
"""Print one scoreboard row from a local jobs snapshot.

The five metrics are clean, duplicate, non-job, unverified within 14 days,
and dead link. The script prints one CSV row and one regression line.
It does not call a model, does not take credentials, and does not write
to Google Sheets.

CSV columns, in order, with no header:
pull_date, clean_pct, duplicate_pct, non_job_pct, unverified_14d_pct, dead_link_pct

Usage:
  python3 scripts/quality_scoreboard.py \\
    --snapshot tests/fixtures/shadow-score-2026-12-04.json.gz \\
    --now 2026-12-04T06:36:00-06:00
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import re
import sys
import unicodedata
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

DAY_MS = 24 * 60 * 60 * 1000
CHICAGO = ZoneInfo("America/Chicago")
BASELINE_DATE = datetime(2026, 12, 4, tzinfo=CHICAGO)
TARGET_DATE = datetime(2026, 12, 21, tzinfo=CHICAGO)

# Priority scores from the scoreboard. Urgency is priority times the remaining gap.
METRICS = (
    {"id": "clean", "priority": 9.38, "target": 70.0, "baseline": 47.3, "higher_is_better": True, "owner": "#59 #60 #61 #62"},
    {"id": "duplicate", "priority": 4.17, "target": 3.0, "baseline": 17.2, "higher_is_better": False, "owner": "#59"},
    {"id": "non_job", "priority": 5.0, "target": 1.0, "baseline": 6.5, "higher_is_better": False, "owner": "#60"},
    {"id": "unverified_14d", "priority": 4.17, "target": 10.0, "baseline": 27.0, "higher_is_better": False, "owner": "#61"},
    {"id": "dead_link", "priority": 10.0, "target": 1.0, "baseline": 6.8, "higher_is_better": False, "owner": "#61"},
)

PATH_SEGMENTS = {
    "about", "about-us", "article", "articles", "blog", "blog-post", "blog-posts", "blogs",
    "culture", "faq", "faqs", "insights", "learn", "news", "newsroom", "podcast", "podcasts",
    "press", "press-release", "press-releases", "pressroom", "resources", "stories", "story",
}


def load_jobs(path: Path) -> list[dict]:
    raw = path.read_bytes()
    if path.suffix == ".gz" or raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    parsed = json.loads(raw.decode("utf-8"))
    if isinstance(parsed, dict):
        jobs = parsed.get("jobs") or parsed.get("items") or []
    else:
        jobs = parsed
    if not isinstance(jobs, list):
        raise SystemExit("snapshot has no jobs list")
    return jobs


def normalize_text(value: str | None) -> str:
    text = unicodedata.normalize("NFKC", value or "").lower()
    cleaned = "".join(ch if ch.isalnum() or ch.isspace() else " " for ch in text)
    return re.sub(r"\s+", " ", cleaned).strip()


def is_non_job(job: dict) -> bool:
    title = str(job.get("title") or "").strip()
    department = str(job.get("department") or "").strip()
    if title and department and normalize_text(title) == normalize_text(department):
        return True
    if title.endswith("?") or title.endswith("？"):
        return True
    target = str(job.get("applyTarget") or job.get("apply_target") or "")
    path = target
    match = re.search(r"https?://[^/]+([^?#]*)", target, flags=re.I)
    if match:
        path = match.group(1)
    for segment in path.split("/"):
        if segment.strip().lower() in PATH_SEGMENTS:
            return True
    return False


def http_target(job: dict) -> str:
    target = str(job.get("applyTarget") or job.get("apply_target") or "").strip()
    if target.startswith("http://") or target.startswith("https://"):
        return target
    return ""


def repeat_copy_ids(jobs: list[dict]) -> set[str]:
    title_groups: dict[str, list[dict]] = {}
    url_groups: dict[str, list[dict]] = {}
    for job in jobs:
        company = str(job.get("companyId") or job.get("company_id") or "")
        title = str(job.get("title") or "").strip().lower()
        location = str(job.get("location") or "").strip().lower()
        title_groups.setdefault(f"{company}|{title}|{location}", []).append(job)
        url = http_target(job)
        if url:
            url_groups.setdefault(f"{company}|{url}", []).append(job)
    copies: set[str] = set()
    for groups in (title_groups, url_groups):
        for bucket in groups.values():
            if len(bucket) < 2:
                continue
            ordered = sorted(bucket, key=lambda row: (int(row.get("firstSeenAt") or row.get("first_seen_at") or 0), str(row.get("id") or "")))
            for loser in ordered[1:]:
                copies.add(str(loser.get("id") or ""))
    copies.discard("")
    return copies


def millis(job: dict, *names: str) -> int | None:
    for name in names:
        value = job.get(name)
        if isinstance(value, (int, float)) and math.isfinite(value) and value > 0:
            return int(value)
    return None


def link_status(job: dict) -> str:
    return str(job.get("linkStatus") or job.get("link_status") or "").strip()


def apply_type(job: dict) -> str:
    return str(job.get("applyType") or job.get("apply_type") or "").strip().lower()


def percent(count: int, total: int) -> float:
    if total <= 0:
        return 0.0
    return math.floor((count * 1000 / total) + 0.5) / 10


def measure(jobs: list[dict], now_ms: int) -> dict[str, float]:
    copies = repeat_copy_ids(jobs)
    listed = len(jobs)
    clean = 0
    non_job = 0
    dead = 0
    checkable = 0
    unverified = 0
    for job in jobs:
        status = link_status(job)
        verified = millis(job, "lastVerifiedAt", "last_verified_at")
        fresh = status == "ok" and verified is not None and (now_ms - verified) / DAY_MS <= 14
        copy = str(job.get("id") or "") in copies
        rejected = is_non_job(job)
        if rejected:
            non_job += 1
        if status == "dead":
            dead += 1
        if fresh and not copy and not rejected:
            clean += 1
        if apply_type(job) != "email":
            checkable += 1
            if verified is None or (now_ms - verified) / DAY_MS > 14:
                unverified += 1
    return {
        "clean": percent(clean, listed),
        "duplicate": percent(len(copies), listed),
        "non_job": percent(non_job, listed),
        "unverified_14d": percent(unverified, checkable),
        "dead_link": percent(dead, listed),
    }


def gap(metric: dict, value: float) -> float:
    if metric["higher_is_better"]:
        return max(0.0, metric["target"] - value)
    return max(0.0, value - metric["target"])


def met(metric: dict, value: float) -> bool:
    if metric["higher_is_better"]:
        return value >= metric["target"]
    return value < metric["target"]


def straight_line(metric: dict, pull_date: datetime) -> float:
    span = (TARGET_DATE.date() - BASELINE_DATE.date()).days
    elapsed = (pull_date.date() - BASELINE_DATE.date()).days
    if span <= 0:
        return metric["target"]
    fraction = min(1.0, max(0.0, elapsed / span))
    return metric["baseline"] + (metric["target"] - metric["baseline"]) * fraction


def status_for(metric: dict, value: float, pull_date: datetime, previous: float | None) -> str:
    if met(metric, value):
        return "met"
    if previous is not None:
        wrong_way = value < previous - 0.05 if metric["higher_is_better"] else value > previous + 0.05
        if wrong_way:
            return "regressed"
    expected = straight_line(metric, pull_date)
    if pull_date.date() <= BASELINE_DATE.date():
        return "on_track"
    behind = value < expected - 0.15 if metric["higher_is_better"] else value > expected + 0.15
    return "behind" if behind else "on_track"


def next_fix(values: dict[str, float], pull_date: datetime, previous: dict[str, float] | None) -> str:
    ranked = []
    worst_regression = None
    for metric in METRICS:
        value = values[metric["id"]]
        urgency = metric["priority"] * gap(metric, value)
        state = status_for(metric, value, pull_date, None if previous is None else previous.get(metric["id"]))
        ranked.append((urgency, metric, state, value))
        if state == "regressed" and previous is not None:
            move = abs(value - previous[metric["id"]])
            if worst_regression is None or move > worst_regression[0]:
                worst_regression = (move, metric["id"], previous[metric["id"]], value)
    open_metrics = [item for item in ranked if item[2] != "met"]
    winner = max(open_metrics or ranked, key=lambda item: item[0])
    if worst_regression is None:
        regression = "regression: none"
    else:
        _, name, before, after = worst_regression
        regression = f"regression: {name} {before:.1f} to {after:.1f}"
    return f"{regression}. next_fix: {winner[1]['owner']} {winner[1]['id']}"


def missing_days(pull_date: datetime, previous_date: datetime | None) -> str:
    if previous_date is None:
        return ""
    gap_days = (pull_date.date() - previous_date.date()).days
    if gap_days > 1:
        return "missing day. "
    return ""


def csv_row(pull_date: datetime, values: dict[str, float]) -> str:
    cells = [
        pull_date.date().isoformat(),
        f"{values['clean']:.1f}",
        f"{values['duplicate']:.1f}",
        f"{values['non_job']:.1f}",
        f"{values['unverified_14d']:.1f}",
        f"{values['dead_link']:.1f}",
    ]
    return ",".join(cells)


def parse_now(value: str) -> datetime:
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=CHICAGO)
    return parsed.astimezone(CHICAGO)


def parse_previous_row(path: Path) -> dict[str, float]:
    line = path.read_text(encoding="utf-8").splitlines()[0]
    cells = line.split(",")
    if len(cells) != 6:
        raise SystemExit("previous row must be one CSV row with 6 columns")
    return {
        "clean": float(cells[1]),
        "duplicate": float(cells[2]),
        "non_job": float(cells[3]),
        "unverified_14d": float(cells[4]),
        "dead_link": float(cells[5]),
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Print one quality scoreboard row from a local snapshot.")
    parser.add_argument("--snapshot", required=True, type=Path)
    parser.add_argument("--now", required=True, help="Pull instant, for example 2026-12-04T06:36:00-06:00")
    parser.add_argument("--previous", type=Path, help="Prior CSV row. Used only to detect a regression.")
    parser.add_argument("--previous-date", help="Date of the prior row, YYYY-MM-DD. A gap longer than one day is flagged.")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    now = parse_now(args.now)
    jobs = load_jobs(args.snapshot)
    values = measure(jobs, int(now.timestamp() * 1000))
    previous = parse_previous_row(args.previous) if args.previous else None
    previous_date = None
    if args.previous_date:
        previous_date = datetime.fromisoformat(args.previous_date).replace(tzinfo=CHICAGO)
    line = missing_days(now, previous_date) + next_fix(values, now, previous)
    sys.stdout.write(csv_row(now, values) + "\n" + line + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
