/**
 * Shared sanitization, URL normalization, PII/secret filtering, and
 * classification helpers for the OffRadarJob public data pipeline.
 */

import { createHash } from "node:crypto";
import { isBlockedApplyHost, validateApplyUrl } from "../services/apply-url-guard.js";
import { isRoleBasedEmail } from "../quality/role-based-email.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";
import { matchesUsState, US_STATES } from "../utils/us-states.js";
import { MAX_SUMMARY_CHARS, type PublicSeniorityLevel, type PublicTechCategory, type PublicUsRegion } from "./schemas.js";

const TRACKING_PARAM_RE =
  /^(?:utm_[a-z0-9_]+|gclid|fbclid|dclid|msclkid|mc_cid|mc_eid|yclid|twclid|_ga|_gl|igshid|gh_src)$/i;

const SECRET_PATTERNS: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: "github_token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { name: "github_pat", re: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/ },
  { name: "aws_access_key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "offradar_token", re: /\borp_[A-Za-z0-9_-]{12,}\b/ },
  { name: "openai_key", re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: "slack_token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "private_key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "bearer_token", re: /\bBearer\s+[A-Za-z0-9._-]{24,}\b/i },
];

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\b\d{3}[\s.-])\d{3}[\s.-]\d{4}\b/g;

export function hasTrackingParams(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    for (const key of parsed.searchParams.keys()) {
      if (TRACKING_PARAM_RE.test(key)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function stripTrackingParams(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }
  const toDelete: string[] = [];
  for (const key of parsed.searchParams.keys()) {
    if (TRACKING_PARAM_RE.test(key)) {
      toDelete.push(key);
    }
  }
  for (const key of toDelete) {
    parsed.searchParams.delete(key);
  }
  parsed.hash = parsed.hash.replace(/^#\/?$/, "");
  return parsed.toString();
}

export function normalizeCanonicalUrlKey(rawUrl: string): string {
  try {
    const cleaned = stripTrackingParams(rawUrl);
    const parsed = new URL(cleaned);
    const host = normalizeDomain(parsed.hostname);
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    const sortedParams = [...parsed.searchParams.entries()].sort(([a, av], [b, bv]) =>
      a === b ? av.localeCompare(bv) : a.localeCompare(b)
    );
    const search = sortedParams.length > 0 ? `?${new URLSearchParams(sortedParams).toString()}` : "";
    return `${host}${pathname}${search}`.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase().replace(/\/+$/, "");
  }
}

export function validatePublicCompanyUrl(
  rawUrl: string
): { ok: true; url: string; domain: string } | { ok: false; reason: string } {
  const cleaned = stripTrackingParams(rawUrl);
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { ok: false, reason: "malformed_url" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: "not_http" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "embedded_credentials" };
  }
  if (isBlockedApplyHost(parsed.hostname)) {
    return { ok: false, reason: "blocked_host" };
  }
  const domain = normalizeDomain(parsed.hostname);
  if (!domain || isIgnoredSourceDomain(domain)) {
    return { ok: false, reason: "ignored_aggregator_domain" };
  }
  if (parsed.pathname.toLowerCase().includes("/cdn-cgi/")) {
    return { ok: false, reason: "email_protection" };
  }
  return { ok: true, url: parsed.toString(), domain };
}

export function validatePublicJobApplyUrl(
  rawUrl: string,
  options?: { allowGenericPath?: boolean }
): { ok: true; url: string; domain: string } | { ok: false; reason: string } {
  const cleaned = stripTrackingParams(rawUrl);
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { ok: false, reason: "malformed_url" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "embedded_credentials" };
  }
  const domain = normalizeDomain(parsed.hostname);
  if (!domain || isIgnoredSourceDomain(domain)) {
    return { ok: false, reason: "ignored_aggregator_domain" };
  }
  const check = validateApplyUrl(cleaned);
  if (!check.ok) {
    if (check.reason === "generic_careers_page" && options?.allowGenericPath) {
      return { ok: true, url: parsed.toString(), domain };
    }
    return { ok: false, reason: check.reason ?? "invalid_apply_url" };
  }
  return { ok: true, url: parsed.toString(), domain };
}

export function detectSecret(text: string): string | null {
  for (const rule of SECRET_PATTERNS) {
    if (rule.re.test(text)) return rule.name;
  }
  return null;
}

export function findPersonalEmails(text: string): string[] {
  const matches = text.match(EMAIL_RE) ?? [];
  const personal: string[] = [];
  for (const raw of matches) {
    const email = raw.toLowerCase();
    // Ignore obvious noreply or example domains
    if (email.endsWith("@example.com") || email.endsWith("@example.org")) continue;
    if (!isRoleBasedEmail(email)) {
      personal.push(email);
    }
  }
  return [...new Set(personal)];
}

export function findPhoneNumbers(text: string): string[] {
  const matches = text.match(PHONE_RE) ?? [];
  return [...new Set(matches.map((m) => m.trim()))];
}

export function scrubPii(text: string): string {
  let out = text.replace(EMAIL_RE, (match) => {
    const lower = match.toLowerCase();
    if (isRoleBasedEmail(lower)) return lower;
    return "";
  });
  out = out.replace(PHONE_RE, "");
  return out.replace(/\s{2,}/g, " ").trim();
}

export function stripHtmlAndMarkdown(raw: string): string {
  let text = raw
    // Remove markdown images
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    // Replace markdown links with label
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    // Strip HTML tags
    .replace(/<[^>]+>/g, " ")
    // Decode common HTML entities
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    // Strip markdown formatting tokens
    .replace(/[`*_~>#]+/g, " ")
    .replace(/\r?\n+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  // Strip personal emails & phone numbers
  text = scrubPii(text);
  // Strip any accidental secret-like patterns
  for (const rule of SECRET_PATTERNS) {
    text = text.replace(rule.re, "");
  }
  return text.replace(/\s{2,}/g, " ").trim();
}

export function truncateSummary(raw: string | null | undefined, maxLen = MAX_SUMMARY_CHARS): string | null {
  if (!raw) return null;
  const cleaned = stripHtmlAndMarkdown(raw);
  if (!cleaned) return null;
  if (cleaned.length <= maxLen) return cleaned;
  const slice = cleaned.slice(0, Math.max(1, maxLen - 3));
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > maxLen * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd()}...`;
}

export function slugify(input: string, maxLength = 48): string {
  const base = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!base) return "item";
  return base.slice(0, maxLength).replace(/-+$/g, "") || "item";
}

export function stableHash(input: string, length = 16): string {
  return createHash("sha256").update(input, "utf8").digest("hex").slice(0, length);
}

export function sha256Hex(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

export function dedupeSortedStrings(values: readonly string[], maxItems = 20): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const clean = v.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean.slice(0, 40));
  }
  out.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return out.slice(0, maxItems);
}

