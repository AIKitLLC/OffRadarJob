import { describe, expect, it } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { LogRepository } from "../src/db/repositories.js";
import worker from "../src/index.js";

const TOKEN = "test-admin-secret-0123456789abcdef";
const LOG_MESSAGE = "internal-crawl-log-s3-marker";

function env(db: InMemoryD1Database) {
  return { DB: db, ADMIN_TOKEN: TOKEN } as never;
}

const ctx = {} as ExecutionContext;

describe("public stats do not leak operational logs", () => {
  it("omits recentLogs on /api/stats and serves them only to an admin", async () => {
    const db = new InMemoryD1Database();
    await new LogRepository(db).log({
      id: "log-s3",
      agentName: "crawler",
      targetUrl: "https://example.com/careers",
      status: "success",
      durationMs: 12,
      message: LOG_MESSAGE,
      createdAt: Date.parse("2026-12-04T12:00:00.000Z"),
    });

    const pub = await worker.fetch(new Request("https://jobs.ai-kit.net/api/stats"), env(db), ctx);
    expect(pub.status).toBe(200);
    const publicBody = await pub.json() as Record<string, unknown>;
    expect(publicBody).not.toHaveProperty("recentLogs");
    expect(publicBody).not.toHaveProperty("logsCount");
    expect(JSON.stringify(publicBody)).not.toContain(LOG_MESSAGE);
    expect(publicBody).toHaveProperty("jobsCount");

    const anon = await worker.fetch(new Request("https://jobs.ai-kit.net/api/admin/stats"), env(db), ctx);
    expect(anon.status).toBe(401);

    const admin = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/stats", { headers: { "x-admin-token": TOKEN } }),
      env(db),
      ctx
    );
    expect(admin.status).toBe(200);
    expect(admin.headers.get("Cache-Control")).toBe("private, no-store");
    const adminBody = await admin.json() as { recentLogs: { message: string }[]; logsCount: number };
    expect(adminBody.logsCount).toBe(1);
    expect(adminBody.recentLogs.map((row) => row.message)).toContain(LOG_MESSAGE);

    const page = await worker.fetch(new Request("https://jobs.ai-kit.net/"), env(db), ctx);
    const html = await page.text();
    expect(html).not.toContain("recentLogs");
    expect(html).not.toContain(LOG_MESSAGE);
    expect(html).not.toContain("Agent Telemetry");
  });
});
