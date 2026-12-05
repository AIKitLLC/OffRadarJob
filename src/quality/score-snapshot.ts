/**
 * Daily admin snapshots of Job Score v0.1 and Company Hiring Score v0.1.
 * INSERT OR IGNORE keeps the first row for a day. A rerun does not rewrite a score.
 * Rows are not returned by the public jobs API.
 */

import type { ID1Database } from "../db/types.js";
import { scoreCohort } from "./shadow/score-cohort.js";
import type { ShadowListing } from "./shadow/types.js";

export const SCORE_METHODOLOGY_VERSION = "0.1";
export const SCORE_METHODOLOGY_NOTES =
  "Job Score and Company Hiring Score v0.1. Stored on admin snapshots only. The public API does not return scores. A same-day rerun does not rewrite a row.";
/** Daily job and company rows older than this are deleted. Weekly rows use WEEKLY_SNAPSHOT_RETENTION_WEEKS. */
export const DAILY_SNAPSHOT_RETENTION_DAYS = 180;
export const WEEKLY_SNAPSHOT_RETENTION_WEEKS = 104;

const DAY_MS = 24 * 60 * 60 * 1000;

interface SnapshotJobRow {
  id: string;
  company_id: string;
  title?: string | null;
  department?: string | null;
  location?: string | null;
  apply_type?: string | null;
  apply_target?: string | null;
  first_seen_at?: number | null;
  last_seen_at?: number | null;
  link_status?: string | null;
  last_verified_at?: number | null;
  salary_min?: number | null;
  salary_max?: number | null;
  description_length?: number | null;
  raw_content?: string | null;
}

export interface ScoreSnapshotReport {
  snapshotDate: string;
  weekStart: string;
  methodologyVersion: string;
  jobs: number;
  companies: number;
  weekly: number;
  scoredJobs: number;
  notEnoughData: number;
  scoredCompanies: number;
  retainedDailyThrough: string;
}

export function utcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Monday of the UTC week that contains `ms`. */
export function utcWeekStart(ms: number): string {
  const date = new Date(ms);
  const day = date.getUTCDay();
  const mondayOffset = day === 0 ? 6 : day - 1;
  return utcDate(ms - mondayOffset * DAY_MS);
}

function addDays(date: string, days: number): string {
  return utcDate(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS);
}

function toListing(row: SnapshotJobRow): ShadowListing {
  const fromColumn = row.description_length != null ? Number(row.description_length) : null;
  const descriptionLength = fromColumn != null && Number.isFinite(fromColumn) ? fromColumn : String(row.raw_content ?? "").length;
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    title: String(row.title ?? ""),
    department: row.department,
    location: row.location,
    applyType: String(row.apply_type ?? "url"),
    applyTarget: String(row.apply_target ?? ""),
    firstSeenAt: Number(row.first_seen_at ?? 0),
    lastSeenAt: Number(row.last_seen_at ?? 0),
    linkStatus: row.link_status,
    lastVerifiedAt: row.last_verified_at != null ? Number(row.last_verified_at) : null,
    salaryMin: row.salary_min != null ? Number(row.salary_min) : null,
    salaryMax: row.salary_max != null ? Number(row.salary_max) : null,
    descriptionLength,
  };
}

