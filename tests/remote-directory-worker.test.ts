import { describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";
import { CrawlTaskRepository, CompanyRepository } from "../src/db/repositories.js";
import { statementBudget } from "../src/db/statement-budget.js";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { REMOTE_DIRECTORY_CRON } from "../src/seeds/remote-directory-runner.js";

describe("remote directory Worker rollout #108", () => {
  it("disabled cron short-circuits and does not run the normal scheduled sweep", async () => {
    const send = vi.fn(async (_message: unknown) => {});
    const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn(), props: {} };
    await worker.scheduled({ cron: REMOTE_DIRECTORY_CRON },
      { DB: new InMemoryD1Database(), DISCOVERY_QUEUE: { send } }, ctx as unknown as ExecutionContext);
    expect(ctx.waitUntil).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("acks already queued directory messages without contacting an employer when disabled", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const send = vi.fn(async (_message: unknown) => {});
    try {
      const messages = [
        { type: "DISCOVER_SEED", source: "remote_directory", sourceUrl: "https://example.org" },
        { type: "PROFILE_COMPANY", discoverySource: "remote_directory" },
        { type: "HUNT_CAREERS", directoryHost: "example.org" },
        { type: "EXTRACT_JOBS", directoryHost: "example.org" },
      ].map((body, index) => ({ id: String(index), body, ack: vi.fn(), retry: vi.fn() }));
      await worker.queue({ queue: "discovery-queue", messages }, {
        DB: new InMemoryD1Database(), DISCOVERY_QUEUE: { send }, PROFILE_QUEUE: { send },
        HUNT_QUEUE: { send }, EXTRACT_QUEUE: { send },
      });
      expect(messages.every(m => m.ack.mock.calls.length === 1 && !m.retry.mock.calls.length)).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });
});

describe("reserved remote-directory provenance", () => {
  it.each([true, false])("rejects admin single and batch sources before task or queue writes (queue=%s)", async (hasQueue) => {
    const db = new InMemoryD1Database();
    const send = vi.fn(async (_message: unknown) => {});
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 404 }));
    const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() };
    try {
      for (const [path, body] of [
        ["create", {url:"https://example.org", source:"remote_directory"}],
        ["batch", {urls:["https://example.org"], source:"remote_directory"}],
      ] as const) {
        const res = await worker.fetch(new Request("http://localhost/api/admin/tasks/" + path, {
          method: "POST", headers: {"Content-Type":"application/json","x-admin-token":"test-admin-secret-0123456789abcdef"},
          body: JSON.stringify(body),
        }), { DB: db, ADMIN_TOKEN:"test-admin-secret-0123456789abcdef", ...(hasQueue ? { DISCOVERY_QUEUE: {send} } : {}) },
        ctx as unknown as ExecutionContext);
        expect(res.status).toBe(400);
      }
      expect(send).not.toHaveBeenCalled();
      expect(await new CrawlTaskRepository(db).list()).toEqual([]);
      expect(ctx.waitUntil).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });
});

