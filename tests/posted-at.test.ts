import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { JobRepository } from "../src/db/repositories.js";
import { AtsHarvester } from "../src/harvesters/ats-harvester.js";
import { postedAtMillis } from "../src/quality/posted-at.js";
import type { Job } from "../src/types/domain.js";

const DAY = 86_400_000;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function job(partial: Partial<Job> & Pick<Job, "id" | "contentHash">): Job {
  return {
    companyId: "co",
    careerPageId: "page",
    title: "Backend Engineer",
    seniorityLevel: "mid",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Austin, TX",
    isRemote: false,
    remoteScope: "us_only",
    skills: ["TypeScript"],
    applyType: "url",
    applyTarget: "https://boards.example.com/jobs/backend-engineer",
    status: "open",
    firstSeenAt: DAY,
    lastSeenAt: DAY,
    ...partial,
  };
}

describe("postedAtMillis", () => {
  it("reads ISO timestamps and epoch values and ignores everything else", () => {
    expect(postedAtMillis("2026-11-10T09:49:33.000Z")).toBe(Date.parse("2026-11-10T09:49:33.000Z"));
    expect(postedAtMillis(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(postedAtMillis(1_700_000_000)).toBe(1_700_000_000_000);
    expect(postedAtMillis(null)).toBeNull();
    expect(postedAtMillis("not-a-date")).toBeNull();
    expect(postedAtMillis(DAY)).toBeNull();
  });
});

describe("ATS posted dates", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses Greenhouse first_published, Ashby publishedAt, and Lever createdAt", async () => {
    const published = "2026-11-10T04:49:33-05:00";
    const updated = "2026-12-03T01:52:23-05:00";
    vi.stubGlobal("fetch", async (url: string) => {
      const target = String(url);
      if (target.includes("greenhouse.io")) {
        return jsonResponse({
          jobs: [{ title: "Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/1", location: { name: "Remote" }, first_published: published, updated_at: updated }],
        });
      }
      if (target.includes("ashbyhq.com")) {
        return jsonResponse({ jobs: [{ title: "Designer", applyUrl: "https://jobs.ashbyhq.com/acme/2c54ef2c-da99-4ef1-a5c8-e0fba803e219", publishedAt: "2026-11-25T20:53:40.125Z" }] });
      }
      return jsonResponse([{ text: "Analyst", hostedUrl: "https://jobs.lever.co/acme/abc", createdAt: 1_763_000_000_000 }]);
    });
    const harvester = new AtsHarvester();
    const greenhouse = await harvester.fetchGreenhouseJobs("acme.com", "Acme", "acme");
    const ashby = await harvester.fetchAshbyJobs("acme.com", "Acme", "acme");
    const lever = await harvester.fetchLeverJobs("acme.com", "Acme", "acme");
    expect(greenhouse[0]?.postedAt).toBe(Date.parse(published));
    expect(greenhouse[0]?.postedAt).not.toBe(Date.parse(updated));
    expect(ashby[0]?.postedAt).toBe(Date.parse("2026-11-25T20:53:40.125Z"));
    expect(lever[0]?.postedAt).toBe(1_763_000_000_000);
  });

  it("leaves postedAt empty when the payload has no source date", async () => {
    vi.stubGlobal("fetch", async () => jsonResponse({ jobs: [{ title: "Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/9", location: { name: "Remote" }, updated_at: "2026-12-03T01:52:23-05:00" }] }));
    const jobs = await new AtsHarvester().fetchGreenhouseJobs("acme.com", "Acme", "acme");
    expect(jobs[0]?.postedAt).toBeNull();
  });
});

describe("firstSeenAt on re-ingest", () => {
  it("keeps the original firstSeenAt and does not copy it into postedAt", async () => {
    const db = new InMemoryD1Database();
    const repo = new JobRepository(db);
    const sourcePostedAt = DAY * 10;
    await repo.upsert(job({ id: "j1", contentHash: "hash-1", firstSeenAt: DAY, lastSeenAt: DAY, postedAt: sourcePostedAt }));
    await repo.upsert(job({ id: "j1-again", contentHash: "hash-1", firstSeenAt: DAY * 5, lastSeenAt: DAY * 6 }));
    const saved = await repo.findByContentHash("hash-1");
    expect(saved?.firstSeenAt).toBe(DAY);
    expect(saved?.lastSeenAt).toBe(DAY * 6);
    expect(saved?.postedAt).toBe(sourcePostedAt);
    expect(saved?.postedAt).not.toBe(saved?.firstSeenAt);
  });
});
