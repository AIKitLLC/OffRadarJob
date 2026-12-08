/**
 * Backfill apply targets already stored.
 * Rewrites Cloudflare and personal addresses, labels listing pages, and marks
 * a URL suspect when different titles share it. Does not fetch any page.
 */

import type { ID1Database } from "../db/types.js";
import { classifyApplyTarget, type ApplyTargetQuality } from "./apply-target-class.js";
import { normalizeApplyUrl, normalizeListingText } from "./normalize-listing-text.js";

export interface ApplyTargetRow {
  id: string;
  title: string;
  apply_type: string;
  apply_target: string;
}

export interface ApplyTargetFixReport {
  scanned: number;
  rewritten: number;
  emailRole: number;
  emailWithheld: number;
  listing: number;
  posting: number;
  suspect: number;
  cdnCgiRemaining: number;
}

export async function stampApplyTargetQuality(
  db: ID1Database,
  id: string,
  quality: ApplyTargetQuality
): Promise<void> {
  await db
    .prepare(
      `UPDATE jobs SET apply_target_quality = ?,
         link_status = CASE WHEN ? = 'email_withheld' THEN 'email_only' ELSE link_status END
       WHERE id = ?
       /* apply_target_quality */`
    )
    .bind(quality, quality, id)
    .run();
}

export function planApplyTargetFixes(rows: readonly ApplyTargetRow[]): Array<ApplyTargetRow & { quality: ApplyTargetQuality }> {
  const classified = rows.map((row) => {
    const next = classifyApplyTarget(row.apply_type, row.apply_target);
    return { ...row, apply_type: next.applyType, apply_target: next.applyTarget, quality: next.quality };
  });
  const titlesByUrl = new Map<string, Set<string>>();
  for (const row of classified) {
    if (row.apply_type === "email") continue;
    const key = normalizeApplyUrl(row.apply_target);
    if (!key) continue;
    const titles = titlesByUrl.get(key) ?? new Set<string>();
    titles.add(normalizeListingText(row.title));
    titlesByUrl.set(key, titles);
  }
  return classified.map((row) => {
    if (row.apply_type === "email" || row.quality === "listing") return row;
    const titles = titlesByUrl.get(normalizeApplyUrl(row.apply_target));
    if (titles && titles.size > 1) return { ...row, quality: "suspect" as const };
    return row;
  });
}

export async function applyApplyTargetFix(db: ID1Database): Promise<ApplyTargetFixReport> {
  const loaded = await db
    .prepare(`SELECT id, title, apply_type, apply_target FROM jobs /* apply_target_load */`)
    .all<ApplyTargetRow>();
  const rows = loaded.results ?? [];
  const planned = planApplyTargetFixes(rows);
  const report: ApplyTargetFixReport = {
    scanned: planned.length,
    rewritten: 0,
    emailRole: 0,
    emailWithheld: 0,
    listing: 0,
    posting: 0,
    suspect: 0,
    cdnCgiRemaining: 0,
  };
  const stmts = planned.map((row) => {
    const original = rows.find((item) => item.id === row.id);
    if (original && (original.apply_type !== row.apply_type || original.apply_target !== row.apply_target)) report.rewritten++;
    if (row.apply_target.toLowerCase().includes("/cdn-cgi/")) report.cdnCgiRemaining++;
    report[qualityCountKey(row.quality)]++;
    return db
      .prepare(
        `UPDATE jobs SET apply_type = ?, apply_target = ?, apply_target_quality = ?,
           link_status = CASE WHEN ? = 'email_withheld' THEN 'email_only' ELSE link_status END
         WHERE id = ?
         /* apply_target_rewrite */`
      )
      .bind(row.apply_type, row.apply_target, row.quality, row.quality, row.id);
  });
  if (stmts.length > 0) {
    if (db.batch) await db.batch(stmts);
    else for (const stmt of stmts) await stmt.run();
  }
  return report;
}

function qualityCountKey(quality: ApplyTargetQuality): "emailRole" | "emailWithheld" | "listing" | "posting" | "suspect" {
  if (quality === "email_role") return "emailRole";
  if (quality === "email_withheld") return "emailWithheld";
  if (quality === "listing") return "listing";
  if (quality === "suspect") return "suspect";
  return "posting";
}
