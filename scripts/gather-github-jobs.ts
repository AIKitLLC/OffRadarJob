/**
 * Gather public open-licensed GitHub job & company sources listed in
 * data/registry/sources.json into a staging snapshot file.
 *
 * Usage:
 *   npm run public-data:gather
 *   npx tsx scripts/gather-github-jobs.ts --out /tmp/gathered.json --verify-licenses
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { gatherAllSources, verifyGithubRepoLicense } from "../src/public-data/github-gather.js";
import { SourceRegistryFileSchema } from "../src/public-data/schemas.js";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return undefined;
}

async function main(): Promise<void> {
  const dataDir = resolve(getArg("--data-dir") ?? "data");
  const registryPath = resolve(getArg("--registry") ?? resolve(dataDir, "registry", "sources.json"));
  const outPath = resolve(getArg("--out") ?? resolve(dataDir, ".cache", "gathered.json"));
  const verifyLicenses = process.argv.includes("--verify-licenses");
  const githubToken = process.env["GITHUB_TOKEN"] || undefined;

  if (!existsSync(registryPath)) {
    console.log(`ERROR: Source registry not found at ${registryPath}`);
    process.exit(1);
  }

  const raw: unknown = JSON.parse(readFileSync(registryPath, "utf8"));
  const parsed = SourceRegistryFileSchema.safeParse(raw);
  if (!parsed.success) {
    console.log("ERROR: Invalid source registry:");
    for (const issue of parsed.error.issues) {
      console.log(`  - ${issue.path.join(".")}: ${issue.message}`);
    }
    process.exit(1);
  }

  const activeSources = parsed.data.sources.filter((s) => s.enabled);
  console.log(`Loaded ${parsed.data.sources.length} registry sources (${activeSources.length} enabled).`);

  if (verifyLicenses) {
    for (const src of activeSources) {
      if (src.adapter === "offradar_public_api" || !src.repo.includes("/")) continue;
      if (src.repo.startsWith("AIKitLLC/")) continue;
      const check = await verifyGithubRepoLicense(src.repo, src.license, { githubToken });
      if (!check.ok) {
        console.log(`ERROR: License verification failed for ${src.id} (${src.repo}): ${check.reason}`);
        process.exit(1);
      }
      console.log(`  [license ok] ${src.id} (${src.repo}) -> ${check.spdxId}`);
    }
  }

  const snapshot = await gatherAllSources(parsed.data.sources, {
    githubToken,
    useVendoredDirectory: true,
  });

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");

  console.log(`Wrote gathered snapshot to ${outPath}`);
  for (const s of snapshot.sources) {
    const warnSuffix = s.warnings.length > 0 ? ` warnings=${s.warnings.length}` : "";
    console.log(
      `  - ${s.sourceId} [${s.license}]: ${s.companiesCount} companies, ${s.jobsCount} jobs, ${s.skipped} skipped${warnSuffix}`
    );
    for (const w of s.warnings.slice(0, 3)) {
      console.log(`      warn: ${w}`);
    }
  }
  console.log(`Total gathered: ${snapshot.companies.length} companies, ${snapshot.jobs.length} jobs.`);
}

main().catch((err) => {
  console.log(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
