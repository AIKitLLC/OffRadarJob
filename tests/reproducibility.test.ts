import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildCycloneDxSbom,
  checkReleaseTagPresent,
  checkSourceRepoReachable,
  EXPECTED_PROJECT_ICONS_SPEC,
  EXPECTED_RUL_SQLITE_WASM_FILES,
  mapSourceTrustToAttestation,
  validateCycloneDxSbom,
  verifyDoubleBuildReproducibility,
  verifyLocalReleaseTag,
  verifyPinnedFile,
  verifyProjectIconsRegistry,
  verifyPublishedArtifacts,
  verifySpdxAllowlist,
} from "../src/public-data/reproducibility.js";
import {
  SourceRegistryFileSchema,
  type PublicCompanyRecord,
  type PublicJobRecord,
  type SourceRegistryEntry,
} from "../src/public-data/schemas.js";

const SAMPLE_SOURCE: SourceRegistryEntry = {
  id: "sample-open-source",
  name: "Sample Open Source",
  repo: "example-org/sample-open-jobs",
  adapter: "json_listings",
  kind: "jobs",
  enabled: true,
  license: "MIT",
  licenseUrl: "https://github.com/example-org/sample-open-jobs/blob/main/LICENSE",
  licenseVerifiedAt: "2026-12-28",
  defaultBranch: "main",
  pinnedSha: "1111111111111111111111111111111111111111",
  paths: ["jobs.json"],
  maxRecords: 100,
  attribution: "Example Org (MIT)",
  homepageUrl: "https://github.com/example-org/sample-open-jobs",
};

const SAMPLE_COMPANY: PublicCompanyRecord = {
  id: "comp_acme_12345678",
  name: "Acme Labs",
  domain: "acmelabs.example",
  websiteUrl: "https://acmelabs.example",
  careersUrl: "https://acmelabs.example/careers",
  description: "Small backend systems team",
  locationHint: "Chicago, IL",
  techStack: ["TypeScript", "SQLite"],
  headcountEstimate: "10-50",
  usRegion: "midwest",
  remoteFriendly: true,
  sourceId: "sample-open-source",
  sourceRepo: "example-org/sample-open-jobs",
  sourceUrl: "https://github.com/example-org/sample-open-jobs",
  license: "MIT",
  attribution: "Example Org (MIT)",
  contributor: null,
  verifiedAt: "2026-12-28T00:00:00.000Z",
  updatedAt: "2026-12-28T00:00:00.000Z",
};

const SAMPLE_JOB: PublicJobRecord = {
  id: "job_acme_abcdef012345",
  companyName: "Acme Labs",
  companyDomain: "acmelabs.example",
  title: "Senior Backend Engineer",
  location: "Remote - US",
  isRemote: true,
  remoteScope: "us_only",
  employmentType: "full-time",
  seniorityLevel: "senior",
  techCategory: "backend_systems",
  isTechRole: true,
  isAsyncFriendly: false,
  usRegion: "remote",
  applyType: "url",
  applyTarget: "https://acmelabs.example/careers/backend-1",
  summary: "Build edge APIs and distributed storage.",
  skills: ["TypeScript", "Cloudflare Workers"],
  salaryMin: 150000,
  salaryMax: 185000,
  salaryCurrency: "USD",
  postedAt: "2026-12-20T00:00:00.000Z",
  sourceId: "sample-open-source",
  sourceRepo: "example-org/sample-open-jobs",
  sourceUrl: "https://github.com/example-org/sample-open-jobs",
  license: "MIT",
  attribution: "Example Org (MIT)",
  contributor: null,
  verifiedAt: "2026-12-28T00:00:00.000Z",
  status: "open",
};

