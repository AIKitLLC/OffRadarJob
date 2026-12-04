import { describe, expect, it } from "vitest";
import { Job } from "../src/types/domain.js";
import { jobFingerprint, jobSearchText, normalizeFingerprintPart } from "../src/matching/job-text.js";

const NOW = 1_750_000_000_000;

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: "job_1",
    companyId: "comp_northwind",
    careerPageId: "page_northwind",
    title: "Senior Backend Engineer",
    seniorityLevel: "senior",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Chicago, IL",
    isRemote: true,
    remoteScope: "us",
    skills: ["TypeScript", "PostgreSQL"],
    descriptionSummary: "Build reliable services.",
    applyType: "url",
    applyTarget: "https://example.com/jobs/1",
    status: "open",
    contentHash: "hash_1",
    firstSeenAt: NOW - 86_400_000,
    lastSeenAt: NOW,
    ...overrides,
  };
}

describe("normalizeFingerprintPart", () => {
  it("lowercases and collapses non-alphanumeric runs", () => {
    expect(normalizeFingerprintPart("  Senior/Staff Engineer (Remote)! ")).toBe("senior staff engineer remote");
  });
});

describe("jobFingerprint", () => {
  it("scopes by company and normalizes title and apply target", () => {
    const first = job();
    const second = job({
      title: "  SENIOR/BACKEND ENGINEER! ",
      applyTarget: "HTTPS://EXAMPLE.COM/JOBS/1",
    });
    expect(jobFingerprint(first)).toBe(jobFingerprint(second));
    expect(jobFingerprint(job({ companyId: "comp_other" }))).not.toBe(jobFingerprint(first));
    expect(jobFingerprint(first).split("|")).toHaveLength(3);
  });
});

describe("jobSearchText", () => {
  it("joins searchable fields with newlines and treats missing optional text as empty", () => {
    const text = jobSearchText(job({
      title: "Engineer",
      location: undefined,
      descriptionSummary: undefined,
      rawContent: undefined,
      skills: ["TypeScript", "SQL"],
    }));
    expect(text).toBe("Engineer\n\n\n\nTypeScript SQL");
  });

  it("limits raw content to 8,000 characters", () => {
    const text = jobSearchText(job({ rawContent: "x".repeat(8_001) }));
    const raw = text.split("\n")[3];
    expect(raw).toHaveLength(8_000);
  });
});
