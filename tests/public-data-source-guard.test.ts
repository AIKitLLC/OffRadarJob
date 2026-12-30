import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildPublicDataset,
  preserveEmptySourcesFromExisting,
} from "../src/public-data/builder.js";
import type { PublicCompanyRecord, PublicJobRecord } from "../src/public-data/schemas.js";

function makeCompany(sourceId: string, domain: string): PublicCompanyRecord {
  const now = "2026-12-29T12:00:00.000Z";
  return {
    id: `comp_${domain.replace(/\W+/g, "_")}`,
    name: domain,
    domain,
    websiteUrl: `https://${domain}/`,
    careersUrl: `https://${domain}/careers`,
    description: "Open engineering team.",
    locationHint: "Chicago, IL",
    techStack: ["TypeScript"],
    headcountEstimate: null,
    usRegion: "midwest",
    remoteFriendly: true,
    sourceId,
    sourceRepo: `example-org/${sourceId}`,
    sourceUrl: `https://github.com/example-org/${sourceId}`,
    license: "MIT",
    attribution: `example-org/${sourceId} (MIT)`,
    contributor: null,
    verifiedAt: now,
    updatedAt: now,
  };
}

function makeJob(sourceId: string, slug: string, postedAt = "2026-12-28T12:00:00.000Z"): PublicJobRecord {
  const now = "2026-12-29T12:00:00.000Z";
  return {
    id: `job_${slug}`,
    companyName: "Example Co",
    companyDomain: "example.org",
    title: `Backend Engineer ${slug}`,
    location: "Remote (US)",
    isRemote: true,
    remoteScope: "us_only",
    employmentType: "full-time",
    seniorityLevel: "mid",
    techCategory: "backend_systems",
    isTechRole: true,
    isAsyncFriendly: true,
    usRegion: "remote",
    applyType: "url",
    applyTarget: `https://boards.greenhouse.io/example/jobs/${slug}`,
    summary: "Work on distributed APIs.",
    skills: ["TypeScript"],
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    postedAt,
    sourceId,
    sourceRepo: `example-org/${sourceId}`,
    sourceUrl: `https://github.com/example-org/${sourceId}`,
    license: "MIT",
    attribution: `example-org/${sourceId} (MIT)`,
    contributor: null,
    verifiedAt: now,
    status: "open",
  };
}

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("preserveEmptySourcesFromExisting (PR #151 regression guard)", () => {
  it("preserves silent-empty and warning-empty registered sources while letting partial updates shrink normally", () => {
    const existingCompanies = [
      makeCompany("silent-src", "silent.example"),
      makeCompany("retired-src", "retired.example"),
      makeCompany("community-contributions", "contrib.example"),
    ];
    const existingJobs = [
      makeJob("backend-br-vagas", "1001"),
      makeJob("backend-br-vagas", "1002"),
      makeJob("warn-src", "2001"),
      makeJob("active-src", "3001"),
      makeJob("active-src", "3002"),
    ];
    const incomingJobs = [makeJob("active-src", "3001")];

    const res = preserveEmptySourcesFromExisting({
      incomingCompanies: [],
      incomingJobs,
      existingCompanies,
      existingJobs,
      snapshotSources: [
        { sourceId: "silent-src", companiesCount: 0, jobsCount: 0, skipped: 0, warnings: [] },
        { sourceId: "backend-br-vagas", companiesCount: 0, jobsCount: 0, skipped: 0, warnings: [] },
        { sourceId: "warn-src", companiesCount: 0, jobsCount: 0, skipped: 0, warnings: ["HTTP 429 rate limited"] },
        { sourceId: "active-src", companiesCount: 0, jobsCount: 1, skipped: 0, warnings: [] },
      ],
    });

    expect(res.companies.map((c) => c.sourceId)).toEqual(["silent-src"]);
    expect(res.jobs.map((j) => `${j.sourceId}:${j.id}`).sort()).toEqual([
      "active-src:job_3001",
      "backend-br-vagas:job_1001",
      "backend-br-vagas:job_1002",
      "warn-src:job_2001",
    ]);
    expect(res.preservedSources).toEqual([
      {
        sourceId: "backend-br-vagas",
        preservedCompanies: 0,
        preservedJobs: 2,
        skipped: 0,
        warningsCount: 0,
        reason: "silent_empty_payload",
      },
      {
        sourceId: "silent-src",
        preservedCompanies: 1,
        preservedJobs: 0,
        skipped: 0,
        warningsCount: 0,
        reason: "silent_empty_payload",
      },
      {
        sourceId: "warn-src",
        preservedCompanies: 0,
        preservedJobs: 1,
        skipped: 0,
        warningsCount: 1,
        reason: "warnings_with_zero_rows",
      },
    ]);
  });

  it("bypasses preservation when allowEmptySources=true or snapshotSources is missing", () => {
    const existingJobs = [makeJob("backend-br-vagas", "1001")];

    const bypassed = preserveEmptySourcesFromExisting({
      incomingCompanies: [],
      incomingJobs: [],
      existingCompanies: [],
      existingJobs,
      snapshotSources: [
        { sourceId: "backend-br-vagas", companiesCount: 0, jobsCount: 0, skipped: 0, warnings: [] },
      ],
      allowEmptySources: true,
    });
    expect(bypassed.jobs).toEqual([]);
    expect(bypassed.preservedSources).toEqual([]);

    const noTelemetry = preserveEmptySourcesFromExisting({
      incomingCompanies: [],
      incomingJobs: [],
      existingCompanies: [],
      existingJobs,
    });
    expect(noTelemetry.jobs).toEqual([]);
    expect(noTelemetry.preservedSources).toEqual([]);
  });

  it("keeps CLI build-public-dataset.ts safe by default and supports --allow-empty-source opt-out", () => {
    const dir = mkdtempSync(join(tmpdir(), "offradar-src-guard-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, "published"), { recursive: true });
    mkdirSync(join(dir, ".cache"), { recursive: true });

    const initial = buildPublicDataset({
      companies: [makeCompany("alpha-companies", "alpha.example")],
      jobs: [
        makeJob("backend-br-vagas", "5001"),
        makeJob("resumax-new-grad-tech-jobs", "5002"),
      ],
      generatedAt: "2026-12-29T12:00:00.000Z",
    });
    writeFileSync(join(dir, "published", "companies.ndjson"), initial.companiesNdjson, "utf8");
    writeFileSync(join(dir, "published", "jobs.ndjson"), initial.jobsNdjson, "utf8");
    writeFileSync(join(dir, "published", "manifest.json"), JSON.stringify(initial.manifest, null, 2), "utf8");

    const gatheredPath = join(dir, ".cache", "gathered.json");
    writeFileSync(
      gatheredPath,
      JSON.stringify({
        schemaVersion: 1,
        gatheredAt: "2026-12-29T18:00:00.000Z",
        sources: [
          { sourceId: "alpha-companies", repo: "example-org/alpha-companies", license: "MIT", companiesCount: 1, jobsCount: 0, skipped: 0, warnings: [] },
          { sourceId: "backend-br-vagas", repo: "example-org/backend-br-vagas", license: "MIT", companiesCount: 0, jobsCount: 0, skipped: 0, warnings: [] },
          { sourceId: "resumax-new-grad-tech-jobs", repo: "example-org/resumax-new-grad-tech-jobs", license: "MIT", companiesCount: 0, jobsCount: 1, skipped: 0, warnings: [] },
        ],
        companies: [makeCompany("alpha-companies", "alpha.example")],
        jobs: [makeJob("resumax-new-grad-tech-jobs", "5002")],
      }),
      "utf8"
    );

    const outGuarded = execFileSync(
      process.execPath,
      ["--import", "tsx", "scripts/build-public-dataset.ts", "--data-dir", dir, "--input", gatheredPath],
      { encoding: "utf8" }
    );
    expect(outGuarded).toContain('WARN: Preserved 0 companies, 1 jobs for empty source "backend-br-vagas"');
    const keptJobs = readFileSync(join(dir, "published", "jobs.ndjson"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as PublicJobRecord);
    expect(keptJobs.map((j) => j.id).sort()).toEqual(["job_5001", "job_5002"]);

    execFileSync(
      process.execPath,
      ["--import", "tsx", "scripts/build-public-dataset.ts", "--data-dir", dir, "--input", gatheredPath, "--allow-empty-source"],
      { encoding: "utf8" }
    );
    const prunedJobs = readFileSync(join(dir, "published", "jobs.ndjson"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as PublicJobRecord);
    expect(prunedJobs.map((j) => j.id)).toEqual(["job_5002"]);
  }, 20_000);
});
