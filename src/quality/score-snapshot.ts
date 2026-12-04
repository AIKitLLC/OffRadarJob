/**
 * Daily admin snapshots. Score stays null until shadow scoring exists.
 * INSERT OR IGNORE keeps the first row for a day; a rerun does not rewrite it.
 */

import type { ID1Database } from "../db/types.js";

export const SCORE_METHODOLOGY_VERSION = "2026-12-04.0";
export const SCORE_METHODOLOGY_NOTES = "Shadow score is not computed yet. Snapshot rows store null scores and the inputs needed later.";
/** Daily job and company rows older than this are deleted. Weekly rows use WEEKLY_SNAPSHOT_RETENTION_WEEKS. */
export const DAILY_SNAPSHOT_RETENTION_DAYS = 180;
export const WEEKLY_SNAPSHOT_RETENTION_WEEKS = 104;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SnapshotJobRow {
  id: string;
  company_id: string;
  link_status?: string | null;
  first_seen_at?: number | null;
}

export interface ScoreSnapshotReport {
  snapshotDate: string;
  weekStart: string;
  methodologyVersion: string;
  jobs: number;
  companies: number;
  weekly: number;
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
      `SELECT id, company_id, link_status, first_seen_at FROM jobs WHERE status = 'open'
       /* snapshot_job_load */`
    )
    .all<SnapshotJobRow>();
  const jobs = loaded.results ?? [];
  const byCompany = new Map<string, SnapshotJobRow[]>();
  for (const job of jobs) {
    const bucket = byCompany.get(job.company_id) ?? [];
    bucket.push(job);
    byCompany.set(job.company_id, bucket);
  }

  const statements = [
    ...jobs.map((job) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO job_score_snapshots (
             job_id, snapshot_date, score, grade, components_json, caps_json, flags_json, methodology_version, created_at
           ) VALUES (?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?)
           /* job_score_snapshot_insert */`
        )
        .bind(job.id, snapshotDate, SCORE_METHODOLOGY_VERSION, now)
    ),
    ...[...byCompany.keys()].map((companyId) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO company_score_snapshots (
             company_id, snapshot_date, score, grade, components_json, methodology_version, created_at
           ) VALUES (?, ?, NULL, NULL, NULL, ?, ?)
           /* company_score_snapshot_insert */`
        )
        .bind(companyId, snapshotDate, SCORE_METHODOLOGY_VERSION, now)
    ),
    ...[...byCompany.entries()].map(([companyId, rows]) => {
      const verified = rows.filter((row) => row.link_status === "ok").length;
      const fresh = rows.filter((row) => Number(row.first_seen_at ?? 0) >= now - 7 * DAY_MS).length;
      const dead = rows.filter((row) => row.link_status === "dead").length;
      const deadShareBps = rows.length === 0 ? 0 : Math.round((dead * 10000) / rows.length);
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

  return {
    snapshotDate,
    weekStart,
    methodologyVersion: SCORE_METHODOLOGY_VERSION,
    jobs: jobs.length,
    companies: byCompany.size,
    weekly: byCompany.size,
    retainedDailyThrough: dailyThrough,
  };
}
