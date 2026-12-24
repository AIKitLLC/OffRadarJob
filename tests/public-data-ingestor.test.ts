import { describe, it, expect } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import {
  assertPermissiveLicense,
  ingestPublicDataRecords,
} from "../src/services/public-data-ingestor.js";
import type { PublicCompanyRecord, PublicJobRecord } from "../src/public-data/schemas.js";

const NOW_ISO = "2026-12-24T12:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);

function makeCompanyRecord(overrides: Partial<PublicCompanyRecord> = {}): PublicCompanyRecord {
  return {
    id: "co-northstar",
    name: "Northstar Labs",
    domain: "northstar.example",
    websiteUrl: "https://northstar.example",
    careersUrl: "https://northstar.example/careers",
    description: "Small distributed engineering team building SQLite developer tools.",
    locationHint: "Chicago, IL",
    techStack: ["TypeScript", "Rust", "SQLite"],
    headcountEstimate: "10-25",
    usRegion: "midwest",
    remoteFriendly: true,
    sourceId: "remote-test",
    sourceRepo: "owner/remote-test",
    sourceUrl: "https://github.com/owner/remote-test",
    license: "MIT",
    attribution: "Northstar contributors (MIT)",
    contributor: null,
    verifiedAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

function makeJobRecord(overrides: Partial<PublicJobRecord> = {}): PublicJobRecord {
  return {
    id: "job-northstar-1",
    companyName: "Northstar Labs",
    companyDomain: "northstar.example",
    title: "Senior Rust Systems Engineer",
    location: "Worldwide Remote",
    isRemote: true,
    remoteScope: "worldwide",
    employmentType: "full-time",
    seniorityLevel: "senior",
    techCategory: "backend_systems",
    isTechRole: true,
    isAsyncFriendly: true,
    usRegion: "remote",
    applyType: "url",
    applyTarget: "https://northstar.example/jobs/rust-systems?utm_source=github&gh_src=abc",
    summary: "Build resilient distributed storage engines with Rust and TypeScript. Async-first remote team.",
    skills: ["Rust", "TypeScript", "SQLite"],
    salaryMin: 165_000,
    salaryMax: 205_000,
    salaryCurrency: "USD",
    postedAt: "2026-12-22T09:00:00.000Z",
    sourceId: "remote-test",
    sourceRepo: "owner/remote-test",
    sourceUrl: "https://github.com/owner/remote-test",
    license: "MIT",
    attribution: "Northstar contributors (MIT)",
    contributor: null,
    verifiedAt: NOW_ISO,
    status: "open",
    ...overrides,
  };
}

describe("Public Data -> D1 Ingestor", () => {
  it("assertPermissiveLicense allows permissive SPDX IDs and fails closed on others", () => {
    expect(() => assertPermissiveLicense("MIT")).not.toThrow();
    expect(() => assertPermissiveLicense("CC0-1.0")).not.toThrow();
    expect(() => assertPermissiveLicense("Apache-2.0")).not.toThrow();
    expect(() => assertPermissiveLicense("GPL-3.0")).toThrow(/fail-closed SPDX license gate/);
    expect(() => assertPermissiveLicense("NOASSERTION")).toThrow(/fail-closed SPDX license gate/);
    expect(() => assertPermissiveLicense(null)).toThrow(/fail-closed SPDX license gate/);
  });

  it("ingests valid records cleanly, strips tracking params, and is idempotent across re-runs", async () => {
    const db = new InMemoryD1Database();
    const company = makeCompanyRecord();
    const job = makeJobRecord();

    const first = await ingestPublicDataRecords({
      db,
      companies: [company],
      jobs: [job],
      nowMs: NOW_MS,
      statementBudgetLimit: 100,
    });

    expect(first.companiesAccepted).toBe(1);
    expect(first.companiesUpserted).toBe(1);
    expect(first.jobsAccepted).toBe(1);
    expect(first.jobsUpserted).toBe(1);
    expect(first.rejected).toEqual([]);
    expect(first.budgetExhausted).toBe(false);
    expect(first.statementsUsed).toBeGreaterThan(0);
    expect(first.statementsUsed).toBeLessThanOrEqual(100);

    const jobRepo = new JobRepository(db);
    const companyRepo = new CompanyRepository(db);
    const storedCompanies1 = await companyRepo.list(20);
    const storedJobs1 = await jobRepo.list({ limit: 20 });
    expect(storedCompanies1).toHaveLength(1);
    expect(storedCompanies1[0]?.contactEmail ?? null).toBeNull();
    expect(storedJobs1).toHaveLength(1);
    expect(storedJobs1[0]?.applyTarget).toBe("https://northstar.example/jobs/rust-systems");
    expect(storedJobs1[0]?.applyTarget).not.toContain("utm_source");
    expect(storedJobs1[0]?.isRemote).toBe(true);
    expect(storedJobs1[0]?.remoteScope).toBe("worldwide");

    // Re-ingest exact same records -> idempotent (no duplicate companies or jobs)
    const second = await ingestPublicDataRecords({
      db,
      companies: [company],
      jobs: [job],
      nowMs: NOW_MS + 60_000,
      statementBudgetLimit: 100,
    });
    expect(second.companiesUpserted).toBe(1);
    expect(second.jobsUpserted).toBe(1);
    expect(await companyRepo.list(20)).toHaveLength(1);
    expect(await jobRepo.list({ limit: 20 })).toHaveLength(1);
  });

  it("rejects non-permissive licenses fail-closed with zero writes", async () => {
    const db = new InMemoryD1Database();
    const badCompany = makeCompanyRecord({ id: "co-gpl", domain: "gpl.example", license: "GPL-3.0" as never });
    const badJob = makeJobRecord({ id: "job-noassert", companyDomain: "gpl.example", license: "NOASSERTION" as never });

    const res = await ingestPublicDataRecords({
      db,
      companies: [badCompany],
      jobs: [badJob],
      nowMs: NOW_MS,
    });

    expect(res.licenseRejections).toBe(2);
    expect(res.companiesUpserted).toBe(0);
    expect(res.jobsUpserted).toBe(0);
    expect(res.statementsUsed).toBe(0);
    expect(await new CompanyRepository(db).list(10)).toHaveLength(0);
    expect(await new JobRepository(db).list({ limit: 10 })).toHaveLength(0);
  });

  it("rejects SSRF targets and embedded credentials", async () => {
    const db = new InMemoryD1Database();
    const ssrfJobs = [
      makeJobRecord({ id: "ssrf-loopback", applyTarget: "http://127.0.0.1:8080/jobs/1" }),
      makeJobRecord({ id: "ssrf-localhost", applyTarget: "http://localhost/apply" }),
      makeJobRecord({ id: "ssrf-meta", applyTarget: "http://169.254.169.254/latest/meta-data/" }),
      makeJobRecord({ id: "ssrf-nip", applyTarget: "https://127.0.0.1.nip.io/jobs/1" }),
      makeJobRecord({ id: "ssrf-creds", applyTarget: "https://user:pass@northstar.example/jobs/1" }),
    ];
    const ssrfCompany = makeCompanyRecord({
      id: "co-ssrf",
      domain: "127.0.0.1.sslip.io",
      websiteUrl: "http://127.0.0.1.sslip.io",
      careersUrl: null,
    });

    const res = await ingestPublicDataRecords({
      db,
      companies: [ssrfCompany],
      jobs: ssrfJobs,
      nowMs: NOW_MS,
    });

    expect(res.ssrfRejections).toBe(6);
    expect(res.companiesUpserted).toBe(0);
    expect(res.jobsUpserted).toBe(0);
    expect(res.statementsUsed).toBe(0);
  });

  it("rejects aggregator domains and personal emails while allowing role mailboxes", async () => {
    const db = new InMemoryD1Database();
    const aggCompany = makeCompanyRecord({
      id: "co-agg",
      domain: "linkedin.com",
      websiteUrl: "https://www.linkedin.com/company/acme",
      careersUrl: null,
    });
    const aggJob = makeJobRecord({
      id: "job-agg",
      companyDomain: "indeed.com",
      applyTarget: "https://www.indeed.com/viewjob?jk=abc",
    });
    const personalEmailJob = makeJobRecord({
      id: "job-personal",
      companyDomain: "smallco.example",
      applyType: "email",
      applyTarget: "alice.recruiter@smallco.example",
    });
    const roleEmailJob = makeJobRecord({
      id: "job-role",
      companyDomain: "smallco.example",
      companyName: "SmallCo",
      applyType: "email",
      applyTarget: "careers@smallco.example",
      summary: "Reach out to careers@smallco.example or bob.personal@gmail.com to apply (312-555-0100).",
    });

    const res = await ingestPublicDataRecords({
      db,
      companies: [aggCompany],
      jobs: [aggJob, personalEmailJob, roleEmailJob],
      nowMs: NOW_MS,
    });

    expect(res.aggregatorRejections).toBe(2);
    expect(res.piiRejections).toBe(1);
    expect(res.jobsAccepted).toBe(1);
    expect(res.jobsUpserted).toBe(1);

    const jobs = await new JobRepository(db).list({ limit: 10 });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.applyTarget).toBe("careers@smallco.example");
    expect(jobs[0]?.descriptionSummary).not.toContain("bob.personal@gmail.com");
    expect(jobs[0]?.descriptionSummary).not.toContain("312-555-0100");
  });

  it("enforces statementBudgetLimit cap and reports skipped records gracefully", async () => {
    const db = new InMemoryD1Database();
    const companies = [
      makeCompanyRecord({ id: "c1", domain: "c1.example", name: "Company One" }),
      makeCompanyRecord({ id: "c2", domain: "c2.example", name: "Company Two" }),
      makeCompanyRecord({ id: "c3", domain: "c3.example", name: "Company Three" }),
    ];
    const jobs = [
      makeJobRecord({ id: "j1", companyDomain: "c1.example", applyTarget: "https://c1.example/jobs/1" }),
      makeJobRecord({ id: "j2", companyDomain: "c2.example", applyTarget: "https://c2.example/jobs/2" }),
    ];

    const res = await ingestPublicDataRecords({
      db,
      companies,
      jobs,
      statementBudgetLimit: 4,
      nowMs: NOW_MS,
    });

    expect(res.budgetExhausted).toBe(true);
    expect(res.budgetLimit).toBe(4);
    expect(res.statementsUsed).toBe(4);
    expect(res.statementsRemaining).toBe(0);
    expect(res.skippedDueToBudget).toBeGreaterThan(0);
    expect(res.companiesUpserted).toBeLessThan(companies.length);
  });

  it("supports dryRun mode consuming zero D1 statements", async () => {
    const db = new InMemoryD1Database();
    const res = await ingestPublicDataRecords({
      db,
      companies: [makeCompanyRecord()],
      jobs: [makeJobRecord()],
      dryRun: true,
      nowMs: NOW_MS,
    });

    expect(res.dryRun).toBe(true);
    expect(res.companiesAccepted).toBe(1);
    expect(res.jobsAccepted).toBe(1);
    expect(res.companiesUpserted).toBe(0);
    expect(res.jobsUpserted).toBe(0);
    expect(res.statementsUsed).toBe(0);
    expect(await new CompanyRepository(db).list(10)).toHaveLength(0);
  });
});
