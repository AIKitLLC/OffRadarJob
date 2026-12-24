import type { Company, EmploymentType, Job, SeniorityLevel, TechCategory, UsRegion } from "../types/domain.js";
import { jobSearchText } from "../matching/job-text.js";
import { detectSponsorshipSignal, type SponsorshipSignal } from "../matching/sponsorship-signal.js";
import { mergeRuleAndJudge } from "../quality/decide-job-quality.js";
import { assessJobQuality } from "../quality/quality-rules.js";
import {
  classifyRemoteWork,
  type CanonicalRemoteScope,
} from "../utils/remote-classifier.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";
import { US_STATES } from "../utils/us-states.js";

export const CURATED_LIST_SLUGS = [
  "midwest-gems",
  "visa-friendly-smbs",
  "new-grad-off-radar",
  "direct-career-pages",
  "worldwide-remote",
  "all-remote",
  "async-contract",
] as const;

export type CuratedListSlug = (typeof CURATED_LIST_SLUGS)[number];

export const INVALID_LINK_STATUSES: ReadonlySet<string> = new Set([
  "invalid",
  "dead",
  "broken",
]);

const TRACKING_QUERY_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "gclid",
  "fbclid",
  "mc_cid",
  "mc_eid",
]);

const DIRECT_ATS_DOMAINS: readonly string[] = [
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "applytojob.com",
  "workable.com",
  "smartrecruiters.com",
  "breezy.hr",
  "rippling.com",
  "myworkdayjobs.com",
  "workdayjobs.com",
  "bamboohr.com",
  "recruitee.com",
  "jazzhr.com",
  "pinpointhq.com",
  "teamtailor.com",
  "dover.com",
  "jobvite.com",
  "icims.com",
  "gem.com",
  "personio.de",
  "personio.com",
  "comeet.com",
];

const BIG_TECH_DOMAINS: ReadonlySet<string> = new Set([
  "alphabet.com",
  "abc.xyz",
  "google.com",
  "youtube.com",
  "meta.com",
  "facebook.com",
  "instagram.com",
  "whatsapp.com",
  "amazon.com",
  "aws.amazon.com",
  "apple.com",
  "microsoft.com",
  "linkedin.com",
  "netflix.com",
  "nvidia.com",
  "oracle.com",
  "salesforce.com",
  "ibm.com",
  "cisco.com",
  "intel.com",
  "adobe.com",
  "uber.com",
  "airbnb.com",
  "bytedance.com",
  "tiktok.com",
  "palantir.com",
  "stripe.com",
  "snowflake.com",
  "databricks.com",
  "sap.com",
  "servicenow.com",
]);

const BIG_TECH_NAME_RE =
  /\b(google|alphabet|meta platforms|facebook|amazon|aws|apple|microsoft|netflix|nvidia|oracle|salesforce|ibm|cisco|intel|adobe|uber|airbnb|bytedance|tiktok|palantir|sap|servicenow)\b/i;

const LARGE_HEADCOUNT_RE = /\b(5,?000\+|10,?000\+|25,?000\+|50,?000\+|100,?000\+)\b/;

const MIDWEST_STATES: readonly { code: string; name: string; cities: string[] }[] = Object.values(US_STATES)
  .filter((state) => state.region === "midwest")
  .map((state) => ({
    code: state.code,
    name: state.name.toLowerCase(),
    cities: state.majorCities.map((city) => city.toLowerCase()),
  }));

const MIDWEST_STATE_CODES = new Set(MIDWEST_STATES.map((state) => state.code));
const HIGH_QUALITY_DIRECT_MIN_SCORE = 70;
const DEFAULT_MAX_ITEMS_PER_LIST = 100;

export interface CuratedListDefinition {
  slug: CuratedListSlug;
  title: string;
  shortTitle: string;
  description: string;
  criteriaSummary: string;
  tags: readonly string[];
}

