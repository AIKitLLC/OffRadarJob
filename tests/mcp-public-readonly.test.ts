import { describe, it, expect, beforeEach } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import {
  CompanyRepository,
  JobRepository,
} from "../src/db/repositories.js";
import {
  PUBLIC_READ_ONLY_MCP_TOOLS,
} from "../src/mcp/mcp-server.js";
import { RUL_SQLITE_ENGINE_HEADER } from "../src/analytics/rul-sqlite-runtime.js";
import worker from "../src/index.js";
import { tgEnv } from "./helpers/telegram.js";

const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

const PRIVATE_OR_WRITE_TOOLS = [
  { name: "list_user_cvs", arguments: {} },
  { name: "save_cv_version", arguments: { title: "CV", content: "Body" } },
  { name: "tailor_cv_for_job", arguments: { job_id: "job_pub_1" } },
  { name: "submit_llm_feedback", arguments: { feedback_type: "general_suggestion", comment: "hi" } },
  { name: "get_daily_digest", arguments: {} },
  { name: "manage_job_subscription", arguments: { action: "get" } },
  { name: "optimize_cv_with_decision_api", arguments: { target_group: "ai_first_innovators" } },
  { name: "rank_jobs_for_profile", arguments: { profile: { skills: ["TypeScript"] } } },
  { name: "save_candidate_profile", arguments: { label: "anon" } },
  { name: "save_job_filter", arguments: { profileId: "prof_1" } },
  { name: "list_new_match_alerts", arguments: {} },
] as const;

