/**
 * Appends the zero-secret OffRadarJob CI Lens summary to `$GITHUB_STEP_SUMMARY`
 * (or prints to stdout when running locally).
 *
 * Strictly read-only: requires zero elevated permissions or secrets.
 */

import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PublicDatasetManifestSchema } from "../src/public-data/schemas.js";
import { SourceTrustSnapshotSchema } from "../src/public-data/source-trust.js";
import { renderCiSummaryMarkdown } from "../src/ci/job-summary-lens.js";

function main(): void {
  const rootDir = process.cwd();
  const manifestRaw = JSON.parse(
    readFileSync(join(rootDir, "data", "published", "manifest.json"), "utf8")
  );
  const trustRaw = JSON.parse(
    readFileSync(join(rootDir, "data", "trust", "source-trust-v1.json"), "utf8")
  );

  const datasetManifest = PublicDatasetManifestSchema.parse(manifestRaw);
  const sourceTrust = SourceTrustSnapshotSchema.parse(trustRaw);

  const markdown = renderCiSummaryMarkdown({ datasetManifest, sourceTrust });

  const summaryPath = (process.env["GITHUB_STEP_SUMMARY"] ?? "").trim();
  if (summaryPath) {
    appendFileSync(summaryPath, `${markdown}\n`, "utf8");
    console.log(JSON.stringify({ ok: true, wrote: "GITHUB_STEP_SUMMARY", bytes: markdown.length }));
  } else {
    process.stdout.write(`${markdown}\n`);
  }
}

main();