export const CURATED_LIST_DEFINITIONS: readonly CuratedListDefinition[] = [
  {
    slug: "midwest-gems",
    title: "Midwest Tech Gems",
    shortTitle: "Midwest Gems",
    description:
      "Open roles across the 12 US Midwest priority states (IL, IN, WI, MN, OH, MI, MO, IA, KS, NE, ND, SD) with direct ATS or first-party career links.",
    criteriaSummary: "Midwest state or hub location + direct company career page or recognized ATS link + active valid link.",
    tags: ["midwest", "regional", "direct-hire"],
  },
  {
    slug: "visa-friendly-smbs",
    title: "Visa-Friendly SMBs & Startups",
    shortTitle: "Visa-Friendly SMBs",
    description:
      "Direct-hire roles with explicit positive visa sponsorship signals (H-1B, OPT, STEM OPT, E-3, TN, O-1, or green card) at non-big-tech employers.",
    criteriaSummary: "Positive sponsorship signal + non-big-tech employer outside mainstream aggregators + active valid link.",
    tags: ["visa-sponsorship", "smb", "startup"],
  },
  {
    slug: "new-grad-off-radar",
    title: "New Grad, Junior & Intern Off-Radar Roles",
    shortTitle: "New Grad Off-Radar",
    description:
      "Early-career engineering and product roles (new grad, junior, and intern) sourced directly outside mainstream job aggregators.",
    criteriaSummary: "Seniority level is intern, new_grad, or junior + non-aggregator source + active valid link.",
    tags: ["new-grad", "junior", "intern", "early-career"],
  },
  {
    slug: "direct-career-pages",
    title: "Direct First-Party Career Pages",
    shortTitle: "Direct Career Pages",
    description:
      "High-quality postings hosted directly on the employer's own domain, bypassing third-party job boards and aggregators.",
    criteriaSummary: "First-party employer domain URL + quality score >= 70 + non-aggregator source + active valid link.",
    tags: ["direct-career", "high-quality", "no-aggregator"],
  },
  {
    slug: "worldwide-remote",
    title: "Worldwide Work-From-Anywhere Remote Jobs",
    shortTitle: "Worldwide Remote",
    description:
      "Verified global remote roles open to candidates anywhere with no single-country restriction.",
    criteriaSummary: "Canonical remote scope classified as worldwide + active valid link + non-aggregator source.",
    tags: ["remote", "worldwide", "anywhere"],
  },
  {
    slug: "all-remote",
    title: "All Verified Remote & Async-Friendly Jobs",
    shortTitle: "All Remote",
    description:
      "Every verified remote, hybrid, and async-friendly opening across US, Americas, EMEA, APAC, and worldwide teams.",
    criteriaSummary: "Classified as remote or async-friendly + non-aggregator source + active valid link.",
    tags: ["remote", "hybrid", "async"],
  },
  {
    slug: "async-contract",
    title: "Async-Friendly & Flexible Contract Remote Jobs",
    shortTitle: "Async & Contract",
    description:
      "Async-first, written-culture roles plus contract and part-time remote opportunities for flexible schedules.",
    criteriaSummary: "Async-friendly culture signal OR contract/part-time remote role + active valid link.",
    tags: ["async", "contract", "part-time", "remote"],
  },
] as const;

const DEFINITIONS_BY_SLUG: ReadonlyMap<CuratedListSlug, CuratedListDefinition> = new Map(
  CURATED_LIST_DEFINITIONS.map((def) => [def.slug, def])
);

export function isCuratedListSlug(value: string): value is CuratedListSlug {
  return DEFINITIONS_BY_SLUG.has(value as CuratedListSlug);
}

export function getCuratedListDefinition(slug: string): CuratedListDefinition | null {
  return DEFINITIONS_BY_SLUG.get(slug as CuratedListSlug) ?? null;
}

export interface CuratedListJobItem {
  id: string;
  companyId: string;
  companyName: string | null;
  companyDomain: string | null;
  companyWebsite: string | null;
  title: string;
  location: string | null;
  isRemote: boolean;
  remoteScope: CanonicalRemoteScope;
  isAsyncFriendly: boolean;
  employmentType: EmploymentType;
  seniorityLevel: SeniorityLevel;
  techCategory: TechCategory;
  isTechRole: boolean;
  usRegion: UsRegion | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  skills: string[];
  summary: string | null;
  applyType: "url" | "form" | "email" | "discord" | "x_dm";
  applyTarget: string | null;
  qualityScore: number;
  sponsorshipSignal: SponsorshipSignal;
  isDirectCareerPage: boolean;
  isDirectAts: boolean;
  isMidwestPriority: boolean;
  postedAt: string | null;
  verifiedAt: string;
  reasons: string[];
}

