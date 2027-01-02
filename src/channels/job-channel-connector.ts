/**
 * Direct read-only official API connectors for proactive job discovery & D1 sync.
 *
 * Supported zero-auth public JSON channels:
 * - greenhouse (requires board slug)
 * - lever      (requires board slug)
 * - ashby      (requires board slug)
 * - remotive   (global public remote feed)
 * - arbeitnow  (global / EU public feed)
 * - jobicy     (global public remote feed)
 * - himalayas  (global public remote feed)
 *
 * Safety invariants:
 * - Strict channel allowlist + board slug regex (no arbitrary URLs, SSRF-safe).
 * - Bounded 8s timeout and 2 MB body cap.
 * - Strict HTML/email/tracking-param stripping + nonJobReason + validateApplyUrl.
 * - Never fabricates jobs on non-200 responses.
 */

import type { ID1Database } from "../db/types.js";
import { nonJobReason } from "../quality/non-job-rules.js";
import { validateApplyUrl } from "../services/apply-url-guard.js";
import { isIgnoredSourceDomain, normalizeDomain } from "../utils/source-policy.js";
import { classifyRemoteWork } from "../utils/remote-classifier.js";
import {
  inferSeniority,
  inferTechCategory,
} from "../harvesters/public-source-harvester.js";
import {
  DEFAULT_STATEMENT_BUDGET,
  ingestPublicDataRecords,
  type PublicDataIngestResult,
} from "../services/public-data-ingestor.js";
import type {
  PublicCompanyRecord,
  PublicJobRecord,
} from "../public-data/schemas.js";

const CHANNEL_TIMEOUT_MS = 8_000;
const CHANNEL_MAX_BYTES = 2 * 1024 * 1024;
const BOARD_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/i;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const TRACKING_PARAM_RE =
  /^(?:utm_[a-z0-9_]+|gclid|fbclid|dclid|msclkid|mc_cid|mc_eid|yclid|twclid|_ga|_gl|igshid|ref|gh_src)$/i;

export type JobChannelId =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "remotive"
  | "arbeitnow"
  | "jobicy"
  | "himalayas";

export interface JobChannelDef {
  id: JobChannelId;
  label: string;
  kind: "ats" | "remote_feed";
  requiresBoard: boolean;
  exampleBoard?: string;
  endpointTemplate: string;
  docsUrl: string;
  licenseNote: string;
}

export const JOB_CHANNELS: ReadonlyArray<JobChannelDef> = [
  {
    id: "greenhouse",
    label: "Greenhouse Job Board API",
    kind: "ats",
    requiresBoard: true,
    exampleBoard: "stripe",
    endpointTemplate: "https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true",
    docsUrl: "https://developers.greenhouse.io/job-board.html",
    licenseNote: "Official public read-only ATS JSON; direct employer links.",
  },
  {
    id: "lever",
    label: "Lever Postings API",
    kind: "ats",
    requiresBoard: true,
    exampleBoard: "netflix",
    endpointTemplate: "https://api.lever.co/v0/postings/{board}?mode=json",
    docsUrl: "https://github.com/lever/postings-api",
    licenseNote: "Official public read-only ATS JSON; direct employer links.",
  },
  {
    id: "ashby",
    label: "Ashby Job Board API",
    kind: "ats",
    requiresBoard: true,
    exampleBoard: "linear",
    endpointTemplate: "https://api.ashbyhq.com/posting-api/job-board/{board}",
    docsUrl: "https://developers.ashbyhq.com/docs/public-job-posting-api",
    licenseNote: "Official public read-only ATS JSON; direct employer links.",
  },
  {
    id: "remotive",
    label: "Remotive Public Remote Jobs API",
    kind: "remote_feed",
    requiresBoard: false,
    endpointTemplate: "https://remotive.com/api/remote-jobs?limit=50",
    docsUrl: "https://remotive.com/api-documentation",
    licenseNote: "Public remote jobs feed (attribute Remotive; no spam/bulk redistribution).",
  },
  {
    id: "arbeitnow",
    label: "Arbeitnow Job Board API",
    kind: "remote_feed",
    requiresBoard: false,
    endpointTemplate: "https://www.arbeitnow.com/api/job-board-api",
    docsUrl: "https://www.arbeitnow.com/api/job-board-api",
    licenseNote: "Official public job board JSON API.",
  },
  {
    id: "jobicy",
    label: "Jobicy Remote Jobs API v2",
    kind: "remote_feed",
    requiresBoard: false,
    endpointTemplate: "https://jobicy.com/api/v2/remote-jobs?count=50",
    docsUrl: "https://jobicy.com/api",
    licenseNote: "Official public remote jobs JSON API v2.",
  },
  {
    id: "himalayas",
    label: "Himalayas Remote Jobs API",
    kind: "remote_feed",
    requiresBoard: false,
    endpointTemplate: "https://himalayas.app/jobs/api?limit=50",
    docsUrl: "https://himalayas.app/api",
    licenseNote: "Official public remote jobs JSON API.",
  },
];

