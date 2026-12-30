/**
 * Pure multi-ecosystem OSS job-data, ATS API, runtime dependency, and MCP spec
 * drift watcher helpers (#131).
 *
 * Strictly zero fabrication:
 * - HTTP 429 -> RATE_LIMITED
 * - HTTP 401/403 -> UNATTESTED
 * - HTTP 404 or network/timeout errors -> UNKNOWN
 * - Archived repo -> ARCHIVED
 * - SPDX license drift or non-permissive license -> LICENSE_CHANGE
 * - Commit SHA / release tag / ATS schema change -> DRIFT
 * - HTTP 200 matching baseline or HTTP 304 ETag hit -> UNCHANGED
 *
 * Worker-safe: zero node:fs imports, zero .json imports, zero runtime network calls.
 */

import { isPermissiveSpdxLicense } from "./schemas.js";

export type OpsWatchStatus =
  | "UNCHANGED"
  | "DRIFT"
  | "ARCHIVED"
  | "LICENSE_CHANGE"
  | "UNATTESTED"
  | "RATE_LIMITED"
  | "UNKNOWN";

export type OpsWatchCategory =
  | "oss_source"
  | "runtime_dependency"
  | "mcp_spec"
  | "ats_endpoint";

export interface OpsWatchEntry {
  target: string;
  category: OpsWatchCategory;
  expected: string;
  observed: string;
  status: OpsWatchStatus;
  httpStatus: number | null;
  detail: string;
  etag?: string | undefined;
}

export interface OpsWatchReport {
  schemaVersion: 1;
  checkedAt: string;
  summary: Record<OpsWatchStatus, number>;
  entries: OpsWatchEntry[];
}

export const OPS_WATCH_TRACKER_MARKER = "<!-- offradarjob-ops-watch-tracker -->";

function classifyHttpErrorStatus(httpStatus: number | null): OpsWatchStatus | null {
  if (httpStatus === null || httpStatus === 0) return "UNKNOWN";
  if (httpStatus === 429) return "RATE_LIMITED";
  if (httpStatus === 401 || httpStatus === 403) return "UNATTESTED";
  if (httpStatus === 404) return "UNKNOWN";
  if (httpStatus < 200 || httpStatus >= 400) return "UNKNOWN";
  return null;
}

function shaMatches(expected: string, observed: string): boolean {
  const exp = expected.trim().toLowerCase();
  const obs = observed.trim().toLowerCase();
  if (!exp || !obs) return false;
  if (exp === obs) return true;
  if (exp.length >= 7 && obs.length >= 7) {
    return obs.startsWith(exp) || exp.startsWith(obs);
  }
  return false;
}

export interface RepoWatchProbeInput {
  target: string;
  expectedLicense: string;
  expectedSha: string | null;
  httpStatus: number | null;
  archived?: boolean | null | undefined;
  observedLicense?: string | null | undefined;
  observedSha?: string | null | undefined;
  etag?: string | undefined;
  error?: string | undefined;
}