export interface CuratedListResult extends CuratedListDefinition {
  generatedAt: string;
  totalItems: number;
  items: CuratedListJobItem[];
}

export interface CuratedListSummary extends CuratedListDefinition {
  count: number;
  generatedAt: string;
}

export interface BuildCuratedListsInput {
  jobs: readonly Job[];
  companies?: readonly Company[] | undefined;
  nowMs?: number | undefined;
  maxItemsPerList?: number | undefined;
}

interface EnrichedJob {
  job: Job;
  company: Company | null;
  companyName: string | null;
  companyDomain: string | null;
  companyWebsite: string | null;
  safeApplyTarget: string | null;
  applyDomain: string | null;
  remoteScope: CanonicalRemoteScope;
  isRemote: boolean;
  isAsyncFriendly: boolean;
  sponsorshipSignal: SponsorshipSignal;
  qualityScore: number;
  isDirectCareerPage: boolean;
  isDirectAts: boolean;
  isMidwestPriority: boolean;
  isBigTech: boolean;
  hasDisclosedSalary: boolean;
  sortTimestamp: number;
  postedAtIso: string | null;
  verifiedAtIso: string;
  summary: string | null;
  location: string | null;
}

function compareStringsAsc(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function stripTrackingParams(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_QUERY_PARAMS.has(key.toLowerCase()) || key.toLowerCase().startsWith("utm_")) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function redactEmails(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted]")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function toIsoOrNull(epochMs: number | null | undefined): string | null {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs) || epochMs <= 0) return null;
  return new Date(epochMs).toISOString();
}

function isDirectAtsDomain(domain: string | null): boolean {
  if (!domain) return false;
  return DIRECT_ATS_DOMAINS.some((ats) => domain === ats || domain.endsWith(`.${ats}`));
}

function isFirstPartyUrl(applyDomain: string | null, companyDomain: string | null): boolean {
  if (!applyDomain || !companyDomain) return false;
  if (isDirectAtsDomain(applyDomain) || isIgnoredSourceDomain(applyDomain)) return false;
  return applyDomain === companyDomain || applyDomain.endsWith(`.${companyDomain}`);
}

function isMidwestLocation(job: Job, company: Company | null): boolean {
  if (job.isMidwest === true || job.usRegion === "midwest") return true;
  if (company?.isMidwest === true || company?.usRegion === "midwest") return true;

  const text = `${job.location ?? ""} ${company?.locationHint ?? ""}`.trim();
  if (!text) return false;

  const lower = text.toLowerCase();
  const stateCodeMatch = text.match(/,\s*([A-Z]{2})(?:\b|\s|$)/g);
  if (stateCodeMatch) {
    for (const token of stateCodeMatch) {
      const code = token.replace(/,/g, "").trim();
      if (MIDWEST_STATE_CODES.has(code)) return true;
    }
  }

  for (const state of MIDWEST_STATES) {
    const stateNameRe = new RegExp(`\\b${state.name}\\b`, "i");
    if (stateNameRe.test(lower)) return true;
    for (const city of state.cities) {
      const cityRe = new RegExp(`\\b${city.replace(/\./g, "\\.")}\\b`, "i");
      if (cityRe.test(lower)) return true;
    }
  }

  return false;
}

function isBigTechEmployer(
  companyDomain: string | null,
  companyName: string | null,
  company: Company | null
): boolean {
  if (companyDomain) {
    for (const bigTech of BIG_TECH_DOMAINS) {
      if (companyDomain === bigTech || companyDomain.endsWith(`.${bigTech}`)) return true;
    }
  }
  if (companyName && BIG_TECH_NAME_RE.test(companyName)) return true;
  if (company?.headcountEstimate && LARGE_HEADCOUNT_RE.test(company.headcountEstimate)) return true;
  const tier = (company?.companyTier ?? "").toLowerCase();
  if (tier === "big_tech" || tier === "enterprise" || tier === "faang") return true;
  return false;
}

function hasInvalidLinkStatus(job: Job): boolean {
  const status = (job.linkStatus ?? "").trim().toLowerCase();
  return status.length > 0 && INVALID_LINK_STATUSES.has(status);
}

