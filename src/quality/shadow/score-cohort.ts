import { ageUnknownIds } from "./age-unknown.js";
import { scoreCompany, type CompanyScoreInput } from "./company-score.js";
import { scoreJob, type JobScoreContext } from "./job-score.js";
import { repeatCopyIds } from "./repeat-copies.js";
import type { CompanyScore, JobScore, ShadowListing } from "./types.js";

export interface CohortJobScore {
  listing: ShadowListing;
  score: JobScore;
}

export interface CohortCompanyScore {
  companyId: string;
  score: CompanyScore;
}

export interface CohortScore {
  jobs: CohortJobScore[];
  companies: CohortCompanyScore[];
  repeatCopies: number;
  ageUnknown: number;
}

/** Score every open listing against one pull instant. Deterministic. No I/O. */
export function scoreCohort(rows: readonly ShadowListing[], now: number): CohortScore {
  const copies = repeatCopyIds(rows);
  const unknown = ageUnknownIds(rows, now);
  const context: JobScoreContext = { now, repeatCopyIds: copies, ageUnknownIds: unknown };
  const jobs = rows.map((listing) => ({ listing, score: scoreJob(listing, context) }));
  const byCompany = new Map<string, CompanyScoreInput[]>();
  for (const job of jobs) {
    const bucket = byCompany.get(job.listing.companyId) ?? [];
    bucket.push(job);
    byCompany.set(job.listing.companyId, bucket);
  }
  const companies = [...byCompany.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([companyId, group]) => ({ companyId, score: scoreCompany(group, now) }));
  return { jobs, companies, repeatCopies: copies.size, ageUnknown: unknown.size };
}
