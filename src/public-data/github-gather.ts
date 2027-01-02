/**
 * Deterministic, fail-closed public GitHub job & company data adapters.
 *
 * Security & legal guarantees:
 * - Fail-closed SPDX license allowlist gate before fetching or parsing any source.
 * - Bounded HTTP timeouts and byte caps.
 * - SSRF host blocking (validateApplyUrl / isBlockedApplyHost) and aggregator filtering (isIgnoredSourceDomain).
 * - Zero PII: strips personal emails, phone numbers, and secret-like tokens; never emits personal emails.
 * - Concise plain-text summaries (<= 320 chars); never copies full copyrighted HTML descriptions.
 */

import * as cheerio from "cheerio";
import { parseDirectoryTsv } from "../seeds/remote-directory-snapshot.js";
import { directoryTsv } from "../seeds/remote-directory-data.js";
import { isBlockedApplyHost } from "../services/apply-url-guard.js";
import { nonJobReason } from "../quality/non-job-rules.js";
import { isRoleBasedEmail } from "../quality/role-based-email.js";
import { classifyRemoteWork } from "../utils/remote-classifier.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";
import {
  isPermissiveSpdxLicense,
  PERMISSIVE_SPDX_LICENSES,
  PublicCompanyRecordSchema,
  PublicJobRecordSchema,
  type PublicCompanyRecord,
  type PublicJobRecord,
  type SourceRegistryEntry,
} from "./schemas.js";
import {
  dedupeSortedStrings,
  inferIsTechRole,
  inferSeniorityLevel,
  inferTechCategory,
  inferUsRegion,
  normalizeEmploymentType,
  normalizePostedAt,
  slugify,
  stableHash,
  stripTrackingParams,
  truncateSummary,
  validatePublicCompanyUrl,
  validatePublicJobApplyUrl,
} from "./sanitize.js";
import { buildCompanyEmployerKey, isSharedAtsHost } from "./employer-key.js";

function resolveCompanyWebsiteUrl(urlCheck: { domain: string; url: string }): string {
  return isSharedAtsHost(urlCheck.domain) ? urlCheck.url : `https://${urlCheck.domain}/`;
}

export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;
export const MAX_FETCH_BYTES = 2 * 1024 * 1024; // 2 MB per upstream file
export const MAX_REMOTEINTECH_PROFILES = 150;
export const OFFRADAR_API_PAGE_LIMIT = 100;
export const DEFAULT_OFFRADAR_API_COMPANY_PAGES = 4;

export interface OffRadarApiCohort {
  label: string;
  query: Readonly<Record<string, string>>;
  maxPages: number;
}

export const DEFAULT_OFFRADAR_API_COHORTS: readonly OffRadarApiCohort[] = [
  { label: "worldwide", query: { remote_scope: "worldwide" }, maxPages: 4 },
  { label: "all_remote", query: { remote_scope: "all_remote" }, maxPages: 3 },
  { label: "midwest", query: { region: "midwest" }, maxPages: 3 },
  { label: "senior", query: { grade: "senior" }, maxPages: 3 },
  { label: "new_grad", query: { grade: "new_grad" }, maxPages: 2 },
  { label: "contract", query: { employment_type: "contract" }, maxPages: 2 },
];

export const USER_AGENT =
  "OffRadarJob-OpenData/1.0 (+https://github.com/AIKitLLC/OffRadarJob)";

export type FetchLike = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export interface GatherContext {
  fetchFn?: FetchLike | undefined;
  now?: string | undefined;
  timeoutMs?: number | undefined;
  maxBytes?: number | undefined;
  githubToken?: string | undefined;
  useVendoredDirectory?: boolean | undefined;
}

export interface GatherResult {
  sourceId: string;
  license: string;
  companies: PublicCompanyRecord[];
  jobs: PublicJobRecord[];
  warnings: string[];
  skipped: number;
}

export interface GatheredSnapshot {
  schemaVersion: 1;
  gatheredAt: string;
  sources: Array<{
    sourceId: string;
    repo: string;
    license: string;
    companiesCount: number;
    jobsCount: number;
    skipped: number;
    warnings: string[];
  }>;
  companies: PublicCompanyRecord[];
  jobs: PublicJobRecord[];
}

export function assertPermissiveLicense(source: SourceRegistryEntry): void {
  if (!isPermissiveSpdxLicense(source.license)) {
    throw new Error(
      `Source "${source.id}" rejected by fail-closed SPDX license gate: "${String(
        source.license
      )}" is not in [${PERMISSIVE_SPDX_LICENSES.join(", ")}]`
    );
  }
}

export function buildRawGithubUrl(
  repo: string,
  ref: string,
  path: string
): string {
  const cleanPath = path.replace(/^\/+/, "");
  return `https://raw.githubusercontent.com/${repo}/${ref}/${cleanPath}`;
}

