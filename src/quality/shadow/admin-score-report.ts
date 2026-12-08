/**
 * Admin read of the latest shadow-score snapshot.
 * Callers must already have passed admin auth. This module does not check it.
 */

import type { ID1Database } from "../../db/types.js";
import type { ScoreComponentPoints, ScoreGrade } from "./types.js";

interface JobSnapshotRow {
  job_id: string;
  snapshot_date: string;
  score: number | null;
  grade: string | null;
  components_json: string | null;
  caps_json: string | null;
  flags_json: string | null;
  methodology_version: string;
}

interface CompanySnapshotRow {
  company_id: string;
  snapshot_date: string;
  score: number | null;
  grade: string | null;
  components_json: string | null;
  methodology_version: string;
}

export interface ShadowScoreSummary {
  methodologyVersion: string | null;
  snapshotDate: string | null;
  jobs: number;
  scored: number;
  notEnoughData: number;
  grades: Record<ScoreGrade, number>;
  mean: number | null;
  median: number | null;
  componentAverages: ScoreComponentPoints | null;
  companies: { scored: number; notEnoughData: number };
}

export interface ShadowJobDetail {
  jobId: string;
  snapshotDate: string;
  score: number | null;
  grade: string | null;
  components: unknown;
  caps: unknown;
  flags: unknown;
  methodologyVersion: string;
}

const EMPTY_GRADES: Record<ScoreGrade, number> = { A: 0, B: 0, C: 0, D: 0, E: 0, "N/A": 0 };

export async function readShadowScoreSummary(db: ID1Database, jobId?: string | undefined): Promise<ShadowScoreSummary & { job?: ShadowJobDetail }> {
  const jobs = await db
    .prepare(
      `SELECT job_id, snapshot_date, score, grade, components_json, caps_json, flags_json, methodology_version
       FROM job_score_snapshots
       /* shadow_score_jobs */`
    )
    .all<JobSnapshotRow>();
  const companies = await db
    .prepare(
      `SELECT company_id, snapshot_date, score, grade, components_json, methodology_version
       FROM company_score_snapshots
       /* shadow_score_companies */`
    )
    .all<CompanySnapshotRow>();
  const jobRows = jobs.results ?? [];
  const companyRows = companies.results ?? [];
  const snapshotDate = latestDate(jobRows.map((row) => row.snapshot_date));
  const dayJobs = snapshotDate ? jobRows.filter((row) => row.snapshot_date === snapshotDate) : [];
  const dayCompanies = snapshotDate ? companyRows.filter((row) => row.snapshot_date === snapshotDate) : [];
  const grades = { ...EMPTY_GRADES };
  const scoredValues: number[] = [];
  const componentSums: ScoreComponentPoints = { link: 0, freshness: 0, pay: 0, apply: 0, posting: 0, uniqueness: 0 };
  let componentRows = 0;
  for (const row of dayJobs) {
    const grade = (row.grade ?? "N/A") as ScoreGrade;
    if (grade in grades) grades[grade] = (grades[grade] ?? 0) + 1;
    else grades["N/A"] = (grades["N/A"] ?? 0) + 1;
    if (row.score != null && Number.isFinite(Number(row.score))) scoredValues.push(Number(row.score));
    const components = parseComponents(row.components_json);
    if (components && row.score != null) {
      componentSums.link += components.link;
      componentSums.freshness += components.freshness;
      componentSums.pay += components.pay;
      componentSums.apply += components.apply;
      componentSums.posting += components.posting;
      componentSums.uniqueness += components.uniqueness;
      componentRows += 1;
    }
  }
  scoredValues.sort((a, b) => a - b);
  const detailRow = jobId ? latestForJob(jobRows, jobId) : undefined;
  return {
    methodologyVersion: dayJobs[0]?.methodology_version ?? null,
    snapshotDate,
    jobs: dayJobs.length,
    scored: scoredValues.length,
    notEnoughData: dayJobs.length - scoredValues.length,
    grades,
    mean: scoredValues.length === 0 ? null : round1(scoredValues.reduce((sum, value) => sum + value, 0) / scoredValues.length),
    median: scoredValues.length === 0 ? null : scoredValues[Math.floor(scoredValues.length / 2)]!,
    componentAverages: componentRows === 0 ? null : {
      link: round1(componentSums.link / componentRows),
      freshness: round1(componentSums.freshness / componentRows),
      pay: round1(componentSums.pay / componentRows),
      apply: round1(componentSums.apply / componentRows),
      posting: round1(componentSums.posting / componentRows),
      uniqueness: round1(componentSums.uniqueness / componentRows),
    },
    companies: {
      scored: dayCompanies.filter((row) => row.score != null).length,
      notEnoughData: dayCompanies.filter((row) => row.score == null).length,
    },
    ...(detailRow ? { job: toDetail(detailRow) } : {}),
  };
}

function latestDate(dates: string[]): string | null {
  if (dates.length === 0) return null;
  return dates.reduce((latest, date) => (date > latest ? date : latest));
}

function latestForJob(rows: JobSnapshotRow[], jobId: string): JobSnapshotRow | undefined {
  const matches = rows.filter((row) => row.job_id === jobId);
  if (matches.length === 0) return undefined;
  return matches.reduce((latest, row) => (row.snapshot_date > latest.snapshot_date ? row : latest));
}

function toDetail(row: JobSnapshotRow): ShadowJobDetail {
  return {
    jobId: row.job_id,
    snapshotDate: row.snapshot_date,
    score: row.score != null ? Number(row.score) : null,
    grade: row.grade,
    components: parseJson(row.components_json),
    caps: parseJson(row.caps_json),
    flags: parseJson(row.flags_json),
    methodologyVersion: row.methodology_version,
  };
}

function parseComponents(value: string | null): ScoreComponentPoints | null {
  const parsed = parseJson(value);
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.link !== "number") return null;
  return record as unknown as ScoreComponentPoints;
}

function parseJson(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