export function classifyRepoWatchResult(input: RepoWatchProbeInput): OpsWatchEntry {
  const expected = `${input.expectedLicense}${input.expectedSha ? `@${input.expectedSha.slice(0, 7)}` : ""}`;

  if (input.httpStatus === 304) {
    return {
      target: input.target,
      category: "oss_source",
      expected,
      observed: "304-not-modified",
      status: "UNCHANGED",
      httpStatus: 304,
      detail: "Conditional ETag match (not modified)",
      ...(input.etag ? { etag: input.etag } : {}),
    };
  }

  const httpErr = classifyHttpErrorStatus(input.httpStatus);
  if (httpErr !== null) {
    return {
      target: input.target,
      category: "oss_source",
      expected,
      observed: input.httpStatus ? `http-${input.httpStatus}` : "error",
      status: httpErr,
      httpStatus: input.httpStatus,
      detail: input.error ?? `Upstream returned HTTP ${String(input.httpStatus ?? "none")}`,
    };
  }

  if (input.archived === true) {
    return {
      target: input.target,
      category: "oss_source",
      expected,
      observed: "archived",
      status: "ARCHIVED",
      httpStatus: input.httpStatus,
      detail: "Upstream repository is archived",
      ...(input.etag ? { etag: input.etag } : {}),
    };
  }

  const obsLic = input.observedLicense?.trim() || null;
  if (obsLic && obsLic.toUpperCase() !== "NOASSERTION") {
    if (!isPermissiveSpdxLicense(obsLic) || obsLic !== input.expectedLicense) {
      return {
        target: input.target,
        category: "oss_source",
        expected,
        observed: `${obsLic}${input.observedSha ? `@${input.observedSha.slice(0, 7)}` : ""}`,
        status: "LICENSE_CHANGE",
        httpStatus: input.httpStatus,
        detail: isPermissiveSpdxLicense(obsLic)
          ? `SPDX changed from ${input.expectedLicense} to ${obsLic}`
          : `Non-allowlisted SPDX license detected: ${obsLic}`,
        ...(input.etag ? { etag: input.etag } : {}),
      };
    }
  }

  const obsSha = input.observedSha?.trim() || null;
  if (input.expectedSha && obsSha && !shaMatches(input.expectedSha, obsSha)) {
    return {
      target: input.target,
      category: "oss_source",
      expected,
      observed: `${obsLic ?? input.expectedLicense}@${obsSha.slice(0, 7)}`,
      status: "DRIFT",
      httpStatus: input.httpStatus,
      detail: `Default branch head moved from ${input.expectedSha.slice(0, 7)} to ${obsSha.slice(0, 7)}`,
      ...(input.etag ? { etag: input.etag } : {}),
    };
  }

  return {
    target: input.target,
    category: "oss_source",
    expected,
    observed: `${obsLic ?? input.expectedLicense}${obsSha ? `@${obsSha.slice(0, 7)}` : ""}`,
    status: "UNCHANGED",
    httpStatus: input.httpStatus,
    detail: "License permissive and baseline unchanged",
    ...(input.etag ? { etag: input.etag } : {}),
  };
}

export interface TagWatchProbeInput {
  target: string;
  category: "runtime_dependency" | "mcp_spec";
  expectedTag: string;
  httpStatus: number | null;
  observedTag?: string | null | undefined;
  etag?: string | undefined;
  error?: string | undefined;
}

export function classifyTagWatchResult(input: TagWatchProbeInput): OpsWatchEntry {
  if (input.httpStatus === 304) {
    return {
      target: input.target,
      category: input.category,
      expected: input.expectedTag,
      observed: "304-not-modified",
      status: "UNCHANGED",
      httpStatus: 304,
      detail: "Conditional ETag match (not modified)",
      ...(input.etag ? { etag: input.etag } : {}),
    };
  }

  const httpErr = classifyHttpErrorStatus(input.httpStatus);
  if (httpErr !== null) {
    return {
      target: input.target,
      category: input.category,
      expected: input.expectedTag,
      observed: input.httpStatus ? `http-${input.httpStatus}` : "error",
      status: httpErr,
      httpStatus: input.httpStatus,
      detail: input.error ?? `Upstream returned HTTP ${String(input.httpStatus ?? "none")}`,
    };
  }

  const normExpected = input.expectedTag.replace(/^v/i, "").trim();
  const normObserved = (input.observedTag ?? "").replace(/^v/i, "").trim();
  if (!normObserved) {
    return {
      target: input.target,
      category: input.category,
      expected: input.expectedTag,
      observed: "missing-tag",
      status: "UNKNOWN",
      httpStatus: input.httpStatus,
      detail: "Latest release tag missing in response",
      ...(input.etag ? { etag: input.etag } : {}),
    };
  }

  const isDrift = normExpected !== normObserved;
  return {
    target: input.target,
    category: input.category,
    expected: input.expectedTag,
    observed: input.observedTag!.trim(),
    status: isDrift ? "DRIFT" : "UNCHANGED",
    httpStatus: input.httpStatus,
    detail: isDrift ? `Release changed from ${input.expectedTag} to ${input.observedTag!.trim()}` : "Matches pinned release",
    ...(input.etag ? { etag: input.etag } : {}),
  };
}

export interface AtsProbeInput {
  target: string;
  expectedArrayKey: string;
  httpStatus: number | null;
  payload?: unknown;
  etag?: string | undefined;
  error?: string | undefined;
}

