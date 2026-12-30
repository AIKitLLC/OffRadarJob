import { describe, expect, it } from "vitest";
import { buildPostingEmployerKey, buildPublicDataset } from "../src/public-data/builder.js";
import type { PublicJobRecord } from "../src/public-data/schemas.js";

function makeJob(overrides: Partial<PublicJobRecord>): PublicJobRecord {
  const now = "2026-12-30T12:00:00.000Z";
  return {
    id: "job_default",
    companyName: "Alpha Corp",
    companyDomain: "apply.workable.com",
    title: "Data Scientist",
    location: "Remote (US)",
    isRemote: true,
    remoteScope: "us_only",
    employmentType: "full-time",
    seniorityLevel: "mid",
    techCategory: "ai_ml",
    isTechRole: true,
    isAsyncFriendly: false,
    usRegion: "remote",
    applyType: "url",
    applyTarget: "https://apply.workable.com/j/AAAA111111/apply",
    summary: "Build production ML pipelines.",
    skills: ["Python"],
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    postedAt: "2026-12-29T12:00:00.000Z",
    sourceId: "resumax-new-grad-tech-jobs",
    sourceRepo: "resumax/new-grad-tech-jobs",
    sourceUrl: "https://github.com/resumax/new-grad-tech-jobs",
    license: "MIT",
    attribution: "resumax/new-grad-tech-jobs (MIT)",
    contributor: null,
    verifiedAt: now,
    status: "open",
    ...overrides,
  };
}

describe("Shared-ATS postingKey isolation (#124)", () => {
  it("extracts tenant slug on multi-tenant ATS hosts and falls back to companyName on opaque Workable /j/ links", () => {
    expect(
      buildPostingEmployerKey({
        companyDomain: "boards.greenhouse.io",
        companyName: "Anduril",
        applyTarget: "https://boards.greenhouse.io/andurilindustries/jobs/123456",
      })
    ).toBe("boards.greenhouse.io:andurilindustries");

    expect(
      buildPostingEmployerKey({
        companyDomain: "app.careerpuck.com",
        companyName: "Lyft",
        applyTarget: "https://app.careerpuck.com/job-board/lyft/job/999999",
      })
    ).toBe("app.careerpuck.com:lyft");

    expect(
      buildPostingEmployerKey({
        companyDomain: "apply.workable.com",
        companyName: "Sigma Defense",
        applyTarget: "https://apply.workable.com/j/65D73A4611/apply",
      })
    ).toBe("apply.workable.com:sigma-defense");

    expect(
      buildPostingEmployerKey({
        companyDomain: "stripe.com",
        companyName: "Stripe",
        applyTarget: "https://stripe.com/jobs/123",
      })
    ).toBe("stripe.com");
  });

  it("keeps distinct employers on shared ATS hosts while still collapsing true same-employer duplicates", () => {
    const out = buildPublicDataset({
      companies: [],
      jobs: [
        makeJob({
          id: "job_workable_alpha",
          companyName: "Alpha Defense",
          applyTarget: "https://apply.workable.com/j/AAA1111111/apply",
        }),
        makeJob({
          id: "job_workable_beta",
          companyName: "Beta Robotics",
          applyTarget: "https://apply.workable.com/j/BBB2222222/apply",
        }),
        makeJob({
          id: "job_workable_alpha_dup",
          companyName: "Alpha Defense",
          applyTarget: "https://apply.workable.com/j/AAA1111111/apply?utm_source=feed",
        }),
        makeJob({
          id: "job_gh_one",
          companyName: "One Co",
          companyDomain: "boards.greenhouse.io",
          applyTarget: "https://boards.greenhouse.io/oneco/jobs/1001",
        }),
        makeJob({
          id: "job_gh_two",
          companyName: "Two Co",
          companyDomain: "boards.greenhouse.io",
          applyTarget: "https://boards.greenhouse.io/twoco/jobs/2002",
        }),
        makeJob({
          id: "job_gh_one_dup",
          companyName: "One Co",
          companyDomain: "boards.greenhouse.io",
          applyTarget: "https://boards.greenhouse.io/oneco/jobs/1003",
        }),
      ],
      generatedAt: "2026-12-30T15:00:00.000Z",
    });

    expect(out.jobs.map((j) => j.id).sort()).toEqual([
      "job_gh_one",
      "job_gh_two",
      "job_workable_alpha",
      "job_workable_beta",
    ]);
    expect(out.manifest.counts.deduplicatedJobs).toBe(2);
  });
});
