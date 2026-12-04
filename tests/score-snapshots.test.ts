import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { JobRepository } from "../src/db/repositories.js";
import { captureScoreSnapshots } from "../src/quality/score-snapshot.js";
import type { Job } from "../src/types/domain.js";
import worker from "../src/index.js";

const DAY = 86_400_000;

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
    applyTarget: `https://boards.example.com/jobs/${partial.id}`,
    status: "open",
    firstSeenAt: DAY,
    lastSeenAt: DAY,
    ...partial,
  };
}

describe("score snapshots", () => {
  it("creates only new tables", () => {
    const sql = readFileSync(new URL("../migrations/0024_score_snapshots.sql", import.meta.url), "utf8").toLowerCase();
    expect(sql).not.toContain("alter table");
    expect(sql).toContain("create table if not exists job_score_snapshots");
    expect(sql).toContain("create table if not exists company_weekly_snapshots");
  });

  it("does not add a second row or rewrite the first when the same day runs again", async () => {
    const db = new InMemoryD1Database();
    const repo = new JobRepository(db);
    await repo.upsert(job({ id: "j1", contentHash: "h1" }));
    const now = Date.parse("2026-12-04T15:00:00.000Z");
    const first = await captureScoreSnapshots(db, now);
    const table = db.tables.get("job_score_snapshots")!;
    const stored = table.get("j1|2026-12-04");
    expect(first.jobs).toBe(1);
    expect(first.notEnoughData).toBe(1);
    expect(stored?.["score"]).toBeNull();
    expect(stored?.["grade"]).toBe("N/A");
    expect(stored?.["methodology_version"]).toBe("0.1");
    const createdAt = stored?.["created_at"];

    db.tables.get("job_score_snapshots")!.set("old|2000-01-01", {
      job_id: "old",
      snapshot_date: "2000-01-01",
      score: 10,
      methodology_version: "old",
      created_at: 1,
    });
    const second = await captureScoreSnapshots(db, now + 60_000);
    expect(second.jobs).toBe(1);
    expect(table.size).toBe(1);
    expect(table.get("j1|2026-12-04")?.["created_at"]).toBe(createdAt);
    expect(table.get("j1|2026-12-04")?.["methodology_version"]).toBe("0.1");
    expect(table.get("j1|2026-12-04")?.["grade"]).toBe("N/A");
    expect(db.tables.get("score_methodology_versions")!.size).toBe(1);
  });

  it("does not expose snapshots on a public route", async () => {
    const env = { DB: new InMemoryD1Database(), ADMIN_TOKEN: "test-admin-secret-0123456789abcdef" } as never;
    const admin = await worker.fetch(new Request("https://jobs.ai-kit.net/api/admin/quality/snapshots", { method: "POST" }), env, {} as ExecutionContext);
    expect(admin.status).toBe(401);
    const missing = await worker.fetch(new Request("https://jobs.ai-kit.net/api/score-snapshots"), env, {} as ExecutionContext);
    expect(missing.status).toBe(404);
    const jobs = await worker.fetch(new Request("https://jobs.ai-kit.net/api/jobs"), env, {} as ExecutionContext);
    const body = await jobs.text();
    expect(body).not.toContain("job_score_snapshots");
    expect(body).not.toContain("methodology_version");
  });
});