const CHANNEL_MAP = new Map<string, JobChannelDef>(
  JOB_CHANNELS.map((c) => [c.id, c])
);

export function getJobChannelDef(id: string): JobChannelDef | null {
  return CHANNEL_MAP.get(id.trim().toLowerCase()) ?? null;
}

export type ChannelReadStatus =
  | "OK"
  | "INVALID_BOARD"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "UNAVAILABLE";

export interface ReadJobChannelInput {
  channelId: string;
  board?: string | null | undefined;
  limit?: number | undefined;
  search?: string | null | undefined;
  fetchImpl?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
  nowMs?: number | undefined;
}

export interface ReadJobChannelResult {
  channelId: string;
  board: string | null;
  endpointUrl: string | null;
  status: ChannelReadStatus;
  httpStatus: number | null;
  fetchedCount: number;
  acceptedCount: number;
  rejectedCount: number;
  jobs: PublicJobRecord[];
  companies: PublicCompanyRecord[];
  checkedAt: string;
  error?: string | undefined;
}

export interface SyncJobChannelInput {
  db: ID1Database;
  channelId: string;
  board?: string | null | undefined;
  limit?: number | undefined;
  search?: string | null | undefined;
  dryRun?: boolean | undefined;
  statementBudgetLimit?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
  nowMs?: number | undefined;
}

export interface SyncJobChannelResult {
  read: Omit<ReadJobChannelResult, "jobs" | "companies">;
  dryRun: boolean;
  ingested: PublicDataIngestResult | null;
}

function cleanText(raw: string | null | undefined, maxLen = 300): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(EMAIL_RE, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

function stripTracking(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_PARAM_RE.test(key)) parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 110);
}

function mapEmploymentType(
  raw: string | null | undefined
): PublicJobRecord["employmentType"] {
  const s = (raw ?? "").toLowerCase().replace(/_/g, "-");
  if (/\b(?:intern|interns|internship|werkstudent|co-op)\b/.test(s)) return "internship";
  if (s.includes("contract") || s.includes("freelance")) return "contract";
  if (s.includes("part")) return "part-time";
  if (s.includes("full") || s.includes("permanent") || !s) return "full-time";
  return "other";
}

function toIsoDate(raw: unknown, fallbackIso: string): string {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    const d = new Date(ms);
    if (Number.isFinite(d.getTime())) return d.toISOString();
  }
  if (typeof raw === "string" && raw.trim()) {
    const ms = Date.parse(raw.trim());
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return fallbackIso;
}

function extractDomain(rawUrl: string, fallbackSlug: string): string {
  try {
    const host = normalizeDomain(new URL(rawUrl).hostname);
    if (host && host.includes(".")) return host;
  } catch {
    // Fallback below.
  }
  const slug = fallbackSlug.toLowerCase().replace(/[^a-z0-9-]/g, "") || "employer";
  return `${slug}.example`;
}

function mapUsRegion(isRemote: boolean, remoteScope: string, location: string): PublicJobRecord["usRegion"] {
  if (isRemote && remoteScope === "worldwide") return "remote";
  if (/\b(IL|OH|MI|MN|WI|IN|MO|IA|KS|NE|ND|SD|Chicago|Columbus|Cleveland|Minneapolis|Detroit|Indianapolis|Madison)\b/i.test(location)) {
    return "midwest";
  }
  if (isRemote) return "remote";
  return "other";
}

