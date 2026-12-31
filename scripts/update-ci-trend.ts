/**
 * Appends a zero-secret quality trend snapshot from `data/published/manifest.json`
 * into a versioned >=90-day `history.json` file (and optional compacted
 * `gzip+base64` sidecar), preserving missing scoreboard metrics as `null`
 * (never fabricating 0% or PASS).
 *
 * Strictly read-only with respect to repository source and production systems.
 *
 * Usage:
 *   npm run ci:trend -- --history /tmp/history.json
 *   npm run ci:trend -- --history /tmp/history.json --compact-out /tmp/history.gz.json
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  appendQualityTrendHistory,
  compactPayloadGzipBase64,
  createEmptyTrendHistory,
  type QualityTrendHistory,
} from "../src/ci/trend-store.js";
import { PublicDatasetManifestSchema } from "../src/public-data/schemas.js";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return undefined;
}

function main(): void {
  const manifestPath = resolve(getArg("--manifest") ?? "data/published/manifest.json");
  const historyPath = resolve(getArg("--history") ?? "data/.cache/ci-trend-history.json");
  const compactOut = getArg("--compact-out");
  const commitSha = (getArg("--sha") ?? process.env["GITHUB_SHA"] ?? "unknown").slice(0, 12);

  const manifestRaw: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  const manifest = PublicDatasetManifestSchema.parse(manifestRaw);

  const existing: QualityTrendHistory = existsSync(historyPath)
    ? (JSON.parse(readFileSync(historyPath, "utf8")) as QualityTrendHistory)
    : createEmptyTrendHistory();

  const point = {
    recordedAt: manifest.generatedAt,
    commitSha,
    companiesCount: manifest.counts.companies,
    jobsCount: manifest.counts.jobs,
    cleanPct: null,
    duplicatePct: null,
    nonJobPct: null,
    unverified14dPct: null,
    deadLinkPct: null,
  };

  const next = appendQualityTrendHistory(existing, point);
  const jsonText = `${JSON.stringify(next, null, 2)}\n`;

  mkdirSync(dirname(historyPath), { recursive: true });
  writeFileSync(historyPath, jsonText, "utf8");

  if (compactOut) {
    const compacted = compactPayloadGzipBase64(jsonText);
    const outPath = resolve(compactOut);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(compacted, null, 2)}\n`, "utf8");
  }

  console.log(
    JSON.stringify({
      ok: true,
      historyPath,
      entries: next.entries.length,
      retentionDays: next.retentionDays,
      recordedAt: point.recordedAt,
      commitSha: point.commitSha,
      companiesCount: point.companiesCount,
      jobsCount: point.jobsCount,
    })
  );
}

main();
