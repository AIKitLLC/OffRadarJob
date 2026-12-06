import { describe, expect, it } from "vitest";
import { scoreJob } from "../src/quality/shadow/job-score.js";
import { scoreCohort } from "../src/quality/shadow/score-cohort.js";
import type { ShadowListing } from "../src/quality/shadow/types.js";

const NOW = Date.parse("2026-12-04T06:36:00-06:00");
const DAY = 86_400_000;

function listing(partial: Partial<ShadowListing> & Pick<ShadowListing, "id">): ShadowListing {
  return {
    companyId: "co",
    title: "Backend Engineer",
    department: "Engineering",
    location: "Austin, TX",
    applyType: "url",
    applyTarget: `https://jobs.example.com/roles/${partial.id}`,
    firstSeenAt: NOW - 2 * 60 * 60 * 1000,
    lastSeenAt: NOW - 60 * 60 * 1000,
    linkStatus: "ok",
    lastVerifiedAt: NOW - 3 * 60 * 60 * 1000,
    salaryMin: null,
    salaryMax: null,
    descriptionLength: 0,
    ...partial,
  };
}

describe("job score components", () => {
  it("scores a fresh company-site role with a tight salary at 96 and a short description at 92", () => {
    const shared = {
      companyId: "andon",
      location: "On-site / Hybrid",
      applyType: "url",
      applyTarget: "https://andon.example/jobs/research-engineer",
      firstSeenAt: Date.parse("2026-12-03T20:05:00-06:00"),
      lastSeenAt: Date.parse("2026-12-04T02:05:00-06:00"),
      linkStatus: "ok",
      lastVerifiedAt: Date.parse("2026-12-03T20:15:00-06:00"),
      salaryMin: 120_000,
      salaryMax: 230_000,
    };
    const cohort = scoreCohort(
      [
        listing({ ...shared, id: "andon-96", title: "Research/Engineering: AI safety and evals", descriptionLength: 800, applyTarget: "https://andon.example/jobs/ai-safety-evals" }),
        listing({ ...shared, id: "andon-92", title: "Design engineer", descriptionLength: 120, applyTarget: "https://andon.example/jobs/design-engineer" }),
      ],
      NOW
    );
    const high = cohort.jobs.find((job) => job.listing.id === "andon-96")!.score;
    const low = cohort.jobs.find((job) => job.listing.id === "andon-92")!.score;
    expect(high.components).toEqual({ link: 30, freshness: 25, pay: 15, apply: 10, posting: 8, uniqueness: 8 });
    expect(high.score).toBe(96);
    expect(high.grade).toBe("A");
    expect(low.components.posting).toBe(4);
    expect(low.score).toBe(92);
  });

  it("gives link points for 7, 14, and older verifications", () => {
    const week = scoreCohort([listing({ id: "w", lastVerifiedAt: NOW - 6 * DAY })], NOW).jobs[0]!.score;
    const fortnight = scoreCohort([listing({ id: "f", lastVerifiedAt: NOW - 10 * DAY })], NOW).jobs[0]!.score;
    const old = scoreCohort([listing({ id: "o", lastVerifiedAt: NOW - 20 * DAY })], NOW).jobs[0]!.score;
    expect(week.components.link).toBe(30);
    expect(fortnight.components.link).toBe(22);
    expect(old.components.link).toBe(12);
  });

  it("withholds age points on an ingest-burst day inside 60 days", () => {
    const burstAt = Date.parse("2026-11-06T12:00:00-06:00");
    const rows = Array.from({ length: 149 }, (_, index) =>
      listing({ id: `burst-${index}`, firstSeenAt: burstAt, linkStatus: null, lastVerifiedAt: null })
    );
    rows.push(listing({ id: "burst-scored", firstSeenAt: burstAt, lastSeenAt: NOW - 60 * 60 * 1000 }));
    const scored = scoreCohort(rows, NOW).jobs.find((job) => job.listing.id === "burst-scored")!.score;
    expect(scored.flags).toContain("age unknown");
    expect(scored.components.freshness).toBe(12);
    expect(scored.caps.map((cap) => cap.id)).not.toContain("age_over_30d");
  });

  it("pays 15 for a tight band, 8 for a wide or low band, and 5 for one bound", () => {
    const tight = scoreCohort([listing({ id: "t", salaryMin: 180_000, salaryMax: 220_000 })], NOW).jobs[0]!.score;
    const wide = scoreCohort([listing({ id: "w", salaryMin: 100_000, salaryMax: 300_000 })], NOW).jobs[0]!.score;
    const low = scoreCohort([listing({ id: "l", salaryMin: 20_000, salaryMax: 40_000 })], NOW).jobs[0]!.score;
    const one = scoreCohort([listing({ id: "o", salaryMin: 150_000, salaryMax: null })], NOW).jobs[0]!.score;
    expect(tight.components.pay).toBe(15);
    expect(wide.components.pay).toBe(8);
    expect(low.components.pay).toBe(8);
    expect(low.flags).toContain("salary unit unverified");
    expect(one.components.pay).toBe(5);
  });

  it("scores ATS, company, listing, form, and email apply paths", () => {
    const cases = [
      { id: "ats", applyTarget: "https://boards.greenhouse.io/airbnb/jobs/1234567", expected: 12 },
      { id: "site", applyTarget: "https://example.com/careers/backend-engineer-austin", expected: 10 },
      { id: "list", applyTarget: "https://boards.greenhouse.io/airbnb", expected: 3 },
      { id: "form", applyType: "form", applyTarget: "https://example.com/apply", expected: 5 },
      { id: "mail", applyType: "email", applyTarget: "jobs@example.com", linkStatus: null, lastVerifiedAt: null, expected: 0 },
    ];
    for (const item of cases) {
      const score = scoreCohort([listing(item)], NOW).jobs[0]!.score;
      expect(score.components.apply).toBe(item.expected);
    }
    const listingScore = scoreCohort([listing({ id: "list-flag", applyTarget: "https://boards.greenhouse.io/airbnb" })], NOW).jobs[0]!.score;
    expect(listingScore.flags).toContain("apply url not job-specific");
  });

  it("gives posting points for a real title, a long description, and a specific location", () => {
    const full = scoreCohort([listing({ id: "full", descriptionLength: 500, location: "Austin, TX" })], NOW).jobs[0]!.score;
    const remote = scoreCohort([listing({ id: "remote", location: "Remote", descriptionLength: 500 })], NOW).jobs[0]!.score;
    const question = scoreCohort([listing({ id: "q", title: "How do I apply?", descriptionLength: 500 })], NOW).jobs[0]!.score;
    expect(full.components.posting).toBe(10);
    expect(remote.components.posting).toBe(8);
    expect(question.components.posting).toBe(6);
    expect(question.flags).toContain("not a real posting");
  });

  it("keeps the earliest row and caps the repeat copy at 60", () => {
    const cohort = scoreCohort(
      [
        listing({ id: "original", firstSeenAt: NOW - DAY, title: "Designer", location: "Austin, TX" }),
        listing({ id: "copy", firstSeenAt: NOW, title: "Designer", location: "Austin, TX" }),
      ],
      NOW
    );
    const original = cohort.jobs.find((job) => job.listing.id === "original")!.score;
    const copy = cohort.jobs.find((job) => job.listing.id === "copy")!.score;
    expect(original.components.uniqueness).toBe(8);
    expect(copy.components.uniqueness).toBe(0);
    expect(copy.score).toBe(60);
    expect(copy.flags).toContain("repeat copy");
  });
});

