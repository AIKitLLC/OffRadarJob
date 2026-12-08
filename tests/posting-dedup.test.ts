import { describe, expect, it } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { JobRepository } from "../src/db/repositories.js";
import { applyPostingDedup } from "../src/quality/apply-posting-dedup.js";
import { canonicalPostingKey, normalizeListingText } from "../src/quality/normalize-listing-text.js";
import { measureDedup, planPostingDedup, type DedupListing } from "../src/quality/posting-dedup-plan.js";
import type { Job } from "../src/types/domain.js";
import worker from "../src/index.js";

const DAY = 86_400_000;

function row(partial: Partial<DedupListing> & Pick<DedupListing, "id" | "title">): DedupListing {
  return {
    companyId: "co",
    location: "Remote",
    applyType: "url",
    applyTarget: `https://jobs.example.com/${partial.id}`,
    firstSeenAt: DAY,
    status: "open",
    ...partial,
  };
}

function job(partial: Partial<Job> & Pick<Job, "id" | "title" | "contentHash">): Job {
  return {
    companyId: "co",
    careerPageId: "page",
    seniorityLevel: "mid",
    techCategory: "backend_systems",
    isTechRole: true,
    employmentType: "full-time",
    location: "Austin, TX",
    isRemote: false,
    remoteScope: "us_only",
    skills: ["TypeScript"],
    applyType: "url",
    applyTarget: `https://boards.example.com/jobs/${partial.id}`,
    status: "open",
    firstSeenAt: DAY,
    lastSeenAt: DAY,
    ...partial,
  };
}

describe("canonical posting key", () => {
  it("ignores case, whitespace, and punctuation", () => {
    const a = canonicalPostingKey("co", "Software Engineer", "Austin, TX");
    const b = canonicalPostingKey("co", "  software   engineer! ", "austin tx");
    expect(normalizeListingText("Software Engineer")).toBe("software engineer");
    expect(a).toBe(b);
    expect(canonicalPostingKey("co", "Software Engineer", "New York, NY")).not.toBe(a);
    expect(canonicalPostingKey("other", "Software Engineer", "Austin, TX")).not.toBe(a);
  });
});

describe("planPostingDedup", () => {
  it("keeps the earliest firstSeenAt and hides the later copy", () => {
    const plan = planPostingDedup([
      row({ id: "later", title: "Engineer", firstSeenAt: DAY * 3, applyTarget: "https://jobs.example.com/a" }),
      row({ id: "earlier", title: "engineer", firstSeenAt: DAY, applyTarget: "https://jobs.example.com/b" }),
    ]);
    expect(plan.duplicates).toEqual([
      expect.objectContaining({ id: "later", canonicalId: "earlier", reason: "title_location" }),
    ]);
    expect(plan.canonicals.map((item) => item.id)).toEqual(["earlier"]);
  });

  it("folds several locations under one apply URL into one posting", () => {
    const url = "https://jobs.example.com/role";
    const plan = planPostingDedup([
      row({ id: "ny", title: "Engineer", location: "New York", applyTarget: url, firstSeenAt: DAY * 2 }),
      row({ id: "aus", title: "Engineer", location: "Austin", applyTarget: url, firstSeenAt: DAY }),
    ]);
    expect(plan.duplicates).toEqual([
      expect.objectContaining({ id: "ny", canonicalId: "aus", reason: "multi_location" }),
    ]);
    expect(plan.canonicals[0]?.locations.sort()).toEqual(["Austin", "New York"].sort());
  });

  it("does not merge the same apply URL when the titles differ", () => {
    const url = "https://jobs.example.com/shared";
    const plan = planPostingDedup([
      row({ id: "a", title: "Designer", applyTarget: url, firstSeenAt: DAY }),
      row({ id: "b", title: "Engineer", applyTarget: url, firstSeenAt: DAY * 2 }),
    ]);
    expect(plan.duplicates).toEqual([]);
    expect(plan.conflicts).toEqual([expect.objectContaining({ ids: ["a", "b"] })]);
    expect(plan.canonicals.every((item) => item.applyUrlConflict)).toBe(true);
  });

  it("marks a generated sample of 100 merges as correct copies", () => {
    const listings: DedupListing[] = [];
    for (let i = 0; i < 100; i++) {
      listings.push(
        row({
          id: `orig-${i}`,
          companyId: `co-${i}`,
          title: `Role ${i}!`,
          location: "Remote / US",
          firstSeenAt: DAY,
          applyTarget: `https://jobs.example.com/co-${i}/role`,
        })
      );
      listings.push(
        row({
          id: `copy-${i}`,
          companyId: `co-${i}`,
          title: `  role ${i} `,
          location: "remote us",
          firstSeenAt: DAY * 2,
          applyTarget: `https://jobs.example.com/co-${i}/role?utm_source=x`,
        })
      );
    }
    const plan = planPostingDedup(listings);
    expect(plan.duplicates).toHaveLength(100);
    const correct = plan.duplicates.filter((mark) => mark.canonicalId === `orig-${mark.id.slice("copy-".length)}`).length;
    expect(correct / plan.duplicates.length).toBeGreaterThanOrEqual(0.98);
  });
});