function mockResponse(status: number, body?: unknown): typeof fetch {
  return (async () =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
}

describe("reproducibility & L5 supply-chain signals (#125)", () => {
  it("verifies pinned repo rul-sqlite-wasm, project-icons, published dataset, and SPDX allowlist", () => {
    const rootDir = process.cwd();
    for (const spec of EXPECTED_RUL_SQLITE_WASM_FILES) {
      const res = verifyPinnedFile(rootDir, spec);
      expect(res.status).toBe("PASS");
    }

    const icons = verifyProjectIconsRegistry(rootDir, EXPECTED_PROJECT_ICONS_SPEC);
    expect(icons.status).toBe("PASS");

    const published = verifyPublishedArtifacts(rootDir);
    expect(published.manifest).not.toBeNull();
    expect(published.checks.every((c) => c.status === "PASS")).toBe(true);

    const registry = SourceRegistryFileSchema.parse(
      JSON.parse(readFileSync(join(rootDir, "data", "registry", "sources.json"), "utf8"))
    );
    expect(registry.sources.length).toBe(12);
    expect(verifySpdxAllowlist(registry.sources).status).toBe("PASS");
  });

  it("detects tampered bytes and disallowed SPDX licenses", () => {
    const tmp = mkdtempSync(join(tmpdir(), "offradar-repro-"));
    try {
      const tamperedPath = join(tmp, "sample.bin");
      writeFileSync(tamperedPath, "tampered", "utf8");
      const badCheck = verifyPinnedFile(tmp, {
        path: "sample.bin",
        bytes: 8,
        sha256: "0".repeat(64),
      });
      expect(badCheck.status).toBe("FAIL");

      const badSpdx = verifySpdxAllowlist([
        {
          ...SAMPLE_SOURCE,
          id: "copyleft-source",
          // Deliberately bypass TS literal type to verify runtime fail-closed guard
          license: "GPL-3.0-only" as unknown as SourceRegistryEntry["license"],
        },
      ]);
      expect(badSpdx.status).toBe("FAIL");
      expect(badSpdx.detail).toContain("GPL-3.0-only");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("produces identical SHA-256 digests across two builds with reversed inputs and pinned generatedAt", () => {
    const companyB: PublicCompanyRecord = {
      ...SAMPLE_COMPANY,
      id: "comp_zeta_87654321",
      name: "Zeta Systems",
      domain: "zetasystems.example",
      websiteUrl: "https://zetasystems.example",
      careersUrl: "https://zetasystems.example/jobs",
    };
    const jobB: PublicJobRecord = {
      ...SAMPLE_JOB,
      id: "job_zeta_fedcba987654",
      companyName: "Zeta Systems",
      companyDomain: "zetasystems.example",
      title: "Staff Platform Engineer",
      applyTarget: "https://zetasystems.example/jobs/platform-2",
    };

    const result = verifyDoubleBuildReproducibility({
      companies: [SAMPLE_COMPANY, companyB],
      jobs: [SAMPLE_JOB, jobB],
      generatedAt: "2026-12-28T16:50:44.121Z",
    });

    expect(result.status).toBe("PASS");
    expect(result.companiesSha256.match).toBe(true);
    expect(result.jobsSha256.match).toBe(true);
    expect(result.manifestSha256.match).toBe(true);
  });

  it("never fabricates PASS on 404/403/429/network errors for sourceRepoReachable", async () => {
    const okActive = await checkSourceRepoReachable(SAMPLE_SOURCE, {
      fetchImpl: mockResponse(200, { archived: false, pushed_at: "2026-12-20T00:00:00Z" }),
    });
    expect(okActive.status).toBe("PASS");

    const okArchived = await checkSourceRepoReachable(SAMPLE_SOURCE, {
      fetchImpl: mockResponse(200, { archived: true, pushed_at: "2025-01-01T00:00:00Z" }),
    });
    expect(okArchived.status).toBe("PASS");
    expect(okArchived.detail).toContain("archived=true");

    const notFound = await checkSourceRepoReachable(SAMPLE_SOURCE, {
      fetchImpl: mockResponse(404),
    });
    expect(notFound.status).toBe("FAIL");
    expect(notFound.httpStatus).toBe(404);

    const forbidden = await checkSourceRepoReachable(SAMPLE_SOURCE, {
      fetchImpl: mockResponse(403),
    });
    expect(forbidden.status).toBe("RATE_LIMITED");
    expect(forbidden.httpStatus).toBe(403);

    const tooMany = await checkSourceRepoReachable(SAMPLE_SOURCE, {
      fetchImpl: mockResponse(429),
    });
    expect(tooMany.status).toBe("RATE_LIMITED");
    expect(tooMany.httpStatus).toBe(429);

    const networkErr = await checkSourceRepoReachable(SAMPLE_SOURCE, {
      fetchImpl: (async () => {
        throw new Error("socket hang up");
      }) as typeof fetch,
    });
    expect(networkErr.status).toBe("UNKNOWN");

    const unattested = mapSourceTrustToAttestation({
      sourceId: "bad-slug",
      name: "Bad Slug",
      repo: "invalid-slug",
      license: "MIT",
      licenseVerifiedAt: "2026-12-28",
      status: "UNATTESTED",
      httpStatus: null,
      sourceRepoReachable: null,
      archived: null,
      pushedAt: null,
      pinnedSha: null,
      defaultBranch: null,
      scorecardScore: null,
      scorecardStatus: "UNATTESTED",
      scorecardDate: null,
      checkedAt: "2026-12-28T00:00:00.000Z",
    });
    expect(unattested.status).toBe("UNATTESTED");
  });

  it("never fabricates PASS on missing tags, 404, 403, 429, or SHA mismatch for releaseTagPresent", async () => {
    expect(verifyLocalReleaseTag([]).status).toBe("UNATTESTED");
    expect(verifyLocalReleaseTag(["v0.9.0", "v1.0.0"], "v1.0.0").status).toBe("PASS");
    expect(verifyLocalReleaseTag(["v0.9.0"], "v1.0.0").status).toBe("UNATTESTED");

    const matched = await checkReleaseTagPresent("AIKitLLC/OffRadarJob", "v1.0.0", {
      expectedSha: "2222222222222222222222222222222222222222",
      fetchImpl: mockResponse(200, {
        ref: "refs/tags/v1.0.0",
        object: { sha: "2222222222222222222222222222222222222222" },
      }),
    });
    expect(matched.status).toBe("PASS");

    const shaMismatch = await checkReleaseTagPresent("AIKitLLC/OffRadarJob", "v1.0.0", {
      expectedSha: "3333333333333333333333333333333333333333",
      fetchImpl: mockResponse(200, {
        ref: "refs/tags/v1.0.0",
        object: { sha: "2222222222222222222222222222222222222222" },
      }),
    });
    expect(shaMismatch.status).toBe("FAIL");

    expect(
      (await checkReleaseTagPresent("AIKitLLC/OffRadarJob", "v9.9.9", { fetchImpl: mockResponse(404) })).status
    ).toBe("UNATTESTED");
    expect(
      (await checkReleaseTagPresent("AIKitLLC/OffRadarJob", "v1.0.0", { fetchImpl: mockResponse(403) })).status
    ).toBe("RATE_LIMITED");
    expect(
      (await checkReleaseTagPresent("AIKitLLC/OffRadarJob", "v1.0.0", { fetchImpl: mockResponse(429) })).status
    ).toBe("RATE_LIMITED");
    expect(
      (
        await checkReleaseTagPresent("AIKitLLC/OffRadarJob", "v1.0.0", {
          fetchImpl: (async () => {
            throw new Error("timeout");
          }) as typeof fetch,
        })
      ).status
    ).toBe("UNKNOWN");
  });

  it("emits a deterministic, valid CycloneDX 1.5 SBOM with unique bom-refs and WASM hash", () => {
    const rootDir = process.cwd();
    const published = verifyPublishedArtifacts(rootDir);
    expect(published.manifest).not.toBeNull();
    expect(published.manifestSha256).not.toBeNull();
    const registry = SourceRegistryFileSchema.parse(
      JSON.parse(readFileSync(join(rootDir, "data", "registry", "sources.json"), "utf8"))
    );
    const wasmChecks = EXPECTED_RUL_SQLITE_WASM_FILES.map((spec) => verifyPinnedFile(rootDir, spec));
    const projectIconsCheck = verifyProjectIconsRegistry(rootDir);

    const args = {
      packageName: "off-radar-job-gatherer",
      packageVersion: "1.0.0",
      packageLicense: "MIT",
      dependencies: { zod: "^3.24.2", cheerio: "^1.0.0" },
      timestamp: published.manifest!.generatedAt,
      manifest: published.manifest!,
      manifestSha256: published.manifestSha256!,
      projectIconsCheck,
      wasmChecks,
      sources: registry.sources,
    };

    const sbom1 = buildCycloneDxSbom(args);
    const sbom2 = buildCycloneDxSbom(args);

    expect(JSON.stringify(sbom1)).toBe(JSON.stringify(sbom2));
    expect(sbom1.bomFormat).toBe("CycloneDX");
    expect(sbom1.specVersion).toBe("1.5");
    expect(validateCycloneDxSbom(sbom1)).toEqual({ valid: true, errors: [] });

    const wasmComp = sbom1.components.find((c) => c.name === "rul-sqlite-wasm");
    expect(wasmComp?.hashes?.[0]?.content).toBe(
      "a01eefe641cce7e245e71ec18a18c5d5ae67666dc2a1ede209a2de088b95dee3"
    );
    // 2 deps + 1 wasm + 4 data artifacts + 12 sources = 19
    expect(sbom1.components.length).toBe(19);
  });
});
