import { applyDirectnessPoints, isListingTarget } from "./apply-directness.js";
import { payTransparency } from "./pay-transparency.js";
import { postingQualityPoints } from "./posting-quality.js";
import type { JobScore, ScoreCap, ScoreGrade, ShadowListing } from "./types.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const BAD_LINK = new Set(["unverifiable", "generic_redirect", "error_redirect", "network_error"]);

export interface JobScoreContext {
  now: number;
  repeatCopyIds: ReadonlySet<string>;
  ageUnknownIds: ReadonlySet<string>;
}

export function gradeForScore(score: number | null): ScoreGrade {
  if (score == null) return "N/A";
  if (score >= 85) return "A";
  if (score >= 70) return "B";
  if (score >= 55) return "C";
  if (score >= 40) return "D";
  return "E";
}

/** One job. `now` is the pull instant. No clock read happens inside. */
export function scoreJob(row: ShadowListing, context: JobScoreContext): JobScore {
  const link = linkPoints(row, context.now);
  const freshness = freshnessPoints(row, context);
  const pay = payTransparency(row.salaryMin, row.salaryMax);
  const apply = applyDirectnessPoints(row.applyType, row.applyTarget);
  const posting = postingQualityPoints(row);
  const copy = context.repeatCopyIds.has(row.id);
  const uniqueness = copy ? 0 : 8;
  const components = {
    link: link.points,
    freshness,
    pay: pay.points,
    apply,
    posting: posting.points,
    uniqueness,
  };
  const raw = components.link + components.freshness + components.pay + components.apply + components.posting + components.uniqueness;
  const flags: string[] = [];
  if (!link.evaluable) flags.push("not enough data: apply path cannot be verified");
  if (context.ageUnknownIds.has(row.id)) flags.push("age unknown");
  if (copy) flags.push("repeat copy");
  if (!posting.realPosting) flags.push("not a real posting");
  if (pay.unitUnverified) flags.push("salary unit unverified");
  if (isListingTarget(row.applyType, row.applyTarget)) flags.push("apply url not job-specific");

  const caps = capsFor(row, context, posting.realPosting, copy);
  const appliedCap = caps.length === 0 ? null : caps.reduce((lowest, cap) => (cap.ceiling < lowest.ceiling ? cap : lowest));
  const score = link.evaluable ? (appliedCap ? Math.min(raw, appliedCap.ceiling) : raw) : null;
  return {
    score,
    grade: gradeForScore(score),
    components,
    raw,
    caps,
    appliedCap,
    flags,
    evaluable: link.evaluable,
  };
}

function linkPoints(row: ShadowListing, now: number): { points: number; evaluable: boolean } {
  const status = (row.linkStatus ?? "").trim();
  if (!status || status === "email_only") return { points: 0, evaluable: false };
  if (status === "dead" || BAD_LINK.has(status)) return { points: 0, evaluable: true };
  if (status !== "ok" || row.lastVerifiedAt == null) return { points: 0, evaluable: false };
  const days = (now - row.lastVerifiedAt) / DAY_MS;
  const points = days <= 7 ? 30 : days <= 14 ? 22 : 12;
  return { points, evaluable: true };
}

function freshnessPoints(row: ShadowListing, context: JobScoreContext): number {
  const seenDays = (context.now - row.lastSeenAt) / DAY_MS;
  const crawl = seenDays <= 1 ? 12 : seenDays <= 3 ? 9 : seenDays <= 7 ? 5 : seenDays <= 14 ? 1 : 0;
  if (context.ageUnknownIds.has(row.id)) return crawl;
  const ageDays = (context.now - row.firstSeenAt) / DAY_MS;
  const age = ageDays <= 3 ? 13 : ageDays <= 7 ? 11 : ageDays <= 14 ? 8 : ageDays <= 30 ? 4 : 0;
  return crawl + age;
}

function capsFor(row: ShadowListing, context: JobScoreContext, realPosting: boolean, copy: boolean): ScoreCap[] {
  const caps: ScoreCap[] = [];
  const status = (row.linkStatus ?? "").trim();
  const seenDays = (context.now - row.lastSeenAt) / DAY_MS;
  const ageDays = (context.now - row.firstSeenAt) / DAY_MS;
  const ageKnown = !context.ageUnknownIds.has(row.id);
  if (status === "dead") caps.push({ id: "dead", ceiling: 10 });
  if (BAD_LINK.has(status)) caps.push({ id: "link_not_verifiable", ceiling: 40 });
  if (status === "ok" && row.lastVerifiedAt != null && (context.now - row.lastVerifiedAt) / DAY_MS > 30) {
    caps.push({ id: "verified_over_30d", ceiling: 60 });
  }
  if (seenDays > 14) caps.push({ id: "unseen_over_14d", ceiling: 25 });
  if (seenDays > 7) caps.push({ id: "unseen_over_7d", ceiling: 50 });
  if (ageKnown && ageDays > 60) caps.push({ id: "age_over_60d", ceiling: 55 });
  if (ageKnown && ageDays > 30) caps.push({ id: "age_over_30d", ceiling: 70 });
  if (!realPosting) caps.push({ id: "not_a_posting", ceiling: 30 });
  if (copy) caps.push({ id: "repeat_copy", ceiling: 60 });
  return caps;
}
