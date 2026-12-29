import { describe, it, expect } from "vitest";
import { CompanyProfilerAgent } from "../src/agents/profiler-agent.js";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import {
  CompanyRepository,
  JobRepository,
  MIDWEST_SQL_CONDITION,
  detectUsRegion,
  isExplicitNonUsLocation,
  joinBalancedSqlOr,
} from "../src/db/repositories.js";
import {
  buildRemoteScopeSqlCondition,
  classifyRemoteWork,
} from "../src/utils/remote-classifier.js";
import type { Company, Job } from "../src/types/domain.js";

describe("Issue #124: Geo, Midwest poisoning, and US-only remote classification guards", () => {
  it("prevents raw HTML/CSS/prose substrings (', in', ', mi', ', il', ', wi', ', mo') from poisoning Midwest locationHint", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const profiler = new CompanyProfilerAgent(companyRepo);

    const poisonedHtml = `<!doctype html>
      <html>
        <head>
          <style>.a,.inline{color:#000}.b,.min{display:flex}</style>
          <script>const cfg = { city: "Chicago, IL", note: "demo, in fact, mission, with, more" };</script>
        </head>
        <body>
          <h1>Spacecraft Builder</h1>
          <p>We build satellites, including power systems, missions, illustrations, windows, and more.</p>
          <p>Headquartered in San Francisco, California. Learn more about our work, in detail.</p>
          <a href="/careers">Careers</a>
        </body>
      </html>`;

    const origFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(poisonedHtml, {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });

    try {
      const res = await profiler.process({
        type: "PROFILE_COMPANY",
        traceId: "trace_124_geo",
        domain: "sf-spacecraft.example",
        originUrl: "https://sf-spacecraft.example",
        discoverySource: "seed",
        timestamp: 1_700_000_000_000,
        retryCount: 0,
      });

      expect(res.ok).toBe(true);
      const saved = await companyRepo.findByDomain("sf-spacecraft.example");
      expect(saved).not.toBeNull();
      expect(saved?.locationHint ?? "").not.toMatch(/Midwest/i);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("still detects genuine Midwest visible location text and uppercase state codes", async () => {
    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const profiler = new CompanyProfilerAgent(companyRepo);

    const genuineHtml = `<!doctype html>
      <html>
        <body>
          <h1>Midwest Studio</h1>
          <p>Proudly based in Indianapolis, IN.</p>
          <a href="/careers">Careers</a>
        </body>
      </html>`;

    const origFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(genuineHtml, {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });

    try {
      const res = await profiler.process({
        type: "PROFILE_COMPANY",
        traceId: "trace_124_mw_ok",
        domain: "indy-studio.example",
        originUrl: "https://indy-studio.example",
        discoverySource: "seed",
        timestamp: 1_700_000_000_000,
        retryCount: 0,
      });

      expect(res.ok).toBe(true);
      const saved = await companyRepo.findByDomain("indy-studio.example");
      expect(saved?.locationHint).toBe("US-Midwest (Indianapolis, IN)");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("never assigns Midwest to explicit non-US or non-Midwest job locations even when company locationHint is poisoned", async () => {
    expect(isExplicitNonUsLocation("London - UK2")).toBe(true);
    expect(isExplicitNonUsLocation("Remote - UK")).toBe(true);
    expect(isExplicitNonUsLocation("Amsterdam, Netherlands")).toBe(true);
    expect(isExplicitNonUsLocation("Sao Paulo")).toBe(true);
    expect(isExplicitNonUsLocation("Milwaukee, WI, US")).toBe(false);
    expect(isExplicitNonUsLocation("Indianapolis, IN")).toBe(false);

    expect(detectUsRegion("London - UK2", "US-Midwest (Indianapolis, IN)", "US", false)).toBe("other");
    expect(detectUsRegion("Remote - UK", "US-Midwest (Chicago, IL)", "US", true)).toBe("remote");
    expect(detectUsRegion("Amsterdam, Netherlands", "US-Midwest (Ann Arbor / Detroit, MI)", "US", false)).toBe("other");
    expect(detectUsRegion("Sao Paulo", "US-Midwest (Indianapolis, IN)", "US", false)).toBe("other");
    expect(detectUsRegion("San Francisco, CA", "US-Midwest (Chicago, IL)", "US", false)).toBe("west");
    expect(detectUsRegion("Austin, TX", "US-Midwest (Chicago, IL)", "US", true)).toBe("south");
    expect(detectUsRegion("Milwaukee, WI, US", "Global / Remote", "US", false)).toBe("midwest");
    expect(detectUsRegion("Indianapolis, IN", "Global / Remote", "US", false)).toBe("midwest");

    const db = new InMemoryD1Database();
    const companyRepo = new CompanyRepository(db);
    const jobRepo = new JobRepository(db);

    const poisonedCompany: Company = {
      id: "comp_poisoned_124",
      domain: "poisoned.example",
      name: "Poisoned Co",
      websiteUrl: "https://poisoned.example",
      techStack: ["TypeScript"],
      socialLinks: {},
      locationHint: "US-Midwest (Chicago, IL)",
      discoverySource: "seed",
      createdAt: 1000,
      updatedAt: 1000,
    };
    await companyRepo.upsert(poisonedCompany);

    const makeJob = (id: string, location: string, isRemote: boolean): Job => ({
      id,
      companyId: poisonedCompany.id,
      careerPageId: "cp_124",
      title: "Backend Engineer",
      status: "open",
      employmentType: "full-time",
      seniorityLevel: "senior",
      techCategory: "backend_systems",
      skills: ["TypeScript"],
      isRemote,
      remoteScope: "US",
      location,
      isTechRole: true,
      applyType: "url",
      applyTarget: `https://poisoned.example/jobs/${id}`,
      contentHash: `hash_${id}`,
      firstSeenAt: 2000,
      lastSeenAt: 2000,
    });

    await jobRepo.upsert(makeJob("job_london", "London - UK2", false));
    await jobRepo.upsert(makeJob("job_remote_uk", "Remote - UK", true));
    await jobRepo.upsert(makeJob("job_amsterdam", "Amsterdam, Netherlands", false));
    await jobRepo.upsert(makeJob("job_sf", "San Francisco, CA", false));
    await jobRepo.upsert(makeJob("job_milwaukee", "Milwaukee, WI, US", false));

    const midwestJobs = await jobRepo.list({ region: "midwest", limit: 20 });
    expect(midwestJobs.map((j) => j.id)).toEqual(["job_milwaukee"]);

    const stats = await jobRepo.getStatsSummary();
    expect(stats.midwestCount).toBe(1);
    expect(stats.westCount).toBe(1);

    // Ensure SQL guard does not substring-match 'uk' in 'milwaukee' or 'india' in 'indiana'/'indianapolis'.
    expect(MIDWEST_SQL_CONDITION).not.toContain("'%uk%'");
    expect(MIDWEST_SQL_CONDITION).not.toContain("'%india%'");
    expect(MIDWEST_SQL_CONDITION).toContain("AND NOT");
  });

  it("classifies US-only remote variants as us_only instead of worldwide while preserving multi-country remote", () => {
    const usOnlyCases = [
      { location: "REMOTE (US only)", isRemote: true },
      { location: "United States (Remote)", isRemote: true },
      { location: "Washington, District of Columbia, United States (Remote)", isRemote: true },
      { location: "Remote, United States", isRemote: true },
      { location: "Remote", description: "Location: New York, NY / Remote within United States", isRemote: true },
      {
        location: "Anywhere, United States",
        title: "Geospatial Analytics & Mapping Intern (US-Based Applicants ONLY)",
        isRemote: true,
      },
      { location: "Remote - US; USA", isRemote: true },
    ];

    for (const input of usOnlyCases) {
      const result = classifyRemoteWork(input);
      expect(result.remoteScope, JSON.stringify(input)).toBe("us_only");
      expect(result.isWorldwide, JSON.stringify(input)).toBe(false);
    }

    // Multi-country remote should not collapse to us_only
    expect(
      classifyRemoteWork({
        location: "United States; Brazil; Argentina; Egypt; Spain (Remote)",
        isRemote: true,
      }).remoteScope
    ).not.toBe("us_only");

    // Genuine Americas / Worldwide cases stay intact
    expect(classifyRemoteWork({ location: "Remote - US & Canada", isRemote: true }).remoteScope).toBe("americas");
    expect(classifyRemoteWork({ location: "Work from anywhere", isRemote: true }).remoteScope).toBe("worldwide");

    const worldwideSql = buildRemoteScopeSqlCondition("worldwide");
    const usOnlySql = buildRemoteScopeSqlCondition("us_only");
    expect(worldwideSql).toContain("remote, united states");
    expect(worldwideSql).toContain("united states (remote)");
    expect(worldwideSql).toContain("us-based");
    expect(usOnlySql).toContain("remote within united states");
    expect(usOnlySql).toContain("anywhere, united states");
  });

  it("keeps MIDWEST_SQL_CONDITION AST expression depth well under Cloudflare D1's SQLITE_MAX_EXPR_DEPTH (100)", () => {
    const computeMaxSqlExprDepth = (sql: string): number => {
      // Track parenthesized nesting + linear OR/AND chains inside each group
      const stack: number[] = [0];
      let maxDepth = 0;
      let i = 0;
      let inStr = false;
      while (i < sql.length) {
        const ch = sql[i]!;
        if (ch === "'") {
          inStr = !inStr;
          i++;
          continue;
        }
        if (inStr) {
          i++;
          continue;
        }
        if (ch === "(") {
          stack.push(0);
          maxDepth = Math.max(maxDepth, stack.length);
          i++;
          continue;
        }
        if (ch === ")") {
          stack.pop();
          i++;
          continue;
        }
        const rest = sql.slice(i);
        const opMatch = rest.match(/^(?:\bOR\b|\bAND\b)/i);
        if (opMatch) {
          stack[stack.length - 1] = (stack[stack.length - 1] ?? 0) + 1;
          const totalDepth = stack.reduce((acc, n) => acc + n + 1, 0);
          maxDepth = Math.max(maxDepth, totalDepth);
          i += opMatch[0].length;
          continue;
        }
        i++;
      }
      return maxDepth;
    };

    const depth = computeMaxSqlExprDepth(MIDWEST_SQL_CONDITION);
    expect(depth).toBeGreaterThan(5);
    expect(depth).toBeLessThan(35);

    expect(joinBalancedSqlOr(["a = 1", "b = 2", "c = 3", "d = 4"])).toBe("((a = 1 OR b = 2) OR (c = 3 OR d = 4))");
  });
});