describe("Public Read-Only Edge MCP (no login required)", () => {
  let db: InMemoryD1Database;

  beforeEach(async () => {
    db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const jobRepo = new JobRepository(db);
    const now = Date.now();

    await companyRepo.upsert({
      id: "comp_pub_1",
      domain: "openremote.example",
      name: "OpenRemote Labs",
      websiteUrl: "https://openremote.example",
      techStack: ["TypeScript", "Rust", "SQLite"],
      socialLinks: {},
      discoverySource: "seed",
      isMidwest: true,
      usRegion: "midwest",
      createdAt: now,
      updatedAt: now,
    });

    await jobRepo.upsert({
      id: "job_pub_1",
      companyId: "comp_pub_1",
      careerPageId: "page_pub_1",
      title: "Staff Distributed Systems Engineer",
      descriptionSummary: "Build global remote analytics pipelines with Rust and TypeScript.",
      skills: ["Rust", "TypeScript", "SQLite"],
      seniorityLevel: "lead",
      techCategory: "backend_systems",
      isTechRole: true,
      employmentType: "full-time",
      location: "Worldwide",
      isRemote: true,
      remoteScope: "worldwide",
      applyType: "url",
      applyTarget: "https://openremote.example/jobs/distributed",
      salaryMin: 185_000,
      salaryMax: 225_000,
      salaryCurrency: "USD",
      firstSeenAt: now,
      lastSeenAt: now,
      status: "open",
      contentHash: "hash_pub_1",
    });
  });

  const postAnon = (body: unknown, path = "/mcp", headers: Record<string, string> = {}) =>
    worker.fetch(
      new Request(`https://jobs.ai-kit.net${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
      tgEnv({ DB: db }),
      mockCtx
    );

  it("advertises publicReadOnlyAccess and all 6 public tools on server-card.json", async () => {
    const res = await worker.fetch(
      new Request("https://jobs.ai-kit.net/.well-known/mcp/server-card.json"),
      tgEnv({ DB: db }),
      mockCtx
    );
    expect(res.status).toBe(200);
    const card = (await res.json()) as {
      authentication: {
        type: string;
        required: boolean;
        publicReadOnlyAccess: boolean;
        publicReadOnlyTools: string[];
      };
    };
    expect(card.authentication.type).toBe("bearer");
    expect(card.authentication.required).toBe(false);
    expect(card.authentication.publicReadOnlyAccess).toBe(true);
    expect(card.authentication.publicReadOnlyTools).toEqual([...PUBLIC_READ_ONLY_MCP_TOOLS]);
  });

  it("allows anonymous discovery, handshake, lists, and prompts", async () => {
    for (const payload of [
      { jsonrpc: "2.0", id: 1, method: "server/discover" },
      { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2026-07-28" } },
      { jsonrpc: "2.0", id: 3, method: "tools/list" },
      { jsonrpc: "2.0", id: 4, method: "prompts/list" },
      { jsonrpc: "2.0", id: 5, method: "prompts/get", params: { name: "daily_job_briefing", arguments: {} } },
    ]) {
      const res = await postAnon(payload);
      expect(res.status).toBe(200);
      expect(res.headers.get("X-MCP-Auth-Mode")).toBe("anonymous");
      expect(res.headers.get("X-Analytics-Engine")).toBe(RUL_SQLITE_ENGINE_HEADER);
      const data = (await res.json()) as { result?: Record<string, unknown>; error?: unknown };
      expect(data.error).toBeUndefined();
      expect(data.result).toBeDefined();
      if (payload.method === "server/discover") {
        expect(data.result?.["publicReadOnlyTools"]).toEqual([...PUBLIC_READ_ONLY_MCP_TOOLS]);
      }
    }
  });

  it("allows anonymous calls to all 6 PUBLIC_READ_ONLY_MCP_TOOLS including rul-sqlite analytics", async () => {
    const calls = [
      { name: "search_jobs", arguments: { remote_scope: "worldwide", limit: 5 } },
      { name: "get_job_details", arguments: { job_id: "job_pub_1" } },
      { name: "list_companies", arguments: { limit: 5 } },
      { name: "list_target_groups", arguments: {} },
      { name: "get_realtime_jd_ranking_report", arguments: { limit: 5 } },
      { name: "query_market_analytics", arguments: { remote_scope: "worldwide" } },
    ];

    for (let i = 0; i < calls.length; i++) {
      const res = await postAnon({
        jsonrpc: "2.0",
        id: i + 1,
        method: "tools/call",
        params: calls[i],
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("X-MCP-Auth-Mode")).toBe("anonymous");
      const data = (await res.json()) as {
        result?: { content?: Array<{ text: string }>; structuredContent?: Record<string, unknown> };
        error?: unknown;
      };
      expect(data.error).toBeUndefined();
      if (calls[i]?.name === "query_market_analytics") {
        const telemetry = data.result?.structuredContent?.["telemetry"] as { engine?: string; version?: string } | undefined;
        expect(telemetry?.engine).toBe("rul-sqlite-wasm");
        expect(telemetry?.version).toBe("0.3.0");
      }
      if (calls[i]?.name === "search_jobs") {
        expect(data.result?.structuredContent?.["total_matches"]).toBe(1);
      }
    }
  });

  it("allows anonymous batch_execute when every sub-call is public read-only", async () => {
    const res = await postAnon({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: {
        name: "batch_execute",
        arguments: {
          read_only: true,
          compact: true,
          calls: [
            { name: "search_jobs", arguments: { remote_scope: "worldwide" } },
            { name: "query_market_analytics", arguments: { remote_scope: "all_remote" } },
          ],
        },
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("X-MCP-Auth-Mode")).toBe("anonymous");
    const data = (await res.json()) as { result: { content: Array<{ text: string }> } };
    const parsed = JSON.parse(data.result.content[0]!.text) as { succeeded: number; failed: number };
    expect(parsed.succeeded).toBe(2);
    expect(parsed.failed).toBe(0);
  });

  it("fails closed with 401/-32001 on anonymous batch_execute mixing public and private tools without executing any sub-call", async () => {
    const res = await postAnon({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: {
        name: "batch_execute",
        arguments: {
          calls: [
            { name: "search_jobs", arguments: { limit: 1 } },
            { name: "save_cv_version", arguments: { title: "Evil", content: "Should not save" } },
          ],
        },
      },
    });
    expect(res.status).toBe(401);
    const data = (await res.json()) as { error?: { code?: number; message?: string } };
    expect(data.error?.code).toBe(-32001);
    expect(data.error?.message).toContain("save_cv_version");
    expect(db.tables.get("cv_versions")?.size ?? 0).toBe(0);
  });

  it("rejects anonymous calls to every private or write tool with 401/-32001", async () => {
    for (let i = 0; i < PRIVATE_OR_WRITE_TOOLS.length; i++) {
      const tool = PRIVATE_OR_WRITE_TOOLS[i]!;
      const res = await postAnon({
        jsonrpc: "2.0",
        id: 100 + i,
        method: "tools/call",
        params: tool,
      });
      expect(res.status).toBe(401);
      const data = (await res.json()) as { error?: { code?: number } };
      expect(data.error?.code).toBe(-32001);
    }
  });

  it("never downgrades an invalid Bearer token to anonymous access", async () => {
    for (const payload of [
      { jsonrpc: "2.0", id: 20, method: "server/discover" },
      { jsonrpc: "2.0", id: 21, method: "tools/call", params: { name: "search_jobs", arguments: {} } },
    ]) {
      const res = await postAnon(payload, "/mcp", { Authorization: "Bearer orp_invalid_token_xyz" });
      expect(res.status).toBe(401);
      const data = (await res.json()) as { error?: { code?: number } };
      expect(data.error?.code).toBe(-32000);
    }
  });

  it("rejects ?token= query parameter by default even on public discovery", async () => {
    const res = await postAnon({ jsonrpc: "2.0", id: 30, method: "server/discover" }, "/mcp?token=orp_leaked");
    expect(res.status).toBe(401);
    const data = (await res.json()) as { error?: { code?: number } };
    expect(data.error?.code).toBe(-32000);
  });
});
