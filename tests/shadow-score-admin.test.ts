import { describe, expect, it } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { captureScoreSnapshots } from "../src/quality/score-snapshot.js";
import { readShadowScoreSummary } from "../src/quality/shadow/admin-score-report.js";
import { scoreCohort } from "../src/quality/shadow/score-cohort.js";
import type { ShadowListing } from "../src/quality/shadow/types.js";
import worker from "../src/index.js";

const NOW = Date.parse("2026-12-04T18:00:00.000Z");
const DAY = 86_400_000;
const TOKEN = "test-admin-secret-0123456789abcdef";

function listing(id: string, partial: Partial<ShadowListing> = {}): ShadowListing {
  return {
    id,
    companyId: "co",
    title: `Role ${id}`,
    department: "Engineering",
    location: "Austin, TX",
    applyType: "url",
    applyTarget: `https://jobs.example.com/roles/${id}`,
    firstSeenAt: NOW - 60 * 60 * 1000,
    lastSeenAt: NOW - 30 * 60 * 1000,
    linkStatus: "ok",
    lastVerifiedAt: NOW - 60 * 60 * 1000,
    salaryMin: 120_000,
    salaryMax: 160_000,
    descriptionLength: 800,
    ...partial,
  };
}

describe("company hiring score", () => {
  it("has no number below 3 verifiable roles", () => {
    const cohort = scoreCohort([listing("a"), listing("b", { linkStatus: null, lastVerifiedAt: null })], NOW);
    expect(cohort.companies[0]!.score.score).toBeNull();
    expect(cohort.companies[0]!.score.grade).toBe("N/A");
    expect(cohort.companies[0]!.score.flags[0]).toContain("fewer than 3");
  });

  it("scores depth bands and phase-1 velocity", () => {
    const three = scoreCohort([listing("a"), listing("b"), listing("c")], NOW).companies[0]!.score;
    expect(three.components?.depth).toBe(4);
    expect(three.components?.velocity).toBe(10);
    expect(three.score).not.toBeNull();

    const fifty = scoreCohort(
      Array.from({ length: 50 }, (_, index) => listing(`n${index}`)),
      NOW
    ).companies[0]!.score;
    expect(fifty.components?.depth).toBe(20);
  });

  it("caps a company with more than a quarter of links dead at 50", () => {
    const cohort = scoreCohort(
      [listing("ok-1"), listing("ok-2"), listing("dead", { linkStatus: "dead" })],
      NOW
    );
    const company = cohort.companies[0]!.score;
    expect(company.caps.map((cap) => cap.id)).toContain("dead_links");
    expect(company.score).toBeLessThanOrEqual(50);
  });

  it("caps a company with more than half of its roles as repeat copies at 40", () => {
    const shared = { title: "Designer", location: "Austin, TX", companyId: "copies" };
    const cohort = scoreCohort(
      [
        listing("c1", { ...shared, firstSeenAt: NOW - 3 * DAY }),
        listing("c2", { ...shared, firstSeenAt: NOW - 2 * DAY }),
        listing("c3", { ...shared, firstSeenAt: NOW - DAY }),
        listing("c4", { ...shared, firstSeenAt: NOW }),
      ],
      NOW
    );
    const company = cohort.companies[0]!.score;
    expect(company.caps.map((cap) => cap.id)).toContain("repeat_copies");
    expect(company.score).toBeLessThanOrEqual(40);
  });
});

describe("admin shadow score", () => {
  it("stores a score, keeps it on a same-day rerun, and adds a row the next day", async () => {
    const db = new InMemoryD1Database();
    db.tables.get("jobs")!.set("j1", {
      id: "j1",
      company_id: "co",
      title: "Backend Engineer",
      department: "Engineering",
      location: "Austin, TX",
      apply_type: "url",
      apply_target: "https://jobs.example.com/roles/j1",
      status: "open",
      first_seen_at: NOW,
      last_seen_at: NOW,
      link_status: "ok",
      last_verified_at: NOW,
      salary_min: 140_000,
      salary_max: 180_000,
      raw_content: "x".repeat(600),
    });
    const first = await captureScoreSnapshots(db, NOW);
    const row = db.tables.get("job_score_snapshots")!.get("j1|2026-12-04");
    expect(first.scoredJobs).toBe(1);
    expect(row?.["score"]).toBeGreaterThan(80);
    expect(row?.["grade"]).toBe("A");
    expect(String(row?.["components_json"])).toContain("link");
    const createdAt = row?.["created_at"];
    const score = row?.["score"];

    db.tables.get("jobs")!.get("j1")!["title"] = "Different title";
    await captureScoreSnapshots(db, NOW + 60_000);
    expect(db.tables.get("job_score_snapshots")!.get("j1|2026-12-04")?.["score"]).toBe(score);
    expect(db.tables.get("job_score_snapshots")!.get("j1|2026-12-04")?.["created_at"]).toBe(createdAt);

    await captureScoreSnapshots(db, NOW + DAY);
    expect(db.tables.get("job_score_snapshots")!.get("j1|2026-12-05")?.["score"]).toBe(score);
    expect(db.tables.get("job_score_snapshots")!.size).toBe(2);
  });

  it("rejects an anonymous read and leaves /api/jobs without scores", async () => {
    const env = { DB: new InMemoryD1Database(), ADMIN_TOKEN: TOKEN } as never;
    const anon = await worker.fetch(new Request("https://jobs.ai-kit.net/api/admin/quality/scores"), env, {} as ExecutionContext);
    expect(anon.status).toBe(401);

    const jobs = await worker.fetch(new Request("https://jobs.ai-kit.net/api/jobs"), env, {} as ExecutionContext);
    const body = await jobs.json() as { items?: Record<string, unknown>[] };
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("components_json");
    expect(serialized).not.toContain("methodology");
    expect(serialized).not.toContain("\"grade\"");
    for (const item of body.items ?? []) {
      expect(item).not.toHaveProperty("score");
    }

    const admin = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/quality/scores", { headers: { "x-admin-token": TOKEN } }),
      env,
      {} as ExecutionContext
    );
    expect(admin.status).toBe(200);
    const report = await admin.json() as { report: { jobs: number } };
    expect(report.report.jobs).toBe(0);
    expect(admin.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("returns the component breakdown for an authenticated admin", async () => {
    const db = new InMemoryD1Database();
    db.tables.get("jobs")!.set("j1", {
      id: "j1",
      company_id: "co",
      title: "Backend Engineer",
      location: "Austin, TX",
      apply_type: "url",
      apply_target: "https://jobs.example.com/roles/j1",
      status: "open",
      first_seen_at: NOW - 60 * 60 * 1000,
      last_seen_at: NOW - 30 * 60 * 1000,
      link_status: "ok",
      last_verified_at: NOW - 60 * 60 * 1000,
      raw_content: "",
    });
    await captureScoreSnapshots(db, NOW);
    const summary = await readShadowScoreSummary(db, "j1");
    expect(summary.scored).toBe(1);
    expect(summary.componentAverages?.link).toBe(30);
    expect(summary.job?.components).toMatchObject({ link: 30 });
    expect(summary.job?.methodologyVersion).toBe("0.1");
  });
});