export function inferUsRegion(locationText: string | null | undefined, isRemote: boolean): PublicUsRegion {
  const text = (locationText ?? "").trim();
  if (!text) return isRemote ? "remote" : "other";
  const lower = text.toLowerCase();

  for (const state of Object.values(US_STATES)) {
    if (matchesUsState(text, state.code)) {
      return state.region;
    }
  }
  if (/\b(?:remote|worldwide|anywhere|distributed|global|wfh)\b/.test(lower)) {
    return "remote";
  }
  if (isRemote) return "remote";
  return "other";
}

export function inferSeniorityLevel(title: string): PublicSeniorityLevel {
  const lower = title.toLowerCase();
  if (/\bintern(?:ship)?\b/.test(lower)) return "intern";
  if (/\b(?:new\s*grad|graduate|entry[- ]?level|campus|co-op)\b/.test(lower)) return "new_grad";
  if (/\b(?:founding|co-?founder)\b/.test(lower)) return "founding";
  if (/\b(?:staff|principal|lead|head\s+of|vp\b|director|architect|distinguished|manager)\b/.test(lower)) {
    return "lead";
  }
  if (/\b(?:senior|sr\.?|iii|iv)\b/.test(lower)) return "senior";
  if (/\b(?:junior|jr\.?|associate)\b/.test(lower)) return "junior";
  return "mid";
}

export function inferTechCategory(title: string, skills: readonly string[] = []): PublicTechCategory {
  const text = `${title} ${skills.join(" ")}`.toLowerCase();
  if (/\b(?:ai|ml|machine learning|llm|nlp|data scien|deep learning|computer vision|pytorch|tensorflow)\b/.test(text)) {
    return "ai_ml";
  }
  if (/\b(?:devops|sre|site reliability|platform engineer|infra(?:structure)?|cloud|kubernetes|terraform|security|secops)\b/.test(text)) {
    return "devops_cloud";
  }
  if (/\b(?:designer|ux\b|ui\/ux|product design|design systems|figma)\b/.test(text)) {
    return "product_design";
  }
  if (/\b(?:frontend|front-end|front end|ui engineer|react|vue|angular|ios|android|mobile|swift|kotlin|flutter)\b/.test(text)) {
    return "frontend_ui";
  }
  if (/\b(?:backend|back-end|back end|systems|distributed|database|rust|golang|\bgo\b|c\+\+|java|api engineer|embedded|firmware)\b/.test(text)) {
    return "backend_systems";
  }
  if (/\b(?:full[- ]?stack|software engineer|software developer|web developer)\b/.test(text)) {
    return "fullstack";
  }
  return "other_tech";
}

export function inferIsTechRole(title: string): boolean {
  const lower = title.toLowerCase();
  const nonTechRe =
    /\b(?:account executive|sales rep|sdr|bdr|recruiter|talent acquisition|customer support|customer success|copywriter|content writer|marketing manager|growth marketer|bookkeeper|accountant|legal counsel|paralegal|office manager|executive assistant)\b/;
  const techRe =
    /\b(?:engineers?|engineering|developers?|programmer|software|devops|devsecops|secops|appsec|infosec|cybersecurity|cyber|security|sre|site reliability|architects?|data|ml\b|ai\b|machine learning|deep learning|applied science|robotics|qa\b|quality assurance|sdet|test|designer|ux\b|ui\b|product manager|technical|analyst|ios|android|mobile|frontend|front[- ]?end|backend|back[- ]?end|fullstack|full[- ]?stack|systems|cloud|infrastructure|firmware|embedded|scientist)\b/;
  if (nonTechRe.test(lower)) return false;
  if (techRe.test(lower)) return true;
  return false;
}

export function normalizeEmploymentType(raw: string | null | undefined): "full-time" | "part-time" | "contract" | "internship" | "other" {
  const lower = (raw ?? "").trim().toLowerCase().replace(/_/g, "-");
  if (/\b(?:intern|interns|internship|co-op)\b/.test(lower)) return "internship";
  if (lower.includes("part")) return "part-time";
  if (lower.includes("contract") || lower.includes("freelance") || lower.includes("temp")) return "contract";
  if (lower.includes("full")) return "full-time";
  return "other";
}

export function normalizePostedAt(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const ms = raw < 10_000_000_000 ? raw * 1000 : raw;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed) || parsed <= 0) return null;
  return new Date(parsed).toISOString();
}
