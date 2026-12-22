import { describe, it, expect, beforeEach } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import {
  UserRepository,
  JobRepository,
  CompanyRepository,
  CvRepository,
  LlmFeedbackRepository,
} from "../src/db/repositories.js";
import {
  DEFAULT_MCP_PROTOCOL_VERSION,
  MAX_BATCH_CALLS,
  SUPPORTED_MCP_VERSIONS,
} from "../src/mcp/mcp-server.js";
import { formatMcpToolOutput } from "../src/mcp/payload-projection.js";
import worker from "../src/index.js";
import { tgEnv, signTelegramLogin } from "./helpers/telegram.js";

const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

describe("MCP 2026-07-28 Stateless Dual-Era & Ecosystem Optimization", () => {
  let db: InMemoryD1Database;
  let token: string;
  let userId: string;

  beforeEach(async () => {
    db = new InMemoryD1Database();
    const authRes = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/auth/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(signTelegramLogin({ username: "mcp2026", first_name: "Ada", id: 9001 })),
      }),
      tgEnv({ DB: db }),
      mockCtx
    );
    const authData = (await authRes.json()) as { user: { id: string; apiToken: string } };
    token = authData.user.apiToken;
    userId = authData.user.id;

    const companyRepo = new CompanyRepository(db);
    const jobRepo = new JobRepository(db);
    await companyRepo.upsert({
      id: "comp_mcp_1",
      domain: "mcpstudio.dev",
      name: "MCP Studio",
      websiteUrl: "https://mcpstudio.dev",
      techStack: ["TypeScript", "Rust", "Cloudflare Workers"],
      socialLinks: {},
      discoverySource: "seed",
      isMidwest: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await jobRepo.upsert({
      id: "job_mcp_1",
      companyId: "comp_mcp_1",
      careerPageId: "page_mcp_1",
      title: "Senior Edge Systems Engineer",
      descriptionSummary: "Build MCP gateways and rul-sqlite analytics.",
      skills: ["TypeScript", "Rust", "MCP"],
      seniorityLevel: "senior",
      techCategory: "backend_systems",
      isTechRole: true,
      employmentType: "full-time",
      location: "Chicago, IL",
      isRemote: true,
      remoteScope: "us-only",
      applyType: "url",
      applyTarget: "https://mcpstudio.dev/jobs/edge",
      salaryMin: 170_000,
      salaryMax: 210_000,
      salaryCurrency: "USD",
      firstSeenAt: Date.now(),
      lastSeenAt: Date.now(),
      status: "open",
      contentHash: "hash_mcp_1",
    });
  });

  const postMcp = (body: unknown, headers: Record<string, string> = {}) =>
    worker.fetch(
      new Request("https://jobs.ai-kit.net/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...headers,
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      tgEnv({ DB: db }),
      mockCtx
    );

  it("publishes public stateless server card at /.well-known/mcp/server-card.json", async () => {
    const res = await worker.fetch(
      new Request("https://jobs.ai-kit.net/.well-known/mcp/server-card.json"),
      tgEnv({ DB: db }),
      mockCtx
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("MCP-Protocol-Version")).toBe(DEFAULT_MCP_PROTOCOL_VERSION);
    const card = (await res.json()) as {
      protocolVersion: string;
      supportedVersions: string[];
      stateless: boolean;
      sessionManagement: string;
      transport: { endpoint: string };
    };
    expect(card.protocolVersion).toBe("2026-07-28");
    expect(card.supportedVersions[0]).toBe("2026-07-28");
    expect(card.stateless).toBe(true);
    expect(card.sessionManagement).toBe("none");
    expect(card.transport.endpoint).toBe("https://jobs.ai-kit.net/mcp");
  });

  it("supports stateless server/discover without initialize and attaches tool annotations", async () => {
    const res = await postMcp({ jsonrpc: "2.0", id: 1, method: "server/discover" });
    expect(res.status).toBe(200);
    expect(res.headers.get("MCP-Protocol-Version")).toBe("2026-07-28");
    const data = (await res.json()) as {
      result: {
        stateless: boolean;
        sessionManagement: string;
        ttlMs: number;
        cacheScope: string;
        resultType: string;
        tools: Array<{ name: string; annotations?: { readOnlyHint: boolean } }>;
      };
    };
    expect(data.result.stateless).toBe(true);
    expect(data.result.sessionManagement).toBe("none");
    expect(data.result.ttlMs).toBeGreaterThan(0);
    expect(data.result.cacheScope).toBe("public");
    expect(data.result.resultType).toBe("complete");
    const analyticsTool = data.result.tools.find((t) => t.name === "query_market_analytics");
    expect(analyticsTool?.annotations?.readOnlyHint).toBe(true);
    const batchTool = data.result.tools.find((t) => t.name === "batch_execute");
    expect(batchTool).toBeDefined();
  });

  it("rejects unknown protocol version with -32022 UnsupportedProtocolVersionError", async () => {
    const res = await postMcp(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {
          _meta: { "io.modelcontextprotocol/protocolVersion": "2099-01-01" },
        },
      }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      error: { code: number; message: string; data: { supportedVersions: string[] } };
    };
    expect(data.error.code).toBe(-32022);
    expect(data.error.message).toContain("UnsupportedProtocolVersionError");
    expect(data.error.data.supportedVersions).toEqual([...SUPPORTED_MCP_VERSIONS]);
  });

  it("returns -32700 Parse error for malformed JSON body instead of 500", async () => {
    const res = await postMcp("{not valid json");
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: { code: number } };
    expect(data.error.code).toBe(-32700);
  });

  it("removes ping in 2026-07-28 era and preserves it in legacy 2024-11-05 / 2025-11-25 eras", async () => {
    const modern = await postMcp(
      { jsonrpc: "2.0", id: 10, method: "ping" },
      { "MCP-Protocol-Version": "2026-07-28" }
    );
    const modernData = (await modern.json()) as { error?: { code: number } };
    expect(modernData.error?.code).toBe(-32601);

    for (const legacyVersion of ["2024-11-05", "2025-11-25"]) {
      const legacy = await postMcp(
        { jsonrpc: "2.0", id: 11, method: "ping" },
        { "MCP-Protocol-Version": legacyVersion }
      );
      expect(legacy.headers.get("MCP-Protocol-Version")).toBe(legacyVersion);
      const legacyData = (await legacy.json()) as { result?: Record<string, unknown> };
      expect(legacyData.result).toEqual({});
    }
  });

  it("runs query_market_analytics via MCP powered by rul-sqlite WASM", async () => {
    const res = await postMcp({
      jsonrpc: "2.0",
      id: 20,
      method: "tools/call",
      params: {
        name: "query_market_analytics",
        arguments: { min_score: 50, salary_min: 100_000, salary_max: 250_000 },
      },
    });
    const data = (await res.json()) as {
      result: {
        content: Array<{ text: string }>;
        structuredContent: {
          summary: { totalJobs: number };
          telemetry: { engine: string; version: string };
        };
      };
    };
    expect(data.result.structuredContent.telemetry.engine).toBe("rul-sqlite-wasm");
    expect(data.result.structuredContent.telemetry.version).toBe("0.3.0");
    expect(data.result.structuredContent.summary.totalJobs).toBe(1);
  });

  it("supports batch_execute with order preservation, error isolation, nested rejection, and read_only fail-closed", async () => {
    const res = await postMcp({
      jsonrpc: "2.0",
      id: 30,
      method: "tools/call",
      params: {
        name: "batch_execute",
        arguments: {
          read_only: true,
          calls: [
            { name: "list_target_groups" },
            { name: "nonexistent_tool" },
            { name: "batch_execute", arguments: { calls: [{ name: "list_target_groups" }] } },
            { name: "save_cv_version", arguments: { title: "Blocked", content: "Should not persist" } },
            { name: "submit_llm_feedback", arguments: { feedback_type: "general_suggestion", comment: "Blocked" } },
            { name: "search_jobs", arguments: { query: "Rust" } },
          ],
        },
      },
    });
    const data = (await res.json()) as {
      result: {
        structuredContent: {
          count: number;
          succeeded: number;
          failed: number;
          results: Array<{ index: number; name: string; ok: boolean; error?: string }>;
        };
      };
    };
    const sc = data.result.structuredContent;
    expect(sc.count).toBe(6);
    expect(sc.succeeded).toBe(2);
    expect(sc.failed).toBe(4);
    expect(sc.results.map((r) => r.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(sc.results[0]?.ok).toBe(true);
    expect(sc.results[1]?.ok).toBe(false);
    expect(sc.results[2]?.error).toContain("Nested batch_execute");
    expect(sc.results[3]?.error).toContain("Forbidden in read_only batch");
    expect(sc.results[4]?.error).toContain("Forbidden in read_only batch");
    expect(sc.results[5]?.ok).toBe(true);

    // Zero side effects persisted
    expect(await new CvRepository(db).listByUser(userId)).toHaveLength(0);
    expect(await new LlmFeedbackRepository(db).listByUser(userId)).toHaveLength(0);

    // Exceeding MAX_BATCH_CALLS fails
    const tooMany = await postMcp({
      jsonrpc: "2.0",
      id: 31,
      method: "tools/call",
      params: {
        name: "batch_execute",
        arguments: {
          calls: Array.from({ length: MAX_BATCH_CALLS + 1 }, () => ({ name: "list_target_groups" })),
        },
      },
    });
    const tooManyData = (await tooMany.json()) as { error?: { code: number } };
    expect(tooManyData.error?.code).toBe(-32603);
  });

  it("redacts secrets before projection, blocks forbidden field segments (-32602), and reduces wire bytes with compact mode", async () => {
    // Unit verification of redaction strictly before projection
    const formatted = formatMcpToolOutput(
      {
        id: "u1",
        apiToken: "orp_super_secret",
        nested: { webhook_secret: "wh_secret", label: "public" },
      },
      { fields: ["id", "nested.label"], compact: true }
    );
    expect(formatted.text).toBe('{"id":"u1","nested":{"label":"public"}}');
    expect(formatted.structuredContent).toBeUndefined();
    expect(formatted.wireBytes).toBeLessThan(formatted.rawBytes);

    // Forbidden secret and prototype segments rejected via MCP tools/call
    for (const badField of ["apiToken", "user.secret", "__proto__.polluted", "constructor.prototype"]) {
      const res = await postMcp({
        jsonrpc: "2.0",
        id: 40,
        method: "tools/call",
        params: {
          name: "search_jobs",
          arguments: { fields: [badField] },
        },
      });
      const data = (await res.json()) as { error?: { code: number } };
      expect(data.error?.code).toBe(-32602);
    }

    // Valid projection + compact reduces wire bytes significantly vs default output
    const fullRes = await postMcp({
      jsonrpc: "2.0",
      id: 41,
      method: "tools/call",
      params: { name: "search_jobs", arguments: { query: "Edge" } },
    });
    const fullData = (await fullRes.json()) as {
      result: { structuredContent?: unknown; _meta: { wireBytes: number } };
    };
    expect(fullData.result.structuredContent).toBeDefined();

    const compactRes = await postMcp({
      jsonrpc: "2.0",
      id: 42,
      method: "tools/call",
      params: {
        name: "search_jobs",
        arguments: { query: "Edge", fields: ["total_matches", "returned"], compact: true },
      },
    });
    const compactData = (await compactRes.json()) as {
      result: { content: Array<{ text: string }>; structuredContent?: unknown; _meta: { wireBytes: number } };
    };
    expect(compactData.result.structuredContent).toBeUndefined();
    expect(compactData.result.content[0]?.text).toBe('{"total_matches":1,"returned":1}');
    expect(compactData.result._meta.wireBytes).toBeLessThan(fullData.result._meta.wireBytes);
  });
});
