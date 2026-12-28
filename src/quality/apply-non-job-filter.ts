/**
 * Backfill: mark non-jobs as status = 'rejected' and repair tagline company names.
 * Rows are kept. An allow-list entry forces the row to stay open.
 */

import type { ID1Database } from "../db/types.js";
import { preferredCompanyName } from "./company-display-name.js";
import { isQualityAllowlisted, nonJobReason, type AllowlistEntry, type NonJobReason } from "./non-job-rules.js";

export interface NonJobFilterReport {
  scanned: number;
  rejected: number;
  keptByAllowlist: number;
  byReason: Record<NonJobReason, number>;
  companyNamesRevised: number;
}

interface JobRow {
  id: string;
  title: string;
  department: string | null;
  apply_target: string;
  status: string;
  company_id: string;
  company_name: string | null;
  company_domain: string | null;
}

interface CompanyRow {
  id: string;
  name: string;
  domain: string;
  website_url: string | null;
}

const EMPTY_REASONS: Record<NonJobReason, number> = {
  title_equals_department: 0,
  question_title: 0,
  non_job_path: 0,
  non_job_title: 0,
  generic_company_name: 0,
};

export async function loadQualityAllowlist(db: ID1Database): Promise<AllowlistEntry[]> {
  const result = await db
    .prepare(`SELECT kind, value FROM quality_allowlist /* quality_allowlist_load */`)
    .all<{ kind: string; value: string }>();
  return (result.results ?? [])
    .filter((row) => row.kind === "job_id" || row.kind === "title" || row.kind === "company_name")
    .map((row) => ({ kind: row.kind as AllowlistEntry["kind"], value: String(row.value) }));
}

export async function applyNonJobFilter(db: ID1Database): Promise<NonJobFilterReport> {
  const allowlist = await loadQualityAllowlist(db);
  const jobs = await db
    .prepare(
      `SELECT j.id, j.title, j.department, j.apply_target, j.status, j.company_id,
              c.name AS company_name, c.domain AS company_domain
       FROM jobs j
       LEFT JOIN companies c ON c.id = j.company_id
       WHERE j.status = 'open' OR j.status = 'rejected'
       /* non_job_load */`
    )
    .all<JobRow>();
  const companies = await db
    .prepare(`SELECT id, name, domain, website_url FROM companies /* company_name_load */`)
    .all<CompanyRow>();

  const report: NonJobFilterReport = {
    scanned: 0,
    rejected: 0,
    keptByAllowlist: 0,
    byReason: { ...EMPTY_REASONS },
    companyNamesRevised: 0,
  };

  for (const company of companies.results ?? []) {
    const decision = preferredCompanyName(String(company.name ?? ""), company.domain || company.website_url);
    if (!decision.revised || decision.name === company.name) continue;
    if (isQualityAllowlisted({ companyName: company.name }, allowlist)) continue;
    await db
      .prepare(
        `UPDATE companies
         SET previous_name = COALESCE(previous_name, name), name = ?, updated_at = ?
         WHERE id = ?
         /* company_display_name */`
      )
      .bind(decision.name, Date.now(), company.id)
      .run();
    report.companyNamesRevised += 1;
  }

  for (const job of jobs.results ?? []) {
    if (job.status !== "open" && job.status !== "rejected") continue;
    report.scanned += 1;
    const reason = nonJobReason({
      title: String(job.title ?? ""),
      department: job.department,
      applyTarget: job.apply_target,
      companyName: job.company_name,
      companyDomain: job.company_domain,
    });
    const allowed = isQualityAllowlisted({ id: job.id, title: job.title, companyName: job.company_name ?? undefined }, allowlist);
    if (reason && allowed) report.keptByAllowlist += 1;
    if (reason && !allowed) {
      report.rejected += 1;
      report.byReason[reason] += 1;
      await db
        .prepare(
          `UPDATE jobs SET status = 'rejected', rejected_reason = ? WHERE id = ? AND status != 'closed' /* non_job_reject */`
        )
        .bind(reason, job.id)
        .run();
    } else if (job.status === "rejected") {
      await db
        .prepare(
          `UPDATE jobs SET status = 'open', rejected_reason = NULL WHERE id = ? AND status = 'rejected' /* non_job_restore */`
        )
        .bind(job.id)
        .run();
    }
  }
  return report;
}
