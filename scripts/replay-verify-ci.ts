/**
 * CI-only live ATS replay-verify runner (#129).
 *
 * Reads candidate postings from NDJSON (default: data/published/jobs.ndjson),
 * runs bounded SSRF-safe replay verification, and prints JSON summary.
 * Never mutates remote D1 and never bypasses bot challenges.
 *
 * Usage:
 *   npm run trust:replay-verify -- --limit 10
 *   npm run trust:replay-verify -- --input data/published/jobs.ndjson --limit 20
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  runReplayVerifyBatch,
  type ReplayCandidate,
} from "../src/quality/replay-verify.js";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return undefined;
}

function loadCandidates(inputPath: string, limit: number): ReplayCandidate[] {
  if (!existsSync(inputPath)) {
    throw new Error(`Input file not found: ${inputPath}`);
  }
  const text = readFileSync(inputPath, "utf8");
  const out: ReplayCandidate[] = [];
  for (const line of text.split("\n")) {
    if (out.length >= limit) break;
    if (!line.trim()) continue;
    const row = JSON.parse(line) as Record<string, unknown>;
    const applyTarget = typeof row["applyTarget"] === "string" ? row["applyTarget"] : "";
    const title = typeof row["title"] === "string" ? row["title"] : "";
    const id = typeof row["id"] === "string" ? row["id"] : `row_${out.length}`;
    if (!applyTarget || !title) continue;
    out.push({
      id,
      title,
      companyName: typeof row["companyName"] === "string" ? row["companyName"] : null,
      companyDomain: typeof row["companyDomain"] === "string" ? row["companyDomain"] : null,
      applyTarget,
    });
  }
  return out;
}

async function main(): Promise<void> {
  const inputPath = resolve(getArg("--input") ?? "data/published/jobs.ndjson");
  const rawLimit = Number(getArg("--limit") ?? "10");
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(Math.floor(rawLimit), 100)) : 10;

  const candidates = loadCandidates(inputPath, limit);
  const summary = await runReplayVerifyBatch(candidates, {
    fetchImpl: globalThis.fetch,
    timeoutMs: 8_000,
  });

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
