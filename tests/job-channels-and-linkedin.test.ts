import { describe, it, expect } from "vitest";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { CompanyRepository, JobRepository } from "../src/db/repositories.js";
import {
  JOB_CHANNELS,
  readJobChannel,
  syncJobChannelToDb,
} from "../src/channels/job-channel-connector.js";
import {
  getLinkedInPublisherStatus,
  publishLinkedInPost,
  validateLinkedInPostText,
  type LinkedInKvLike,
} from "../src/marketing/linkedin-publisher.js";
import { THIRD_PARTY_DISCLAIMER } from "../src/marketing/distribution-engine.js";
import worker from "../src/index.js";
import { tgEnv } from "./helpers/telegram.js";

const mockCtx = {
  waitUntil: (p: Promise<unknown>) => p,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

function createInMemoryKv(): LinkedInKvLike {
  const store = new Map<string, string>();
  return {
    async get(key: string, type?: "text" | "json") {
      const val = store.get(key);
      if (val === undefined) return null;
      return type === "json" ? JSON.parse(val) : val;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("Direct read-only job channel connectors", () => {
  it("lists all 7 zero-auth official channels", () => {
    expect(JOB_CHANNELS.map((c) => c.id)).toEqual([
      "greenhouse",
      "lever",
      "ashby",
      "remotive",
      "arbeitnow",
      "jobicy",
      "himalayas",
    ]);
  });

  it("rejects unsafe board slugs (SSRF protection) and handles 404/429 honestly", async () => {
    const badBoard = await readJobChannel({
      channelId: "greenhouse",
      board: "../evil?x=1",
    });
    expect(badBoard.status).toBe("INVALID_BOARD");

    const nf = await readJobChannel({
      channelId: "lever",
      board: "missing-co",
      fetchImpl: async () => new Response("", { status: 404 }),
    });
    expect(nf.status).toBe("NOT_FOUND");
    expect(nf.acceptedCount).toBe(0);

    const rl = await readJobChannel({
      channelId: "remotive",
      fetchImpl: async () => new Response("", { status: 429 }),
    });
    expect(rl.status).toBe("RATE_LIMITED");
    expect(rl.acceptedCount).toBe(0);
  });

  it("parses all 7 channel payloads, strips tracking params/emails, and filters non-jobs", async () => {
    const nowMs = Date.parse("2026-12-24T12:00:00Z");
    const cases: Array<{ id: string; board?: string; body: unknown }> = [
      {
        id: "greenhouse",
        board: "acme",
        body: {
          jobs: [
            {
              id: 101,
              title: "Senior Backend Engineer",
              location: { name: "Remote" },
              content: "<p>Email us at test@acme.example</p>",
              absolute_url: "https://job-boards.greenhouse.io/acme/jobs/101?utm_source=x",
              updated_at: "2026-12-20T00:00:00Z",
              departments: [{ name: "Engineering" }],
            },
            {
              id: 102,
              title: "Engineering?",
              location: { name: "Remote" },
              absolute_url: "https://job-boards.greenhouse.io/acme/jobs/102",
            },
          ],
        },
      },
      {
        id: "lever",
        board: "beta",
        body: [
          {
            id: "lv-1",
            text: "Staff Platform Engineer",
            workplaceType: "remote",
            categories: { location: "Remote", team: "Infra", commitment: "Full-time" },
            descriptionPlain: "Build distributed edge pipelines.",
            hostedUrl: "https://jobs.lever.co/beta/lv-1",
            createdAt: nowMs,
          },
        ],
      },
      {
        id: "ashby",
        board: "gamma",
        body: {
          jobs: [
            {
              id: "as-1",
              title: "AI Systems Engineer",
              isRemote: true,
              location: "Worldwide",
              employmentType: "FullTime",
              descriptionPlain: "Work on inference runtime.",
              jobUrl: "https://jobs.ashbyhq.com/gamma/as-1",
              publishedAt: "2026-12-22T00:00:00Z",
            },
          ],
        },
      },
      {
        id: "remotive",
        body: {
          jobs: [
            {
              id: 99,
              url: "https://remotive.com/remote-jobs/software-dev/dev-99",
              title: "Remote TypeScript Engineer",
              company_name: "RemotiveCo",
              candidate_required_location: "Worldwide",
              job_type: "full_time",
              tags: ["TypeScript", "Cloudflare"],
              description: "<p>Build global apps.</p>",
              publication_date: "2026-12-21T00:00:00Z",
            },
          ],
        },
      },
      {
        id: "arbeitnow",
        body: {
          data: [
            {
              slug: "an-1",
              url: "https://www.arbeitnow.com/jobs/companies/an-co/rust-dev-1",
              title: "Rust Systems Developer",
              company_name: "AnCo",
              location: "Berlin",
              remote: true,
              job_types: ["contract"],
              tags: ["Rust"],
              created_at: Math.floor(nowMs / 1000),
            },
          ],
        },
      },
      {
        id: "jobicy",
        body: {
          jobs: [
            {
              id: 77,
              url: "https://jobicy.com/jobs/77-go-engineer",
              companyName: "JobicyCo",
              jobTitle: "Senior Go Engineer",
              jobGeo: "Anywhere",
              jobType: ["full-time"],
              annualSalaryMin: 140000,
              annualSalaryMax: 180000,
              salaryCurrency: "USD",
              jobExcerpt: "Distributed systems role.",
              pubDate: "2026-12-23T00:00:00Z",
            },
          ],
        },
      },
      {
        id: "himalayas",
        body: {
          jobs: [
            {
              guid: "him-1",
              companyName: "HimalayasCo",
              title: "Frontend React Engineer",
              applicationLink: "https://jobs.ashbyhq.com/himalayas/him-1",
              employmentType: "Full-time",
              minSalary: 120000,
              maxSalary: 160000,
              currency: "USD",
              categories: ["React", "TypeScript"],
              pubDate: "2026-12-23T00:00:00Z",
            },
          ],
        },
      },
    ];

    for (const c of cases) {
      const res = await readJobChannel({
        channelId: c.id,
        board: c.board,
        nowMs,
        fetchImpl: async () => new Response(JSON.stringify(c.body), { status: 200 }),
      });
      expect(res.status).toBe("OK");
      expect(res.acceptedCount).toBe(1);
      expect(res.jobs[0]?.applyTarget).not.toContain("utm_source");
      expect(res.jobs[0]?.summary ?? "").not.toContain("@acme.example");
    }
  });

  it("syncs channel jobs into D1 safely with dryRun default true and idempotent reruns", async () => {
    const db = new InMemoryD1Database();
    const fetchMock: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          jobs: [
            {
              id: 4960533501,
              title: "Staff Rust Engineer",
              location: { name: "Remote" },
              content: "Direct hire opening.",
              absolute_url: "https://job-boards.greenhouse.io/syncme/jobs/4960533501",
              updated_at: "2026-12-23T00:00:00Z",
            },
          ],
        }),
        { status: 200 }
      );

    const dry = await syncJobChannelToDb({
      db,
      channelId: "greenhouse",
      board: "syncme",
      fetchImpl: fetchMock,
    });
    expect(dry.dryRun).toBe(true);
    const jobRepo = new JobRepository(db);
    expect(await jobRepo.list({ limit: 20 })).toHaveLength(0);

    const live = await syncJobChannelToDb({
      db,
      channelId: "greenhouse",
      board: "syncme",
      dryRun: false,
      fetchImpl: fetchMock,
    });
    expect(live.dryRun).toBe(false);
    expect(live.ingested?.jobsUpserted).toBe(1);
    expect(await jobRepo.list({ limit: 20 })).toHaveLength(1);

    const rerun = await syncJobChannelToDb({
      db,
      channelId: "greenhouse",
      board: "syncme",
      dryRun: false,
      fetchImpl: fetchMock,
    });
    expect(rerun.ingested?.jobsAccepted).toBe(1);
    expect(await jobRepo.list({ limit: 20 })).toHaveLength(1);
  });
});

describe("Fail-closed LinkedIn REST publisher", () => {
  const validPost = [
    "Direct-hire worldwide remote role:",
    "- Acme | Senior Systems Engineer | Remote | $160k-$200k",
    "  Apply: https://jobs.ashbyhq.com/acme/12345678-1234-1234-1234-1234567890ab",
    "",
    `${THIRD_PARTY_DISCLAIMER} Apply page checked 2026-12-24.`,
  ].join("\n");

  const fakeToken = ["li", "synthetic", "test", "token", "1234567890"].join("_");
  const fakeSecretPrefix = ["ghp", "1234567890abcdef123456"].join("_");

  it("validates disclaimer, secrets, emails, headcount claims, and unsafe URLs", () => {
    expect(validateLinkedInPostText(validPost).ok).toBe(true);
    expect(validateLinkedInPostText("Missing disclaimer post").ok).toBe(false);
    expect(validateLinkedInPostText(`${validPost}\nContact me@acme.com`).ok).toBe(false);
    expect(validateLinkedInPostText(`${validPost}\n${fakeSecretPrefix}`).ok).toBe(false);
    expect(validateLinkedInPostText(`${validPost}\nWe are growing headcount fast!`).ok).toBe(false);
    expect(validateLinkedInPostText(`${validPost}\nhttps://127.0.0.1/secret`).ok).toBe(false);
  });

  it("enforces dryRun, confirmPublish, config readiness, publishes 201, and deduplicates via KV", async () => {
    const kv = createInMemoryKv();
    let httpCalls = 0;

    // 1) dryRun default -> zero network calls
    const dry = await publishLinkedInPost({
      text: validPost,
      config: {},
      kv,
      fetchImpl: async () => {
        httpCalls += 1;
        return new Response("", { status: 201 });
      },
    });
    expect(dry.status).toBe("DRY_RUN_READY");
    expect(httpCalls).toBe(0);

    // 2) dryRun: false without confirmPublish -> CONFIRMATION_REQUIRED
    const noConfirm = await publishLinkedInPost({
      text: validPost,
      config: { accessToken: fakeToken, authorUrn: "urn:li:organization:12345", publishEnabled: true },
      dryRun: false,
      confirmPublish: false,
      kv,
    });
    expect(noConfirm.status).toBe("CONFIRMATION_REQUIRED");

    // 3) dryRun: false + confirmPublish without env -> NOT_CONFIGURED
    const notCfg = await publishLinkedInPost({
      text: validPost,
      config: {},
      dryRun: false,
      confirmPublish: true,
      kv,
    });
    expect(notCfg.status).toBe("NOT_CONFIGURED");
    expect(getLinkedInPublisherStatus({}).missingConfig).toContain("LINKEDIN_PUBLISH_ENABLED=true");

    // 4) Live publish -> 201 Created
    const live = await publishLinkedInPost({
      text: validPost,
      config: { accessToken: fakeToken, authorUrn: "urn:li:organization:12345", publishEnabled: true },
      dryRun: false,
      confirmPublish: true,
      kv,
      fetchImpl: async (_input, init) => {
        httpCalls += 1;
        const headers = init?.headers as Record<string, string>;
        expect(headers["X-Restli-Protocol-Version"]).toBe("2.0.0");
        return new Response("", {
          status: 201,
          headers: { "x-restli-id": "urn:li:share:999888777" },
        });
      },
    });
    expect(live.status).toBe("PUBLISHED");
    expect(live.postUrn).toBe("urn:li:share:999888777");
    expect(httpCalls).toBe(1);

    // 5) Repeat publish -> DUPLICATE_SKIPPED (0 new HTTP calls)
    const dup = await publishLinkedInPost({
      text: validPost,
      config: { accessToken: fakeToken, authorUrn: "urn:li:organization:12345", publishEnabled: true },
      dryRun: false,
      confirmPublish: true,
      kv,
      fetchImpl: async () => {
        httpCalls += 1;
        return new Response("", { status: 201 });
      },
    });
    expect(dup.status).toBe("DUPLICATE_SKIPPED");
    expect(httpCalls).toBe(1);
  });
});

describe("REST & MCP 2026-07-28 integration for channels & LinkedIn", () => {
  const adminToken = "adm-linkedin-test-" + "x".repeat(24);

  it("exposes public read routes, protects admin LinkedIn routes, and enforces MCP auth boundaries", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    await companyRepo.upsert({
      id: "c_li_1",
      domain: "li.example",
      name: "LI Labs",
      websiteUrl: "https://li.example",
      techStack: ["TypeScript"],
      socialLinks: {},
      discoverySource: "seed",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    // Public GET /api/channels
    const channelsRes = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/channels"),
      tgEnv({ DB: db, ADMIN_TOKEN: adminToken }),
      mockCtx
    );
    expect(channelsRes.status).toBe(200);
    const channelsJson = (await channelsRes.json()) as { channels: unknown[] };
    expect(channelsJson.channels).toHaveLength(7);

    // Admin LinkedIn status: 401 without token, 200 with token (zero secret leaked)
    const liNoAuth = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/linkedin/status"),
      tgEnv({ DB: db, ADMIN_TOKEN: adminToken }),
      mockCtx
    );
    expect(liNoAuth.status).toBe(401);

    const liAuth = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/linkedin/status", {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      tgEnv({ DB: db, ADMIN_TOKEN: adminToken }),
      mockCtx
    );
    expect(liAuth.status).toBe(200);
    const statusJson = (await liAuth.json()) as { configured: boolean };
    expect(statusJson.configured).toBe(false);

    // Admin LinkedIn publish dryRun
    const liDry = await worker.fetch(
      new Request("https://jobs.ai-kit.net/api/admin/linkedin/publish", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: `Test remote role.\n\n${THIRD_PARTY_DISCLAIMER}`,
          dryRun: true,
        }),
      }),
      tgEnv({ DB: db, ADMIN_TOKEN: adminToken }),
      mockCtx
    );
    expect(liDry.status).toBe(200);
    expect(((await liDry.json()) as { status: string }).status).toBe("DRY_RUN_READY");

    // Anonymous MCP public read-only: list_job_channels -> 200
    const mcpList = await worker.fetch(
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
          params: { name: "list_job_channels", arguments: {} },
        }),
      }),
      tgEnv({ DB: db, ADMIN_TOKEN: adminToken }),
      mockCtx
    );
    expect(mcpList.status).toBe(200);
    const mcpListBody = (await mcpList.json()) as { result?: { content?: Array<{ text: string }> } };
    expect(mcpListBody.result?.content?.[0]?.text).toContain("greenhouse");

    // Anonymous MCP preview_linkedin_post -> 200
    const mcpPreview = await worker.fetch(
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
          params: { name: "preview_linkedin_post", arguments: {} },
        }),
      }),
      tgEnv({ DB: db, ADMIN_TOKEN: adminToken }),
      mockCtx
    );
    expect(mcpPreview.status).toBe(200);

    // Anonymous MCP write tools MUST fail closed with 401
    for (const toolName of ["sync_job_channel", "publish_linkedin_post"]) {
      const denied = await worker.fetch(
        new Request("https://jobs.ai-kit.net/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "MCP-Protocol-Version": "2026-07-28",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: toolName, arguments: { channel: "remotive", text: "x" } },
          }),
        }),
        tgEnv({ DB: db, ADMIN_TOKEN: adminToken }),
        mockCtx
      );
      expect(denied.status).toBe(401);
    }
  });
});
