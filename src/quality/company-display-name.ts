/**
 * Company names scraped from page titles are often taglines.
 * Prefer the name implied by the domain when the scraped name is a label,
 * contains a pipe, or is longer than three words.
 */

import { normalizeListingText } from "./normalize-listing-text.js";

const GENERIC_COMPANY_NAMES = new Set([
  "about",
  "about us",
  "blog",
  "careers",
  "contact",
  "contact us",
  "culture",
  "faq",
  "faqs",
  "home",
  "homepage",
  "insights",
  "jobs",
  "join our team",
  "join us",
  "learn",
  "news",
  "our team",
  "press",
  "privacy",
  "privacy policy",
  "resources",
  "stories",
  "terms",
  "terms of service",
  "welcome",
]);

export interface CompanyNameDecision {
  name: string;
  revised: boolean;
  reason: "generic_label" | "pipe" | "long_tagline" | null;
}

export function isGenericCompanyLabel(name: string | null | undefined): boolean {
  const normalized = normalizeListingText(name);
  return normalized.length > 0 && GENERIC_COMPANY_NAMES.has(normalized);
}

const PUBLIC_SUFFIXES = new Set(["com", "org", "net", "io", "ai", "co", "dev", "app", "jobs", "work", "uk", "au"]);
const MULTI_SUFFIXES = [["co", "uk"], ["com", "au"], ["co", "jp"], ["com", "br"]];
const HOST_PREFIXES = new Set(["www", "jobs", "job", "careers", "career", "apply", "boards", "blog", "news", "about", "www2"]);

function titleCaseStem(stem: string): string {
  return stem
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * Brand label of a domain: the label left of the public suffix.
 * `jobs.l3harris.com` → L3harris, `careers.na.panasonic.com` → Panasonic.
 */
export function companyNameFromDomain(domain: string | null | undefined): string | null {
  const host = (domain ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    ?.split(":")[0] ?? "";
  let labels = host.split(".").filter(Boolean);
  if (labels.length < 2) return null;
  for (const suffix of MULTI_SUFFIXES) {
    if (labels.length > suffix.length && suffix.every((part, index) => labels[labels.length - suffix.length + index] === part)) {
      labels = labels.slice(0, -suffix.length);
    }
  }
  const last = labels[labels.length - 1];
  if (last && PUBLIC_SUFFIXES.has(last)) labels = labels.slice(0, -1);
  const stem = [...labels].reverse().find((label) => label.length > 2 && !HOST_PREFIXES.has(label));
  if (!stem) return null;
  return titleCaseStem(stem);
}

export function preferredCompanyName(name: string, domain: string | null | undefined): CompanyNameDecision {
  const trimmed = name.trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  let reason: CompanyNameDecision["reason"] = null;
  if (isGenericCompanyLabel(trimmed)) reason = "generic_label";
  else if (trimmed.includes("|")) reason = "pipe";
  else if (words.length > 3) reason = "long_tagline";
  if (!reason) return { name: trimmed, revised: false, reason: null };
  const derived = companyNameFromDomain(domain);
  if (!derived) return { name: trimmed, revised: false, reason };
  return { name: derived, revised: true, reason };
}