function enrichActiveJobs(
  jobs: readonly Job[],
  companies: readonly Company[],
  nowMs: number
): EnrichedJob[] {
  const companyMap = new Map<string, Company>();
  for (const company of companies) {
    companyMap.set(company.id, company);
  }

  // First pass: keep only active, valid-link, non-aggregator candidate jobs
  const candidates: Job[] = [];
  for (const job of jobs) {
    if (job.status !== "open") continue;
    if (hasInvalidLinkStatus(job)) continue;

    const company = companyMap.get(job.companyId) ?? null;
    const rawCompanyWebsite = job.companyWebsite ?? company?.websiteUrl ?? null;
    const companyDomain =
      normalizeDomain(company?.domain || rawCompanyWebsite || "") || null;

    if (companyDomain && isIgnoredSourceDomain(companyDomain)) continue;
    if (rawCompanyWebsite && isIgnoredSourceDomain(rawCompanyWebsite)) continue;

    const isUrlApply = job.applyType === "url" || job.applyType === "form";
    if (isUrlApply) {
      const safeUrl = stripTrackingParams(job.applyTarget);
      if (!safeUrl) continue;
      const applyDomain = normalizeDomain(safeUrl);
      if (applyDomain && isIgnoredSourceDomain(applyDomain)) continue;
    } else if (/^https?:\/\//i.test(job.applyTarget)) {
      const applyDomain = normalizeDomain(job.applyTarget);
      if (applyDomain && isIgnoredSourceDomain(applyDomain)) continue;
    }

    candidates.push(job);
  }

  // Second pass: evaluate quality, sponsorship, remote scope, and flags deterministically
  const enriched: EnrichedJob[] = [];
  for (const job of candidates) {
    const ruleAssessment = assessJobQuality(job, candidates, nowMs);
    const quality = mergeRuleAndJudge(ruleAssessment, null);
    if (quality.action === "drop") continue;

    const company = companyMap.get(job.companyId) ?? null;
    const rawCompanyWebsite = job.companyWebsite ?? company?.websiteUrl ?? null;
    const companyWebsite = rawCompanyWebsite ? stripTrackingParams(rawCompanyWebsite) : null;
    const companyDomain =
      normalizeDomain(company?.domain || companyWebsite || "") || null;
    const companyName = redactEmails(job.companyName ?? company?.name ?? null);

    const isEmailApply = job.applyType === "email" || /^mailto:/i.test(job.applyTarget);
    const safeApplyTarget = isEmailApply ? null : stripTrackingParams(job.applyTarget);
    const applyDomain = safeApplyTarget ? normalizeDomain(safeApplyTarget) || null : null;

    const remote = classifyRemoteWork({
      title: job.title,
      location: job.location,
      remoteScope: job.remoteScope,
      description: `${job.descriptionSummary ?? ""} ${job.rawContent ?? ""}`,
      isRemote: job.isRemote,
    });

    const isAsyncFriendly = remote.isAsyncFriendly || job.isAsyncFriendly === true;
    const sponsorshipSignal: SponsorshipSignal =
      quality.sponsorshipSignal !== "unknown"
        ? quality.sponsorshipSignal
        : detectSponsorshipSignal(jobSearchText(job));

    const isDirectAts = isDirectAtsDomain(applyDomain);
    const isDirectCareerPage = isFirstPartyUrl(applyDomain, companyDomain);
    const isMidwestPriority = isMidwestLocation(job, company);
    const isBigTech = isBigTechEmployer(companyDomain, companyName, company);
    const hasDisclosedSalary =
      (typeof job.salaryMin === "number" && job.salaryMin > 0) ||
      (typeof job.salaryMax === "number" && job.salaryMax > 0);
    const sortTimestamp = job.lastVerifiedAt ?? job.lastSeenAt;
    const verifiedAtIso = toIsoOrNull(sortTimestamp) ?? new Date(nowMs).toISOString();
    const rawSummary = redactEmails(job.descriptionSummary);

    enriched.push({
      job,
      company,
      companyName,
      companyDomain,
      companyWebsite,
      safeApplyTarget,
      applyDomain,
      remoteScope: remote.remoteScope,
      isRemote: remote.isRemote,
      isAsyncFriendly,
      sponsorshipSignal,
      qualityScore: quality.qualityScore,
      isDirectCareerPage,
      isDirectAts,
      isMidwestPriority,
      isBigTech,
      hasDisclosedSalary,
      sortTimestamp,
      postedAtIso: toIsoOrNull(job.postedAt ?? null),
      verifiedAtIso,
      summary: rawSummary ? rawSummary.slice(0, 320) : null,
      location: redactEmails(job.location),
    });
  }

  // Deterministic tie-breaking sort
  enriched.sort((a, b) => {
    if (a.qualityScore !== b.qualityScore) return b.qualityScore - a.qualityScore;
    if (a.hasDisclosedSalary !== b.hasDisclosedSalary) return a.hasDisclosedSalary ? -1 : 1;
    if (a.isDirectCareerPage !== b.isDirectCareerPage) return a.isDirectCareerPage ? -1 : 1;
    if (a.sortTimestamp !== b.sortTimestamp) return b.sortTimestamp - a.sortTimestamp;
    const titleCmp = compareStringsAsc(a.job.title.toLowerCase(), b.job.title.toLowerCase());
    if (titleCmp !== 0) return titleCmp;
    return compareStringsAsc(a.job.id, b.job.id);
  });

  return enriched;
}

