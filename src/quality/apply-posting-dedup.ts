/**
 * Writes a dedup plan onto jobs. Repeat copies become status = 'duplicate'
 * and point at the canonical id. Nothing is deleted.
 */

import type { ID1Database } from "../db/types.js";
import { measureDedup, planPostingDedup, type DedupListing, type DedupMeasurement, type PostingDedupPlan } from "./posting-dedup-plan.js";

export interface DedupApplyReport extends DedupMeasurement {
  markedDuplicate: number;
  stampedCanonical: number;
  flaggedConflicts: number;
}

interface JobDedupRow {
  id: string;
  company_id: string;
  title: string;
  location: string | null;
  apply_type: string;
  apply_target: string;
  first_seen_at: number;
  status: string;
}

function toListing(row: JobDedupRow): DedupListing {
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    title: String(row.title ?? ""),
    location: row.location,
    applyType: String(row.apply_type ?? "url"),
    applyTarget: String(row.apply_target ?? ""),
    firstSeenAt: Number(row.first_seen_at),
    status: String(row.status ?? "open"),
  };
}

export async function loadDedupListings(db: ID1Database, companyId?: string): Promise<DedupListing[]> {
  const sql = companyId
    ? `SELECT id, company_id, title, location, apply_type, apply_target, first_seen_at, status
       FROM jobs
       WHERE company_id = ? AND (status = 'open' OR status = 'duplicate')
       /* posting_dedup_company */`
    : `SELECT id, company_id, title, location, apply_type, apply_target, first_seen_at, status
       FROM jobs
       WHERE status = 'open' OR status = 'duplicate'
       /* posting_dedup_load */`;
  const stmt = db.prepare(sql);
  const result = await (companyId ? stmt.bind(companyId) : stmt).all<JobDedupRow>();
  return (result.results ?? []).map(toListing);
}

async function runAll(db: ID1Database, statements: Array<{ sql: string; binds: unknown[] }>): Promise<void> {
  for (const statement of statements) {
    await db.prepare(statement.sql).bind(...statement.binds).run();
  }
}

export async function applyPostingDedupPlan(db: ID1Database, plan: PostingDedupPlan): Promise<void> {
  const statements: Array<{ sql: string; binds: unknown[] }> = [];
  for (const canonical of plan.canonicals) {
    statements.push({
      sql: `UPDATE jobs
            SET status = 'open', posting_key = ?, locations_json = ?, canonical_job_id = NULL,
                apply_url_conflict = ?, closed_reason = CASE WHEN status = 'duplicate' THEN NULL ELSE closed_reason END
            WHERE id = ? AND (status = 'open' OR status = 'duplicate')
            /* posting_dedup_canonical */`,
      binds: [canonical.postingKey, JSON.stringify(canonical.locations), canonical.applyUrlConflict ? 1 : 0, canonical.id],
    });
  }
  for (const mark of plan.duplicates) {
    statements.push({
      sql: `UPDATE jobs
            SET status = 'duplicate', canonical_job_id = ?, posting_key = ?, apply_url_conflict = 0
            WHERE id = ? AND status != 'closed'
            /* posting_dedup_mark */`,
      binds: [mark.canonicalId, mark.postingKey, mark.id],
    });
  }
  await runAll(db, statements);
}

/** Mark existing repeat copies. Idempotent: a second pass does not create rows or delete any. */
export async function applyPostingDedup(db: ID1Database): Promise<DedupApplyReport> {
  const listings = await loadDedupListings(db);
  const beforeOpen = listings.map((row) => ({ ...row, status: row.status === "duplicate" ? "open" : row.status }));
  const plan = planPostingDedup(listings.filter((row) => row.status === "open" || row.status === "duplicate").map((row) => ({ ...row, status: "open" })));
  await applyPostingDedupPlan(db, plan);
  const measurement = measureDedup(beforeOpen, plan);
  return {
    ...measurement,
    markedDuplicate: plan.duplicates.length,
    stampedCanonical: plan.canonicals.length,
    flaggedConflicts: plan.conflicts.length,
  };
}

/**
 * Refresh the canonical row when ingest sees a copy. first_seen_at is never written.
 */
export async function refreshCanonicalPosting(
  db: ID1Database,
  canonicalId: string,
  lastSeenAt: number,
  locations: readonly string[],
  postingKey: string,
  applyUrlConflict: boolean
): Promise<void> {
  await db
    .prepare(
      `UPDATE jobs
       SET last_seen_at = CASE WHEN last_seen_at < ? THEN ? ELSE last_seen_at END,
           locations_json = ?,
           posting_key = ?,
           apply_url_conflict = ?
       WHERE id = ?
       /* posting_dedup_touch */`
    )
    .bind(lastSeenAt, lastSeenAt, JSON.stringify(locations), postingKey, applyUrlConflict ? 1 : 0, canonicalId)
    .run();
}
