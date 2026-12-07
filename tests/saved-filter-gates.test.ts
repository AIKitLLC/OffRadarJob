import { describe, expect, it } from "vitest";
import { alertKey, passesSavedFilter } from "../src/alerts/select-new-matches.js";
import { SavedJobFilter } from "../src/alerts/saved-job-filter.js";
import { JobMatchScore } from "../src/matching/score-job-match.js";
import { Job } from "../src/types/domain.js";

const NOW = 1_750_000_000_000;

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: "job_base",
    companyId: "comp_northwind",
    careerPageId: "page_northwind",
    title: "Senior Backend Engineer",
    seniorityLevel: "senior",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Chicago, IL",
    isRemote: false,
    remoteScope: "us",
    skills: ["TypeScript", "SQL"],
    descriptionSummary: "Build reliable distributed backend APIs for analytics.",
    applyType: "url",
    applyTarget: "https://northwind.example/jobs/job_base",
    status: "open",
    contentHash: "hash_job_base",
    firstSeenAt: NOW - 86_400_000,
    lastSeenAt: NOW,
    ...overrides,
  };
}

function filter(overrides: Partial<SavedJobFilter> = {}): SavedJobFilter {
  return {
    id: "flt_1",
    userId: "user_1",
    profileId: "prof_1",
    keywords: [],
    seniorityLevels: [],
    locations: [],
    remote: "any",
    sponsorship: "any",
    minScore: 60,
    isActive: true,
    ...overrides,
  };
}

function matchScore(total: number): JobMatchScore {
  return {
    jobId: "job_base",
    total,
    factors: {
      skills: 0,
      seniority: 0,
      location: 0,
      remote: 0,
      sponsorship: 0,
    },
    reasons: [],
  };
}

describe("alertKey", () => {
  it("formats profileId, jobId, and contentHash separated by colons", () => {
    expect(alertKey("prof", "job", "hash")).toBe("prof:job:hash");
  });
});

describe("passesSavedFilter", () => {
  it("returns true for an active filter, open job, sufficient score, and empty constraints", () => {
    expect(passesSavedFilter(filter(), job(), matchScore(60))).toBe(true);
    expect(passesSavedFilter(filter(), job(), matchScore(85))).toBe(true);
  });

  it("returns false when filter.isActive is false", () => {
    expect(passesSavedFilter(filter({ isActive: false }), job(), matchScore(90))).toBe(false);
  });

  it("returns false when job.status is not open", () => {
    expect(passesSavedFilter(filter(), job({ status: "closed" }), matchScore(90))).toBe(false);
  });

  it("returns false when match.total is below minScore", () => {
    expect(passesSavedFilter(filter({ minScore: 70 }), job(), matchScore(69))).toBe(false);
  });

  it("enforces remote required constraint", () => {
    const f = filter({ remote: "required" });
    expect(passesSavedFilter(f, job({ isRemote: false }), matchScore(90))).toBe(false);
    expect(passesSavedFilter(f, job({ isRemote: true }), matchScore(90))).toBe(true);
  });

  it("enforces sponsorship required via detectSponsorshipSignal on jobSearchText", () => {
    const f = filter({ sponsorship: "required" });
    expect(
      passesSavedFilter(
        f,
        job({ descriptionSummary: "Build scalable services with a collaborative engineering team." }),
        matchScore(90)
      )
    ).toBe(false);
    expect(
      passesSavedFilter(
        f,
        job({ descriptionSummary: "Visa sponsorship is available for qualified applicants." }),
        matchScore(90)
      )
    ).toBe(true);
  });

  it("checks seniorityLevels when non-empty", () => {
    const f = filter({ seniorityLevels: ["lead", "senior"] });
    expect(passesSavedFilter(f, job({ seniorityLevel: "senior" }), matchScore(90))).toBe(true);
    expect(passesSavedFilter(f, job({ seniorityLevel: "junior" }), matchScore(90))).toBe(false);
  });

  it("matches locations when non-empty", () => {
    const f = filter({ locations: ["Austin, TX"] });
    expect(passesSavedFilter(f, job({ location: "Chicago, IL" }), matchScore(90))).toBe(false);
    expect(passesSavedFilter(f, job({ location: "Austin, TX" }), matchScore(90))).toBe(true);
  });

  it("matches trimmed keywords case-insensitively where a single hit passes", () => {
    const f = filter({ keywords: ["  rust ", "distributed"] });
    expect(
      passesSavedFilter(
        f,
        job({ descriptionSummary: "Build DISTRIBUTED analytics systems." }),
        matchScore(90)
      )
    ).toBe(true);
    expect(
      passesSavedFilter(
        f,
        job({ title: "Frontend Designer", skills: ["CSS"], descriptionSummary: "Craft UI components." }),
        matchScore(90)
      )
    ).toBe(false);
  });
});
