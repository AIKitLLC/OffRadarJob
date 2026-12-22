import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import type { ID1Database, ID1PreparedStatement, ID1Response, ID1Result } from "../src/db/types.js";
import { runDatabaseHousekeeping } from "../src/services/db-housekeeping.js";
import { AdminAuthLimiterCore } from "../src/durable/admin-auth-limiter.js";
import { MatchScanLimiterCore } from "../src/durable/match-scan-limiter.js";
import { sqliteSql } from "./helpers/node-sqlite.js";

const require = createRequire(import.meta.url);
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = 1_766_376_000_000;

interface NodeSqliteRunResult {
  changes?: number;
}

interface NodeSqliteStatement {
  all(...params: unknown[]): Record<string, unknown>[];
  run(...params: unknown[]): NodeSqliteRunResult;
}

interface NodeSqliteDb {
  exec(sql: string): void;
  prepare(sql: string): NodeSqliteStatement;
}

function createMigratedSqliteD1(): { d1: ID1Database; raw: NodeSqliteDb } {
  const { DatabaseSync } = require("node:sqlite") as {
    DatabaseSync: new (path: string) => NodeSqliteDb;
  };
  const raw = new DatabaseSync(":memory:");
  const migrationsDir = join(process.cwd(), "migrations");
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    raw.exec(sql);
  }

  const wrap = (query: string, bound: unknown[] = []): ID1PreparedStatement => ({
    bind(...values: unknown[]) {
      return wrap(query, values);
    },
    async first<T = unknown>(colName?: string): Promise<T | null> {
      const rows = raw.prepare(query).all(...bound);
      const row = rows[0];
      if (!row) return null;
      return (colName ? row[colName] : row) as T;
    },
    async all<T = unknown>(): Promise<ID1Result<T>> {
      const rows = raw.prepare(query).all(...bound);
      return { results: rows as T[], success: true };
    },
    async run(): Promise<ID1Response> {
      const info = raw.prepare(query).run(...bound);
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  const d1: ID1Database = {
    prepare: (q: string) => wrap(q),
    async exec(q: string) {
      raw.exec(q);
      return { count: 0, duration: 1 };
    },
  };

  return { d1, raw };
}

describe("Database & Durable Object Housekeeping", () => {
  it("prunes only aged logs, expired sessions, and terminal crawl_tasks on InMemoryD1Database", async () => {
    const db = new InMemoryD1Database();
    const oldTs = NOW - 45 * DAY_MS;
    const recentTs = NOW - 2 * DAY_MS;

    // Seed crawl_logs
    await db.prepare("INSERT INTO crawl_logs (id, agent_name, target_url, status, duration_ms, message, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind("log_old_1", "a", "u", "success", 1, "m", "{}", oldTs).run();
    await db.prepare("INSERT INTO crawl_logs (id, agent_name, target_url, status, duration_ms, message, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind("log_old_2", "a", "u", "success", 1, "m", "{}", oldTs + 1000).run();
    await db.prepare("INSERT INTO crawl_logs (id, agent_name, target_url, status, duration_ms, message, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind("log_new", "a", "u", "success", 1, "m", "{}", recentTs).run();

    // Seed auth_sessions
    db.tables.get("auth_sessions")!.set("tok_old", { token: "tok_old", status: "pending", created_at: NOW - 10 * DAY_MS });
    db.tables.get("auth_sessions")!.set("tok_new", { token: "tok_new", status: "authenticated", created_at: NOW - 1 * DAY_MS });

    // Seed crawl_tasks: terminal (old + new) and non-terminal (VERY old — must NEVER be deleted)
    db.tables.get("crawl_tasks")!.set("t_done_old", { id: "t_done_old", status: "completed", created_at: oldTs, completed_at: oldTs });
    db.tables.get("crawl_tasks")!.set("t_fail_old_null_comp", { id: "t_fail_old_null_comp", status: "failed", created_at: oldTs, completed_at: null });
    db.tables.get("crawl_tasks")!.set("t_done_new", { id: "t_done_new", status: "completed", created_at: recentTs, completed_at: recentTs });
    db.tables.get("crawl_tasks")!.set("t_pending_old", { id: "t_pending_old", status: "pending", created_at: oldTs - 100 * DAY_MS, completed_at: null });
    db.tables.get("crawl_tasks")!.set("t_queued_old", { id: "t_queued_old", status: "queued", created_at: oldTs - 100 * DAY_MS, completed_at: null });
    db.tables.get("crawl_tasks")!.set("t_running_old", { id: "t_running_old", status: "running", created_at: oldTs - 100 * DAY_MS, completed_at: null });

    const res = await runDatabaseHousekeeping(db, { nowMs: NOW, batchLimit: 10 });
    expect(res.deletedLogs).toBe(2);
    expect(res.deletedSessions).toBe(1);
    expect(res.deletedTerminalTasks).toBe(2);

    expect(Array.from(db.tables.get("crawl_logs")!.keys())).toEqual(["log_new"]);
    expect(Array.from(db.tables.get("auth_sessions")!.keys())).toEqual(["tok_new"]);
    expect(Array.from(db.tables.get("crawl_tasks")!.keys()).sort()).toEqual([
      "t_done_new",
      "t_pending_old",
      "t_queued_old",
      "t_running_old",
    ]);
  });

  it("applies all migrations 0001..0025 cleanly and enforces bounded terminal-only pruning on real SQLite", async () => {
    const { d1, raw } = createMigratedSqliteD1();
    const oldTs = NOW - 45 * DAY_MS;
    const recentTs = NOW - 1 * DAY_MS;

    // Clear any rows inserted by seed migrations so exact counts reflect this test's fixtures.
    raw.exec("DELETE FROM crawl_logs; DELETE FROM auth_sessions; DELETE FROM crawl_tasks;");

    raw.prepare("INSERT INTO crawl_logs (id, agent_name, target_url, status, duration_ms, message, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run("l1", "a", "u", "success", 1, "m", "{}", oldTs);
    raw.prepare("INSERT INTO crawl_logs (id, agent_name, target_url, status, duration_ms, message, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run("l2", "a", "u", "success", 1, "m", "{}", oldTs + 1);
    raw.prepare("INSERT INTO crawl_logs (id, agent_name, target_url, status, duration_ms, message, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run("l3", "a", "u", "success", 1, "m", "{}", recentTs);

    raw.prepare("INSERT INTO auth_sessions (token, status, created_at) VALUES (?, ?, ?)").run("s_old", "pending", NOW - 14 * DAY_MS);
    raw.prepare("INSERT INTO auth_sessions (token, status, created_at) VALUES (?, ?, ?)").run("s_new", "authenticated", recentTs);

    raw.prepare("INSERT INTO crawl_tasks (id, target_url, source_type, status, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?)").run("c_done_old", "https://a.test", "manual", "completed", oldTs, oldTs);
    raw.prepare("INSERT INTO crawl_tasks (id, target_url, source_type, status, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?)").run("c_fail_old", "https://b.test", "manual", "failed", oldTs, null);
    raw.prepare("INSERT INTO crawl_tasks (id, target_url, source_type, status, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?)").run("c_pending_ancient", "https://c.test", "manual", "pending", oldTs - 365 * DAY_MS, null);
    raw.prepare("INSERT INTO crawl_tasks (id, target_url, source_type, status, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?)").run("c_running_ancient", "https://d.test", "manual", "running", oldTs - 365 * DAY_MS, null);
    raw.prepare("INSERT INTO crawl_tasks (id, target_url, source_type, status, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?)").run("c_queued_ancient", "https://e.test", "manual", "queued", oldTs - 365 * DAY_MS, null);

    // Bounded batchLimit=1 deletes only 1 oldest log
    const pass1 = await runDatabaseHousekeeping(d1, { nowMs: NOW, batchLimit: 1 });
    expect(pass1.deletedLogs).toBe(1);
    expect(pass1.deletedSessions).toBe(1);
    expect(pass1.deletedTerminalTasks).toBe(1);

    // Second pass finishes remaining aged rows
    const pass2 = await runDatabaseHousekeeping(d1, { nowMs: NOW, batchLimit: 10 });
    expect(pass2.deletedLogs).toBe(1);
    expect(pass2.deletedSessions).toBe(0);
    expect(pass2.deletedTerminalTasks).toBe(1);

    const remainingTasks = raw
      .prepare("SELECT id FROM crawl_tasks ORDER BY id ASC")
      .all()
      .map((r) => String(r["id"]));
    expect(remainingTasks).toEqual(["c_pending_ancient", "c_queued_ancient", "c_running_ancient"]);
  });

  it("prunes expired Durable Object limiter windows while keeping active windows", () => {
    const adminSql = sqliteSql();
    const adminCore = new AdminAuthLimiterCore(adminSql);
    adminCore.recordFailure("ip_expired_1", NOW - 100_000_000);
    adminCore.recordFailure("ip_expired_2", NOW - 100_000_000);
    adminCore.recordFailure("ip_active", NOW);
    expect(adminCore.pruneExpired(NOW, 10)).toBe(2);
    const adminRemaining = adminSql.exec("SELECT k FROM auth_failures").toArray().map((r) => String(r["k"]));
    expect(adminRemaining).toEqual(["ip_active"]);

    const matchSql = sqliteSql();
    const matchCore = new MatchScanLimiterCore(matchSql);
    matchCore.consume("u_expired_1", NOW - 100_000_000);
    matchCore.consume("u_expired_2", NOW - 100_000_000);
    matchCore.consume("u_active", NOW);
    expect(matchCore.pruneExpired(NOW, 10)).toBe(2);
    const matchRemaining = matchSql.exec("SELECT k FROM scan_windows").toArray().map((r) => String(r["k"]));
    expect(matchRemaining).toEqual(["u_active"]);
  });
});