export async function captureScoreSnapshots(db: ID1Database, now = Date.now()): Promise<ScoreSnapshotReport> {
  const snapshotDate = utcDate(now);
  const weekStart = utcWeekStart(now);
  await db
    .prepare(
      `INSERT OR IGNORE INTO score_methodology_versions (version, notes, created_at) VALUES (?, ?, ?)
       /* score_methodology_insert */`
    )
    .bind(SCORE_METHODOLOGY_VERSION, SCORE_METHODOLOGY_NOTES, now)
    .run();

  const loaded = await db
    .prepare(
      `SELECT id, company_id, title, department, location, apply_type, apply_target,
              first_seen_at, last_seen_at, link_status, last_verified_at, salary_min, salary_max,
              LENGTH(COALESCE(raw_content, '')) AS description_length
       FROM jobs WHERE status = 'open'
       /* snapshot_job_load */`
    )
    .all<SnapshotJobRow>();
  const rows = loaded.results ?? [];
  const cohort = scoreCohort(rows.map(toListing), now);
  const jobsByCompany = new Map<string, SnapshotJobRow[]>();
  for (const row of rows) {
    const bucket = jobsByCompany.get(String(row.company_id)) ?? [];
    bucket.push(row);
    jobsByCompany.set(String(row.company_id), bucket);
  }

  const statements = [
    ...cohort.jobs.map((job) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO job_score_snapshots (
             job_id, snapshot_date, score, grade, components_json, caps_json, flags_json, methodology_version, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           /* job_score_snapshot_insert */`
        )
        .bind(
          job.listing.id,
          snapshotDate,
          job.score.score,
          job.score.grade,
          JSON.stringify(job.score.components),
          JSON.stringify(job.score.caps),
          JSON.stringify(job.score.flags),
          SCORE_METHODOLOGY_VERSION,
          now
        )
    ),
    ...cohort.companies.map((company) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO company_score_snapshots (
             company_id, snapshot_date, score, grade, components_json, methodology_version, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)
           /* company_score_snapshot_insert */`
        )
        .bind(
          company.companyId,
          snapshotDate,
          company.score.score,
          company.score.grade,
          JSON.stringify({ components: company.score.components, flags: company.score.flags, scoreableJobs: company.score.scoreableJobs }),
          SCORE_METHODOLOGY_VERSION,
          now
        )
    ),
    ...[...jobsByCompany.entries()].map(([companyId, companyRows]) => {
      const verified = companyRows.filter((row) => row.link_status === "ok").length;
      const fresh = companyRows.filter((row) => Number(row.first_seen_at ?? 0) >= now - 7 * DAY_MS).length;
      const dead = companyRows.filter((row) => row.link_status === "dead").length;
      const deadShareBps = companyRows.length === 0 ? 0 : Math.round((dead * 10000) / companyRows.length);
      return db
        .prepare(
          `INSERT OR IGNORE INTO company_weekly_snapshots (
             company_id, week_start, verified_open_roles, new_in_7_days, dead_share_bps, methodology_version, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)
           /* company_weekly_snapshot_insert */`
        )
        .bind(companyId, weekStart, verified, fresh, deadShareBps, SCORE_METHODOLOGY_VERSION, now);
    }),
  ];
  if (statements.length > 0) {
    if (db.batch) await db.batch(statements);
    else for (const statement of statements) await statement.run();
  }

  const dailyThrough = addDays(snapshotDate, -DAILY_SNAPSHOT_RETENTION_DAYS);
  const weeklyThrough = addDays(weekStart, -WEEKLY_SNAPSHOT_RETENTION_WEEKS * 7);
  await db.prepare(`DELETE FROM job_score_snapshots WHERE snapshot_date < ? /* snapshot_retention_job */`).bind(dailyThrough).run();
  await db.prepare(`DELETE FROM company_score_snapshots WHERE snapshot_date < ? /* snapshot_retention_company */`).bind(dailyThrough).run();
  await db.prepare(`DELETE FROM company_weekly_snapshots WHERE week_start < ? /* snapshot_retention_weekly */`).bind(weeklyThrough).run();

  const scoredJobs = cohort.jobs.filter((job) => job.score.evaluable).length;
  const scoredCompanies = cohort.companies.filter((company) => company.score.score != null).length;
  return {
    snapshotDate,
    weekStart,
    methodologyVersion: SCORE_METHODOLOGY_VERSION,
    jobs: rows.length,
    companies: cohort.companies.length,
    weekly: jobsByCompany.size,
    scoredJobs,
    notEnoughData: rows.length - scoredJobs,
    scoredCompanies,
    retainedDailyThrough: dailyThrough,
  };
}