export async function safeFetchText(
  rawUrl: string,
  options?: {
    fetchFn?: FetchLike | undefined;
    timeoutMs?: number | undefined;
    maxBytes?: number | undefined;
    headers?: Record<string, string> | undefined;
  }
): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid fetch URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`Refusing non-HTTPS fetch URL: ${rawUrl}`);
  }
  if (isBlockedApplyHost(parsed.hostname)) {
    throw new Error(`Blocked SSRF fetch host: ${parsed.hostname}`);
  }

  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const timeoutMs = Math.min(options?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS, 30_000);
  const maxBytes = Math.min(options?.maxBytes ?? MAX_FETCH_BYTES, 5 * 1024 * 1024);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(parsed.toString(), {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/plain, text/markdown, application/json, application/vnd.github+json",
        ...options?.headers,
      },
    });
    if (res.url) {
      let finalUrl: URL | null = null;
      try {
        finalUrl = new URL(res.url);
      } catch {
        finalUrl = null;
      }
      if (finalUrl && (finalUrl.protocol !== "https:" || isBlockedApplyHost(finalUrl.hostname))) {
        throw new Error(`Unsafe redirect target: ${res.url}`);
      }
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${rawUrl}`);
    }
    const contentLength = Number(res.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new Error(`Response exceeds max byte cap (${contentLength} > ${maxBytes}) for ${rawUrl}`);
    }

    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error(`Response stream exceeds max byte cap (${maxBytes}) for ${rawUrl}`);
        }
        chunks.push(value);
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(merged);
    }

    const text = await res.text();
    const byteLen = new TextEncoder().encode(text).byteLength;
    if (byteLen > maxBytes) {
      throw new Error(`Response exceeds max byte cap (${byteLen} > ${maxBytes}) for ${rawUrl}`);
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyGithubRepoLicense(
  repo: string,
  expectedLicense: string,
  ctx: GatherContext
): Promise<{ ok: boolean; spdxId: string | null; reason?: string }> {
  const headers: Record<string, string> = {};
  if (ctx.githubToken) {
    headers["Authorization"] = `Bearer ${ctx.githubToken}`;
  }
  try {
    const raw = await safeFetchText(`https://api.github.com/repos/${repo}/license`, {
      fetchFn: ctx.fetchFn,
      timeoutMs: ctx.timeoutMs,
      maxBytes: 256 * 1024,
      headers,
    });
    const parsed = JSON.parse(raw) as { license?: { spdx_id?: string | null } };
    const spdxId = parsed.license?.spdx_id ?? null;
    if (!spdxId || !isPermissiveSpdxLicense(spdxId)) {
      return {
        ok: false,
        spdxId,
        reason: `Upstream SPDX license "${String(spdxId)}" is not on allowlist`,
      };
    }
    if (spdxId !== expectedLicense) {
      return {
        ok: false,
        spdxId,
        reason: `Upstream SPDX license "${spdxId}" differs from registry "${expectedLicense}"`,
      };
    }
    return { ok: true, spdxId };
  } catch (err) {
    return {
      ok: false,
      spdxId: null,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

function makeCompanyRecord(input: {
  name: string;
  websiteUrl: string;
  careersUrl?: string | null | undefined;
  description?: string | null | undefined;
  locationHint?: string | null | undefined;
  techStack?: readonly string[] | undefined;
  headcountEstimate?: string | null | undefined;
  remoteFriendly?: boolean | undefined;
  source: SourceRegistryEntry;
  sourceUrl: string;
  now: string;
  contributor?: string | null | undefined;
}): PublicCompanyRecord | null {
  const name = truncateSummary(input.name, 120);
  if (!name) return null;
  const siteCheck = validatePublicCompanyUrl(input.websiteUrl);
  if (!siteCheck.ok) return null;

  let careersUrl: string | null = null;
  if (input.careersUrl) {
    const careerCheck = validatePublicCompanyUrl(input.careersUrl);
    if (careerCheck.ok) careersUrl = careerCheck.url;
  }

  const description = truncateSummary(input.description);
  const locationHint = truncateSummary(input.locationHint, 160);
  const remoteFriendly = input.remoteFriendly ?? true;
  const usRegion = inferUsRegion(locationHint, remoteFriendly);
  const techStack = dedupeSortedStrings(input.techStack ?? [], 20);
  const headcountEstimate = truncateSummary(input.headcountEstimate, 40);
  const employerKey = buildCompanyEmployerKey({
    domain: siteCheck.domain,
    name,
    careersUrl,
    websiteUrl: siteCheck.url,
  });
  const id = `comp_${slugify(siteCheck.domain, 40)}_${stableHash(employerKey, 8)}`;

  const candidate: PublicCompanyRecord = {
    id,
    name,
    domain: siteCheck.domain,
    websiteUrl: siteCheck.url,
    careersUrl,
    description,
    locationHint,
    techStack,
    headcountEstimate,
    usRegion,
    remoteFriendly,
    sourceId: input.source.id,
    sourceRepo: input.source.repo,
    sourceUrl: stripTrackingParams(input.sourceUrl),
    license: input.source.license,
    attribution: input.source.attribution.slice(0, 240),
    contributor: input.contributor ?? null,
    verifiedAt: input.now,
    updatedAt: input.now,
  };

  const parsed = PublicCompanyRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function makeJobRecord(input: {
  companyName: string;
  companyDomain?: string | undefined;
  title: string;
  location: string;
  applyType?: "url" | "form" | "email" | undefined;
  applyTarget: string;
  summary?: string | null | undefined;
  skills?: readonly string[] | undefined;
  employmentType?: string | null | undefined;
  remoteScope?: string | null | undefined;
  isRemote?: boolean | null | undefined;
  salaryMin?: number | null | undefined;
  salaryMax?: number | null | undefined;
  salaryCurrency?: string | null | undefined;
  postedAt?: string | number | null | undefined;
  source: SourceRegistryEntry;
  sourceUrl: string;
  now: string;
  contributor?: string | null | undefined;
  allowGenericApplyPath?: boolean | undefined;
}): PublicJobRecord | null {
  const companyName = truncateSummary(input.companyName, 120);
  const title = truncateSummary(input.title, 180);
  const location = truncateSummary(input.location || "Remote", 160) ?? "Remote";
  if (!companyName || !title || title.length < 2) return null;

  let applyType: "url" | "form" | "email" = input.applyType ?? "url";
  let applyTarget = input.applyTarget.trim();
  let companyDomain = input.companyDomain ? normalizeDomain(input.companyDomain) : "";

  if (applyType === "email" || /^mailto:/i.test(applyTarget)) {
    const mail = applyTarget.replace(/^mailto:/i, "").split("?")[0]?.trim().toLowerCase() ?? "";
    if (!mail.includes("@") || !isRoleBasedEmail(mail)) return null;
    applyType = "email";
    applyTarget = mail;
    if (!companyDomain) {
      companyDomain = normalizeDomain(mail.split("@")[1] ?? "");
    }
  } else {
    const urlCheck = validatePublicJobApplyUrl(applyTarget, {
      allowGenericPath: input.allowGenericApplyPath ?? false,
    });
    if (!urlCheck.ok) return null;
    applyTarget = urlCheck.url;
    if (!companyDomain) {
      companyDomain = urlCheck.domain;
    }
  }

  if (!companyDomain || isIgnoredSourceDomain(companyDomain) || isBlockedApplyHost(companyDomain)) {
    if (!input.companyDomain) return null;
  }
  const finalDomain =
    companyDomain && !isIgnoredSourceDomain(companyDomain) && !isBlockedApplyHost(companyDomain)
      ? companyDomain
      : `${slugify(companyName, 32)}.invalid`;
  if (finalDomain.endsWith(".invalid")) return null;

  if (nonJobReason({ title, applyTarget, companyName, companyDomain: finalDomain }) !== null) {
    return null;
  }

  const summary = truncateSummary(input.summary);
  const skills = dedupeSortedStrings(input.skills ?? [], 20);
  const classification = classifyRemoteWork({
    title,
    location,
    remoteScope: input.remoteScope ?? undefined,
    description: summary ?? undefined,
    isRemote: input.isRemote ?? undefined,
  });
  const employmentType = normalizeEmploymentType(input.employmentType ?? title);
  const seniorityLevel = inferSeniorityLevel(title);
  const techCategory = inferTechCategory(title, skills);
  const isTechRole = inferIsTechRole(title);
  const usRegion = inferUsRegion(location, classification.isRemote);
  const postedAt = normalizePostedAt(input.postedAt);

  let salaryMin: number | null =
    typeof input.salaryMin === "number" && Number.isFinite(input.salaryMin) && input.salaryMin > 0
      ? Math.round(input.salaryMin)
      : null;
  let salaryMax: number | null =
    typeof input.salaryMax === "number" && Number.isFinite(input.salaryMax) && input.salaryMax > 0
      ? Math.round(input.salaryMax)
      : null;
  if (salaryMin !== null && salaryMax !== null && salaryMin > salaryMax) {
    [salaryMin, salaryMax] = [salaryMax, salaryMin];
  }
  const salaryCurrency =
    input.salaryCurrency && /^[A-Z]{3}$/i.test(input.salaryCurrency.trim())
      ? input.salaryCurrency.trim().toUpperCase()
      : null;

  const idKey = `${finalDomain}|${title.toLowerCase()}|${applyTarget.toLowerCase()}`;
  const id = `job_${slugify(companyName, 18)}_${stableHash(idKey, 12)}`;

  const candidate: PublicJobRecord = {
    id,
    companyName,
    companyDomain: finalDomain,
    title,
    location,
    isRemote: classification.isRemote,
    remoteScope: classification.remoteScope,
    employmentType,
    seniorityLevel,
    techCategory,
    isTechRole,
    isAsyncFriendly: classification.isAsyncFriendly,
    usRegion,
    applyType,
    applyTarget,
    summary,
    skills,
    salaryMin,
    salaryMax,
    salaryCurrency,
    postedAt,
    sourceId: input.source.id,
    sourceRepo: input.source.repo,
    sourceUrl: stripTrackingParams(input.sourceUrl),
    license: input.source.license,
    attribution: input.source.attribution.slice(0, 240),
    contributor: input.contributor ?? null,
    verifiedAt: input.now,
    status: "open",
  };

  const parsed = PublicJobRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

// -----------------------------------------------------------------------------
// Adapter 1: awesome_remote_tsv
// -----------------------------------------------------------------------------

export function parseAwesomeRemoteTsv(
  tsv: string,
  source: SourceRegistryEntry,
  now: string
): { companies: PublicCompanyRecord[]; skipped: number } {
  const seeds = parseDirectoryTsv(tsv);
  const companies: PublicCompanyRecord[] = [];
  let skipped = 0;

  for (const seed of seeds) {
    if (seed.table !== "remote_companies") {
      skipped++;
      continue;
    }
    const urlCheck = validatePublicCompanyUrl(seed.rawUrl);
    if (!urlCheck.ok) {
      skipped++;
      continue;
    }
    const websiteUrl = resolveCompanyWebsiteUrl(urlCheck);
    const record = makeCompanyRecord({
      name: seed.name,
      websiteUrl,
      careersUrl: urlCheck.url,
      description: seed.description || null,
      locationHint: "Remote",
      remoteFriendly: true,
      source,
      sourceUrl: source.homepageUrl,
      now,
    });
    if (record) {
      companies.push(record);
    } else {
      skipped++;
    }
    if (source.maxRecords && companies.length >= source.maxRecords) break;
  }

  return { companies, skipped };
}

// -----------------------------------------------------------------------------
// Adapter 2: remoteintech_profiles
// -----------------------------------------------------------------------------

function extractMarkdownSection(markdown: string, headingRe: RegExp): string {
  const lines = markdown.split(/\r?\n/);
  let capturing = false;
  const out: string[] = [];
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (capturing) break;
      if (headingRe.test(line)) {
        capturing = true;
      }
      continue;
    }
    if (capturing) out.push(line);
  }
  return out.join("\n").trim();
}

function extractFirstUrlFromMarkdown(text: string): string | null {
  const mdMatch = text.match(/\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i);
  if (mdMatch?.[1]) return mdMatch[1];
  const bareMatch = text.match(/https?:\/\/[^\s)>\]"']+/i);
  return bareMatch?.[0] ?? null;
}

export function parseRemoteInTechProfile(
  markdown: string,
  source: SourceRegistryEntry,
  sourceUrl: string,
  now: string
): PublicCompanyRecord | null {
  // Strip frontmatter if present
  const body = markdown.replace(/^---[\s\S]*?---\s*/, "");
  const titleMatch = body.match(/^#\s+(.+)$/m);
  const name = titleMatch?.[1]?.trim();
  if (!name) return null;

  const blurb = extractMarkdownSection(body, /##\s+blurb/i);
  const applySection = extractMarkdownSection(body, /##\s+how\s+to\s+apply/i);
  const regionSection = extractMarkdownSection(body, /##\s+region/i);
  const sizeSection = extractMarkdownSection(body, /##\s+company\s+size/i);
  const techSection = extractMarkdownSection(body, /##\s+company\s+technologies/i);
  const officeSection = extractMarkdownSection(body, /##\s+office\s+locations?/i);

  const rawApplyUrl = extractFirstUrlFromMarkdown(applySection) ?? extractFirstUrlFromMarkdown(blurb);
  if (!rawApplyUrl) return null;

  const urlCheck = validatePublicCompanyUrl(rawApplyUrl);
  if (!urlCheck.ok) return null;

  const techs = techSection
    .split(/[\n,;]+/)
    .map((s) => s.replace(/^[-*]\s*/, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim())
    .filter((s) => s.length > 0 && s.length <= 32 && !/^n\/?a$/i.test(s));

  const locationParts = [regionSection, officeSection]
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const locationHint = locationParts.length > 0 ? locationParts.join(" | ") : "Remote";

  return makeCompanyRecord({
    name,
    websiteUrl: resolveCompanyWebsiteUrl(urlCheck),
    careersUrl: urlCheck.url,
    description: blurb || null,
    locationHint,
    techStack: techs.slice(0, 12),
    headcountEstimate: sizeSection.replace(/\s+/g, " ").trim() || null,
    remoteFriendly: true,
    source,
    sourceUrl,
    now,
  });
}

// -----------------------------------------------------------------------------
// Adapter 3: markdown_table_or_list (supports both HTML tables and Markdown)
// -----------------------------------------------------------------------------

function extractLinkFromCell($: cheerio.CheerioAPI, el: cheerio.Cheerio<any>): { text: string; href: string | null } {
  const link = el.find("a[href]").first();
  const href = link.attr("href")?.trim() ?? null;
  const text = el.text().replace(/\s+/g, " ").trim();
  return { text, href };
}

function parseMarkdownLinksFromText(text: string): Array<{ label: string; url: string }> {
  const out: Array<{ label: string; url: string }> = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[1] && m[2]) out.push({ label: m[1].trim(), url: m[2].trim() });
  }
  return out;
}

/** Headings whose bullets link to articles or sister lists, not employers. */
const NON_COMPANY_HEADING_RE = /^#{1,6}\s*(?:also see|see also|discussion)\b/i;

export function parseMarkdownTableOrList(
  content: string,
  source: SourceRegistryEntry,
  sourceUrl: string,
  now: string
): { companies: PublicCompanyRecord[]; jobs: PublicJobRecord[]; skipped: number } {
  const companies: PublicCompanyRecord[] = [];
  const jobs: PublicJobRecord[] = [];
  let skipped = 0;
  const maxRecords = source.maxRecords ?? 500;

  // 1) Parse HTML <table> rows (e.g., SimplifyJobs / vanshb03 READMEs)
  if (/<table[\s>]/i.test(content) && (source.kind === "jobs" || source.kind === "both")) {
    const $ = cheerio.load(content);
    let lastCompany = "";
    $("table tr").each((_, tr) => {
      if (jobs.length >= maxRecords) return false;
      const tds = $(tr).find("td");
      if (tds.length < 4) return;
      const rawCompany = $(tds[0]).text().replace(/\s+/g, " ").trim();
      const companyCell = rawCompany === "↳" || rawCompany === "" ? lastCompany : rawCompany;
      if (rawCompany && rawCompany !== "↳") lastCompany = rawCompany;
      const cleanCompany = companyCell.replace(/^[\p{Emoji_Presentation}\s]+/gu, "").trim();

      const title = $(tds[1]).text().replace(/\s+/g, " ").trim();
      const location = $(tds[2]).text().replace(/\s+/g, " ").trim();
      const applyInfo = extractLinkFromCell($, $(tds[3]));
      const ageOrDate = tds.length >= 5 ? $(tds[4]).text().replace(/\s+/g, " ").trim() : "";

      if (!cleanCompany || !title || applyInfo.text.includes("🔒") || !applyInfo.href) {
        skipped++;
        return;
      }

      const companyLink = extractLinkFromCell($, $(tds[0]));
      let companyDomain: string | undefined;
      if (companyLink.href && /^https?:\/\//i.test(companyLink.href)) {
        const domain = normalizeDomain(companyLink.href);
        if (domain && !isIgnoredSourceDomain(domain) && !isBlockedApplyHost(domain)) {
          companyDomain = domain;
        }
      }

      const job = makeJobRecord({
        companyName: cleanCompany,
        companyDomain,
        title,
        location: location || "United States",
        applyTarget: applyInfo.href,
        summary: ageOrDate ? `Listed in ${source.name} (${ageOrDate})` : `Listed in ${source.name}`,
        employmentType:
          /\b(?:intern|interns|internship|co[- ]?op)\b/i.test(source.name) ||
          /\b(?:intern|interns|internship|co[- ]?op)\b/i.test(title)
            ? "internship"
            : "full-time",
        source,
        sourceUrl,
        now,
      });
      if (job) {
        jobs.push(job);
      } else {
        skipped++;
      }
      return undefined;
    });
  }

  // 2) Parse Markdown pipe tables
  const lines = content.split(/\r?\n/);
  let currentHeaders: string[] = [];
  let inTable = false;
  let lastMdCompany = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim() ?? "";
    if (!line.startsWith("|") || !line.includes("|")) {
      inTable = false;
      currentHeaders = [];
      continue;
    }
    const cells = line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());

    if (!inTable) {
      const next = lines[i + 1]?.trim() ?? "";
      if (/^\|?[\s:-]+\|/.test(next)) {
        currentHeaders = cells.map((h) => h.toLowerCase());
        inTable = true;
        i++; // skip separator row
        continue;
      }
    }
    if (!inTable || cells.length < 2) continue;

    const findCol = (re: RegExp): number => currentHeaders.findIndex((h) => re.test(h));
    const companyIdx = findCol(/company|employer|org|name/);
    const roleIdx = findCol(/role|title|position|job/);
    const locIdx = findCol(/location|region|where|remote|city/);
    const linkIdx = findCol(/apply|link|url|career|site/);
    const descIdx = findCol(/desc|about|note|tech|stack|focus|whiteboard/);
    const dateIdx = findCol(/date|posted|age|updated/);

    if (source.kind === "jobs" && roleIdx >= 0 && linkIdx >= 0 && jobs.length < maxRecords) {
      const rawCompany = cells[companyIdx >= 0 ? companyIdx : 0] ?? "";
      const companyLinks = parseMarkdownLinksFromText(rawCompany);
      let companyName = (companyLinks[0]?.label ?? rawCompany).replace(/[*_`]/g, "").trim();
      if (companyName === "↳" || !companyName) companyName = lastMdCompany;
      else lastMdCompany = companyName;

      const title = (cells[roleIdx] ?? "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim();
      const location = locIdx >= 0 ? (cells[locIdx] ?? "").replace(/<br\s*\/?>/gi, ", ").trim() : "Remote";
      const linkCell = cells[linkIdx] ?? "";
      if (linkCell.includes("🔒")) {
        skipped++;
        continue;
      }
      const applyLinks = parseMarkdownLinksFromText(linkCell);
      const applyUrl = applyLinks[0]?.url ?? linkCell.match(/https?:\/\/[^\s)>"'<|]+/)?.[0] ?? null;
      if (!companyName || !title || !applyUrl) {
        skipped++;
        continue;
      }
      const postedRaw = dateIdx >= 0 ? cells[dateIdx] : null;
      const job = makeJobRecord({
        companyName,
        title,
        location: location || "Remote",
        applyTarget: applyUrl,
        summary: descIdx >= 0 ? cells[descIdx] : `Listed in ${source.name}`,
        postedAt: postedRaw,
        source,
        sourceUrl,
        now,
      });
      if (job) jobs.push(job);
      else skipped++;
    } else if (
      (source.kind === "companies" || source.kind === "both") &&
      companies.length < maxRecords
    ) {
      const nameCell = cells[companyIdx >= 0 ? companyIdx : 0] ?? "";
      const links = parseMarkdownLinksFromText(nameCell);
      const rawLinkCell = linkIdx >= 0 ? (cells[linkIdx] ?? "") : "";
      const linkCell = parseMarkdownLinksFromText(rawLinkCell)[0];
      const bareUrl = rawLinkCell.match(/https?:\/\/[^\s)>|"'<]+/)?.[0];
      const name = (links[0]?.label ?? nameCell).replace(/[*_`]/g, "").trim();
      const rawUrl = linkCell?.url ?? bareUrl ?? links[0]?.url ?? null;
      if (!name || !rawUrl) {
        skipped++;
        continue;
      }
      const urlCheck = validatePublicCompanyUrl(rawUrl);
      if (!urlCheck.ok) {
        skipped++;
        continue;
      }
      const company = makeCompanyRecord({
        name,
        websiteUrl: resolveCompanyWebsiteUrl(urlCheck),
        careersUrl: urlCheck.url,
        description: descIdx >= 0 ? cells[descIdx] : null,
        locationHint: locIdx >= 0 ? cells[locIdx] : "Remote",
        remoteFriendly: true,
        source,
        sourceUrl,
        now,
      });
      if (company) companies.push(company);
      else skipped++;
    }
  }

  // 3) Parse Markdown bullet lists: "- [Company](https://...) - description"
  if (source.kind === "companies" || source.kind === "both") {
    let inNonCompanySection = false;
    for (const line of lines) {
      if (companies.length >= maxRecords) break;
      if (/^#{1,6}\s/.test(line)) inNonCompanySection = NON_COMPANY_HEADING_RE.test(line);
      if (inNonCompanySection) continue;
      const match = line.match(/^\s*[-*]\s+\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)(?:\s*[-–—:|]\s*(.+))?$/);
      if (!match?.[1] || !match[2]) continue;
      const name = match[1].trim();
      const rawUrl = match[2].trim();
      const desc = match[3]?.trim() ?? null;
      const urlCheck = validatePublicCompanyUrl(rawUrl);
      if (!urlCheck.ok) {
        skipped++;
        continue;
      }
      const company = makeCompanyRecord({
        name,
        websiteUrl: resolveCompanyWebsiteUrl(urlCheck),
        careersUrl: urlCheck.url,
        description: desc,
        locationHint: desc && /\bremote\b/i.test(desc) ? "Remote" : null,
        remoteFriendly: true,
        source,
        sourceUrl,
        now,
      });
      if (company) companies.push(company);
      else skipped++;
    }
  }

  return { companies, jobs, skipped };
}

// -----------------------------------------------------------------------------
// Adapter 4: github_issues_board
// -----------------------------------------------------------------------------

interface GithubIssuePayload {
  number: number;
  title?: string;
  body?: string | null;
  state?: string;
  html_url?: string;
  created_at?: string;
  updated_at?: string;
  pull_request?: unknown;
  labels?: Array<{ name?: string } | string>;
}

function parseIssueTitle(rawTitle: string): {
  companyName: string;
  title: string;
  location: string;
} | null {
  const clean = rawTitle.replace(/\s+/g, " ").trim();
  if (!clean) return null;

  let location = "Remote";
  let rest = clean;
  const bracketMatches = [...clean.matchAll(/^\[([^\]]+)\]\s*/g)];
  if (bracketMatches.length > 0) {
    const first = bracketMatches[0];
    if (first?.[1]) {
      location = first[1].trim();
      rest = clean.slice(first[0].length).trim();
    }
  }

  // Common patterns: "Role @ Company", "Role at Company", "Role - Company", "Company | Role"
  const atMatch = rest.match(/^(.+?)\s+(?:@|at)\s+(.+)$/i);
  if (atMatch?.[1] && atMatch[2]) {
    return {
      title: atMatch[1].trim(),
      companyName: atMatch[2].replace(/\s*[-–—|].*$/, "").trim(),
      location,
    };
  }
  const sepMatch = rest.match(/^(.+?)\s+[-–—|]\s+(.+)$/);
  if (sepMatch?.[1] && sepMatch[2]) {
    const left = sepMatch[1].trim();
    const right = sepMatch[2].trim();
    // Heuristic: side containing job title words is title
    const roleRe = /\b(engineer|developer|dev|designer|manager|analyst|qa|devops|sre|lead|intern|architect|frontend|backend|fullstack|full-stack|mobile|ios|android|data|ml|ai|product)\b/i;
    if (roleRe.test(left)) {
      return { title: left, companyName: right, location };
    }
    return { title: right, companyName: left, location };
  }

  return null;
}

export function parseGithubIssuesBoard(
  issuesJson: string,
  source: SourceRegistryEntry,
  now: string
): { jobs: PublicJobRecord[]; skipped: number } {
  const parsed: unknown = JSON.parse(issuesJson);
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected JSON array from github_issues_board source "${source.id}"`);
  }

  const jobs: PublicJobRecord[] = [];
  let skipped = 0;
  const maxRecords = source.maxRecords ?? 100;

  for (const item of parsed) {
    if (jobs.length >= maxRecords) break;
    const issue = item as GithubIssuePayload;
    if (!issue || issue.pull_request || issue.state === "closed" || !issue.title) {
      skipped++;
      continue;
    }

    const labelNames = (issue.labels ?? [])
      .map((l) => (typeof l === "string" ? l : l?.name ?? ""))
      .filter(Boolean);
    const labelText = labelNames.join(" ").toLowerCase();
    if (/\b(closed|filled|expired|encerrada|pausada|congelada)\b/.test(labelText)) {
      skipped++;
      continue;
    }

    const meta = parseIssueTitle(issue.title);
    if (!meta) {
      skipped++;
      continue;
    }

    const body = issue.body ?? "";
    // Extract first direct non-GitHub, non-aggregator apply URL
    const urlMatches = body.match(/https?:\/\/[^\s)>"'\]]+/gi) ?? [];
    let applyType: "url" | "email" = "url";
    let applyTarget: string | null = null;
    for (const candidate of urlMatches) {
      const cleaned = candidate.replace(/[.,;:]+$/, "");
      const check = validatePublicJobApplyUrl(cleaned, { allowGenericPath: true });
      if (check.ok) {
        applyTarget = check.url;
        break;
      }
    }

    if (!applyTarget) {
      // Fallback: accept ONLY a role-based hiring email (never personal email)
      const emails = body.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g) ?? [];
      for (const rawMail of emails) {
        const mail = rawMail.toLowerCase();
        if (isRoleBasedEmail(mail)) {
          applyType = "email";
          applyTarget = mail;
          break;
        }
      }
    }

    if (!applyTarget) {
      skipped++;
      continue;
    }

    const isRemote =
      /\b(remoto|remote|home[- ]?office|anywhere|worldwide)\b/i.test(
        `${meta.location} ${labelText}`
      );
    const employmentType = /\b(intern|est\u00e1gio|estagio|trainee)\b/i.test(labelText)
      ? "internship"
      : /\b(pj|freelance|contract|contractor)\b/i.test(labelText)
        ? "contract"
        : "full-time";

    const job = makeJobRecord({
      companyName: meta.companyName,
      title: meta.title,
      location: isRemote ? `${meta.location} (Remote)` : meta.location,
      applyType,
      applyTarget,
      summary: body.slice(0, 500),
      skills: labelNames.filter((l) => l.length <= 24).slice(0, 8),
      employmentType,
      isRemote: isRemote ? true : undefined,
      postedAt: issue.created_at ?? null,
      source,
      sourceUrl: issue.html_url ?? source.homepageUrl,
      now,
      allowGenericApplyPath: true,
    });
    if (job) jobs.push(job);
    else skipped++;
  }

  return { jobs, skipped };
}

// -----------------------------------------------------------------------------
// Adapter 5: json_listings
// -----------------------------------------------------------------------------

export function parseJsonListings(
  rawJson: string,
  source: SourceRegistryEntry,
  now: string
): { companies: PublicCompanyRecord[]; jobs: PublicJobRecord[]; skipped: number } {
  const parsed: unknown = JSON.parse(rawJson);
  const companies: PublicCompanyRecord[] = [];
  const jobs: PublicJobRecord[] = [];
  let skipped = 0;
  const maxRecords = source.maxRecords ?? 500;

  let items: unknown[] = [];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj["jobs"])) items = obj["jobs"];
    else if (Array.isArray(obj["listings"])) items = obj["listings"];
    else if (Array.isArray(obj["items"])) items = obj["items"];
    else if (Array.isArray(obj["companies"])) items = obj["companies"];
    else if (Array.isArray(obj["data"])) items = obj["data"];
  }

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== "object") {
      skipped++;
      continue;
    }
    const item = rawItem as Record<string, unknown>;

    // Skip explicitly closed listings (e.g., ricsign closed_at)
    if (item["closed_at"] !== undefined && item["closed_at"] !== null && String(item["closed_at"]).trim() !== "") {
      skipped++;
      continue;
    }

    const looksLikeJob =
      typeof item["title"] === "string" &&
      (typeof item["applyUrl"] === "string" ||
        typeof item["apply_url"] === "string" ||
        typeof item["applyTarget"] === "string" ||
        typeof item["apply_target"] === "string" ||
        typeof item["url"] === "string");

    if (looksLikeJob && (source.kind === "jobs" || source.kind === "both")) {
      if (jobs.length >= maxRecords) continue;
      const applyTarget = String(
        item["applyTarget"] ??
          item["apply_target"] ??
          item["applyUrl"] ??
          item["apply_url"] ??
          item["url"] ??
          ""
      );
      const companyName = String(
        item["companyName"] ?? item["company_name"] ?? item["company"] ?? ""
      );
      const rawApplyType = String(item["applyType"] ?? item["apply_type"] ?? "url");
      const applyType = rawApplyType === "email" ? "email" : rawApplyType === "form" ? "form" : "url";

      let location = "Remote";
      if (typeof item["location"] === "string" && item["location"].trim()) {
        location = item["location"].trim();
      } else if (Array.isArray(item["locations"])) {
        const locs = item["locations"].filter((l): l is string => typeof l === "string" && l.trim().length > 0);
        if (locs.length > 0) location = locs.slice(0, 3).join(", ");
      }

      const skills = Array.isArray(item["skills"])
        ? item["skills"].filter((s): s is string => typeof s === "string")
        : [];
      const rawSummary =
        typeof item["summary"] === "string"
          ? item["summary"]
          : typeof item["descriptionSummary"] === "string"
            ? item["descriptionSummary"]
            : typeof item["description_summary"] === "string"
              ? item["description_summary"]
              : typeof item["category"] === "string"
                ? `${item["category"]} role at ${companyName} (via ${source.name})`
                : typeof item["department"] === "string"
                  ? `${item["department"]} role at ${companyName} (via ${source.name})`
                  : null;

      const rawEmployment =
        typeof item["employmentType"] === "string"
          ? item["employmentType"]
          : typeof item["employment_type"] === "string"
            ? item["employment_type"]
            : typeof item["track"] === "string"
              ? item["track"]
              : /\b(?:intern|interns|internship|co[- ]?op)\b/i.test(String(item["title"]))
                ? "internship"
                : "full-time";

      const rawRemoteScope =
        typeof item["remoteScope"] === "string"
          ? item["remoteScope"]
          : typeof item["remote_scope"] === "string"
            ? item["remote_scope"]
            : typeof item["remoteType"] === "string"
              ? item["remoteType"]
              : null;

      const job = makeJobRecord({
        companyName,
        companyDomain: typeof item["companyDomain"] === "string" ? item["companyDomain"] : undefined,
        title: String(item["title"]),
        location,
        applyType,
        applyTarget,
        summary: rawSummary,
        skills,
        employmentType: rawEmployment,
        remoteScope: rawRemoteScope,
        isRemote:
          typeof item["isRemote"] === "boolean"
            ? item["isRemote"]
            : typeof item["is_remote"] === "boolean"
              ? item["is_remote"]
              : null,
        salaryMin:
          typeof item["salaryMin"] === "number"
            ? item["salaryMin"]
            : typeof item["salary_min"] === "number"
              ? item["salary_min"]
              : null,
        salaryMax:
          typeof item["salaryMax"] === "number"
            ? item["salaryMax"]
            : typeof item["salary_max"] === "number"
              ? item["salary_max"]
              : null,
        salaryCurrency:
          typeof item["salaryCurrency"] === "string"
            ? item["salaryCurrency"]
            : typeof item["salary_currency"] === "string"
              ? item["salary_currency"]
              : null,
        postedAt:
          (item["postedAt"] ?? item["posted_at"] ?? item["date"] ?? null) as string | number | null,
        source,
        sourceUrl: typeof item["sourceUrl"] === "string" ? item["sourceUrl"] : source.homepageUrl,
        now,
      });
      if (job) jobs.push(job);
      else skipped++;
      continue;
    }

    if (source.kind === "companies" || source.kind === "both") {
      if (companies.length >= maxRecords) continue;
      const name = String(item["name"] ?? item["companyName"] ?? "");
      const websiteUrl = String(item["websiteUrl"] ?? item["website_url"] ?? item["url"] ?? "");
      if (!name || !websiteUrl) {
        skipped++;
        continue;
      }
      const remotePolicy = typeof item["remote_policy"] === "string" ? item["remote_policy"].toLowerCase() : "";
      const categories = Array.isArray(item["categories"])
        ? item["categories"].filter((c): c is string => typeof c === "string").join(", ")
        : "";
      const rawDesc =
        typeof item["description"] === "string"
          ? item["description"]
          : typeof item["notes"] === "string"
            ? item["notes"]
            : [item["type"], categories, remotePolicy ? `Remote: ${item["remote_policy"]}` : ""]
                .filter(Boolean)
                .join(" | ") || null;
      const techStack = Array.isArray(item["techStack"])
        ? item["techStack"].filter((s): s is string => typeof s === "string")
        : Array.isArray(item["tags"])
          ? item["tags"].filter((s): s is string => typeof s === "string")
          : [];
      const company = makeCompanyRecord({
        name,
        websiteUrl,
        careersUrl:
          typeof item["careersUrl"] === "string"
            ? item["careersUrl"]
            : typeof item["careers_url"] === "string"
              ? item["careers_url"]
              : typeof item["career_page_url"] === "string"
                ? item["career_page_url"]
                : null,
        description: rawDesc,
        locationHint:
          typeof item["locationHint"] === "string"
            ? item["locationHint"]
            : typeof item["region"] === "string"
              ? item["region"]
              : remotePolicy.includes("full")
                ? "Remote"
                : null,
        techStack,
        headcountEstimate:
          typeof item["headcountEstimate"] === "string"
            ? item["headcountEstimate"]
            : typeof item["headcount"] === "string"
              ? item["headcount"]
              : null,
        remoteFriendly:
          typeof item["remoteFriendly"] === "boolean"
            ? item["remoteFriendly"]
            : remotePolicy
              ? !remotePolicy.includes("onsite")
              : true,
        source,
        sourceUrl: typeof item["sourceUrl"] === "string" ? item["sourceUrl"] : source.homepageUrl,
        now,
      });
      if (company) companies.push(company);
      else skipped++;
    }
  }

  return { companies, jobs, skipped };
}

// -----------------------------------------------------------------------------
// Adapter 6: offradar_public_api
// -----------------------------------------------------------------------------

export function parseOffRadarApiPayloads(
  payloads: { jobsJson?: string | undefined; companiesJson?: string | undefined },
  source: SourceRegistryEntry,
  now: string
): { companies: PublicCompanyRecord[]; jobs: PublicJobRecord[]; skipped: number } {
  const companies: PublicCompanyRecord[] = [];
  const jobs: PublicJobRecord[] = [];
  let skipped = 0;

  if (payloads.companiesJson && (source.kind === "companies" || source.kind === "both")) {
    const res = parseJsonListings(payloads.companiesJson, { ...source, kind: "companies" }, now);
    companies.push(...res.companies);
    skipped += res.skipped;
  }

  if (payloads.jobsJson && (source.kind === "jobs" || source.kind === "both")) {
    const parsed: unknown = JSON.parse(payloads.jobsJson);
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
        ? Array.isArray((parsed as Record<string, unknown>)["items"])
          ? ((parsed as Record<string, unknown>)["items"] as unknown[])
          : Array.isArray((parsed as Record<string, unknown>)["data"])
            ? ((parsed as Record<string, unknown>)["data"] as unknown[])
            : []
        : [];
    const maxRecords = source.maxRecords ?? 500;
    for (const rawItem of items) {
      if (jobs.length >= maxRecords) break;
      if (!rawItem || typeof rawItem !== "object") {
        skipped++;
        continue;
      }
      const item = rawItem as Record<string, unknown>;
      const status = typeof item["status"] === "string" ? item["status"] : "open";
      if (status !== "open") {
        skipped++;
        continue;
      }
      const applyTypeRaw = String(item["applyType"] ?? item["apply_type"] ?? "url");
      const applyTarget = String(item["applyTarget"] ?? item["apply_target"] ?? "");
      if (!applyTarget || applyTarget === "email-only") {
        skipped++;
        continue;
      }
      const companyWebsite =
        typeof item["companyWebsite"] === "string"
          ? item["companyWebsite"]
          : typeof item["company_website"] === "string"
            ? item["company_website"]
            : "";
      const companyDomain = companyWebsite ? normalizeDomain(companyWebsite) : undefined;
      const job = makeJobRecord({
        companyName: String(item["companyName"] ?? item["company_name"] ?? companyDomain ?? ""),
        companyDomain,
        title: String(item["title"] ?? ""),
        location: String(item["location"] ?? "Remote"),
        applyType: applyTypeRaw === "email" ? "email" : applyTypeRaw === "form" ? "form" : "url",
        applyTarget,
        summary:
          typeof item["descriptionSummary"] === "string"
            ? item["descriptionSummary"]
            : typeof item["description_summary"] === "string"
              ? item["description_summary"]
              : null,
        skills: Array.isArray(item["skills"])
          ? item["skills"].filter((s): s is string => typeof s === "string")
          : [],
        employmentType: String(item["employmentType"] ?? item["employment_type"] ?? "full-time"),
        remoteScope:
          typeof item["remoteScope"] === "string"
            ? item["remoteScope"]
            : typeof item["remote_scope"] === "string"
              ? item["remote_scope"]
              : null,
        isRemote:
          typeof item["isRemote"] === "boolean"
            ? item["isRemote"]
            : item["is_remote"] === 1
              ? true
              : item["is_remote"] === 0
                ? false
                : null,
        salaryMin:
          typeof item["salaryMin"] === "number"
            ? item["salaryMin"]
            : typeof item["salary_min"] === "number"
              ? item["salary_min"]
              : null,
        salaryMax:
          typeof item["salaryMax"] === "number"
            ? item["salaryMax"]
            : typeof item["salary_max"] === "number"
              ? item["salary_max"]
              : null,
        salaryCurrency:
          typeof item["salaryCurrency"] === "string"
            ? item["salaryCurrency"]
            : typeof item["salary_currency"] === "string"
              ? item["salary_currency"]
              : null,
        postedAt: (item["postedAt"] ?? item["posted_at"] ?? null) as string | number | null,
        source,
        sourceUrl: source.homepageUrl,
        now,
      });
      if (job) jobs.push(job);
      else skipped++;
    }
  }

  return { companies, jobs, skipped };
}

function extractApiPaginationMeta(rawJson: string): {
  itemCount: number;
  hasNext: boolean;
  totalPages: number | null;
} {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (Array.isArray(parsed)) {
      return { itemCount: parsed.length, hasNext: false, totalPages: 1 };
    }
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      const items = Array.isArray(obj["items"])
        ? obj["items"]
        : Array.isArray(obj["data"])
          ? obj["data"]
          : [];
      const pagination =
        obj["pagination"] && typeof obj["pagination"] === "object"
          ? (obj["pagination"] as Record<string, unknown>)
          : null;
      const hasNext = pagination?.["hasNext"] === true;
      const totalPages =
        typeof pagination?.["totalPages"] === "number" && Number.isFinite(pagination["totalPages"])
          ? pagination["totalPages"]
          : null;
      return { itemCount: items.length, hasNext, totalPages };
    }
  } catch {
    // caller handles JSON parse errors during payload parsing
  }
  return { itemCount: 0, hasNext: false, totalPages: null };
}

export async function gatherOffRadarPublicApi(
  source: SourceRegistryEntry,
  ctx: GatherContext = {},
  options?: {
    cohorts?: readonly OffRadarApiCohort[] | undefined;
    companyPages?: number | undefined;
    pageLimit?: number | undefined;
  }
): Promise<GatherResult> {
  assertPermissiveLicense(source);
  const now = ctx.now ?? new Date().toISOString();
  const base = (source.endpoint ?? "https://jobs.ai-kit.net").replace(/\/+$/, "");
  const pageLimit = Math.min(
    options?.pageLimit ?? OFFRADAR_API_PAGE_LIMIT,
    source.maxRecords ?? OFFRADAR_API_PAGE_LIMIT,
    OFFRADAR_API_PAGE_LIMIT
  );
  const maxJobs = source.maxRecords ?? 900;
  const maxCompanies = Math.min(source.maxRecords ?? 400, (options?.companyPages ?? DEFAULT_OFFRADAR_API_COMPANY_PAGES) * pageLimit);
  const cohorts = options?.cohorts ?? DEFAULT_OFFRADAR_API_COHORTS;
  const companyPages = options?.companyPages ?? DEFAULT_OFFRADAR_API_COMPANY_PAGES;

  const companies: PublicCompanyRecord[] = [];
  const jobs: PublicJobRecord[] = [];
  const seenCompanyDomains = new Set<string>();
  const seenJobIds = new Set<string>();
  const warnings: string[] = [];
  let skipped = 0;

  if (source.kind === "jobs" || source.kind === "both") {
    for (const cohort of cohorts) {
      if (jobs.length >= maxJobs) break;
      for (let page = 1; page <= cohort.maxPages; page++) {
        if (jobs.length >= maxJobs) break;
        const params = new URLSearchParams({
          limit: String(pageLimit),
          paged: "true",
          page: String(page),
          ...cohort.query,
        });
        const url = `${base}/api/jobs?${params.toString()}`;
        try {
          const jobsJson = await safeFetchText(url, {
            fetchFn: ctx.fetchFn,
            timeoutMs: ctx.timeoutMs,
            maxBytes: ctx.maxBytes,
          });
          const res = parseOffRadarApiPayloads(
            { jobsJson },
            { ...source, kind: "jobs", maxRecords: maxJobs },
            now
          );
          skipped += res.skipped;
          for (const job of res.jobs) {
            if (seenJobIds.has(job.id)) continue;
            seenJobIds.add(job.id);
            jobs.push(job);
            if (jobs.length >= maxJobs) break;
          }
          const meta = extractApiPaginationMeta(jobsJson);
          if (meta.itemCount === 0) break;
          if (!meta.hasNext) break;
          if (meta.totalPages !== null && page >= meta.totalPages) break;
        } catch (err) {
          warnings.push(
            `jobs cohort=${cohort.label} page=${page}: ${err instanceof Error ? err.message : String(err)}`
          );
          break;
        }
      }
    }
  }

  if (source.kind === "companies" || source.kind === "both") {
    for (let page = 1; page <= companyPages; page++) {
      if (companies.length >= maxCompanies) break;
      const params = new URLSearchParams({
        limit: String(pageLimit),
        paged: "true",
        page: String(page),
      });
      const url = `${base}/api/companies?${params.toString()}`;
      try {
        const companiesJson = await safeFetchText(url, {
          fetchFn: ctx.fetchFn,
          timeoutMs: ctx.timeoutMs,
          maxBytes: ctx.maxBytes,
        });
        const res = parseOffRadarApiPayloads(
          { companiesJson },
          { ...source, kind: "companies", maxRecords: maxCompanies },
          now
        );
        skipped += res.skipped;
        for (const comp of res.companies) {
          if (seenCompanyDomains.has(comp.domain)) continue;
          seenCompanyDomains.add(comp.domain);
          companies.push(comp);
          if (companies.length >= maxCompanies) break;
        }
        const meta = extractApiPaginationMeta(companiesJson);
        if (meta.itemCount === 0) break;
        if (!meta.hasNext) break;
        if (meta.totalPages !== null && page >= meta.totalPages) break;
      } catch (err) {
        warnings.push(
          `companies page=${page}: ${err instanceof Error ? err.message : String(err)}`
        );
        break;
      }
    }
  }

  return {
    sourceId: source.id,
    license: source.license,
    companies,
    jobs,
    warnings,
    skipped,
  };
}

// -----------------------------------------------------------------------------
// Orchestrator
// -----------------------------------------------------------------------------

export async function gatherFromSource(
  source: SourceRegistryEntry,
  ctx: GatherContext = {}
): Promise<GatherResult> {
  // Always enforce the SPDX license gate first (fail-closed)
  assertPermissiveLicense(source);

  const now = ctx.now ?? new Date().toISOString();
  const warnings: string[] = [];
  const companies: PublicCompanyRecord[] = [];
  const jobs: PublicJobRecord[] = [];
  let skipped = 0;

  if (!source.enabled) {
    return {
      sourceId: source.id,
      license: source.license,
      companies: [],
      jobs: [],
      warnings: ["source_disabled"],
      skipped: 0,
    };
  }

  const ref = source.pinnedSha ?? source.defaultBranch ?? "main";
  const githubHeaders: Record<string, string> = {};
  if (ctx.githubToken) {
    githubHeaders["Authorization"] = `Bearer ${ctx.githubToken}`;
  }

  switch (source.adapter) {
    case "awesome_remote_tsv": {
      if (source.endpoint) {
        const tsv = await safeFetchText(source.endpoint, {
          fetchFn: ctx.fetchFn,
          timeoutMs: ctx.timeoutMs,
          maxBytes: ctx.maxBytes,
        });
        const res = parseAwesomeRemoteTsv(tsv, source, now);
        companies.push(...res.companies);
        skipped += res.skipped;
      } else if (ctx.useVendoredDirectory !== false && source.repo === "lukasz-madon/awesome-remote-job") {
        const res = parseAwesomeRemoteTsv(directoryTsv, source, now);
        companies.push(...res.companies);
        skipped += res.skipped;
      } else {
        throw new Error(`awesome_remote_tsv source "${source.id}" requires an endpoint`);
      }
      break;
    }

    case "remoteintech_profiles": {
      const limit = Math.min(source.maxRecords ?? 80, MAX_REMOTEINTECH_PROFILES);
      const listPath = source.paths?.[0] ?? "company-profiles";
      const listUrl =
        source.endpoint ??
        `https://api.github.com/repos/${source.repo}/contents/${listPath}?ref=${ref}`;
      const listRaw = await safeFetchText(listUrl, {
        fetchFn: ctx.fetchFn,
        timeoutMs: ctx.timeoutMs,
        maxBytes: ctx.maxBytes,
        headers: githubHeaders,
      });
      const entries: unknown = JSON.parse(listRaw);
      if (!Array.isArray(entries)) {
        throw new Error(`Expected array from remoteintech_profiles listing for "${source.id}"`);
      }
      const mdFiles = entries
        .filter(
          (e): e is { name: string; path?: string; download_url?: string; html_url?: string } =>
            Boolean(e && typeof e === "object" && typeof (e as Record<string, unknown>)["name"] === "string")
        )
        .filter((e) => e.name.endsWith(".md") && !/^readme\.md$/i.test(e.name))
        .slice(0, limit);

      // Bounded concurrency (6 parallel requests)
      const batchSize = 6;
      for (let i = 0; i < mdFiles.length; i += batchSize) {
        const batch = mdFiles.slice(i, i + batchSize);
        const results = await Promise.allSettled(
          batch.map(async (file) => {
            const rawUrl =
              file.download_url ??
              buildRawGithubUrl(source.repo, ref, file.path ?? `${listPath}/${file.name}`);
            const md = await safeFetchText(rawUrl, {
              fetchFn: ctx.fetchFn,
              timeoutMs: ctx.timeoutMs,
              maxBytes: 128 * 1024,
            });
            const sourceUrl =
              file.html_url ?? `https://github.com/${source.repo}/blob/${ref}/${file.path ?? `${listPath}/${file.name}`}`;
            return parseRemoteInTechProfile(md, source, sourceUrl, now);
          })
        );
        for (const r of results) {
          if (r.status === "fulfilled" && r.value) {
            companies.push(r.value);
          } else {
            skipped++;
            if (r.status === "rejected") {
              warnings.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
            }
          }
        }
      }
      break;
    }

    case "markdown_table_or_list": {
      const targets = source.endpoint
        ? [source.endpoint]
        : (source.paths ?? ["README.md"]).map((p) => buildRawGithubUrl(source.repo, ref, p));
      for (const targetUrl of targets) {
        const content = await safeFetchText(targetUrl, {
          fetchFn: ctx.fetchFn,
          timeoutMs: ctx.timeoutMs,
          maxBytes: ctx.maxBytes,
        });
        const res = parseMarkdownTableOrList(content, source, targetUrl, now);
        companies.push(...res.companies);
        jobs.push(...res.jobs);
        skipped += res.skipped;
      }
      break;
    }

    case "github_issues_board": {
      const perPage = Math.min(source.maxRecords ?? 50, 100);
      const url =
        source.endpoint ??
        `https://api.github.com/repos/${source.repo}/issues?state=open&per_page=${perPage}&sort=updated&direction=desc`;
      const fetchIssues = (headers: Record<string, string>) =>
        safeFetchText(url, {
          fetchFn: ctx.fetchFn,
          timeoutMs: ctx.timeoutMs,
          maxBytes: ctx.maxBytes,
          headers,
        });
      const isEmptyJsonArray = (payload: string): boolean => {
        try {
          const parsed: unknown = JSON.parse(payload);
          return Array.isArray(parsed) && parsed.length === 0;
        } catch {
          return false;
        }
      };

      const hasAuth = Boolean(githubHeaders["Authorization"]);
      let raw: string;
      let retriedUnauth = false;
      try {
        raw = await fetchIssues(githubHeaders);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (hasAuth && /HTTP (?:401|403|404)\b/.test(msg)) {
          warnings.push(`auth_fallback:${msg}`);
          retriedUnauth = true;
          raw = await fetchIssues({});
        } else {
          throw err;
        }
      }

      if (hasAuth && !retriedUnauth && isEmptyJsonArray(raw)) {
        warnings.push("auth_empty_fallback");
        raw = await fetchIssues({});
      }
      if (isEmptyJsonArray(raw)) {
        warnings.push("empty_issues_payload");
      }

      const res = parseGithubIssuesBoard(raw, source, now);
      jobs.push(...res.jobs);
      skipped += res.skipped;
      break;
    }

    case "json_listings": {
      const url =
        source.endpoint ??
        (source.paths?.[0] ? buildRawGithubUrl(source.repo, ref, source.paths[0]) : null);
      if (!url) {
        throw new Error(`json_listings source "${source.id}" requires endpoint or paths[0]`);
      }
      const raw = await safeFetchText(url, {
        fetchFn: ctx.fetchFn,
        timeoutMs: ctx.timeoutMs,
        maxBytes: ctx.maxBytes,
      });
      const res = parseJsonListings(raw, source, now);
      companies.push(...res.companies);
      jobs.push(...res.jobs);
      skipped += res.skipped;
      break;
    }

    case "offradar_public_api": {
      const res = await gatherOffRadarPublicApi(source, { ...ctx, now });
      companies.push(...res.companies);
      jobs.push(...res.jobs);
      warnings.push(...res.warnings);
      skipped += res.skipped;
      break;
    }
  }

  return {
    sourceId: source.id,
    license: source.license,
    companies,
    jobs,
    warnings,
    skipped,
  };
}

export async function gatherAllSources(
  sources: readonly SourceRegistryEntry[],
  ctx: GatherContext = {}
): Promise<GatheredSnapshot> {
  const gatheredAt = ctx.now ?? new Date().toISOString();
  const snapshot: GatheredSnapshot = {
    schemaVersion: 1,
    gatheredAt,
    sources: [],
    companies: [],
    jobs: [],
  };

  for (const source of sources) {
    // Fail-closed gate runs even if disabled? Disabled entries with non-permissive licenses are already blocked by Zod.
    assertPermissiveLicense(source);
    if (!source.enabled) continue;

    try {
      // A pinned SHA was license-audited when pinned; a source that follows its
      // branch must be re-verified on every gather. Failure keeps published rows.
      if (!source.pinnedSha && source.adapter !== "offradar_public_api") {
        const check = await verifyGithubRepoLicense(source.repo, source.license, ctx);
        if (!check.ok) throw new Error(`License re-verification failed: ${check.reason}`);
      }
      const res = await gatherFromSource(source, { ...ctx, now: gatheredAt });
      snapshot.companies.push(...res.companies);
      snapshot.jobs.push(...res.jobs);
      snapshot.sources.push({
        sourceId: res.sourceId,
        repo: source.repo,
        license: res.license,
        companiesCount: res.companies.length,
        jobsCount: res.jobs.length,
        skipped: res.skipped,
        warnings: res.warnings.slice(0, 10),
      });
    } catch (err) {
      snapshot.sources.push({
        sourceId: source.id,
        repo: source.repo,
        license: source.license,
        companiesCount: 0,
        jobsCount: 0,
        skipped: 0,
        warnings: [err instanceof Error ? err.message : String(err)],
      });
    }
  }

  return snapshot;
}