describe("job score caps and not enough data", () => {
  it("returns no number when the apply path cannot be verified", () => {
    const score = scoreCohort([listing({ id: "email", linkStatus: null, lastVerifiedAt: null, applyType: "email" })], NOW).jobs[0]!.score;
    expect(score.evaluable).toBe(false);
    expect(score.score).toBeNull();
    expect(score.grade).toBe("N/A");
    expect(score.flags[0]).toBe("not enough data: apply path cannot be verified");
  });

  it("caps a dead link at 10 and does not raise a raw score that is already lower", () => {
    const dead = scoreCohort([listing({ id: "dead", linkStatus: "dead" })], NOW).jobs[0]!.score;
    expect(dead.score).toBe(10);
    const alreadyLow = scoreJob(listing({ id: "low-dead", linkStatus: "dead", applyType: "email", applyTarget: "jobs@example.com", title: "Engineering", descriptionLength: 0, location: "Remote", firstSeenAt: NOW - 90 * DAY, lastSeenAt: NOW - 20 * DAY }), {
      now: NOW,
      repeatCopyIds: new Set(["low-dead"]),
      ageUnknownIds: new Set(),
    });
    expect(alreadyLow.raw).toBeLessThan(10);
    expect(alreadyLow.score).toBe(alreadyLow.raw);
  });

  it("applies each remaining cap", () => {
    const unverifiable = scoreCohort([listing({ id: "u", linkStatus: "unverifiable" })], NOW).jobs[0]!.score;
    const redirect = scoreCohort([listing({ id: "r", linkStatus: "error_redirect" })], NOW).jobs[0]!.score;
    const generic = scoreCohort([listing({ id: "g", linkStatus: "generic_redirect" })], NOW).jobs[0]!.score;
    const network = scoreCohort([listing({ id: "n", linkStatus: "network_error" })], NOW).jobs[0]!.score;
    expect(unverifiable.score).toBe(40);
    expect(redirect.score).toBe(40);
    expect(generic.score).toBe(40);
    expect(network.score).toBe(40);

    const staleLink = scoreCohort([listing({ id: "stale-link", lastVerifiedAt: NOW - 40 * DAY })], NOW).jobs[0]!.score;
    expect(staleLink.score).toBe(60);
    expect(staleLink.appliedCap?.id).toBe("verified_over_30d");

    const unseenWeek = scoreCohort([listing({ id: "unseen-week", lastSeenAt: NOW - 8 * DAY })], NOW).jobs[0]!.score;
    expect(unseenWeek.score).toBe(50);

    const unseenFortnight = scoreCohort([listing({ id: "unseen-fortnight", lastSeenAt: NOW - 20 * DAY })], NOW).jobs[0]!.score;
    expect(unseenFortnight.score).toBe(25);
    expect(unseenFortnight.appliedCap?.id).toBe("unseen_over_14d");

    const age60 = scoreCohort([listing({ id: "age-60", firstSeenAt: NOW - 70 * DAY })], NOW).jobs[0]!.score;
    expect(age60.score).toBe(55);

    const age30 = scoreCohort([listing({ id: "age-30", firstSeenAt: NOW - 40 * DAY, salaryMin: 150_000, salaryMax: 180_000, descriptionLength: 600 })], NOW).jobs[0]!.score;
    expect(age30.score).toBe(70);

    const article = scoreCohort([listing({ id: "article", title: "Engineering", department: "Engineering" })], NOW).jobs[0]!.score;
    expect(article.score).toBe(30);
    expect(article.appliedCap?.id).toBe("not_a_posting");
  });

  it("does not read excluded company or region fields", () => {
    const keys = Object.keys(listing({ id: "plain" }));
    for (const excluded of ["usRegion", "isMidwest", "isTechRole", "salaryCurrency", "techCategory", "seniorityLevel", "isRemote", "industry", "headcountEstimate"]) {
      expect(keys).not.toContain(excluded);
    }
  });
});
