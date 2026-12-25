import { describe, it, expect } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository, UserRepository } from "../src/db/repositories.js";
import {
  DEFAULT_STUDIO_KB_ID,
  DEFAULT_STUDIO_MCP_PROTOCOL_VERSION,
  callStudioMcp,
  getStudioMcpStatus,
  parseMcpHttpPayload,
  pushCheckpointToStudioMcp,
  scrubCheckpointText,
} from "../src/integrations/aikit-studio-mcp-client.js";
import { McpServerHandler } from "../src/mcp/mcp-server.js";
import worker from "../src/index.js";
import { tgEnv } from "./helpers/telegram.js";

const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

const SYNTHETIC_STUDIO_TOKEN = "studio-test-token-" + "x".repeat(24);
const SYNTHETIC_ADMIN_TOKEN = "adm-studio-test-" + "x".repeat(24);
const SYNTHETIC_USER_TOKEN = "orp_studio_user_" + "y".repeat(24);

describe("AI Kit Studio MCP client (SSRF, fail-closed, JSON/SSE parsing)", () => {
  it("reports missing config when unconfigured and never leaks tokens", () => {
    const empty = getStudioMcpStatus({});
    expect(empty.configured).toBe(false);
    expect(empty.defaultKnowledgeBaseId).toBe(DEFAULT_STUDIO_KB_ID);
    expect(empty.missingConfig).toContain("AIKIT_STUDIO_MCP_URL");
    expect(empty.missingConfig).toContain("AIKIT_STUDIO_MCP_TOKEN");
    expect(empty.missingConfig).toContain("AIKIT_STUDIO_MCP_ENABLED=true");

    const ready = getStudioMcpStatus({
      serverUrl: "https://studio.ai-kit.net/mcp",
      apiToken: SYNTHETIC_STUDIO_TOKEN,
      enabled: true,
    });
    expect(ready.configured).toBe(true);
    expect(ready.serverOrigin).toBe("https://studio.ai-kit.net");
    expect(ready.protocolVersion).toBe(DEFAULT_STUDIO_MCP_PROTOCOL_VERSION);
    expect(ready.missingConfig).toHaveLength(0);
    expect(JSON.stringify(ready)).not.toContain(SYNTHETIC_STUDIO_TOKEN);
  });

  it("rejects insecure or private/SSRF Studio MCP URLs", () => {
    const blockedUrls = [
      "http://studio.ai-kit.net/mcp",
      "https://localhost/mcp",
      "https://127.0.0.1/mcp",
      "https://169.254.169.254/latest/meta-data",
      "https://user:pass@studio.ai-kit.net/mcp",
      "https://internal.local/mcp",
      "https://10.0.0.1.nip.io/mcp",
    ];
    for (const url of blockedUrls) {
      const status = getStudioMcpStatus({
        serverUrl: url,
        apiToken: SYNTHETIC_STUDIO_TOKEN,
        enabled: true,
      });
      expect(status.configured, `expected blocked URL: ${url}`).toBe(false);
      expect(status.hasServerUrl, `expected hasServerUrl=false for ${url}`).toBe(false);
      expect(status.serverUrlError).toBeTruthy();
    }
  });

  it("enforces dryRun default and confirmWrite gate for mutating calls", async () => {
    let calls = 0;
    const cfg = {
      serverUrl: "https://studio.ai-kit.net/mcp",
      apiToken: SYNTHETIC_STUDIO_TOKEN,
      enabled: true,
    };

    const dry = await callStudioMcp({
      config: cfg,
      method: "tools/call",
      toolName: "studio_execute",
      toolArguments: { tool: "post_mcp_servers", arguments: {} },
      fetchImpl: async () => {
        calls += 1;
        return new Response("{}", { status: 200 });
      },
    });
    expect(dry.ok).toBe(true);
    expect(dry.status).toBe("DRY_RUN_READY");
    expect(dry.dryRun).toBe(true);
    expect(calls).toBe(0);
    expect(JSON.stringify(dry)).not.toContain(SYNTHETIC_STUDIO_TOKEN);

    const noConfirm = await callStudioMcp({
      config: cfg,
      method: "tools/call",
      toolName: "studio_execute",
      toolArguments: { tool: "post_mcp_servers", arguments: {} },
      dryRun: false,
      confirmWrite: false,
      fetchImpl: async () => {
        calls += 1;
        return new Response("{}", { status: 200 });
      },
    });
    expect(noConfirm.ok).toBe(false);
    expect(noConfirm.status).toBe("CONFIRMATION_REQUIRED");
    expect(calls).toBe(0);

    const unconfigured = await callStudioMcp({
      config: {},
      method: "tools/call",
      toolName: "studio_search",
      toolArguments: { query: "projects" },
      dryRun: false,
    });
    expect(unconfigured.ok).toBe(false);
    expect(unconfigured.status).toBe("NOT_CONFIGURED");
  });

  it("sends MCP 2026-07-28 headers and parses both JSON and SSE responses", async () => {
    const cfg = {
      serverUrl: "https://studio.ai-kit.net/mcp",
      apiToken: SYNTHETIC_STUDIO_TOKEN,
      enabled: true,
    };

    const jsonRes = await callStudioMcp({
      config: cfg,
      method: "tools/call",
      toolName: "studio_search",
      toolArguments: { query: "mcp_servers" },
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe("https://studio.ai-kit.net/mcp");
        expect(init?.redirect).toBe("manual");
        const headers = init?.headers as Record<string, string>;
        expect(headers["MCP-Protocol-Version"]).toBe("2026-07-28");
        expect(headers["Authorization"]).toBe(`Bearer ${SYNTHETIC_STUDIO_TOKEN}`);
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { content: [{ type: "text", text: "{\"matchedCount\":3}" }] },
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "MCP-Protocol-Version": "2026-07-28",
            },
          }
        );
      },
    });
    expect(jsonRes.ok).toBe(true);
    expect(jsonRes.status).toBe("OK");
    expect(JSON.stringify(jsonRes)).not.toContain(SYNTHETIC_STUDIO_TOKEN);

    const sseRes = await callStudioMcp({
      config: cfg,
      method: "tools/call",
      toolName: "studio_execute",
      toolArguments: { tool: "get_mcp_servers" },
      dryRun: false,
      confirmWrite: true,
      fetchImpl: async () =>
        new Response(
          [
            "event: message",
            'data: {"jsonrpc":"2.0","id":1,"result":{"ok":true,"servers":6}}',
            "",
          ].join("\n"),
          {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          }
        ),
    });
    expect(sseRes.ok).toBe(true);
    expect(sseRes.status).toBe("OK");
    expect((sseRes.result as { servers: number }).servers).toBe(6);

    const redirectRes = await callStudioMcp({
      config: cfg,
      method: "tools/list",
      fetchImpl: async () =>
        new Response("", {
          status: 302,
          headers: { Location: "http://127.0.0.1/secret" },
        }),
    });
    expect(redirectRes.ok).toBe(false);
    expect(redirectRes.status).toBe("UPSTREAM_ERROR");
    expect(redirectRes.httpStatus).toBe(302);
  });

  it("parses SSE multi-frame payloads cleanly", () => {
    const parsed = parseMcpHttpPayload(
      "text/event-stream",
      'data: [DONE]\n\nevent: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"hi":1}}\n\n'
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.id).toBe(2);
    }
  });

  it("scrubs emails and tokens from Studio KB checkpoints", async () => {
    const raw =
      "Contact owner@example.com with Bearer secretvalue123456 and orp_testvalue12345678 and ghp_testvalue1234567890";
    const scrubbed = scrubCheckpointText(raw);
    expect(scrubbed).not.toContain("owner@example.com");
    expect(scrubbed).not.toContain("secretvalue123456");
    expect(scrubbed).not.toContain("orp_testvalue12345678");
    expect(scrubbed).not.toContain("ghp_testvalue1234567890");
    expect(scrubbed).toContain("[redacted-email]");
    expect(scrubbed).toContain("[redacted-orp-token]");

    const dryCheckpoint = await pushCheckpointToStudioMcp({
      config: {},
      name: "OffRadarJob Cycle Checkpoint",
      content: raw,
    });
    expect(dryCheckpoint.ok).toBe(true);
    expect(dryCheckpoint.status).toBe("DRY_RUN_READY");
    const serialized = JSON.stringify(dryCheckpoint.payloadPreview);
    expect(serialized).not.toContain("owner@example.com");
    expect(serialized).not.toContain("orp_testvalue12345678");
    expect(serialized).toContain("post_knowledge_bases_datasets_upload");
  });
});

