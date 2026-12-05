/**
 * Classify an apply target without fetching it.
 *
 * posting — the URL names one role (ATS id, numeric id, or a single slug).
 * listing — an ATS board, a careers landing page, or a list/collection URL.
 * suspect — the same URL is stored on different titles and cannot be re-resolved here.
 * email_role — a shared hiring mailbox.
 * email_withheld — a personal or undecodable address. The public value is EMAIL_ONLY_TARGET.
 */

import { decodeCloudflareEmailProtection, isCloudflareEmailProtectionUrl } from "../services/apply-url-guard.js";
import { EMAIL_ONLY_TARGET, isRoleBasedEmail } from "./role-based-email.js";

export { EMAIL_ONLY_TARGET };

export type ApplyTargetQuality = "posting" | "listing" | "suspect" | "email_role" | "email_withheld";

export interface ClassifiedApplyTarget {
  applyType: string;
  applyTarget: string;
  quality: ApplyTargetQuality;
}

const GENERIC_PATH_RE =
  /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:careers?|jobs|join(?:-us)?|work-with-us|open-positions|openings|positions|about\/careers|company\/careers)?\/?$/i;

const LISTING_SEGMENTS = new Set([
  "job-collections",
  "open-roles",
  "openroles",
  "industries",
  "insights",
  "templates",
  "solutions",
  "videos",
  "handbook",
  "join-community",
  "join-the-team",
  "hiring",
]);

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const NUMERIC_ID_RE = /(?:^|\/)\d{4,}(?:\/|$)/;

function hasJobQuery(url: URL): boolean {
  for (const key of ["gh_jid", "jobid", "job_id", "jid", "pid", "posting", "job"]) {
    const value = url.searchParams.get(key);
    if (value && value.trim()) return true;
  }
  return false;
}

/** Greenhouse `#12345` is the job id. Rewrite it to the public `/jobs/{id}` path. */
function greenhousePostingUrl(url: URL): string | null {
  const fromHash = url.hash.match(/^#(\d{4,})$/);
  if (!fromHash) return null;
  const path = url.pathname.replace(/\/$/, "");
  if (NUMERIC_ID_RE.test(path)) return null;
  return `${url.origin}${path}/jobs/${fromHash[1]}`;
}

function isAtsListing(url: URL): boolean | null {
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  if (host.endsWith("greenhouse.io")) {
    if (NUMERIC_ID_RE.test(path) || hasJobQuery(url) || /^#\d{4,}$/.test(url.hash)) return false;
    return true;
  }
  if (host.endsWith("ashbyhq.com") || host.endsWith("lever.co")) {
    return !UUID_RE.test(path);
  }
  if (host.endsWith("applytojob.com")) {
    return !(path.toLowerCase().includes("/apply/") || NUMERIC_ID_RE.test(path));
  }
  return null;
}

export function isListingApplyUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const ats = isAtsListing(url);
  if (ats != null) return ats;
  if (hasJobQuery(url) || NUMERIC_ID_RE.test(url.pathname) || UUID_RE.test(url.pathname)) return false;
  if (GENERIC_PATH_RE.test(url.pathname)) return true;
  const segments = url.pathname.split("/").filter(Boolean).map((part) => part.toLowerCase());
  if (segments.length === 0) return true;
  if (segments.length === 1 && (segments[0] === "about" || segments[0] === "about-us")) return true;
  return segments.some((part) => LISTING_SEGMENTS.has(part));
}

function emailFromTarget(applyType: string, applyTarget: string): string | null {
  const trimmed = applyTarget.trim();
  if (/^mailto:/i.test(trimmed)) {
    const mail = trimmed.replace(/^mailto:/i, "").split("?")[0]?.trim().toLowerCase() ?? "";
    return mail.includes("@") ? mail : null;
  }
  if (isCloudflareEmailProtectionUrl(trimmed)) return decodeCloudflareEmailProtection(trimmed);
  if (applyType === "email" && trimmed.includes("@") && !trimmed.includes("://")) return trimmed.toLowerCase();
  return null;
}

/**
 * Value safe to store and to show. Personal and undecodable Cloudflare targets
 * become EMAIL_ONLY_TARGET. Role mailboxes are kept. Listing URLs are kept and labeled.
 */
export function classifyApplyTarget(applyType: string, applyTarget: string): ClassifiedApplyTarget {
  const trimmed = (applyTarget ?? "").trim();
  const email = emailFromTarget(applyType, trimmed);
  if (email) {
    if (isRoleBasedEmail(email)) return { applyType: "email", applyTarget: email, quality: "email_role" };
    return { applyType: "email", applyTarget: EMAIL_ONLY_TARGET, quality: "email_withheld" };
  }
  if (isCloudflareEmailProtectionUrl(trimmed)) {
    return { applyType: "email", applyTarget: EMAIL_ONLY_TARGET, quality: "email_withheld" };
  }
  let stored = trimmed;
  try {
    const url = new URL(trimmed);
    const rewritten = url.hostname.toLowerCase().endsWith("greenhouse.io") ? greenhousePostingUrl(url) : null;
    if (rewritten) stored = rewritten;
  } catch {
    stored = trimmed;
  }
  return {
    applyType,
    applyTarget: stored,
    quality: isListingApplyUrl(stored) ? "listing" : "posting",
  };
}

/** What /api/jobs may show. Never a Cloudflare obfuscation URL or a personal mailbox. */
export function publicApplyTarget(applyType: string, applyTarget: string): { applyType: string; applyTarget: string } {
  const classified = classifyApplyTarget(applyType, applyTarget);
  if (classified.quality === "email_withheld" || isCloudflareEmailProtectionUrl(applyTarget)) {
    return { applyType: "email", applyTarget: EMAIL_ONLY_TARGET };
  }
  if (classified.quality === "email_role") return { applyType: "email", applyTarget: classified.applyTarget };
  return { applyType: classified.applyType, applyTarget: classified.applyTarget };
}