describe("applyPostingDedup", () => {
  it("hides copies, keeps stats and pagination totals aligned, and is idempotent", async () => {
    const db = new InMemoryD1Database();
    const repo = new JobRepository(db);
    await repo.upsert(job({ id: "orig", title: "Engineer", contentHash: "h1", firstSeenAt: DAY, applyTarget: "https://boards.example.com/jobs/orig" }));
    await repo.upsert(job({ id: "other", title: "Designer", contentHash: "h3", companyId: "co", applyTarget: "https://boards.example.com/jobs/other" }));
    // A copy already stored before this release, bypassing the ingest guard.
    db.tables.get("jobs")!.set("copy", {
      id: "copy",
      company_id: "co",
      career_page_id: "page",
      title: "engineer",
      location: "austin tx",
      apply_type: "url",
      apply_target: "https://boards.example.com/jobs/copy",
      status: "open",
      is_tech_role: 1,
      seniority_level: "mid",
      first_seen_at: DAY * 2,
      last_seen_at: DAY * 2,
      content_hash: "h2",
      skills: "[]",
    });

    const first = await applyPostingDedup(db);
    expect(first.markedDuplicate).toBe(1);
    const page = await repo.listPaged({ techOnly: false });
    expect(page.items.map((item) => item.id).sort()).toEqual(["orig", "other"]);
    expect(page.pagination.total).toBe(await repo.count());
    expect(page.pagination.total).toBe(2);

    const stored = db.tables.get("jobs")!.get("copy");
    expect(stored?.["status"]).toBe("duplicate");
    expect(stored?.["canonical_job_id"]).toBe("orig");
    expect(db.tables.get("jobs")!.get("orig")?.["first_seen_at"]).toBe(DAY);

    const second = await applyPostingDedup(db);
    expect(second.markedDuplicate).toBe(1);
    expect(await repo.count()).toBe(2);
    expect(db.tables.get("jobs")!.size).toBe(3);
  });

  it("does not insert a copy or move firstSeenAt on re-ingest", async () => {
    const db = new InMemoryD1Database();
    const repo = new JobRepository(db);
    await repo.upsert(job({ id: "orig", title: "Engineer", contentHash: "h1", firstSeenAt: DAY, lastSeenAt: DAY }));
    const inserted = await repo.upsert(
      job({ id: "copy", title: "Engineer!", contentHash: "h2", firstSeenAt: DAY * 5, lastSeenAt: DAY * 6, location: "Austin, TX" })
    );
    expect(inserted).toBe(true);
    expect(db.tables.get("jobs")!.has("copy")).toBe(false);
    const canonical = db.tables.get("jobs")!.get("orig");
    expect(canonical?.["first_seen_at"]).toBe(DAY);
    expect(canonical?.["last_seen_at"]).toBe(DAY * 6);
    expect(await repo.count()).toBe(1);
  });
});

describe("POST /api/admin/quality/dedup", () => {
  it("rejects anonymous callers", async () => {
    const db = new InMemoryD1Database();
    const response = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/quality/dedup", { method: "POST" }),
      { DB: db, ADMIN_TOKEN: "test-admin-secret-0123456789abcdef" } as never,
      { waitUntil() {}, passThroughOnException() {} } as never
    );
    expect(response.status).toBe(401);
  });
});

describe("scoreboard repeat-copy rate", () => {
  it("counts identical apply URLs with different titles as repeat copies and does not hide them", () => {
    const listings = [
      row({ id: "a", title: "One", location: "Austin", applyTarget: "https://example.com/same", firstSeenAt: DAY }),
      row({ id: "b", title: "Two", applyTarget: "https://example.com/same", firstSeenAt: DAY * 2 }),
      row({ id: "c", title: "One", location: "Remote", applyTarget: "https://example.com/other", firstSeenAt: DAY * 3 }),
      row({ id: "d", title: "one", location: "remote", applyTarget: "https://example.com/third", firstSeenAt: DAY * 4 }),
    ];
    const plan = planPostingDedup(listings);
    const measured = measureDedup(listings, plan);
    expect(measured.specRepeatCopies).toBe(2);
    expect(plan.duplicates.map((mark) => mark.id)).toEqual(["d"]);
    expect(measured.hiddenCopies).toBe(1);
    expect(measured.jobsSharingUrlAcrossTitles).toBe(2);
  });
});
