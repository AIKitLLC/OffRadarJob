/**
 * Offline reproducibility verifier & CycloneDX 1.5 SBOM emitter (#125).
 *
 * Usage:
 *   npm run trust:repro
 *   npm run trust:repro -- --write-sbom /tmp/offradar-sbom.cdx.json
 *   npm run trust:repro -- --live
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadContributionFiles } from "../src/public-data/builder.js";
import {
  buildCycloneDxSbom,
  checkReleaseTagPresent,
  checkSourceRepoReachable,
  EXPECTED_RUL_SQLITE_WASM_FILES,
  mapSourceTrustToAttestation,
  validateCycloneDxSbom,
  verifyDoubleBuildReproducibility,
  verifyLocalReleaseTag,
  verifyPinnedFile,
  verifyProjectIconsRegistry,
  verifyPublishedArtifacts,
  verifySpdxAllowlist,
  type AttestationSignalResult,
} from "../src/public-data/reproducibility.js";
import {
  SourceRegistryFileSchema,
  type PublicCompanyRecord,
  type PublicJobRecord,
} from "../src/public-data/schemas.js";
import { SourceTrustSnapshotSchema } from "../src/public-data/source-trust.js";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return undefined;
}

function readNdjson<T>(filePath: string): T[] {
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as T);
}

function readLocalGitTags(rootDir: string): string[] {
  try {
    const out = execFileSync("git", ["tag", "-l"], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const rootDir = resolve(getArg("--root") ?? process.cwd());
  const writeSbomPath = getArg("--write-sbom");
  const live = process.argv.includes("--live");

  const pkg = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8")) as {
    name?: string;
    version?: string;
    license?: string;
    dependencies?: Record<string, string>;
  };

  const registry = SourceRegistryFileSchema.parse(
    JSON.parse(readFileSync(join(rootDir, "data", "registry", "sources.json"), "utf8"))
  );

  // 1) Artifact checksums
  const wasmChecks = EXPECTED_RUL_SQLITE_WASM_FILES.map((spec) =>
    verifyPinnedFile(rootDir, spec)
  );
  const projectIconsCheck = verifyProjectIconsRegistry(rootDir);
  const published = verifyPublishedArtifacts(rootDir);

  // 2) SPDX allowlist across all registry entries
  const spdxSignal = verifySpdxAllowlist(registry.sources);

  // 3) Double deterministic build check
  const companies = readNdjson<PublicCompanyRecord>(
    join(rootDir, "data", "published", "companies.ndjson")
  );
  const jobs = readNdjson<PublicJobRecord>(
    join(rootDir, "data", "published", "jobs.ndjson")
  );
  const contrib = loadContributionFiles(join(rootDir, "data"));
  const pinnedGeneratedAt = published.manifest?.generatedAt ?? "2026-12-28T00:00:00.000Z";
  const doubleBuild = verifyDoubleBuildReproducibility({
    companies,
    jobs,
    companySubmissions: contrib.companySubmissions,
    jobSubmissions: contrib.jobSubmissions,
    generatedAt: pinnedGeneratedAt,
  });

  // 4) L5 supply-chain signals (strictly honest, zero fabricated PASS)
  const localTags = readLocalGitTags(rootDir);
  const releaseTagSignal = live
    ? await checkReleaseTagPresent("AIKitLLC/OffRadarJob", `v${pkg.version ?? "1.0.0"}`)
    : verifyLocalReleaseTag(localTags);

  const repoSignals: AttestationSignalResult[] = [];
  if (live) {
    for (const src of registry.sources) {
      repoSignals.push(await checkSourceRepoReachable(src, { timeoutMs: 8_000 }));
    }
  } else {
    const snapPath = join(rootDir, "data", "trust", "source-trust-v1.json");
    if (existsSync(snapPath)) {
      const snap = SourceTrustSnapshotSchema.parse(JSON.parse(readFileSync(snapPath, "utf8")));
      for (const rec of snap.sources) {
        repoSignals.push(mapSourceTrustToAttestation(rec));
      }
    } else {
      for (const src of registry.sources) {
        repoSignals.push({
          signal: "sourceRepoReachable",
          target: src.repo,
          status: "UNATTESTED",
          httpStatus: null,
          detail: "Offline mode with no local source-trust snapshot",
        });
      }
    }
  }

  // 5) CycloneDX 1.5 SBOM generation & validation
  let sbomValidation = { valid: false, errors: ["manifest.json missing or invalid"] };
  let sbomWrittenTo: string | null = null;
  let sbomComponentsCount = 0;

  if (published.manifest && published.manifestSha256) {
    const sbom = buildCycloneDxSbom({
      packageName: pkg.name ?? "off-radar-job-gatherer",
      packageVersion: pkg.version ?? "1.0.0",
      packageLicense: pkg.license ?? "MIT",
      dependencies: pkg.dependencies ?? {},
      timestamp: pinnedGeneratedAt,
      manifest: published.manifest,
      manifestSha256: published.manifestSha256,
      projectIconsCheck,
      wasmChecks,
      sources: registry.sources,
    });
    sbomValidation = validateCycloneDxSbom(sbom);
    sbomComponentsCount = sbom.components.length;
    if (writeSbomPath && sbomValidation.valid) {
      const resolvedOut = resolve(writeSbomPath);
      mkdirSync(dirname(resolvedOut), { recursive: true });
      writeFileSync(resolvedOut, `${JSON.stringify(sbom, null, 2)}\n`, "utf8");
      sbomWrittenTo = resolvedOut;
    }
  }

  const allIntegrityPassed =
    wasmChecks.every((c) => c.status === "PASS") &&
    projectIconsCheck.status === "PASS" &&
    published.checks.every((c) => c.status === "PASS") &&
    spdxSignal.status === "PASS" &&
    doubleBuild.status === "PASS" &&
    sbomValidation.valid;

  const repoSummary = repoSignals.reduce<Record<string, number>>((acc, s) => {
    acc[s.status] = (acc[s.status] ?? 0) + 1;
    return acc;
  }, {});

  console.log(
    JSON.stringify(
      {
        ok: allIntegrityPassed,
        mode: live ? "live" : "offline",
        wasmChecks: wasmChecks.map((c) => ({ path: c.path, status: c.status })),
        projectIcons: { path: projectIconsCheck.path, status: projectIconsCheck.status },
        publishedChecks: published.checks.map((c) => ({ path: c.path, status: c.status })),
        spdxAllowlist: spdxSignal,
        doubleBuild,
        releaseTagPresent: releaseTagSignal,
        sourceRepoReachableSummary: repoSummary,
        sbom: {
          specVersion: "1.5",
          valid: sbomValidation.valid,
          components: sbomComponentsCount,
          errors: sbomValidation.errors,
          writtenTo: sbomWrittenTo,
        },
      },
      null,
      2
    )
  );

  if (!allIntegrityPassed) {
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