function buildUrlForChannel(def: JobChannelDef, board: string | null, limit: number): string | null {
  switch (def.id) {
    case "greenhouse":
      return board ? `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs?content=true` : null;
    case "lever":
      return board ? `https://api.lever.co/v0/postings/${encodeURIComponent(board)}?mode=json` : null;
    case "ashby":
      return board ? `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}` : null;
    case "remotive":
      return `https://remotive.com/api/remote-jobs?limit=${Math.min(50, limit)}`;
    case "arbeitnow":
      return "https://www.arbeitnow.com/api/job-board-api";
    case "jobicy":
      return `https://jobicy.com/api/v2/remote-jobs?count=${Math.min(50, limit)}`;
    case "himalayas":
      return `https://himalayas.app/jobs/api?limit=${Math.min(50, limit)}`;
  }
}

interface RawParsedRole {
  externalId: string;
  companyName: string;
  companyWebsite?: string | null;
  title: string;
  location: string;
  department?: string | null;
  employmentTypeRaw?: string | null;
  summary?: string | null;
  applyUrl: string;
  skills?: string[];
  postedAt?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
}

function parseChannelPayload(
  def: JobChannelDef,
  board: string | null,
  payload: unknown,
  nowIso: string
): RawParsedRole[] {
  if (!payload || typeof payload !== "object") return [];
  const rec = payload as Record<string, unknown>;
  const out: RawParsedRole[] = [];

  if (def.id === "greenhouse") {
    const items = Array.isArray(rec["jobs"]) ? rec["jobs"] : [];
    const companyName = board ?? "Greenhouse Employer";
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const j = raw as Record<string, unknown>;
      const loc = (j["location"] as Record<string, unknown> | undefined)?.["name"];
      const depts = Array.isArray(j["departments"]) ? j["departments"] : [];
      const firstDept = (depts[0] as Record<string, unknown> | undefined)?.["name"];
      out.push({
        externalId: String(j["id"] ?? ""),
        companyName,
        companyWebsite: `https://job-boards.greenhouse.io/${board ?? ""}`,
        title: String(j["title"] ?? ""),
        location: typeof loc === "string" && loc.trim() ? loc : "United States",
        department: typeof firstDept === "string" ? firstDept : null,
        summary: typeof j["content"] === "string" ? j["content"] : null,
        applyUrl: String(j["absolute_url"] ?? ""),
        postedAt: toIsoDate(j["updated_at"], nowIso),
      });
    }
    return out;
  }

  if (def.id === "lever") {
    const items = Array.isArray(payload) ? payload : [];
    const companyName = board ?? "Lever Employer";
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const j = raw as Record<string, unknown>;
      const cats = (j["categories"] as Record<string, unknown> | undefined) ?? {};
      const workplace = typeof j["workplaceType"] === "string" ? j["workplaceType"] : "";
      const locRaw = typeof cats["location"] === "string" ? cats["location"] : "";
      const location = locRaw || (workplace === "remote" ? "Remote" : "United States");
      out.push({
        externalId: String(j["id"] ?? ""),
        companyName,
        companyWebsite: `https://jobs.lever.co/${board ?? ""}`,
        title: String(j["text"] ?? ""),
        location,
        department: typeof cats["team"] === "string" ? cats["team"] : null,
        employmentTypeRaw: typeof cats["commitment"] === "string" ? cats["commitment"] : null,
        summary: typeof j["descriptionPlain"] === "string" ? j["descriptionPlain"] : null,
        applyUrl: String(j["hostedUrl"] ?? j["applyUrl"] ?? ""),
        postedAt: toIsoDate(j["createdAt"], nowIso),
      });
    }
    return out;
  }

  if (def.id === "ashby") {
    const items = Array.isArray(rec["jobs"]) ? rec["jobs"] : [];
    const companyName = board ?? "Ashby Employer";
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const j = raw as Record<string, unknown>;
      const isRemote = j["isRemote"] === true;
      const loc = typeof j["location"] === "string" && j["location"].trim()
        ? j["location"]
        : isRemote
          ? "Remote"
          : "United States";
      out.push({
        externalId: String(j["id"] ?? j["jobUrl"] ?? ""),
        companyName,
        companyWebsite: `https://jobs.ashbyhq.com/${board ?? ""}`,
        title: String(j["title"] ?? ""),
        location: isRemote && !/remote/i.test(loc) ? `Remote (${loc})` : loc,
        department: typeof j["department"] === "string" ? j["department"] : null,
        employmentTypeRaw: typeof j["employmentType"] === "string" ? j["employmentType"] : null,
        summary: typeof j["descriptionPlain"] === "string" ? j["descriptionPlain"] : null,
        applyUrl: String(j["jobUrl"] ?? j["applyUrl"] ?? ""),
        postedAt: toIsoDate(j["publishedAt"], nowIso),
      });
    }
    return out;
  }

  if (def.id === "remotive") {
    const items = Array.isArray(rec["jobs"]) ? rec["jobs"] : [];
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const j = raw as Record<string, unknown>;
      out.push({
        externalId: String(j["id"] ?? ""),
        companyName: String(j["company_name"] ?? ""),
        title: String(j["title"] ?? ""),
        location: String(j["candidate_required_location"] ?? "Remote"),
        department: typeof j["category"] === "string" ? j["category"] : null,
        employmentTypeRaw: typeof j["job_type"] === "string" ? j["job_type"] : null,
        summary: typeof j["description"] === "string" ? j["description"] : null,
        applyUrl: String(j["url"] ?? ""),
        skills: Array.isArray(j["tags"]) ? j["tags"].map(String).slice(0, 12) : [],
        postedAt: toIsoDate(j["publication_date"], nowIso),
      });
    }
    return out;
  }

  if (def.id === "arbeitnow") {
    const items = Array.isArray(rec["data"]) ? rec["data"] : [];
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const j = raw as Record<string, unknown>;
      const loc = String(j["location"] ?? (j["remote"] === true ? "Remote" : "Europe"));
      out.push({
        externalId: String(j["slug"] ?? j["url"] ?? ""),
        companyName: String(j["company_name"] ?? ""),
        title: String(j["title"] ?? ""),
        location: j["remote"] === true && !/remote/i.test(loc) ? `Remote (${loc})` : loc,
        employmentTypeRaw: Array.isArray(j["job_types"]) ? String(j["job_types"][0] ?? "") : null,
        summary: typeof j["description"] === "string" ? j["description"] : null,
        applyUrl: String(j["url"] ?? ""),
        skills: Array.isArray(j["tags"]) ? j["tags"].map(String).slice(0, 12) : [],
        postedAt: toIsoDate(j["created_at"], nowIso),
      });
    }
    return out;
  }

  if (def.id === "jobicy") {
    const items = Array.isArray(rec["jobs"]) ? rec["jobs"] : [];
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const j = raw as Record<string, unknown>;
      const min = typeof j["annualSalaryMin"] === "number" && j["annualSalaryMin"] > 0 ? Math.round(j["annualSalaryMin"]) : null;
      const max = typeof j["annualSalaryMax"] === "number" && j["annualSalaryMax"] > 0 ? Math.round(j["annualSalaryMax"]) : null;
      const cur = typeof j["salaryCurrency"] === "string" && /^[A-Z]{3}$/.test(j["salaryCurrency"]) ? j["salaryCurrency"] : null;
      out.push({
        externalId: String(j["id"] ?? j["url"] ?? ""),
        companyName: String(j["companyName"] ?? ""),
        title: String(j["jobTitle"] ?? ""),
        location: String(j["jobGeo"] ?? "Worldwide"),
        employmentTypeRaw: Array.isArray(j["jobType"]) ? String(j["jobType"][0] ?? "") : String(j["jobType"] ?? ""),
        summary: typeof j["jobExcerpt"] === "string" ? j["jobExcerpt"] : typeof j["jobDescription"] === "string" ? j["jobDescription"] : null,
        applyUrl: String(j["url"] ?? ""),
        postedAt: toIsoDate(j["pubDate"], nowIso),
        salaryMin: min,
        salaryMax: max,
        salaryCurrency: min || max ? cur ?? "USD" : null,
      });
    }
    return out;
  }

  if (def.id === "himalayas") {
    const items = Array.isArray(rec["jobs"]) ? rec["jobs"] : [];
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const j = raw as Record<string, unknown>;
      const locList = Array.isArray(j["locationRestrictions"]) ? j["locationRestrictions"].map(String).filter(Boolean) : [];
      const min = typeof j["minSalary"] === "number" && j["minSalary"] > 0 ? Math.round(j["minSalary"]) : null;
      const max = typeof j["maxSalary"] === "number" && j["maxSalary"] > 0 ? Math.round(j["maxSalary"]) : null;
      const cur = typeof j["currency"] === "string" && /^[A-Z]{3}$/.test(j["currency"]) ? j["currency"] : null;
      out.push({
        externalId: String(j["guid"] ?? j["applicationLink"] ?? ""),
        companyName: String(j["companyName"] ?? ""),
        title: String(j["title"] ?? ""),
        location: locList.length > 0 ? `Remote (${locList.slice(0, 3).join(", ")})` : "Worldwide",
        employmentTypeRaw: typeof j["employmentType"] === "string" ? j["employmentType"] : null,
        summary: typeof j["excerpt"] === "string" ? j["excerpt"] : typeof j["description"] === "string" ? j["description"] : null,
        applyUrl: String(j["applicationLink"] ?? j["guid"] ?? ""),
        skills: Array.isArray(j["categories"]) ? j["categories"].map(String).slice(0, 12) : [],
        postedAt: toIsoDate(j["pubDate"], nowIso),
        salaryMin: min,
        salaryMax: max,
        salaryCurrency: min || max ? cur ?? "USD" : null,
      });
    }
    return out;
  }

  return out;
}