function matchListReasons(slug: CuratedListSlug, entry: EnrichedJob): string[] | null {
  const { job } = entry;
  const reasons: string[] = [];

  switch (slug) {
    case "midwest-gems": {
      if (!entry.isMidwestPriority) return null;
      if (!entry.isDirectCareerPage && !entry.isDirectAts) return null;
      reasons.push("Midwest priority state or regional tech hub");
      if (entry.isDirectCareerPage) reasons.push("First-party employer career page");
      else reasons.push("Direct recognized ATS posting link");
      if (entry.hasDisclosedSalary) reasons.push("Compensation range disclosed");
      return reasons;
    }

    case "visa-friendly-smbs": {
      if (entry.sponsorshipSignal !== "yes") return null;
      if (entry.isBigTech) return null;
      reasons.push("Positive visa sponsorship signal in job posting");
      reasons.push("Non-big-tech employer outside mainstream aggregators");
      if (entry.isDirectCareerPage) reasons.push("Direct employer career link");
      else if (entry.isDirectAts) reasons.push("Direct ATS application link");
      return reasons;
    }

    case "new-grad-off-radar": {
      if (
        job.seniorityLevel !== "new_grad" &&
        job.seniorityLevel !== "junior" &&
        job.seniorityLevel !== "intern"
      ) {
        return null;
      }
      const levelLabel =
        job.seniorityLevel === "new_grad"
          ? "New grad"
          : job.seniorityLevel === "intern"
            ? "Internship"
            : "Junior";
      reasons.push(`${levelLabel} role outside mainstream aggregators`);
      if (entry.isDirectCareerPage) reasons.push("Direct employer career page");
      else if (entry.isDirectAts) reasons.push("Direct ATS application link");
      if (entry.sponsorshipSignal === "yes") reasons.push("Positive visa sponsorship signal");
      return reasons;
    }

    case "direct-career-pages": {
      if (!entry.isDirectCareerPage) return null;
      if (entry.qualityScore < HIGH_QUALITY_DIRECT_MIN_SCORE) return null;
      reasons.push("Hosted on first-party employer domain");
      reasons.push(`High posting quality score (${entry.qualityScore}/100)`);
      if (entry.hasDisclosedSalary) reasons.push("Compensation range disclosed");
      return reasons;
    }

    case "worldwide-remote": {
      if (!entry.isRemote || entry.remoteScope !== "worldwide") return null;
      reasons.push("Verified worldwide work-from-anywhere remote scope");
      if (entry.isAsyncFriendly) reasons.push("Async-friendly team signal");
      if (entry.isDirectCareerPage) reasons.push("Direct employer career page");
      return reasons;
    }

    case "all-remote": {
      if (!entry.isRemote && !entry.isAsyncFriendly) return null;
      if (entry.isRemote) {
        reasons.push(`Verified remote scope: ${entry.remoteScope}`);
      }
      if (entry.isAsyncFriendly) {
        reasons.push("Async-friendly or written-first team signal");
      }
      if (job.employmentType === "contract" || job.employmentType === "part-time") {
        reasons.push(`Flexible ${job.employmentType} engagement`);
      }
      return reasons;
    }

    case "async-contract": {
      const isFlexibleRemote =
        entry.isRemote &&
        (job.employmentType === "contract" || job.employmentType === "part-time");
      if (!entry.isAsyncFriendly && !isFlexibleRemote) return null;
      if (entry.isAsyncFriendly) {
        reasons.push("Async-friendly or distributed written-first signal");
      }
      if (isFlexibleRemote) {
        reasons.push(`Remote ${job.employmentType} role`);
      }
      if (entry.remoteScope === "worldwide") {
        reasons.push("Open worldwide");
      }
      return reasons;
    }
  }
}

