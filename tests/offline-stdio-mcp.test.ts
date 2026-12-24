import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { loadOfflineDataset } from "../src/mcp/offline-dataset.js";
import { createOfflineMcpRuntime } from "../src/mcp/offline-stdio.js";
import { RUL_SQLITE_ENGINE_HEADER } from "../src/analytics/rul-sqlite-runtime.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "offradar-offline-mcp-"));
  tempDirs.push(dir);
  return dir;
}

function runSubprocess(
  args: string[],
  stdinLines: string[]
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "src/mcp/offline-stdio.ts", ...args],
      { cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"] }
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ stdout, stderr, code }));
    if (stdinLines.length > 0) {
      child.stdin.write(`${stdinLines.join("\n")}\n`);
    }
    child.stdin.end();
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Offline Local Stdio MCP + rul-sqlite v0.3.0 WASM", () => {
  it("loads built-in verified remote directory and curated seeds with rul-sqlite ready", async () => {
    const dataset = await loadOfflineDataset({ includePublishedData: false });
    expect(dataset.stats.companiesLoaded).toBeGreaterThanOrEqual(250);
    expect(dataset.stats.remoteDirectoryCount).toBeGreaterThan(150);
    expect(dataset.stats.curatedSeedCount).toBeGreaterThan(50);
    expect(dataset.stats.rulSqliteReady).toBe(true);
    expect(dataset.stats.engine).toBe(RUL_SQLITE_ENGINE_HEADER);

    const runtime = await createOfflineMcpRuntime({ includePublishedData: false });
    const raw = await runtime.handleLine(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_companies", arguments: { region: "remote", limit: 5 } },
      })
    );
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!) as { result: { structuredContent: { total: number } } };
    expect(parsed.result.structuredContent.total).toBeGreaterThan(150);
  });

  it("loads JSON snapshot ({ companies, jobs } and { items }) and computes rul-sqlite breakdowns", async () => {
    const dir = makeTempDir();
    const now = Date.now();
    const snapshotPath = join(dir, "snapshot.json");
    writeFileSync(
      snapshotPath,
      JSON.stringify({
        companies: [
          {
            id: "comp_off_1",
            domain: "globalasync.example",
            name: "GlobalAsync",
            websiteUrl: "https://globalasync.example",
            usRegion: "remote",
          },
        ],
        jobs: [
          {
            id: "job_off_1",
            companyId: "comp_off_1",
            title: "Senior Rust Systems Engineer",
            location: "Worldwide — Async First",
            isRemote: true,
            remoteScope: "worldwide",
            employmentType: "full-time",
            techCategory: "backend_systems",
            seniorityLevel: "senior",
            skills: ["Rust", "SQLite"],
            salaryMin: 180_000,
            salaryMax: 220_000,
            salaryCurrency: "USD",
            applyTarget: "https://globalasync.example/jobs/rust",
            firstSeenAt: now,
            lastSeenAt: now,
          },
          {
            id: "job_off_2",
            companyId: "comp_off_1",
            title: "Contract DevOps Engineer",
            location: "Remote - US Only",
            isRemote: true,
            remoteScope: "us_only",
            employmentType: "contract",
            techCategory: "devops_cloud",
            seniorityLevel: "mid",
            skills: ["Kubernetes", "Terraform"],
            applyTarget: "https://globalasync.example/jobs/devops",
            firstSeenAt: now,
            lastSeenAt: now,
          },
        ],
      })
    );

    const pagedItemsPath = join(dir, "paged.json");
    writeFileSync(
      pagedItemsPath,
      JSON.stringify({
        items: [
          {
            id: "job_paged_1",
            companyId: "comp_paged_1",
            companyName: "PagedCorp",
            title: "Remote EU Frontend Engineer",
            location: "Remote - Europe",
            isRemote: true,
            remoteScope: "emea_eu",
            employmentType: "part-time",
            applyTarget: "https://pagedcorp.example/jobs/fe",
          },
        ],
      })
    );

    const runtime = await createOfflineMcpRuntime({
      snapshotPath,
      includeBuiltInDirectory: false,
      includeCuratedSeeds: false,
      includePublishedData: false,
    });
    expect(runtime.dataset.stats.snapshotJobsLoaded).toBe(2);

    const searchRes = JSON.parse(
      (await runtime.handleLine(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "search_jobs", arguments: { remote_scope: "worldwide" } },
        })
      ))!
    ) as { result: { structuredContent: { total_matches: number } } };
    expect(searchRes.result.structuredContent.total_matches).toBe(1);

    const analyticsRes = JSON.parse(
      (await runtime.handleLine(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "query_market_analytics", arguments: {} },
        })
      ))!
    ) as {
      result: {
        structuredContent: {
          telemetry: { engine: string; version: string };
          byRemoteScope: Array<{ key: string; count: number }>;
          byEmploymentType: Array<{ key: string; count: number }>;
        };
      };
    };
    const sc = analyticsRes.result.structuredContent;
    expect(sc.telemetry.engine).toBe("rul-sqlite-wasm");
    expect(sc.telemetry.version).toBe("0.3.0");
    expect(sc.byRemoteScope.find((b) => b.key === "worldwide")?.count).toBe(1);
    expect(sc.byRemoteScope.find((b) => b.key === "us_only")?.count).toBe(1);
    expect(sc.byEmploymentType.find((b) => b.key === "full-time")?.count).toBe(1);
    expect(sc.byEmploymentType.find((b) => b.key === "contract")?.count).toBe(1);

    const pagedDataset = await loadOfflineDataset({
      snapshotPath: pagedItemsPath,
      includeBuiltInDirectory: false,
      includeCuratedSeeds: false,
      includePublishedData: false,
    });
    expect(pagedDataset.stats.snapshotJobsLoaded).toBe(1);
    expect(pagedDataset.stats.jobsLoaded).toBe(1);
  });

  it("loads local SQLite database read-only via node:sqlite and runs rul-sqlite analytics", async () => {
    const dir = makeTempDir();
    const sqlitePath = join(dir, "local.sqlite");
    const sqlDb = new DatabaseSync(sqlitePath);
    sqlDb.exec(`
      CREATE TABLE companies (id TEXT PRIMARY KEY, domain TEXT, name TEXT, website_url TEXT, tech_stack TEXT, us_region TEXT, created_at INTEGER, updated_at INTEGER);
      CREATE TABLE jobs (id TEXT PRIMARY KEY, company_id TEXT, career_page_id TEXT, title TEXT, employment_type TEXT, location TEXT, is_remote INTEGER, remote_scope TEXT, is_tech_role INTEGER, seniority_level TEXT, tech_category TEXT, skills TEXT, apply_type TEXT, apply_target TEXT, status TEXT, content_hash TEXT, first_seen_at INTEGER, last_seen_at INTEGER);
    `);
    const now = Date.now();
    sqlDb
      .prepare("INSERT INTO companies VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run("comp_sql_1", "sqlremote.example", "SQLRemote", "https://sqlremote.example", '["Rust"]', "remote", now, now);
    sqlDb
      .prepare("INSERT INTO jobs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(
        "job_sql_1",
        "comp_sql_1",
        "page_sql_1",
        "Distributed SQLite Engineer",
        "full-time",
        "Remote Worldwide",
        1,
        "worldwide",
        1,
        "senior",
        "backend_systems",
        '["Rust","SQLite"]',
        "url",
        "https://sqlremote.example/jobs/1",
        "open",
        "hash_sql_1",
        now,
        now
      );
    sqlDb.close();

    const runtime = await createOfflineMcpRuntime({
      sqlitePath,
      includeBuiltInDirectory: false,
      includeCuratedSeeds: false,
      includePublishedData: false,
    });
    expect(runtime.dataset.stats.sqliteJobsLoaded).toBe(1);
    const out = JSON.parse(
      (await runtime.handleLine(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "query_market_analytics", arguments: {} },
        })
      ))!
    ) as { result: { structuredContent: { telemetry: { engine: string; rowCount: number } } } };
    expect(out.result.structuredContent.telemetry.engine).toBe("rul-sqlite-wasm");
    expect(out.result.structuredContent.telemetry.rowCount).toBe(1);
  });

  it("speaks newline-delimited JSON-RPC over real stdio subprocess and supports --info", async () => {
    const dir = makeTempDir();
    const snapshotPath = join(dir, "stdio.json");
    writeFileSync(
      snapshotPath,
      JSON.stringify([
        {
          id: "job_stdio_1",
          companyId: "comp_stdio_1",
          companyName: "StdioCo",
          title: "Offline Edge Engineer",
          location: "Worldwide",
          isRemote: true,
          remoteScope: "worldwide",
          employmentType: "full-time",
          applyTarget: "https://stdioco.example/jobs/1",
        },
      ])
    );

    const infoRes = await runSubprocess(["--info", "--snapshot", snapshotPath], []);
    expect(infoRes.code).toBe(0);
    const info = JSON.parse(infoRes.stdout) as { rulSqliteReady: boolean; snapshotJobsLoaded: number; engine: string };
    expect(info.rulSqliteReady).toBe(true);
    expect(info.snapshotJobsLoaded).toBe(1);
    expect(info.engine).toBe(RUL_SQLITE_ENGINE_HEADER);

    const stdioRes = await runSubprocess(
      ["--snapshot", snapshotPath, "--no-directory", "--no-seeds"],
      [
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2026-07-28" } }),
        JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
        JSON.stringify({ jsonrpc: "2.0", id: 2, method: "server/discover" }),
        JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "batch_execute",
            arguments: {
              read_only: true,
              calls: [
                { name: "search_jobs", arguments: { remote_scope: "worldwide" } },
                { name: "query_market_analytics", arguments: {} },
              ],
            },
          },
        }),
      ]
    );
    expect(stdioRes.code).toBe(0);
    const lines = stdioRes.stdout.trim().split("\n").filter(Boolean);
    // Notification must not emit a response -> exactly 3 responses for ids 1, 2, 3.
    expect(lines).toHaveLength(3);
    const replies = lines.map((line) => JSON.parse(line) as { id: number; result?: Record<string, unknown>; error?: unknown });
    expect(replies.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(replies.every((r) => r.error === undefined)).toBe(true);
    const batch = (replies[2]?.result?.["structuredContent"] as {
      succeeded: number;
      results: Array<{ name: string; result?: { telemetry?: { engine: string; version: string } } }>;
    });
    expect(batch.succeeded).toBe(2);
    const analytics = batch.results.find((r) => r.name === "query_market_analytics");
    expect(analytics?.result?.telemetry?.engine).toBe("rul-sqlite-wasm");
    expect(analytics?.result?.telemetry?.version).toBe("0.3.0");
  }, 15_000);
});
