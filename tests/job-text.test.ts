import { describe, expect, it } from "vitest";
import { jobFingerprint, jobSearchText, normalizeFingerprintPart } from "../src/matching/job-text.js";
import { Job } from "../src/types/domain.js";

const NOW = 1_750_000_000_000;

function job(overrides: Partial<Job> & Pick<Job, "id">): Job {
  return {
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
    skills: ["TypeScript", "PostgreSQL", "Cloudflare Workers"],
    descriptionSummary: "Build reliable distributed job ingestion pipelines.",
    rawContent: "Full job posting content.",
    applyType: "url",
    applyTarget: `https://northwind.example/jobs/${overrides.id}`,
    status: "open",
    contentHash: `hash_${overrides.id}`,
    firstSeenAt: NOW - 86_400_000,
    lastSeenAt: NOW,
    ...overrides,
  };
}

describe("job-text helpers", () => {
  it("normalizes fingerprint parts by lowercasing, collapsing non-alphanumerics, and trimming", () => {
    expect(normalizeFingerprintPart("  Senior/Staff Engineer (Remote)! ")).toBe("senior staff engineer remote");
    expect(normalizeFingerprintPart("C++ / Node.js___Lead---2026")).toBe("c node js lead 2026");
    expect(normalizeFingerprintPart("   ---!!!   ")).toBe("");
  });

  it("produces consistent jobFingerprints across case and punctuation differences", () => {
    const first = job({
      id: "job_1",
      title: "Senior/Staff Engineer (Remote)!",
      applyTarget: "https://Northwind.Example/Jobs/Apply?id=42",
    });
    const second = job({
      id: "job_2",
      title: "  senior staff engineer remote ",
      applyTarget: "https://northwind.example/jobs/apply?id=42",
    });
    const otherCompany = job({
      id: "job_3",
      companyId: "comp_southwind",
      title: first.title,
      applyTarget: first.applyTarget,
    });

    expect(jobFingerprint(first)).toBe(
      "comp_northwind|senior staff engineer remote|https northwind example jobs apply id 42",
    );
    expect(jobFingerprint(first)).toBe(jobFingerprint(second));
    expect(jobFingerprint(first)).not.toBe(jobFingerprint(otherCompany));
  });

  it("builds jobSearchText with newline-joined fields, empty defaults, and 8000-char rawContent cap", () => {
    const basic = job({
      id: "job_basic",
      title: "Staff Platform Engineer",
      location: "Remote, US",
      descriptionSummary: "Own core platform infrastructure.",
      rawContent: "Detailed responsibilities.",
      skills: ["Go", "SQLite"],
    });
    expect(jobSearchText(basic)).toBe(
      ["Staff Platform Engineer", "Remote, US", "Own core platform infrastructure.", "Detailed responsibilities.", "Go SQLite"].join("\n"),
    );

    const missingOptionals = job({
      id: "job_missing",
      title: "Backend Engineer",
      location: undefined,
      descriptionSummary: undefined,
      rawContent: undefined,
      skills: ["TypeScript"],
    });
    expect(jobSearchText(missingOptionals)).toBe(["Backend Engineer", "", "", "", "TypeScript"].join("\n"));

    const oversizedRaw = `${"x".repeat(8_000)}TAIL_SHOULD_BE_TRUNCATED`;
    const truncated = job({
      id: "job_long_raw",
      rawContent: oversizedRaw,
    });
    const lines = jobSearchText(truncated).split("\n");
    expect(lines[3]).toHaveLength(8_000);
    expect(lines[3]).toBe("x".repeat(8_000));
    expect(lines[3]).not.toContain("TAIL_SHOULD_BE_TRUNCATED");
  });
});
