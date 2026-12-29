/**
 * Offline CLI runner for OffRadarJob deterministic 2x2 micro-labs (#126).
 *
 * Usage:
 *   npm run labs:run
 *   npm run labs:run -- --out-dir /tmp/offradar-labs
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  renderLabsMermaidMarkdown,
  renderLabsTsv,
  runAllMicroLabs,
} from "./micro-labs.js";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return undefined;
}

async function main(): Promise<void> {
  const outDirRaw = getArg("--out-dir");
  const report = await runAllMicroLabs(process.cwd());
  const tsv = renderLabsTsv(report);
  const markdown = renderLabsMermaidMarkdown(report);

  if (outDirRaw) {
    const outDir = resolve(outDirRaw);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "labs-report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
    writeFileSync(join(outDir, "labs-metrics.tsv"), tsv, "utf8");
    writeFileSync(join(outDir, "labs-summary.md"), markdown, "utf8");
  }

  console.log(JSON.stringify(report, null, 2));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
