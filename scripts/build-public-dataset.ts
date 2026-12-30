/**
 * Build canonical published dataset artifacts under data/published/:
 * - companies.ndjson
 * - jobs.ndjson
 * - manifest.json
 *
 * Also refreshes JSON Schemas under data/schemas/ when --schemas is passed.
 *
 * Usage:
 *   npm run public-data:build
 *   npx tsx scripts/build-public-dataset.ts --input data/.cache/gathered.json --schemas
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  buildPublicDataset,
  loadContributionFiles,
  preserveEmptySourcesFromExisting,
  writePublishedDataset,
} from "../src/public-data/builder.js";
import type { GatheredSnapshot } from "../src/public-data/github-gather.js";
import {
  buildMarkdownLists,
  writeMarkdownLists,
} from "../src/public-data/markdown-lists.js";
import {
  buildJsonSchemas,
  type PublicCompanyRecord,
  type PublicJobRecord,
} from "../src/public-data/schemas.js";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return undefined;
}

function readExistingNdjson<T>(filePath: string): T[] {
  if (!existsSync(filePath)) return [];
  const text = readFileSync(filePath, "utf8");
  const out: T[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch {
      // skip invalid line
    }
  }
  return out;
}

function writeSchemas(dataDir: string): void {
  const schemasDir = join(dataDir, "schemas");
  mkdirSync(schemasDir, { recursive: true });
  const schemas = buildJsonSchemas();
  writeFileSync(
    join(schemasDir, "job-submission.schema.json"),
    `${JSON.stringify(schemas.jobSubmission, null, 2)}\n`,
    "utf8"
  );
  writeFileSync(
    join(schemasDir, "company-submission.schema.json"),
    `${JSON.stringify(schemas.companySubmission, null, 2)}\n`,
    "utf8"
  );
  writeFileSync(
    join(schemasDir, "source-registry.schema.json"),
    `${JSON.stringify(schemas.sourceRegistry, null, 2)}\n`,
    "utf8"
  );
  console.log(`Wrote JSON Schemas under ${schemasDir}`);
}

function main(): void {
  const dataDir = resolve(getArg("--data-dir") ?? "data");
  const inputPath = resolve(getArg("--input") ?? join(dataDir, ".cache", "gathered.json"));
  const maxAgeDaysRaw = getArg("--max-age-days");
  const maxJobAgeDays = maxAgeDaysRaw ? Number(maxAgeDaysRaw) : undefined;

  if (process.argv.includes("--schemas")) {
    writeSchemas(dataDir);
    if (process.argv.includes("--schemas-only")) return;
  }

  let companies: PublicCompanyRecord[] = [];
  let jobs: PublicJobRecord[] = [];
  const allowEmptySources = process.argv.includes("--allow-empty-source");
  const existingCompanies = readExistingNdjson<PublicCompanyRecord>(
    join(dataDir, "published", "companies.ndjson")
  );
  const existingJobs = readExistingNdjson<PublicJobRecord>(
    join(dataDir, "published", "jobs.ndjson")
  );

  if (existsSync(inputPath)) {
    const snapshot = JSON.parse(readFileSync(inputPath, "utf8")) as GatheredSnapshot;
    const rawCompanies = snapshot.companies ?? [];
    const rawJobs = snapshot.jobs ?? [];
    console.log(`Loaded gathered snapshot from ${inputPath}: ${rawCompanies.length} companies, ${rawJobs.length} jobs.`);
    const guarded = preserveEmptySourcesFromExisting({
      incomingCompanies: rawCompanies,
      incomingJobs: rawJobs,
      snapshotSources: snapshot.sources,
      existingCompanies,
      existingJobs,
      allowEmptySources,
    });
    companies = guarded.companies;
    jobs = guarded.jobs;
    if (guarded.preservedSources.length > 0) {
      for (const p of guarded.preservedSources) {
        console.log(
          `WARN: Preserved ${p.preservedCompanies} companies, ${p.preservedJobs} jobs for empty source "${p.sourceId}" ` +
            `(reason=${p.reason}, skipped=${p.skipped}, warnings=${p.warningsCount}).`
        );
      }
    }
  } else {
    companies = existingCompanies;
    jobs = existingJobs;
    console.log(`No gathered snapshot at ${inputPath}; reusing existing published records (${companies.length} companies, ${jobs.length} jobs).`);
  }

  const contrib = loadContributionFiles(dataDir);
  if (contrib.errors.length > 0) {
    console.log("ERROR: Invalid contribution files found:");
    for (const e of contrib.errors) console.log(`  - ${e}`);
    process.exit(1);
  }

  const output = buildPublicDataset({
    companies,
    jobs,
    companySubmissions: contrib.companySubmissions,
    jobSubmissions: contrib.jobSubmissions,
    maxJobAgeDays,
  });

  writePublishedDataset(dataDir, output);

  const markdownLists = buildMarkdownLists(output.jobs, output.manifest);
  writeMarkdownLists(dataDir, markdownLists);

  const totalBytes =
    output.manifest.files.companies.bytes + output.manifest.files.jobs.bytes;
  console.log(
    `Published dataset written to ${join(dataDir, "published")}: ` +
      `${output.manifest.counts.companies} companies, ` +
      `${output.manifest.counts.jobs} jobs, ` +
      `${totalBytes} bytes total ` +
      `(deduped ${output.manifest.counts.deduplicatedCompanies} companies / ${output.manifest.counts.deduplicatedJobs} jobs, ` +
      `pruned ${output.manifest.counts.prunedStaleJobs} stale jobs).`
  );
  console.log(
    `Markdown lists written to ${join(dataDir, "lists")}: ` +
      `${markdownLists.files.length} curated tables + README.md, ` +
      `${markdownLists.totalBytes} bytes total ` +
      `(${markdownLists.files.map((f) => `${f.filename}=${f.renderedRows}/${f.totalMatching}`).join(", ")}).`
  );
}

main();