describe("directory invocation limits and isolation", () => {
  it("counts D1 execution attempts and denies over-budget statements before reaching D1", async () => {
    const inner = new InMemoryD1Database();
    const budget = statementBudget(inner, 2);
    const stmt = budget.db.prepare("SELECT * FROM companies").bind();
    await stmt.all();
    await stmt.first();
    expect(budget.remaining()).toBe(0);
    await expect(stmt.run()).rejects.toThrow(/budget exhausted/);
    await expect(budget.db.exec("SELECT 1")).rejects.toThrow(/disabled/);
  });

  it("directory-only companies are excluded from generic bulk and weekly company selection", async () => {
    const db = new InMemoryD1Database();
    db.tables.get("companies")!.set("rd", {id:"rd",domain:"remote.example",name:"Remote",website_url:"https://remote.example",discovery_source:"remote_directory"});
    db.tables.get("companies")!.set("normal", {id:"normal",domain:"normal.example",name:"Normal",website_url:"https://normal.example",discovery_source:"manual"});
    const repo = new CompanyRepository(db);
    expect((await repo.list(10)).map(c=>c.id).sort()).toEqual(["normal","rd"]);
    expect((await repo.list(10,undefined,true)).map(c=>c.id)).toEqual(["normal"]);
  });

  it("drops malformed directory queue messages even when enabled", async () => {
    const send = vi.fn(async (_message: unknown) => {});
    const fetch = vi.spyOn(globalThis,"fetch").mockResolvedValue(new Response("",{status:404}));
    try {
      const malformed = [
        { type:"EXTRACT_JOBS", traceId:"remote_directory:forged", directoryHost:"" },
        { type:"PROFILE_COMPANY", traceId:"remote_directory:forged", discoverySource:"remote_directory",
          directoryUrlHint:"https://example.org/careers", originUrl:"https://other.example/", timestamp:1, retryCount:0 },
        { type:"EXTRACT_JOBS", traceId:"remote_directory:forged", directoryHost:"example.org",
          careerPageUrl:"https://example.org/jobs", pageType:"internal_page", timestamp:1, retryCount:0 },
      ];
      const messages = malformed.map((body,i)=>({id:String(i),body,ack:vi.fn(),retry:vi.fn()}));
      await worker.queue({queue:"job-extract-queue",messages}, { DB:new InMemoryD1Database(), REMOTE_DIRECTORY_ENABLED:"true", EXTRACT_QUEUE:{send} });
      expect(messages.every(m=>m.ack.mock.calls.length===1&&!m.retry.mock.calls.length)).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });
});

it("defers directory queue work past ten messages per invocation", async () => {
  const fetch = vi.spyOn(globalThis,"fetch").mockImplementation(async () => new Response("",{status:404}));
  try {
    const messages = Array.from({length:12}, (_,i)=>({
      id:String(i),
      body:{type:"EXTRACT_JOBS",traceId:"remote_directory:test:"+i,directoryHost:"example.org",
        companyId:"company",careerPageId:"page",careerPageUrl:"https://example.org/jobs",pageType:"internal_page",
        timestamp:1,retryCount:0},
      ack:vi.fn(),retry:vi.fn(),
    }));
    const db = new InMemoryD1Database();
    db.tables.get("companies")!.set("company",{id:"company",domain:"example.org",name:"Example",website_url:"https://example.org"});
    db.tables.get("career_pages")!.set("page",{id:"page",company_id:"company",url:"https://example.org/jobs",page_type:"internal_page"});
    const prepare = db.prepare.bind(db);
    vi.spyOn(db,"prepare").mockImplementation(sql=>{
      const statement = prepare(sql);
      if (sql.includes("FROM remote_directory_rows r JOIN")) {
        vi.spyOn(statement,"first").mockResolvedValue({seed_key:"seed",raw_url:"https://example.org/jobs",host_hint:"example.org",last_dispatch_attempt_at:1});
      }
      return statement;
    });
    messages.forEach(m=>{m.body.traceId="remote_directory:0:seed";});
    await worker.queue({queue:"job-extract-queue",messages},{DB:db,REMOTE_DIRECTORY_ENABLED:"true"});
    expect(fetch).toHaveBeenCalledTimes(10);
    expect(messages.slice(10).every(m=>m.retry.mock.calls.length===1&&!m.ack.mock.calls.length)).toBe(true);
  } finally { fetch.mockRestore(); }
});

it("rejects claimed downstream messages with mismatched company or career ownership before fetch", async () => {
  const fetch = vi.spyOn(globalThis,"fetch").mockImplementation(async () => new Response("",{status:404}));
  try {
    const db = new InMemoryD1Database();
    db.tables.get("companies")!.set("company",{id:"company",domain:"example.org",name:"Example",website_url:"https://example.org"});
    db.tables.get("career_pages")!.set("page",{id:"page",company_id:"other-company",url:"https://example.org/jobs",page_type:"internal_page"});
    const prepare = db.prepare.bind(db);
    vi.spyOn(db,"prepare").mockImplementation(sql=>{
      const statement = prepare(sql);
      if (sql.includes("FROM remote_directory_rows r JOIN")) {
        vi.spyOn(statement,"first").mockResolvedValue({seed_key:"seed",raw_url:"https://example.org/jobs",host_hint:"example.org",last_dispatch_attempt_at:1});
      }
      return statement;
    });
    const body={type:"EXTRACT_JOBS",traceId:"remote_directory:0:seed",directoryHost:"example.org",
      companyId:"company",careerPageId:"page",careerPageUrl:"https://example.org/jobs",pageType:"internal_page",timestamp:1,retryCount:0};
    const messages=[body,{...body,companyId:"forged"}].map((b,i)=>({id:String(i),body:b,ack:vi.fn(),retry:vi.fn()}));
    await worker.queue({queue:"job-extract-queue",messages},{DB:db,REMOTE_DIRECTORY_ENABLED:"true"});
    expect(messages.every(m=>m.ack.mock.calls.length===1&&!m.retry.mock.calls.length)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  } finally { fetch.mockRestore(); }
});