function toCuratedItem(entry: EnrichedJob, reasons: string[]): CuratedListJobItem {
  const { job } = entry;
  return {
    id: job.id,
    companyId: job.companyId,
    companyName: entry.companyName,
    companyDomain: entry.companyDomain,
    companyWebsite: entry.companyWebsite,
    title: job.title,
    location: entry.location,
    isRemote: entry.isRemote,
    remoteScope: entry.remoteScope,
    isAsyncFriendly: entry.isAsyncFriendly,
    employmentType: job.employmentType,
    seniorityLevel: job.seniorityLevel,
    techCategory: job.techCategory,
    isTechRole: job.isTechRole,
    usRegion: job.usRegion ?? entry.company?.usRegion ?? null,
    salaryMin: job.salaryMin ?? null,
    salaryMax: job.salaryMax ?? null,
    salaryCurrency: job.salaryCurrency ?? null,
    skills: Array.isArray(job.skills) ? job.skills.slice(0, 20) : [],
    summary: entry.summary,
    applyType: job.applyType,
    applyTarget: entry.safeApplyTarget,
    qualityScore: entry.qualityScore,
    sponsorshipSignal: entry.sponsorshipSignal,
    isDirectCareerPage: entry.isDirectCareerPage,
    isDirectAts: entry.isDirectAts,
    isMidwestPriority: entry.isMidwestPriority,
    postedAt: entry.postedAtIso,
    verifiedAt: entry.verifiedAtIso,
    reasons,
  };
}

function buildFromEnriched(
  slug: CuratedListSlug,
  enriched: readonly EnrichedJob[],
  generatedAtIso: string,
  maxItems: number
): CuratedListResult {
  const def = DEFINITIONS_BY_SLUG.get(slug)!;
  const items: CuratedListJobItem[] = [];
  for (const entry of enriched) {
    const reasons = matchListReasons(slug, entry);
    if (!reasons) continue;
    items.push(toCuratedItem(entry, reasons));
  }
  const bounded = items.slice(0, maxItems);
  return {
    ...def,
    generatedAt: generatedAtIso,
    totalItems: items.length,
    items: bounded,
  };
}

export function buildCuratedList(
  slug: CuratedListSlug,
  input: BuildCuratedListsInput
): CuratedListResult {
  const nowMs = input.nowMs ?? Date.now();
  const maxItems = Math.max(1, Math.min(500, input.maxItemsPerList ?? DEFAULT_MAX_ITEMS_PER_LIST));
  const enriched = enrichActiveJobs(input.jobs, input.companies ?? [], nowMs);
  return buildFromEnriched(slug, enriched, new Date(nowMs).toISOString(), maxItems);
}

export function buildAllCuratedLists(
  input: BuildCuratedListsInput
): { generatedAt: string; lists: CuratedListResult[]; summaries: CuratedListSummary[] } {
  const nowMs = input.nowMs ?? Date.now();
  const maxItems = Math.max(1, Math.min(500, input.maxItemsPerList ?? DEFAULT_MAX_ITEMS_PER_LIST));
  const generatedAt = new Date(nowMs).toISOString();
  const enriched = enrichActiveJobs(input.jobs, input.companies ?? [], nowMs);
  const lists = CURATED_LIST_SLUGS.map((slug) =>
    buildFromEnriched(slug, enriched, generatedAt, maxItems)
  );
  const summaries: CuratedListSummary[] = lists.map((list) => ({
    slug: list.slug,
    title: list.title,
    shortTitle: list.shortTitle,
    description: list.description,
    criteriaSummary: list.criteriaSummary,
    tags: list.tags,
    count: list.totalItems,
    generatedAt,
  }));
  return { generatedAt, lists, summaries };
}
