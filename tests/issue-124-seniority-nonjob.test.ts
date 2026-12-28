import { describe, it, expect } from "vitest";
import { inferSeniority } from "../src/harvesters/public-source-harvester.js";
import { JobExtractorAgent } from "../src/agents/job-extractor-agent.js";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { JobRepository } from "../src/db/repositories.js";
import { nonJobReason } from "../src/quality/non-job-rules.js";
import { normalizeEmploymentType } from "../src/public-data/sanitize.js";

describe("Issue #124 Part 2: Seniority word-boundary and non-job page/headline guards", () => {
  it("never classifies International/Internal titles or Group Product Manager as intern", () => {
    expect(inferSeniority("Paid Growth Lead, International")).toBe("lead");
    expect(inferSeniority("Group Product Manager, Data Platforms")).toBe("lead");
    expect(inferSeniority("Senior Software Engineer, Internal Platforms")).toBe("senior");
    expect(inferSeniority("Internet Security Architect")).toBe("lead");
    expect(inferSeniority("Software Engineering Intern")).toBe("intern");
    expect(inferSeniority("Summer 2027 ML Internship")).toBe("intern");
    expect(inferSeniority("Engineering Co-op")).toBe("intern");
  });

  it("protects leadership titles from body-text internship leakage and preserves employment-type boundaries", () => {
    const extractor = new JobExtractorAgent(new JobRepository(new InMemoryD1Database()));
    const detectSeniority = (extractor as unknown as {
      detectSeniorityLevel(title: string, text: string): string;
    }).detectSeniorityLevel.bind(extractor);
    const detectEmployment = (extractor as unknown as {
      detectEmploymentType(text: string): string;
    }).detectEmploymentType.bind(extractor);

    const bodyWithInternMention = "We also run a summer internship program for university students.";
    expect(detectSeniority("Group Product Manager, Data Platforms", bodyWithInternMention)).toBe("lead");
    expect(detectSeniority("Paid Growth Lead, International", bodyWithInternMention)).toBe("lead");
    expect(detectSeniority("Senior Backend Engineer, Internal Tools", "")).toBe("senior");
    expect(detectSeniority("Software Engineer Intern", "Build systems.")).toBe("intern");

    expect(detectEmployment("Paid Growth Lead, International — full-time")).toBe("full-time");
    expect(detectEmployment("Internal Tools Engineer")).toBe("full-time");
    expect(detectEmployment("Summer 2027 Software Engineering Intern")).toBe("internship");

    expect(normalizeEmploymentType("international_full_time")).toBe("full-time");
    expect(normalizeEmploymentType("internship")).toBe("internship");
  });

  it("rejects verified live/published case-study paths, culture/developers labels, rejection headings, and funding news", () => {
    expect(
      nonJobReason({
        title: "Case study summary",
        applyTarget: "https://popl.co/pages/acosta-group-case-study",
      })
    ).toBe("non_job_title");
    expect(
      nonJobReason({
        title: "Customer overview",
        applyTarget: "https://popl.co/pages/safeware-case-studies",
      })
    ).toBe("non_job_title");
    expect(nonJobReason({ title: "Why teams choose Popl for event lead capture" })).toBe("non_job_title");
    expect(nonJobReason({ title: "5. Internal Candidate Rejection" })).toBe("non_job_title");
    expect(nonJobReason({ title: "Engineering Culture" })).toBe("non_job_title");
    expect(nonJobReason({ title: "Developers" })).toBe("non_job_title");
    expect(nonJobReason({ title: "Engineering1" })).toBe("non_job_title");
    expect(nonJobReason({ title: "Tilt Raises $25M Series B to Scale Fintech Platform" })).toBe("non_job_title");
    expect(nonJobReason({ title: "Tilt Announces Strategic Partnership With Acme" })).toBe("non_job_title");

    // Genuine jobs must pass cleanly.
    expect(
      nonJobReason({
        title: "Senior Developer Advocate",
        applyTarget: "https://jobs.ashbyhq.com/acme/123",
      })
    ).toBeNull();
    expect(
      nonJobReason({
        title: "Paid Growth Lead, International",
        applyTarget: "https://jobs.ashbyhq.com/ramp/456",
      })
    ).toBeNull();
    expect(
      nonJobReason({
        title: "Group Product Manager, Data Platforms",
        applyTarget: "https://boards.greenhouse.io/wikimedia/jobs/789",
      })
    ).toBeNull();
  });
});
