import type { CompanyScore, JobScore, ScoreCap, ShadowListing } from "./types.js";
import { gradeForScore } from "./job-score.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CompanyScoreInput {
  listing: ShadowListing;
  score: JobScore;
}

/**
 * Company Hiring Score v0.1, phase 1 velocity.
 * A company with fewer than 3 verifiable open roles has no number.
 */
export function scoreCompany(jobs: readonly CompanyScoreInput[], now: number): CompanyScore {
  const scoreable = jobs.filter((job) => job.score.evaluable);
  if (scoreable.length < 3) {
    return {
      score: null,
      grade: "N/A",
      components: null,
      caps: [],
      flags: ["not enough data: fewer than 3 verifiable open roles"],
      scoreableJobs: scoreable.length,
    };
  }

  const depth = depthPoints(jobs.filter((job) => verifiedOpen(job.listing, now)).length);
  const checked = scoreable.length;
  const ok = jobs.filter((job) => job.listing.linkStatus === "ok").length;
  const linkIntegrity = round1(20 * (ok / checked));
  const seenWithin7 = jobs.filter((job) => (now - job.listing.lastSeenAt) / DAY_MS <= 7).length;
  const freshness = round1(15 * (seenWithin7 / jobs.length));
  const velocity = velocityPoints(jobs, now);
  const paid = jobs.filter((job) => job.score.components.pay >= 8 && hasBothBounds(job.listing)).length;
  const pay = round1(15 * (paid / jobs.length));
  const direct = jobs.filter((job) => job.score.components.apply >= 10).length;
  const apply = round1(10 * (direct / jobs.length));
  const flawed = jobs.filter((job) => job.score.flags.includes("repeat copy") || job.score.flags.includes("not a real posting")).length;
  const integrity = round1(10 * (1 - flawed / jobs.length));
  const components = { depth, linkIntegrity, freshness, velocity, pay, apply, integrity };
  const raw = depth + linkIntegrity + freshness + velocity + pay + apply + integrity;
  const caps = companyCaps(jobs, checked);
  const applied = caps.length === 0 ? null : caps.reduce((lowest, cap) => (cap.ceiling < lowest.ceiling ? cap : lowest));
  const score = Math.round(applied ? Math.min(raw, applied.ceiling) : raw);
  return { score, grade: gradeForScore(score), components, caps, flags: [], scoreableJobs: scoreable.length };
}

function verifiedOpen(row: ShadowListing, now: number): boolean {
  return row.linkStatus === "ok" && row.lastVerifiedAt != null && (now - row.lastVerifiedAt) / DAY_MS <= 14;
}

function depthPoints(verifiedOpenRoles: number): number {
  if (verifiedOpenRoles >= 50) return 20;
  if (verifiedOpenRoles >= 20) return 16;
  if (verifiedOpenRoles >= 10) return 12;
  if (verifiedOpenRoles >= 5) return 8;
  if (verifiedOpenRoles >= 3) return 4;
  return 0;
}

/** Phase 1: known-age jobs first seen in 14 days, full marks at 20% of roles or 3 jobs. */
function velocityPoints(jobs: readonly CompanyScoreInput[], now: number): number {
  const recent = jobs.filter((job) => {
    if (job.score.flags.includes("age unknown")) return false;
    return (now - job.listing.firstSeenAt) / DAY_MS <= 14;
  }).length;
  const target = Math.max(3, 0.2 * jobs.length);
  return round1(10 * Math.min(1, recent / target));
}

function hasBothBounds(row: ShadowListing): boolean {
  return typeof row.salaryMin === "number" && row.salaryMin > 0 && typeof row.salaryMax === "number" && row.salaryMax > 0;
}

function companyCaps(jobs: readonly CompanyScoreInput[], checked: number): ScoreCap[] {
  const caps: ScoreCap[] = [];
  const dead = jobs.filter((job) => job.listing.linkStatus === "dead").length;
  if (checked > 0 && dead / checked > 0.25) caps.push({ id: "dead_links", ceiling: 50 });
  const copies = jobs.filter((job) => job.score.flags.includes("repeat copy")).length;
  if (jobs.length > 0 && copies / jobs.length > 0.5) caps.push({ id: "repeat_copies", ceiling: 40 });
  return caps;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
