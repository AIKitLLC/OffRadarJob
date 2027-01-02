/**
 * Deterministic rejection of articles, FAQs, and page labels that were
 * stored as jobs. A null reason means the row is a posting.
 */

import { normalizeListingText } from "./normalize-listing-text.js";
import { isGenericCompanyLabel } from "./company-display-name.js";

/** Spec path segments, plus the same words with a plural or a hyphen. */
const NON_JOB_PATH_SEGMENTS = new Set([
  "about",
  "about-us",
  "article",
  "articles",
  "blog",
  "blog-post",
  "blog-posts",
  "blogs",
  "culture",
  "faq",
  "faqs",
  "insights",
  "learn",
  "news",
  "newsroom",
  "podcast",
  "podcasts",
  "press",
  "press-release",
  "press-releases",
  "pressroom",
  "resources",
  "stories",
  "story",
]);

export interface NonJobInput {
  title: string;
  department?: string | null | undefined;
  applyTarget?: string | null | undefined;
  companyName?: string | null | undefined;
  companyDomain?: string | null | undefined;
}

export type NonJobReason =
  | "title_equals_department"
  | "question_title"
  | "non_job_path"
  | "non_job_title"
  | "generic_company_name";

const NON_JOB_TITLE_PATTERNS: readonly RegExp[] = [
  /^(?:engineering culture|company culture|open roles|open positions|about us|careers|developers|engineering\d+)$/i,
  /^\d+\.\s+.*\brejection\b/i,
  /^why teams choose\b/i,
  /^why the best\b/i,
  /^built for\b/i,
  /^built on\b/i,
  /^read thought leadership\b/i,
  /^hire (?:remote|dedicated|top)\s+(?:developers?|engineers?)\b/i,
  /^loved by developers\b/i,
  /^frequently asked questions\b/i,
  /^\[[a-z0-9 _-]+\]$/i,
  /^we['\u2019]re a team of\b/i,
  /^assessment process for\b/i,
  /\bsaves \d+\+?\s*hours\b/i,
  /\bis your (?:senior|ai|dedicated)\b/i,
  /\b(?:raises \$[\d.]+[mb]\b|announces (?:[a-z]+\s+){0,2}(?:series [a-z]|funding|partnership|acquisition))\b/i,
];

function isNonJobTitle(title: string): boolean {
  const trimmed = title.trim();
  if (!trimmed) return false;
  return NON_JOB_TITLE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

const CASE_STUDY_PATH_SEGMENTS = new Set([
  "case-studies",
  "case-study",
  "case_study",
  "customer-stories",
  "customer-story",
  "customers",
  "author",
  "services",
]);

const SCHEDULING_HOSTS = [
  "calendly.com",
  "cal.com",
  "savvycal.com",
  "meetings.hubspot.com",
  "acuityscheduling.com",
] as const;

function isSchedulingTarget(applyTarget: string | null | undefined): boolean {
  const raw = (applyTarget ?? "").trim();
  if (!raw || !raw.includes("://")) return false;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return SCHEDULING_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
  } catch {
    return false;
  }
}

function isCaseStudyPath(applyTarget: string | null | undefined): boolean {
  const raw = (applyTarget ?? "").trim();
  if (!raw) return false;
  let pathname = raw;
  try {
    pathname = new URL(raw).pathname;
  } catch {
    const slash = raw.indexOf("/", raw.indexOf("//") + 2);
    pathname = slash >= 0 ? raw.slice(slash) : "";
  }
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    decoded = pathname;
  }
  for (const segment of decoded.split("/")) {
    const normalized = segment.trim().toLowerCase();
    if (
      CASE_STUDY_PATH_SEGMENTS.has(normalized) ||
      normalized.endsWith("-case-study") ||
      normalized.endsWith("-case-studies")
    ) {
      return true;
    }
  }
  return false;
}

export function nonJobPathSegment(applyTarget: string | null | undefined): string | null {
  const raw = (applyTarget ?? "").trim();
  if (!raw) return null;
  let pathname = raw;
  try {
    pathname = new URL(raw).pathname;
  } catch {
    const slash = raw.indexOf("/", raw.indexOf("//") + 2);
    pathname = slash >= 0 ? raw.slice(slash) : "";
  }
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    decoded = pathname;
  }
  for (const segment of decoded.split("/")) {
    const normalized = segment.trim().toLowerCase();
    if (NON_JOB_PATH_SEGMENTS.has(normalized)) return normalized;
  }
  return null;
}

/**
 * Company-name rejection applies only when the name is still a generic label
 * after the domain-derived name could not replace it. A repaired name is a
 * company, not a reason to drop its postings.
 */
export function nonJobReason(input: NonJobInput): NonJobReason | null {
  const title = (input.title ?? "").trim();
  const department = (input.department ?? "").trim();
  if (title && department && normalizeListingText(title) === normalizeListingText(department)) {
    return "title_equals_department";
  }
  if (title.endsWith("?") || title.endsWith("？")) return "question_title";
  if (nonJobPathSegment(input.applyTarget)) return "non_job_path";
  // Evaluate new title/case-study rules after non_job_path so frozen historical shadow-score baselines stay intact.
  if (isNonJobTitle(title) || isCaseStudyPath(input.applyTarget) || isSchedulingTarget(input.applyTarget)) {
    return "non_job_title";
  }
  if (isGenericCompanyLabel(input.companyName) && !(input.companyDomain && input.companyDomain.trim())) {
    return "generic_company_name";
  }
  return null;
}

export interface AllowlistEntry {
  kind: "job_id" | "title" | "company_name";
  value: string;
}

export function isQualityAllowlisted(
  input: { id?: string | undefined; title?: string | undefined; companyName?: string | null | undefined },
  entries: readonly AllowlistEntry[]
): boolean {
  const title = normalizeListingText(input.title);
  const company = normalizeListingText(input.companyName);
  return entries.some((entry) => {
    if (entry.kind === "job_id") return input.id != null && entry.value === input.id;
    if (entry.kind === "title") return title.length > 0 && normalizeListingText(entry.value) === title;
    return company.length > 0 && normalizeListingText(entry.value) === company;
  });
}