describe("Worker admin routes & MCP 2026-07-28 auth boundaries for Studio bridge", () => {
  it("protects /api/admin/studio-mcp/* and keeps studio_mcp_* tools fail-closed for anonymous callers", async () => {
    const db = new InMemoryD1Database();
    const userRepo = new UserRepository(db);
    await userRepo.upsert({
      id: "u_studio_1",
      telegramId: "999001",
      firstName: "Studio Tester",
      username: "studio_tester",
      apiToken: SYNTHETIC_USER_TOKEN,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    const env = tgEnv({
      DB: db,
      ADMIN_TOKEN: SYNTHETIC_ADMIN_TOKEN,
      AIKIT_STUDIO_MCP_URL: "https://studio.ai-kit.net/mcp",
      AIKIT_STUDIO_MCP_TOKEN: SYNTHETIC_STUDIO_TOKEN,
      AIKIT_STUDIO_MCP_ENABLED: "true",
    });

    // Unauthenticated admin status -> 401
    const unauthStatus = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/studio-mcp/status"),
      env,
      mockCtx
    );
    expect(unauthStatus.status).toBe(401);

    // Authenticated admin status -> 200 without leaking token
    const authStatus = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/studio-mcp/status", {
        headers: { Authorization: `Bearer ${SYNTHETIC_ADMIN_TOKEN}` },
      }),
      env,
      mockCtx
    );
    expect(authStatus.status).toBe(200);
    const statusJson = (await authStatus.json()) as Record<string, unknown>;
    expect(statusJson.configured).toBe(true);
    expect(JSON.stringify(statusJson)).not.toContain(SYNTHETIC_STUDIO_TOKEN);

    // Unauthenticated call -> 401
    const unauthCall = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/studio-mcp/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolName: "studio_execute" }),
      }),
      env,
      mockCtx
    );
    expect(unauthCall.status).toBe(401);

    // Authenticated call defaults to dryRun=true -> 200 DRY_RUN_READY
    const dryCall = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/studio-mcp/call", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SYNTHETIC_ADMIN_TOKEN}`,
        },
        body: JSON.stringify({
          toolName: "studio_execute",
          arguments: { tool: "get_mcp_servers" },
        }),
      }),
      env,
      mockCtx
    );
    expect(dryCall.status).toBe(200);
    expect(((await dryCall.json()) as { status: string }).status).toBe("DRY_RUN_READY");

    // Authenticated call dryRun=false without confirmWrite=true -> 412
    const confirmFail = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/studio-mcp/call", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SYNTHETIC_ADMIN_TOKEN}`,
        },
        body: JSON.stringify({
          toolName: "studio_execute",
          dryRun: false,
        }),
      }),
      env,
      mockCtx
    );
    expect(confirmFail.status).toBe(412);

    // Authenticated checkpoint -> 200 DRY_RUN_READY with scrubbed email
    const ckpt = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/studio-mcp/checkpoint", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SYNTHETIC_ADMIN_TOKEN}`,
        },
        body: JSON.stringify({
          name: "Cycle #2",
          content: "Ping dev@example.com for details",
        }),
      }),
      env,
      mockCtx
    );
    expect(ckpt.status).toBe(200);
    const ckptText = await ckpt.text();
    expect(ckptText).toContain("DRY_RUN_READY");
    expect(ckptText).not.toContain("dev@example.com");

    // MCP anonymous callers MUST fail closed (401) on studio_mcp_status and studio_mcp_call
    const anonStatus = await worker.fetch(
      new Request("https://jobs.ai-kit.net/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "MCP-Protocol-Version": "2026-07-28",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "studio_mcp_status", arguments: {} },
        }),
      }),
      env,
      mockCtx
    );
    expect(anonStatus.status).toBe(401);

    const anonCall = await worker.fetch(
      new Request("https://jobs.ai-kit.net/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "MCP-Protocol-Version": "2026-07-28",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "studio_mcp_call", arguments: { toolName: "studio_execute" } },
        }),
      }),
      env,
      mockCtx
    );
    expect(anonCall.status).toBe(401);

    // Authenticated MCP handler succeeds for studio_mcp_status and studio_mcp_call dry-run
    const handler = new McpServerHandler(
      new JobRepository(db),
      new CompanyRepository(db),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        studioMcp: {
          serverUrl: "https://studio.ai-kit.net/mcp",
          apiToken: SYNTHETIC_STUDIO_TOKEN,
          enabled: true,
        },
      }
    );
    const user = await userRepo.findById("u_studio_1");
    const mcpStatusRes = await handler.handleJsonRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "studio_mcp_status", arguments: {} },
      },
      user!
    );
    const mcpStatusBody = JSON.parse(mcpStatusRes.result.content[0].text);
    expect(mcpStatusBody.configured).toBe(true);
    expect(JSON.stringify(mcpStatusBody)).not.toContain(SYNTHETIC_STUDIO_TOKEN);

    const mcpCallRes = await handler.handleJsonRpc(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "studio_mcp_call",
          arguments: { toolName: "studio_execute", arguments: { tool: "get_projects" } },
        },
      },
      user!
    );
    const mcpCallBody = JSON.parse(mcpCallRes.result.content[0].text);
    expect(mcpCallBody.status).toBe("DRY_RUN_READY");

    // /agents.html renders Studio bridge card
    const agentsRes = await worker.fetch(
      new Request("https://jobs.ai-kit.net/agents.html"),
      env,
      mockCtx
    );
    expect(agentsRes.status).toBe(200);
    const agentsHtml = await agentsRes.text();
    expect(agentsHtml).toContain("AI Kit Studio MCP Direct Bridge");
  });
});