export async function readJobChannel(
  input: ReadJobChannelInput
): Promise<ReadJobChannelResult> {
  const nowMs = input.nowMs ?? Date.now();
  const checkedAt = new Date(nowMs).toISOString();
  const def = getJobChannelDef(input.channelId);
  if (!def) {
    return {
      channelId: input.channelId,
      board: null,
      endpointUrl: null,
      status: "NOT_FOUND",
      httpStatus: null,
      fetchedCount: 0,
      acceptedCount: 0,
      rejectedCount: 0,
      jobs: [],
      companies: [],
      checkedAt,
      error: `Unknown channel: ${input.channelId}`,
    };
  }

  const limit = Math.max(1, Math.min(50, Math.round(input.limit ?? 20)));
  const boardRaw = (input.board ?? "").trim();
  const board = def.requiresBoard ? boardRaw : null;

  if (def.requiresBoard && (!board || !BOARD_SLUG_RE.test(board))) {
    return {
      channelId: def.id,
      board: board || null,
      endpointUrl: null,
      status: "INVALID_BOARD",
      httpStatus: null,
      fetchedCount: 0,
      acceptedCount: 0,
      rejectedCount: 0,
      jobs: [],
      companies: [],
      checkedAt,
      error: `Channel '${def.id}' requires a valid board slug matching /^[a-z0-9][a-z0-9_-]{0,62}$/i`,
    };
  }

  const endpointUrl = buildUrlForChannel(def, board, limit);
  if (!endpointUrl) {
    return {
      channelId: def.id,
      board,
      endpointUrl: null,
      status: "INVALID_BOARD",
      httpStatus: null,
      fetchedCount: 0,
      acceptedCount: 0,
      rejectedCount: 0,
      jobs: [],
      companies: [],
      checkedAt,
    };
  }

  const fetchFn = input.fetchImpl ?? globalThis.fetch;
  const timeoutMs = Math.max(1_000, Math.min(input.timeoutMs ?? CHANNEL_TIMEOUT_MS, 15_000));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let httpStatus: number | null = null;
  let payload: unknown;
  try {
    const res = await fetchFn(endpointUrl, {
      method: "GET",
      signal: controller.signal,
      headers: {
        "User-Agent": "OffRadarJob-ChannelConnector/1.0 (+https://jobs.ai-kit.net)",
        Accept: "application/json",
      },
    });
    httpStatus = res.status;
    if (res.status === 404) {
      return {
        channelId: def.id,
        board,
        endpointUrl,
        status: "NOT_FOUND",
        httpStatus,
        fetchedCount: 0,
        acceptedCount: 0,
        rejectedCount: 0,
        jobs: [],
        companies: [],
        checkedAt,
      };
    }
    if (res.status === 403 || res.status === 429) {
      return {
        channelId: def.id,
        board,
        endpointUrl,
        status: "RATE_LIMITED",
        httpStatus,
        fetchedCount: 0,
        acceptedCount: 0,
        rejectedCount: 0,
        jobs: [],
        companies: [],
        checkedAt,
      };
    }
    if (res.status !== 200) {
      return {
        channelId: def.id,
        board,
        endpointUrl,
        status: "UNAVAILABLE",
        httpStatus,
        fetchedCount: 0,
        acceptedCount: 0,
        rejectedCount: 0,
        jobs: [],
        companies: [],
        checkedAt,
        error: `Unexpected HTTP ${res.status}`,
      };
    }
    const rawText = await res.text();
    if (rawText.length > CHANNEL_MAX_BYTES) {
      return {
        channelId: def.id,
        board,
        endpointUrl,
        status: "UNAVAILABLE",
        httpStatus,
        fetchedCount: 0,
        acceptedCount: 0,
        rejectedCount: 0,
        jobs: [],
        companies: [],
        checkedAt,
        error: "Response exceeded 2 MB safety cap",
      };
    }
    payload = JSON.parse(rawText);
  } catch (err) {
    return {
      channelId: def.id,
      board,
      endpointUrl,
      status: "UNAVAILABLE",
      httpStatus,
      fetchedCount: 0,
      acceptedCount: 0,
      rejectedCount: 0,
      jobs: [],
      companies: [],
      checkedAt,
      error: err instanceof Error ? err.name || err.message : "fetch_error",
    };
  } finally {
    clearTimeout(timer);
  }

  const parsedRoles = parseChannelPayload(def, board, payload, checkedAt);
  const searchLower = (input.search ?? "").trim().toLowerCase();

  const jobs: PublicJobRecord[] = [];
  const companyMap = new Map<string, PublicCompanyRecord>();
  let rejectedCount = 0;

  for (const role of parsedRoles) {
    const title = cleanText(role.title, 180);
    const companyName = cleanText(role.companyName, 120);
    if (!title || !companyName) {
      rejectedCount += 1;
      continue;
    }

    if (searchLower) {
      const hay = `${title} ${companyName} ${role.location} ${role.summary ?? ""}`.toLowerCase();
      if (!hay.includes(searchLower)) continue;
    }

    const cleanApply = stripTracking(role.applyUrl);
    if (!cleanApply) {
      rejectedCount += 1;
      continue;
    }
    let applyHost = "";
    try {
      applyHost = new URL(cleanApply).hostname;
    } catch {
      rejectedCount += 1;
      continue;
    }
    if (isIgnoredSourceDomain(applyHost) || !validateApplyUrl(cleanApply).ok) {
      rejectedCount += 1;
      continue;
    }
    if (nonJobReason({ title, department: role.department ?? null, applyTarget: cleanApply }) !== null) {
      rejectedCount += 1;
      continue;
    }

    const location = cleanText(role.location, 160) ?? "Remote";
    const summary = cleanText(role.summary, 320);
    const remoteClass = classifyRemoteWork({
      title,
      location,
      description: summary,
    });
    const employmentType = mapEmploymentType(role.employmentTypeRaw);
    const seniorityLevel = inferSeniority(title);
    const techCategory = inferTechCategory(title, role.skills ?? []);
    const companyDomain =
      def.requiresBoard && board
        ? `${board.toLowerCase()}.${def.id === "ashby" ? "ashbyhq.com" : def.id === "lever" ? "lever.co" : "greenhouse.io"}`
        : extractDomain(role.companyWebsite ?? cleanApply, companyName);
    const sourceId = `channel-${def.id}`;
    const jobId = normalizeId(`${def.id}-${board ?? "feed"}-${role.externalId || title}`);
    if (!jobId) {
      rejectedCount += 1;
      continue;
    }

    const salaryMin =
      role.salaryMin && role.salaryMax && role.salaryMin > role.salaryMax
        ? role.salaryMax
        : role.salaryMin ?? null;
    const salaryMax =
      role.salaryMin && role.salaryMax && role.salaryMin > role.salaryMax
        ? role.salaryMin
        : role.salaryMax ?? null;
    const salaryCurrency = salaryMin || salaryMax ? role.salaryCurrency ?? "USD" : null;

    const usRegion = mapUsRegion(remoteClass.isRemote, remoteClass.remoteScope, location);

    const jobRecord: PublicJobRecord = {
      id: jobId,
      companyName,
      companyDomain,
      title,
      location,
      isRemote: remoteClass.isRemote,
      remoteScope: remoteClass.remoteScope,
      employmentType,
      seniorityLevel,
      techCategory,
      isTechRole: true,
      isAsyncFriendly: remoteClass.isAsyncFriendly,
      usRegion,
      applyType: "url",
      applyTarget: cleanApply,
      summary,
      skills: (role.skills ?? []).map((s) => s.trim().slice(0, 40)).filter(Boolean).slice(0, 20),
      salaryMin,
      salaryMax,
      salaryCurrency,
      postedAt: role.postedAt ?? checkedAt,
      sourceId,
      sourceRepo: `channel:${def.id}`,
      sourceUrl: cleanApply,
      license: "CC0-1.0",
      attribution: `${def.label}${board ? ` (${board})` : ""}`,
      contributor: null,
      verifiedAt: checkedAt,
      status: "open",
    };

    jobs.push(jobRecord);

    const companyId = normalizeId(`co-${companyDomain}`);
    if (companyId && !companyMap.has(companyId)) {
      const websiteUrl = role.companyWebsite && stripTracking(role.companyWebsite)
        ? stripTracking(role.companyWebsite)!
        : `https://${companyDomain}`;
      companyMap.set(companyId, {
        id: companyId,
        name: companyName,
        domain: companyDomain,
        websiteUrl,
        careersUrl: cleanApply,
        description: null,
        locationHint: location,
        techStack: jobRecord.skills.slice(0, 12),
        headcountEstimate: null,
        usRegion,
        remoteFriendly: remoteClass.isRemote,
        sourceId,
        sourceRepo: `channel:${def.id}`,
        sourceUrl: websiteUrl,
        license: "CC0-1.0",
        attribution: `${def.label}${board ? ` (${board})` : ""}`,
        contributor: null,
        verifiedAt: checkedAt,
        updatedAt: checkedAt,
      });
    }

    if (jobs.length >= limit) break;
  }

  return {
    channelId: def.id,
    board,
    endpointUrl,
    status: "OK",
    httpStatus,
    fetchedCount: parsedRoles.length,
    acceptedCount: jobs.length,
    rejectedCount,
    jobs,
    companies: Array.from(companyMap.values()),
    checkedAt,
  };
}

export async function syncJobChannelToDb(
  input: SyncJobChannelInput
): Promise<SyncJobChannelResult> {
  const dryRun = input.dryRun !== false;
  const read = await readJobChannel({
    channelId: input.channelId,
    board: input.board,
    limit: input.limit,
    search: input.search,
    fetchImpl: input.fetchImpl,
    timeoutMs: input.timeoutMs,
    nowMs: input.nowMs,
  });

  const { jobs, companies, ...readMeta } = read;
  if (read.status !== "OK" || read.acceptedCount === 0) {
    return { read: readMeta, dryRun, ingested: null };
  }

  const ingested = await ingestPublicDataRecords({
    db: input.db,
    companies,
    jobs,
    dryRun,
    statementBudgetLimit: input.statementBudgetLimit ?? DEFAULT_STATEMENT_BUDGET,
    nowMs: input.nowMs,
    allowGenericApplyPath: false,
  });

  return { read: readMeta, dryRun, ingested };
}
