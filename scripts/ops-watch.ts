/**
 * Weekly multi-ecosystem OSS job-data, runtime dependency, and MCP spec tracker (#131).
 *
 * Uses bounded timeouts, optional conditional ETag headers, and unauthenticated
 * fallback when a repo-scoped GITHUB_TOKEN receives 401/403/404 on public repos.
 * Zero secrets are ever logged or written to Markdown/JSON outputs.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { RUL_SQLITE_WASM_VERSION } from "../src/analytics/rul-sqlite-runtime.js";
import {
  buildOpsWatchReport,
  classifyRepoWatchResult,
  classifyTagWatchResult,
  formatOpsWatchMarkdown,
  type OpsWatchEntry,
} from "../src/public-data/ops-watch.js";
import { SourceRegistryFileSchema } from "../src/public-data/schemas.js";
import type { SourceTrustSnapshot } from "../src/public-data/source-trust.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const MCP_SPEC_PINNED_VERSION = "2026-07-28";
const USER_AGENT = "OffRadarJob-OpsWatch/1.0 (+https://jobs.ai-kit.net)";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return undefined;
}

interface FetchJsonResult {
  httpStatus: number | null;
  etag?: string | undefined;
  body?: Record<string, unknown> | undefined;
  error?: string | undefined;
}

async function fetchJsonWithFallback(
  url: string,
  opts: { githubToken?: string | undefined; etag?: string | undefined }
): Promise<FetchJsonResult> {
  const doRequest = async (useToken: boolean): Promise<FetchJsonResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try {
      const headers: Record<string, string> = {
        Accept: "application/vnd.github+json",
        "User-Agent": USER_AGENT,
      };
      if (useToken && opts.githubToken) {
        headers["Authorization"] = `Bearer ${opts.githubToken}`;
      }
      if (opts.etag) {
        headers["If-None-Match"] = opts.etag;
      }
      const res = await fetch(url, { headers, signal: controller.signal });
      const etag = res.headers.get("etag") ?? undefined;
      if (res.status === 304) {
        return { httpStatus: 304, ...(etag ? { etag } : {}) };
      }
      if (!res.ok) {
        return {
          httpStatus: res.status,
          ...(etag ? { etag } : {}),
          error: `HTTP ${res.status}`,
        };
      }
      const body = (await res.json()) as Record<string, unknown>;
      return { httpStatus: res.status, ...(etag ? { etag } : {}), body };
    } catch (err) {
      return {
        httpStatus: null,
        error: err instanceof Error ? err.name : "fetch_error",
      };
    } finally {
      clearTimeout(timer);
    }
  };

  const first = await doRequest(Boolean(opts.githubToken));
  if (
    opts.githubToken &&
    (first.httpStatus === 401 || first.httpStatus === 403 || first.httpStatus === 404)
  ) {
    return doRequest(false);
  }
  return first;
}

async function main(): Promise<void> {
  const registryPath = resolve(getArg("--registry") ?? "data/registry/sources.json");
  const trustPath = resolve(getArg("--trust") ?? "data/trust/source-trust-v1.json");
  const outputMd = getArg("--output-md");
  const outputJson = getArg("--output-json");
  const etagsPath = getArg("--etags");
  const githubToken = process.env["GITHUB_TOKEN"] || undefined;

  const rawRegistry: unknown = JSON.parse(readFileSync(registryPath, "utf8"));
  const registry = SourceRegistryFileSchema.parse(rawRegistry);
  const trust: SourceTrustSnapshot | null = existsSync(trustPath)
    ? (JSON.parse(readFileSync(trustPath, "utf8")) as SourceTrustSnapshot)
    : null;
  const trustById = new Map((trust?.sources ?? []).map((s) => [s.sourceId, s]));

  const etags: Record<string, string> =
    etagsPath && existsSync(etagsPath)
      ? (JSON.parse(readFileSync(etagsPath, "utf8")) as Record<string, string>)
      : {};
  const nextEtags: Record<string, string> = { ...etags };
  const entries: OpsWatchEntry[] = [];

  for (const src of registry.sources) {
    if (!src.enabled || !src.repo.includes("/")) continue;
    const isSelf = src.adapter === "offradar_public_api";
    const prior = trustById.get(src.id);
    const expectedSha = isSelf ? null : prior?.pinnedSha ?? null;
    const repoUrl = `https://api.github.com/repos/${src.repo}`;
    const repoRes = await fetchJsonWithFallback(repoUrl, {
      githubToken,
      etag: etags[repoUrl],
    });
    if (repoRes.etag) nextEtags[repoUrl] = repoRes.etag;

    if (repoRes.httpStatus === 200 && repoRes.body) {
      const licObj = repoRes.body["license"] as { spdx_id?: string | null } | null | undefined;
      const defaultBranch = String(repoRes.body["default_branch"] ?? prior?.defaultBranch ?? "main");
      let observedSha: string | null = null;
      if (!isSelf) {
        const refUrl = `https://api.github.com/repos/${src.repo}/commits/${encodeURIComponent(defaultBranch)}`;
        const refRes = await fetchJsonWithFallback(refUrl, { githubToken });
        if (refRes.httpStatus === 200 && refRes.body && typeof refRes.body["sha"] === "string") {
          observedSha = refRes.body["sha"];
        }
      }
      entries.push(
        classifyRepoWatchResult({
          target: `${src.id} (${src.repo})`,
          expectedLicense: src.license,
          expectedSha,
          httpStatus: repoRes.httpStatus,
          archived: repoRes.body["archived"] === true,
          observedLicense: licObj?.spdx_id ?? null,
          observedSha,
          etag: repoRes.etag,
        })
      );
    } else {
      entries.push(
        classifyRepoWatchResult({
          target: `${src.id} (${src.repo})`,
          expectedLicense: src.license,
          expectedSha,
          httpStatus: repoRes.httpStatus,
          etag: repoRes.etag,
          error: repoRes.error,
        })
      );
    }
  }

  // Runtime dependency release check: AIKitLLC/rul-sqlite
  const rulUrl = "https://api.github.com/repos/AIKitLLC/rul-sqlite/releases/latest";
  const rulRes = await fetchJsonWithFallback(rulUrl, { githubToken, etag: etags[rulUrl] });
  if (rulRes.etag) nextEtags[rulUrl] = rulRes.etag;
  entries.push(
    classifyTagWatchResult({
      target: "AIKitLLC/rul-sqlite",
      category: "runtime_dependency",
      expectedTag: RUL_SQLITE_WASM_VERSION,
      httpStatus: rulRes.httpStatus,
      observedTag:
        rulRes.httpStatus === 200 && rulRes.body && typeof rulRes.body["tag_name"] === "string"
          ? rulRes.body["tag_name"]
          : null,
      etag: rulRes.etag,
      error: rulRes.error,
    })
  );

  // MCP specification release check
  const mcpUrl = "https://api.github.com/repos/modelcontextprotocol/modelcontextprotocol/releases/latest";
  const mcpRes = await fetchJsonWithFallback(mcpUrl, { githubToken, etag: etags[mcpUrl] });
  if (mcpRes.etag) nextEtags[mcpUrl] = mcpRes.etag;
  entries.push(
    classifyTagWatchResult({
      target: "modelcontextprotocol/modelcontextprotocol",
      category: "mcp_spec",
      expectedTag: MCP_SPEC_PINNED_VERSION,
      httpStatus: mcpRes.httpStatus,
      observedTag:
        mcpRes.httpStatus === 200 && mcpRes.body && typeof mcpRes.body["tag_name"] === "string"
          ? mcpRes.body["tag_name"]
          : null,
      etag: mcpRes.etag,
      error: mcpRes.error,
    })
  );

  const report = buildOpsWatchReport(entries);
  const markdown = formatOpsWatchMarkdown(report);

  if (outputMd) {
    mkdirSync(dirname(resolve(outputMd)), { recursive: true });
    writeFileSync(resolve(outputMd), markdown, "utf8");
  }
  if (outputJson) {
    mkdirSync(dirname(resolve(outputJson)), { recursive: true });
    writeFileSync(resolve(outputJson), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }
  if (etagsPath) {
    mkdirSync(dirname(resolve(etagsPath)), { recursive: true });
    writeFileSync(resolve(etagsPath), `${JSON.stringify(nextEtags, null, 2)}\n`, "utf8");
  }

  console.log(
    `ops-watch complete: ${entries.length} checks ` +
      `(UNCHANGED=${report.summary.UNCHANGED}, DRIFT=${report.summary.DRIFT}, ` +
      `ARCHIVED=${report.summary.ARCHIVED}, LICENSE_CHANGE=${report.summary.LICENSE_CHANGE}, ` +
      `UNATTESTED=${report.summary.UNATTESTED}, RATE_LIMITED=${report.summary.RATE_LIMITED}, ` +
      `UNKNOWN=${report.summary.UNKNOWN}).`
  );
}

main().catch((err) => {
  console.log(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
