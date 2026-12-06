import { describe, expect, it } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { JobRepository } from "../src/db/repositories.js";
import { classifyApplyTarget, EMAIL_ONLY_TARGET } from "../src/quality/apply-target-class.js";
import { applyApplyTargetFix, planApplyTargetFixes } from "../src/quality/apply-apply-target-fix.js";
import { isAcceptableApplyTarget, normalizeApplyTarget } from "../src/services/link-checker.js";
import type { Job } from "../src/types/domain.js";
import worker from "../src/index.js";

const DAY = 86_400_000;

function job(partial: Partial<Job> & Pick<Job, "id" | "title" | "contentHash" | "applyTarget">): Job {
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
    status: "open",
    firstSeenAt: DAY,
    lastSeenAt: DAY,
    ...partial,
  };
}

describe("apply target classification", () => {
  it("keeps a role mailbox and withholds a personal one", () => {
    expect(normalizeApplyTarget("email", "Jane.Doe@acme.com")).toEqual({
      applyType: "email",
      applyTarget: EMAIL_ONLY_TARGET,
    });
    expect(normalizeApplyTarget("url", "mailto:Careers@acme.com")).toEqual({
      applyType: "email",
      applyTarget: "careers@acme.com",
    });
    expect(isAcceptableApplyTarget("email", EMAIL_ONLY_TARGET)).toBe(true);
    expect(isAcceptableApplyTarget("email", "jane.doe@acme.com")).toBe(false);
    expect(isAcceptableApplyTarget("email", "jobs@acme.com")).toBe(true);
  });

  it("labels ATS boards as listings and rewrites a Greenhouse hash id", () => {
    expect(classifyApplyTarget("url", "https://job-boards.greenhouse.io/acme").quality).toBe("listing");
    expect(classifyApplyTarget("url", "https://jobs.ashbyhq.com/acme/2c54ef2c-da99-4ef1-a5c8-e0fba803e219").quality).toBe("posting");
    expect(classifyApplyTarget("url", "https://boards.greenhouse.io/markforged#4000435004")).toEqual({
      applyType: "url",
      applyTarget: "https://boards.greenhouse.io/markforged/jobs/4000435004",
      quality: "posting",
    });
    expect(classifyApplyTarget("url", "https://example.com/careers/senior-backend-engineer").quality).toBe("posting");
  });

  it("marks a shared URL as suspect without merging the titles", () => {
    const planned = planApplyTargetFixes([
      { id: "a", title: "Backend Engineer", apply_type: "url", apply_target: "https://jobs.example.com/roles/1" },
      { id: "b", title: "Product Designer", apply_type: "url", apply_target: "https://jobs.example.com/roles/1/" },
    ]);
    expect(planned.map((row) => row.quality)).toEqual(["suspect", "suspect"]);
    expect(planned[0]?.apply_target).toBe("https://jobs.example.com/roles/1");
  });
});

describe("apply target backfill", () => {
  it("replaces a stored obfuscated URL and does not publish the personal address", async () => {
    const db = new InMemoryD1Database();
    const repo = new JobRepository(db);
    const personal = "https://acme.com/cdn-cgi/l/email-protection#7a101b141f541e151f3a1b19171f54191517";
    expect(await repo.upsert(job({ id: "personal", title: "Engineer", contentHash: "p1", applyTarget: personal }))).toBe(true);
    expect(db.tables.get("jobs")!.get("personal")?.["apply_target"]).toBe(EMAIL_ONLY_TARGET);
    expect(String(db.tables.get("jobs")!.get("personal")?.["apply_target"])).not.toContain("@");

    db.tables.get("jobs")!.get("personal")!["apply_target"] = personal;
    db.tables.get("jobs")!.get("personal")!["apply_type"] = "url";
    const report = await applyApplyTargetFix(db);
    expect(report.emailWithheld).toBe(1);
    expect(report.cdnCgiRemaining).toBe(0);
    expect(db.tables.get("jobs")!.get("personal")?.["apply_target"]).toBe(EMAIL_ONLY_TARGET);
    const listed = await repo.list({ limit: 20 });
    expect(JSON.stringify(listed)).not.toContain("cdn-cgi");
    expect(JSON.stringify(listed)).not.toContain("jane");

    await repo.upsert(job({ id: "board", title: "Anything", contentHash: "board", applyTarget: "https://job-boards.greenhouse.io/acme" }));
    const after = await repo.list({ limit: 20 });
    expect(after.map((item) => item.id)).not.toContain("board");
    expect(db.tables.get("jobs")!.get("board")?.["apply_target_quality"]).toBe("listing");
  });

  it("rejects anonymous callers", async () => {
    const response = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/quality/apply-targets", { method: "POST" }),
      { DB: new InMemoryD1Database(), ADMIN_TOKEN: "test-admin-secret-0123456789abcdef" } as never,
      {} as ExecutionContext
    );
    expect(response.status).toBe(401);
  });
});