export function classifyAtsProbeResult(input: AtsProbeInput): OpsWatchEntry {
  if (input.httpStatus === 304) {
    return {
      target: input.target,
      category: "ats_endpoint",
      expected: `array:${input.expectedArrayKey}`,
      observed: "304-not-modified",
      status: "UNCHANGED",
      httpStatus: 304,
      detail: "Conditional ETag match (not modified)",
      ...(input.etag ? { etag: input.etag } : {}),
    };
  }

  const httpErr = classifyHttpErrorStatus(input.httpStatus);
  if (httpErr !== null) {
    return {
      target: input.target,
      category: "ats_endpoint",
      expected: `array:${input.expectedArrayKey}`,
      observed: input.httpStatus ? `http-${input.httpStatus}` : "error",
      status: httpErr,
      httpStatus: input.httpStatus,
      detail: input.error ?? `ATS endpoint returned HTTP ${String(input.httpStatus ?? "none")}`,
    };
  }

  const record =
    typeof input.payload === "object" && input.payload !== null && !Array.isArray(input.payload)
      ? (input.payload as Record<string, unknown>)
      : null;
  const arr = record ? record[input.expectedArrayKey] : null;
  if (!Array.isArray(arr)) {
    return {
      target: input.target,
      category: "ats_endpoint",
      expected: `array:${input.expectedArrayKey}`,
      observed: "schema-mismatch",
      status: "DRIFT",
      httpStatus: input.httpStatus,
      detail: `Expected top-level array field "${input.expectedArrayKey}" missing or non-array`,
      ...(input.etag ? { etag: input.etag } : {}),
    };
  }

  return {
    target: input.target,
    category: "ats_endpoint",
    expected: `array:${input.expectedArrayKey}`,
    observed: `array(${arr.length})`,
    status: "UNCHANGED",
    httpStatus: input.httpStatus,
    detail: `Valid ATS JSON schema (${arr.length} items)`,
    ...(input.etag ? { etag: input.etag } : {}),
  };
}

export function buildOpsWatchReport(
  entries: readonly OpsWatchEntry[],
  checkedAt: string = new Date().toISOString()
): OpsWatchReport {
  const summary: Record<OpsWatchStatus, number> = {
    UNCHANGED: 0,
    DRIFT: 0,
    ARCHIVED: 0,
    LICENSE_CHANGE: 0,
    UNATTESTED: 0,
    RATE_LIMITED: 0,
    UNKNOWN: 0,
  };
  for (const e of entries) {
    summary[e.status] += 1;
  }
  const sorted = [...entries].sort(
    (a, b) => a.category.localeCompare(b.category) || a.target.localeCompare(b.target)
  );
  return {
    schemaVersion: 1,
    checkedAt,
    summary,
    entries: sorted,
  };
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function formatOpsWatchMarkdown(report: OpsWatchReport): string {
  const s = report.summary;
  const lines: string[] = [
    OPS_WATCH_TRACKER_MARKER,
    "## Weekly Multi-Ecosystem Ops-Watch Tracker",
    "",
    `- **Checked at**: \`${report.checkedAt}\``,
    `- **Totals**: \`${report.entries.length}\` checks — ` +
      `UNCHANGED \`${s.UNCHANGED}\` · DRIFT \`${s.DRIFT}\` · ARCHIVED \`${s.ARCHIVED}\` · ` +
      `LICENSE_CHANGE \`${s.LICENSE_CHANGE}\` · UNATTESTED \`${s.UNATTESTED}\` · ` +
      `RATE_LIMITED \`${s.RATE_LIMITED}\` · UNKNOWN \`${s.UNKNOWN}\``,
    "",
    "> Zero-fabrication policy: `401`/`403` → `UNATTESTED`, `429` → `RATE_LIMITED`, `404`/timeout → `UNKNOWN`. No automatic merges or deploys.",
    "",
    "| Category | Target | Expected | Observed | Status | HTTP | Detail |",
    "| --- | --- | --- | --- | --- | ---: | --- |",
  ];

  for (const e of report.entries) {
    lines.push(
      `| \`${escapeCell(e.category)}\` | \`${escapeCell(e.target)}\` | \`${escapeCell(e.expected)}\` | \`${escapeCell(e.observed)}\` | **${e.status}** | ${e.httpStatus ?? "n/a"} | ${escapeCell(e.detail)} |`
    );
  }

  return `${lines.join("\n")}\n`;
}
