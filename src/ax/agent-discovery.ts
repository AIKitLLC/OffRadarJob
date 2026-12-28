/**
 * AX (Agent Experience) discovery artifacts for OffRadarJob.
 * Single source of truth for /llms.txt, /llms-full.txt, /openapi.json, and /agents.html.
 */

import { RUL_SQLITE_ENGINE_HEADER } from "../analytics/rul-sqlite-runtime.js";
import {
  EMPLOYMENT_TYPE_KEYS,
  REMOTE_SCOPE_FILTER_KEYS,
} from "../utils/remote-classifier.js";

import { CURATED_LIST_SLUGS } from "../community/curated-lists.js";
import { renderProjectLogo, renderProjectStripHtml, renderUiIcon } from "../ui/brand-icons.js";

export function buildDiscoveryLinkHeader(): string {
  return [
    '</.well-known/mcp/server-card.json>; rel="describedby"; type="application/json"',
    '</llms.txt>; rel="alternate"; type="text/markdown"',
    '</openapi.json>; rel="service-desc"; type="application/json"',
    '</api/lists>; rel="alternate"; type="application/json"',
  ].join(", ");
}

export function renderLlmsTxt(origin: string): string {
  const base = origin.replace(/\/+$/, "");
  return `# OffRadarJob

> Direct-hire startup, micro-company, and all-type remote job index powered by Cloudflare Workers, D1, and ${RUL_SQLITE_ENGINE_HEADER}.

## Agent Discovery
- MCP Server Card (2026-07-28 Stateless Dual-Era): ${base}/.well-known/mcp/server-card.json
- OpenAPI 3.1.0 Spec: ${base}/openapi.json
- Extended Reference: ${base}/llms-full.txt
- Interactive Quickstart: ${base}/agents.html
- Sitemap: ${base}/sitemap.xml
- Social Preview Card (SVG): ${base}/og-image.svg
- Brand Favicon (SVG): ${base}/favicon.svg

## Public Read-Only REST APIs (No Auth Required)
- \`GET ${base}/healthz\` — Service health check.
- \`GET ${base}/api/stats\` — Live counts (companies, tech jobs, senior, remote, 5 US regions, freshness).
- \`GET ${base}/api/jobs\` — Search and filter open roles.
  - Query params: \`page\`, \`limit\` (1..100), \`paged\` (\`true\`), \`search\`/\`q\`, \`grade\` (\`intern|new_grad|junior|mid|senior|lead|founding\`), \`tech_category\`, \`region\` (\`midwest|west|northeast|south|mountain|remote\`), \`state\` (2-letter US code), \`remote_scope\` (${REMOTE_SCOPE_FILTER_KEYS.map((k) => `\`${k}\``).join(", ")}), \`employment_type\` (${EMPLOYMENT_TYPE_KEYS.map((k) => `\`${k}\``).join(", ")}), \`tech_only\` (\`true|false\`).
- \`GET ${base}/api/companies\` — Micro-company directory (\`region\`, \`state\`, \`funding_stage\`, \`primary_department\`, \`search\`).
- \`GET ${base}/api/analytics/market\` — Columnar job market analytics via \`${RUL_SQLITE_ENGINE_HEADER}\` (\`min_score\`, \`salary_min\`, \`salary_max\`, \`region\`, \`tech_category\`, \`remote_scope\`, \`employment_type\`, \`limit\`).
- \`GET ${base}/api/reports/realtime-jd-ranking\` — Continuous JD reranking pulse report with trending skills and embedded analytics.
- \`GET ${base}/api/target-groups\` — Target employer archetypes for resume optimization.

## Open Data Exports & GitHub Contributions (No Auth Required)
- \`GET ${base}/api/public-data/manifest\` — Open data manifest JSON (schemaVersion, license, counts, endpoints, contribution URLs, engine).
- \`GET ${base}/api/public-data/source-trust.json\` — Tier 1 zero-auth source trust & OpenSSF Scorecard snapshot (never fabricates PASS for 403/404/429).
- \`GET ${base}/api/brand-icons\` — Canonical project logos, ATS badges, tech-stack icons, and UI micro-icons JSON catalog (schemaVersion 1).
- \`GET ${base}/badge/list/{slug}.svg\` — Dynamic SVG freshness SLA badge for a curated list.
- \`GET ${base}/badge/source/{id}.svg\` — Dynamic SVG freshness & trust SLA badge for an open-data source.
- \`GET ${base}/api/channels\` — Catalog of zero-auth official job-channel API connectors (Greenhouse, Lever, Ashby, Remotive, Arbeitnow, Jobicy, Himalayas).
- \`GET ${base}/api/channels/{id}/jobs\` — Read live jobs from an official ATS/remote feed channel (\`board\`, \`limit\` 1..50, \`search\`).
- \`GET ${base}/api/public-data/jobs.ndjson\` — Open jobs in canonical NDJSON (\`remote_scope\`, \`region\`, \`tech_only\`, \`limit\` 1..500, default 200; PII-free).
- \`GET ${base}/api/public-data/companies.ndjson\` — Public companies in canonical NDJSON (\`region\`, \`limit\` 1..500, default 200; strips \`contactEmail\` and internal fields).
- Curated Public Job Lists (HTML, JSON, RSS 2.0):
  - \`GET ${base}/lists\` — Index of all curated public job lists.
  - \`GET ${base}/lists/{slug}\` — Curated list HTML page with OpenGraph and alternate RSS/JSON discovery links.
  - \`GET ${base}/lists/{slug}/feed.xml\` — Valid RSS 2.0 feed for a curated list.
  - \`GET ${base}/api/lists\` — JSON index of curated lists with item counts.
  - \`GET ${base}/api/lists/{slug}\` — Curated list JSON with deterministic ordering and explainable \`reasons\`.
  - Slugs: ${CURATED_LIST_SLUGS.map((slug) => `\`${slug}\``).join(", ")}.
- In-repo published dataset: https://github.com/AIKitLLC/OffRadarJob/tree/main/data/published (\`data/published/jobs.ndjson\`, \`data/published/companies.ndjson\`, \`data/published/manifest.json\`).
- Submit a Job: https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-job.yml
- Submit a Company: https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-company.yml
- Submit a GitHub Source: https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-github-source.yml

## MCP 2026-07-28 2-Call Recipe (No Login Needed for Public Read-Only Tools)
Endpoint: \`POST ${base}/mcp\` with header \`MCP-Protocol-Version: 2026-07-28\`.

- **Public read-only (no auth required)**: \`initialize\`, \`server/discover\`, \`tools/list\`, \`prompts/list\`, \`prompts/get\`, \`search_jobs\`, \`get_job_details\`, \`list_companies\`, \`list_target_groups\`, \`get_realtime_jd_ranking_report\`, \`query_market_analytics\`, \`generate_weekly_digest\`, \`list_job_channels\`, \`read_job_channel\`, \`preview_linkedin_post\`, and \`batch_execute\` when every sub-call is public read-only.
- **Personal / write tools (optional \`Authorization: Bearer orp_...\`)**: CV management, candidate profiles, filters, alerts, subscriptions, feedback, \`sync_job_channel\`, \`publish_linkedin_post\`, \`studio_mcp_status\`, and \`studio_mcp_call\`. Invalid credentials fail closed with \`401\`.

1. Discover tools statelessly (no \`initialize\` required):
   \`{"jsonrpc":"2.0","id":1,"method":"server/discover"}\`
2. Coalesce reads in one round-trip with compact projection:
   \`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"batch_execute","arguments":{"read_only":true,"compact":true,"calls":[{"name":"search_jobs","arguments":{"remote_scope":"worldwide","limit":5}},{"name":"query_market_analytics","arguments":{"remote_scope":"all_remote"}}]}}}\`

Supported remote_scope filters: ${REMOTE_SCOPE_FILTER_KEYS.join(", ")}.
Supported employment_type filters: ${EMPLOYMENT_TYPE_KEYS.join(", ")}.

## 100% Offline Local Stdio MCP + \`${RUL_SQLITE_ENGINE_HEADER}\`
Run locally with zero login and zero network access:
- \`npm run mcp:offline\` — Starts stdio JSON-RPC 2.0 MCP server with built-in verified remote directory + curated seed catalogue and vendored \`${RUL_SQLITE_ENGINE_HEADER}\`.
- \`npm run mcp:offline -- --info\` — Prints dataset & WASM readiness JSON.
- \`npm run mcp:offline -- --snapshot ./jobs.json\` — Loads an exported JSON snapshot (\`{ companies, jobs }\`, \`{ items }\`, or \`Job[]\`).
- \`npm run mcp:offline -- --sqlite ./offradar.sqlite\` — Reads a local SQLite database read-only via \`node:sqlite\`.
`;
}

export function renderLlmsFullTxt(origin: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${renderLlmsTxt(base)}
## Extended MCP Reference

### Protocol Negotiation
- Default: \`2026-07-28\` (stateless, \`sessionManagement: "none"\`).
- Backward-compatible fallback: \`2025-11-25\`, \`2025-06-18\`, \`2025-03-26\`, \`2024-11-05\`.
- Unknown declared versions return JSON-RPC \`-32022\` (\`UnsupportedProtocolVersionError\`).
- \`ping\` is removed in \`2026-07-28\` (\`-32601\`) and kept only for legacy versions.

### Payload Economy & Safety
- Pass \`fields: ["path.to.field"]\` for post-redaction dot-path projection.
- Prototype segments (\`__proto__\`, \`constructor\`, \`prototype\`) and secret keys are rejected with \`-32602\`.
- Pass \`compact: true\` to omit JSON indentation and duplicate \`structuredContent\`.
- \`batch_execute\` supports 1..16 calls per round-trip with per-item error isolation and fail-closed \`read_only: true\`.

### All 26 MCP Tools
- Public read-only (no login required, 10): \`search_jobs\`, \`get_job_details\`, \`list_companies\`, \`list_target_groups\`, \`get_realtime_jd_ranking_report\`, \`query_market_analytics\`, \`generate_weekly_digest\`, \`list_job_channels\`, \`read_job_channel\`, \`preview_linkedin_post\`.
- Authenticated read-only (Bearer token required, 6): \`list_user_cvs\`, \`tailor_cv_for_job\`, \`get_daily_digest\`, \`rank_jobs_for_profile\`, \`list_new_match_alerts\`, \`studio_mcp_status\`.
- Mutating / integration (Bearer token required, 9): \`save_cv_version\`, \`submit_llm_feedback\`, \`manage_job_subscription\`, \`optimize_cv_with_decision_api\`, \`save_candidate_profile\`, \`save_job_filter\`, \`sync_job_channel\`, \`publish_linkedin_post\`, \`studio_mcp_call\`.
- Orchestration (1): \`batch_execute\` (anonymous allowed only when every sub-call is in the public read-only set).

### Remote Work Taxonomy
- \`all_remote\`: Any remote or hybrid role.
- \`worldwide\`: Global / work-from-anywhere roles.
- \`us_only\`: United States remote roles (including US-Midwest remote).
- \`americas\`: North America, US & Canada, or Latin America remote.
- \`emea_eu\`: Europe, UK, Middle East, or Africa remote.
- \`apac\`: Asia-Pacific, Australia, Southeast Asia, or Vietnam remote.
- \`timezone_bound\`: Specific timezone overlap (EST/PST/CST/UTC offsets).
- \`hybrid\`: Flexible remote with periodic in-office days.
- \`onsite\`: Primarily in-office roles.

### Curated Public Job Lists & RSS 2.0 Feeds
Every list deterministically filters open, valid-link, non-aggregator roles and returns explainable \`reasons\` per item:
${CURATED_LIST_SLUGS.map((slug) => `- \`${slug}\`: ${base}/lists/${slug} (JSON: ${base}/api/lists/${slug}, RSS: ${base}/lists/${slug}/feed.xml)`).join("\n")}
`;
}

export function buildOpenApiSpec(origin: string): Record<string, unknown> {
  const base = origin.replace(/\/+$/, "");
  return {
    openapi: "3.1.0",
    info: {
      title: "OffRadarJob Public API",
      version: "2.0.0",
      description: `Direct-hire US and global remote job API powered by Cloudflare Workers, D1, and ${RUL_SQLITE_ENGINE_HEADER}.`,
    },
    servers: [{ url: base }],
    paths: {
      "/healthz": {
        get: { summary: "Health check", responses: { "200": { description: "OK" } } },
      },
      "/api/stats": {
        get: {
          summary: "Public marketplace counts and freshness metrics",
          responses: { "200": { description: "Stats summary JSON" } },
        },
      },
      "/api/jobs": {
        get: {
          summary: "List and filter open job postings (US, Midwest, and all remote work types)",
          parameters: [
            { name: "page", in: "query", schema: { type: "integer", minimum: 1 } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
            { name: "paged", in: "query", schema: { type: "boolean" } },
            { name: "search", in: "query", schema: { type: "string" } },
            { name: "grade", in: "query", schema: { type: "string", enum: ["intern", "new_grad", "junior", "mid", "senior", "lead", "founding"] } },
            { name: "tech_category", in: "query", schema: { type: "string", enum: ["ai_ml", "backend_systems", "frontend_ui", "fullstack", "devops_cloud", "product_design", "other_tech"] } },
            { name: "region", in: "query", schema: { type: "string", enum: ["midwest", "west", "northeast", "south", "mountain", "remote"] } },
            { name: "state", in: "query", schema: { type: "string" } },
            { name: "remote_scope", in: "query", schema: { type: "string", enum: [...REMOTE_SCOPE_FILTER_KEYS] } },
            { name: "employment_type", in: "query", schema: { type: "string", enum: [...EMPLOYMENT_TYPE_KEYS] } },
            { name: "tech_only", in: "query", schema: { type: "boolean", default: true } },
          ],
          responses: { "200": { description: "Filtered job list or paged envelope" } },
        },
      },
      "/api/companies": {
        get: {
          summary: "List micro-companies and remote-first studios",
          parameters: [
            { name: "page", in: "query", schema: { type: "integer", minimum: 1 } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
            { name: "paged", in: "query", schema: { type: "boolean" } },
            { name: "search", in: "query", schema: { type: "string" } },
            { name: "region", in: "query", schema: { type: "string" } },
            { name: "state", in: "query", schema: { type: "string" } },
            { name: "funding_stage", in: "query", schema: { type: "string" } },
            { name: "primary_department", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Company directory JSON" } },
        },
      },
      "/api/analytics/market": {
        get: {
          summary: `Columnar job market analytics (${RUL_SQLITE_ENGINE_HEADER})`,
          parameters: [
            { name: "min_score", in: "query", schema: { type: "number", minimum: 0, maximum: 100 } },
            { name: "salary_min", in: "query", schema: { type: "number", minimum: 0 } },
            { name: "salary_max", in: "query", schema: { type: "number", minimum: 1 } },
            { name: "region", in: "query", schema: { type: "string" } },
            { name: "tech_category", in: "query", schema: { type: "string" } },
            { name: "remote_scope", in: "query", schema: { type: "string", enum: [...REMOTE_SCOPE_FILTER_KEYS] } },
            { name: "employment_type", in: "query", schema: { type: "string", enum: [...EMPLOYMENT_TYPE_KEYS] } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 10, maximum: 500 } },
          ],
          responses: { "200": { description: "Market analytics breakdown and telemetry JSON" } },
        },
      },
      "/api/reports/realtime-jd-ranking": {
        get: {
          summary: "Continuous JD reranking report with embedded columnar analytics",
          parameters: [
            { name: "target_group", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
          ],
          responses: { "200": { description: "Reranking report JSON" } },
        },
      },
      "/api/target-groups": {
        get: {
          summary: "List CV target employer archetypes",
          responses: { "200": { description: "Target groups directory JSON" } },
        },
      },
      "/api/lists": {
        get: {
          summary: "Index of curated public job lists with counts, JSON API URLs, and RSS 2.0 feed URLs",
          responses: { "200": { description: "Curated lists index JSON" } },
        },
      },
      "/api/lists/{slug}": {
        get: {
          summary: "Get a curated public job list with deterministic ordering and explainable reasons",
          parameters: [
            { name: "slug", in: "path", required: true, schema: { type: "string", enum: [...CURATED_LIST_SLUGS] } },
          ],
          responses: {
            "200": { description: "Curated list JSON" },
            "404": { description: "Unknown curated list slug" },
          },
        },
      },
      "/lists/{slug}/feed.xml": {
        get: {
          summary: "Subscribe to a curated public job list via RSS 2.0 XML",
          parameters: [
            { name: "slug", in: "path", required: true, schema: { type: "string", enum: [...CURATED_LIST_SLUGS] } },
          ],
          responses: {
            "200": {
              description: "RSS 2.0 XML feed for the curated list",
              content: { "application/rss+xml": { schema: { type: "string" } } },
            },
            "404": { description: "Unknown curated list slug" },
          },
        },
      },
      "/api/public-data/manifest": {
        get: {
          summary: "Open Data dataset manifest (schemaVersion, license, counts, endpoints, contribution URLs)",
          responses: { "200": { description: "Open data manifest JSON" } },
        },
      },
      "/api/brand-icons": {
        get: {
          summary: "Canonical JSON catalog of project logos, ATS brand badges, tech-stack icons, and UI micro-icons",
          responses: { "200": { description: "Brand icons catalog JSON" } },
        },
      },
      "/api/public-data/source-trust.json": {
        get: {
          summary: "Tier 1 zero-auth GitHub reachability & OpenSSF Scorecard source trust snapshot",
          responses: { "200": { description: "Source trust snapshot JSON" } },
        },
      },
      "/badge/list/{slug}.svg": {
        get: {
          summary: "Dynamic SVG freshness SLA badge for a curated job list",
          parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string", enum: [...CURATED_LIST_SLUGS] } }],
          responses: { "200": { description: "SVG freshness badge" }, "404": { description: "Unknown list slug" } },
        },
      },
      "/badge/source/{id}.svg": {
        get: {
          summary: "Dynamic SVG freshness & trust SLA badge for an open-data source",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "SVG source trust badge" }, "404": { description: "Unknown source id" } },
        },
      },
      "/api/channels": {
        get: {
          summary: "Catalog of zero-auth official job-channel API connectors",
          responses: { "200": { description: "Job channels catalog JSON" } },
        },
      },
      "/api/channels/{id}/jobs": {
        get: {
          summary: "Read live direct-hire jobs from an official ATS or remote-feed API channel",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string", enum: ["greenhouse", "lever", "ashby", "remotive", "arbeitnow", "jobicy", "himalayas"] } },
            { name: "board", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50 } },
            { name: "search", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Normalized channel jobs JSON" } },
        },
      },
      "/api/public-data/jobs.ndjson": {
        get: {
          summary: "Export open jobs as canonical NDJSON (PII-free, no auth required)",
          parameters: [
            { name: "remote_scope", in: "query", schema: { type: "string", enum: [...REMOTE_SCOPE_FILTER_KEYS] } },
            { name: "region", in: "query", schema: { type: "string", enum: ["midwest", "west", "northeast", "south", "mountain", "remote"] } },
            { name: "tech_only", in: "query", schema: { type: "boolean", default: true } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 500, default: 200 } },
          ],
          responses: {
            "200": {
              description: "Newline-delimited JSON stream of open public job records",
              content: { "application/x-ndjson": { schema: { type: "string" } } },
            },
          },
        },
      },
      "/api/public-data/companies.ndjson": {
        get: {
          summary: "Export public companies as canonical NDJSON (contactEmail and internal fields stripped)",
          parameters: [
            { name: "region", in: "query", schema: { type: "string", enum: ["midwest", "west", "northeast", "south", "mountain", "remote"] } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 500, default: 200 } },
          ],
          responses: {
            "200": {
              description: "Newline-delimited JSON stream of public company records",
              content: { "application/x-ndjson": { schema: { type: "string" } } },
            },
          },
        },
      },
      "/.well-known/mcp/server-card.json": {
        get: {
          summary: "MCP 2026-07-28 stateless server card",
          responses: { "200": { description: "MCP server card JSON" } },
        },
      },
      "/mcp": {
        post: {
          summary: "MCP 2026-07-28 JSON-RPC endpoint (anonymous public read-only; optional Bearer token for personal/write tools)",
          responses: {
            "200": { description: "JSON-RPC 2.0 response" },
            "401": { description: "Authentication required for private/write tool or invalid credentials" },
          },
        },
      },
    },
  };
}

export function renderAgentsHtml(origin: string): string {
  const base = origin.replace(/\/+$/, "");
  const publicMcpConfig = JSON.stringify(
    {
      mcpServers: {
        "off-radar-jobs-public": {
          url: `${base}/mcp`,
          headers: {
            "MCP-Protocol-Version": "2026-07-28",
          },
        },
      },
    },
    null,
    2
  );
  const mcpConfig = JSON.stringify(
    {
      mcpServers: {
        "off-radar-jobs": {
          url: `${base}/mcp`,
          headers: {
            Authorization: "Bearer orp_YOUR_TOKEN",
            "MCP-Protocol-Version": "2026-07-28",
          },
        },
      },
    },
    null,
    2
  );
  const canonicalUrl = `${base}/agents.html`;
  const pageTitle = "OffRadarJob — AI Agents & MCP 2026-07-28 Quickstart";
  const pageDescription =
    "Connect AI coding agents to OffRadarJob via stateless MCP 2026-07-28, OpenAPI 3.1.0, and rul-sqlite v0.3.0 WASM columnar analytics.";
  const agentsJsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: pageTitle,
    description: pageDescription,
    url: canonicalUrl,
    inLanguage: "en-US",
    publisher: {
      "@type": "Organization",
      name: "OffRadarJob",
      url: `${base}/`,
    },
    about: ["Model Context Protocol", "OpenAPI 3.1.0", "Open Data", "Remote Tech Jobs"],
  })
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `<!DOCTYPE html>
<html lang="en-US">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>OffRadarJob — AI Agents &amp; MCP 2026-07-28 Quickstart</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <meta name="description" content="Connect AI coding agents to OffRadarJob via stateless MCP 2026-07-28, OpenAPI 3.1.0, and rul-sqlite v0.3.0 WASM columnar analytics.">
  <link rel="canonical" href="${canonicalUrl}">
  <link rel="alternate" type="text/markdown" href="/llms.txt" title="LLM Guide">
  <link rel="describedby" type="application/json" href="/.well-known/mcp/server-card.json" title="MCP Server Card">
  <meta property="og:title" content="${pageTitle}">
  <meta property="og:description" content="${pageDescription}">
  <meta property="og:url" content="${canonicalUrl}">
  <meta property="og:image" content="${base}/og-image.svg">
  <meta property="og:type" content="article">
  <meta property="og:locale" content="en_US">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${pageTitle}">
  <meta name="twitter:description" content="${pageDescription}">
  <meta name="twitter:image" content="${base}/og-image.svg">
  <script type="application/ld+json">${agentsJsonLd}</script>
  <style>
    :root { --bg: #090d16; --card: #131b2e; --border: #1f2a44; --text: #e2e8f0; --muted: #94a3b8; --accent: #38bdf8; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; }
    main { max-width: 900px; margin: 0 auto; }
    a { color: var(--accent); }
    .hero-head { display: flex; align-items: center; gap: 14px; margin: 18px 0 8px; }
    .brand-mark { width: 44px; height: 44px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; background: rgba(56,189,248,0.14); border: 1px solid rgba(56,189,248,0.4); box-shadow: 0 0 22px rgba(56,189,248,0.15); flex-shrink: 0; }
    .project-strip { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0 22px; }
    .project-pill { display: inline-flex; align-items: center; gap: 7px; padding: 6px 11px; border-radius: 999px; border: 1px solid var(--border); color: #e2e8f0; font-size: 12px; font-weight: 600; text-decoration: none; }
    .project-pill:hover { border-color: rgba(56,189,248,0.6); }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 20px; margin: 16px 0; }
    .sec-head { display: flex; align-items: center; gap: 10px; margin: 0 0 12px; font-size: 1.2rem; }
    .sec-icon { width: 28px; height: 28px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; background: rgba(56,189,248,0.14); border: 1px solid rgba(56,189,248,0.3); color: #7dd3fc; flex-shrink: 0; }
    pre { background: #0b1120; border: 1px solid var(--border); border-radius: 8px; padding: 14px; overflow-x: auto; font-size: 13px; color: #bae6fd; }
    ul { padding-left: 20px; }
    .btn { display: inline-flex; align-items: center; gap: 7px; padding: 8px 14px; border-radius: 8px; background: rgba(56, 189, 248, 0.15); border: 1px solid rgba(56, 189, 248, 0.4); color: #7dd3fc; cursor: pointer; font-weight: 600; text-decoration: none; font-size: 14px; }
    .btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  </style>
</head>
<body>
  <main>
    <p style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
      <a href="/" class="btn">&larr; Back to Job Board</a>
      <a href="/lists" class="btn">${renderUiIcon("layers", { size: 14 })}<span>Curated Lists</span></a>
      <a href="/api/brand-icons" class="btn">${renderUiIcon("sparkles", { size: 14 })}<span>Brand Icons JSON</span></a>
    </p>
    <div class="hero-head">
      <span class="brand-mark">${renderProjectLogo("offradarjob", { size: 24 })}</span>
      <h1 style="margin:0;">OffRadarJob for AI Agents &amp; MCP</h1>
    </div>
    <p style="color: var(--muted);">Stateless <strong>MCP 2026-07-28 Dual-Era</strong> endpoint + OpenAPI 3.1.0 + <code>${RUL_SQLITE_ENGINE_HEADER}</code> columnar analytics across US and all-type remote jobs.</p>
    <div class="project-strip" aria-label="Ecosystem projects and open standards">${renderProjectStripHtml({ includeStack: true, includeSources: false })}</div>

    <section class="card" aria-labelledby="discovery-heading">
      <h2 id="discovery-heading" class="sec-head"><span class="sec-icon">${renderUiIcon("book-open", { size: 15 })}</span>Machine-Readable Discovery</h2>
      <ul>
        <li><a href="/.well-known/mcp/server-card.json">/.well-known/mcp/server-card.json</a> — MCP 2026-07-28 server card</li>
        <li><a href="/llms.txt">/llms.txt</a> — Compact agent guide</li>
        <li><a href="/llms-full.txt">/llms-full.txt</a> — Extended MCP &amp; remote taxonomy reference</li>
        <li><a href="/openapi.json">/openapi.json</a> — OpenAPI 3.1.0 specification</li>
        <li><a href="/api/brand-icons">/api/brand-icons</a> — Canonical project logos, ATS badges, tech icons &amp; micro-icons JSON</li>
      </ul>
    </section>

    <section class="card" aria-labelledby="public-mcp-heading">
      <h2 id="public-mcp-heading" class="sec-head"><span class="sec-icon" style="color:#6ee7b7;background:rgba(16,185,129,0.14);border-color:rgba(16,185,129,0.3);">${renderUiIcon("globe", { size: 15 })}</span>No-Login Public Read-Only MCP Config</h2>
      <p style="color: var(--muted);">Works immediately with zero token for <code>server/discover</code>, <code>search_jobs</code>, <code>get_job_details</code>, <code>list_companies</code>, <code>list_target_groups</code>, <code>get_realtime_jd_ranking_report</code>, <code>query_market_analytics</code>, and public <code>batch_execute</code>.</p>
      <pre id="mcp-public-cfg">${publicMcpConfig.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>
      <button type="button" class="btn" onclick="navigator.clipboard?.writeText(document.getElementById('mcp-public-cfg').textContent).then(()=>{this.innerHTML='Copied!'})">${renderUiIcon("copy", { size: 14 })}<span>Copy Public MCP Config</span></button>
    </section>

    <section class="card" aria-labelledby="mcp-config-heading">
      <h2 id="mcp-config-heading" class="sec-head"><span class="sec-icon" style="color:#c4b5fd;background:rgba(168,85,247,0.14);border-color:rgba(168,85,247,0.3);">${renderUiIcon("shield-check", { size: 15 })}</span>Authenticated MCP Client Config (Optional Bearer Token)</h2>
      <p style="color: var(--muted);">Add your token to unlock personal CV, profile, alert, subscription, and feedback tools.</p>
      <pre id="mcp-cfg">${mcpConfig.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>
      <button type="button" class="btn" onclick="navigator.clipboard?.writeText(document.getElementById('mcp-cfg').textContent).then(()=>{this.innerHTML='Copied!'})">${renderUiIcon("copy", { size: 14 })}<span>Copy MCP Config</span></button>
    </section>

    <section class="card" aria-labelledby="studio-mcp-heading">
      <h2 id="studio-mcp-heading" class="sec-head"><span class="sec-icon" style="color:#f472b6;background:rgba(244,114,182,0.14);border-color:rgba(244,114,182,0.3);">${renderUiIcon("server", { size: 15 })}</span>AI Kit Studio MCP Direct Bridge (Bidirectional)</h2>
      <p style="color: var(--muted);">Connect AI Kit Studio directly to OffRadarJob&rsquo;s stateless public MCP endpoint, and invoke Studio MCP tools back from OffRadarJob via SSRF-safe Streamable HTTP JSON-RPC 2.0 (fail-closed, <code>dryRun: true</code> default for writes).</p>
      <p style="color: var(--muted);margin-bottom:6px;"><strong>Inbound (AI Kit Studio &rarr; OffRadarJob MCP Registry):</strong></p>
      <pre id="studio-mcp-cfg">${JSON.stringify(
        {
          url: `${base}/mcp`,
          name: "OffRadarJob Public MCP",
          transportType: "HTTP",
          authentication: {
            headers: {
              "MCP-Protocol-Version": "2026-07-28",
            },
          },
        },
        null,
        2
      ).replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>
      <p style="color: var(--muted);margin-bottom:6px;"><strong>Outbound (OffRadarJob &rarr; AI Kit Studio MCP, Admin / Bearer Required):</strong></p>
      <ul>
        <li><code>GET /api/admin/studio-mcp/status</code> &amp; MCP tool <code>studio_mcp_status</code> — Readiness check (zero secret exposure)</li>
        <li><code>POST /api/admin/studio-mcp/discover</code> — Run <code>studio_get_started</code> or <code>studio_search</code></li>
        <li><code>POST /api/admin/studio-mcp/call</code> &amp; MCP tool <code>studio_mcp_call</code> — Invoke Studio tools (<code>confirmWrite: true</code> required when <code>dryRun: false</code>)</li>
        <li><code>POST /api/admin/studio-mcp/checkpoint</code> — Upload scrubbed checkpoints to Studio Knowledge Base</li>
      </ul>
      <button type="button" class="btn" onclick="navigator.clipboard?.writeText(document.getElementById('studio-mcp-cfg').textContent).then(()=>{this.innerHTML='Copied!'})">${renderUiIcon("copy", { size: 14 })}<span>Copy Studio Registry JSON</span></button>
    </section>

    <section class="card" aria-labelledby="offline-mcp-heading">
      <h2 id="offline-mcp-heading" class="sec-head"><span class="sec-icon" style="color:#fcd34d;background:rgba(245,158,11,0.14);border-color:rgba(245,158,11,0.3);">${renderUiIcon("terminal", { size: 15 })}</span>100% Offline Local Stdio MCP + rul-sqlite WASM</h2>
      <p style="color: var(--muted);">Run locally with zero network and zero login using vendored <code>${RUL_SQLITE_ENGINE_HEADER}</code>, built-in remote directory snapshot, and optional local JSON/SQLite snapshots.</p>
      <pre>npm run mcp:offline -- --info
npm run mcp:offline -- --snapshot ./jobs.json
npm run mcp:offline -- --sqlite ./offradar.sqlite</pre>
    </section>

    <section class="card" aria-labelledby="curated-lists-heading">
      <h2 id="curated-lists-heading" class="sec-head"><span class="sec-icon" style="color:#67e8f9;background:rgba(6,182,212,0.14);border-color:rgba(6,182,212,0.3);">${renderUiIcon("layers", { size: 15 })}</span>Curated Public Job Lists &amp; RSS 2.0 Feeds</h2>
      <p style="color: var(--muted);">Deterministic, valid-link, non-aggregator job collections with explainable inclusion reasons, HTML pages, JSON APIs, and RSS 2.0 feeds.</p>
      <ul>
        <li><a href="/lists">/lists</a> — Browse all curated public job lists</li>
        <li><a href="/api/lists">/api/lists</a> — JSON index of all curated lists</li>
        ${CURATED_LIST_SLUGS.map((slug) => `<li><a href="/lists/${slug}">/lists/${slug}</a> (<a href="/api/lists/${slug}">JSON</a> &middot; <a href="/lists/${slug}/feed.xml">RSS</a>)</li>`).join("\n        ")}
      </ul>
    </section>

    <section class="card" aria-labelledby="open-data-heading">
      <h2 id="open-data-heading" class="sec-head"><span class="sec-icon" style="color:#6ee7b7;background:rgba(16,185,129,0.14);border-color:rgba(16,185,129,0.3);">${renderUiIcon("database", { size: 15 })}</span>Open Data &amp; Community Contributions</h2>
      <p style="color: var(--muted);">Free, permissive-license NDJSON exports with zero auth required. Direct employer links only; emails and internal tokens are stripped.</p>
      <ul>
        <li><a href="/api/public-data/manifest">/api/public-data/manifest</a> — Open Data manifest JSON</li>
        <li><a href="/api/public-data/jobs.ndjson">/api/public-data/jobs.ndjson</a> — Open jobs NDJSON feed (<code>limit=1..500</code>)</li>
        <li><a href="/api/public-data/companies.ndjson">/api/public-data/companies.ndjson</a> — Public companies NDJSON feed (<code>limit=1..500</code>)</li>
        <li><a href="/api/brand-icons">/api/brand-icons</a> — Open project logos, ATS badges &amp; tech-stack icon dataset JSON</li>
        <li><a href="https://github.com/AIKitLLC/OffRadarJob/tree/main/data/published" target="_blank" rel="noopener noreferrer">data/published/*.ndjson</a> — In-repo published dataset on GitHub</li>
        <li><a href="https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-job.yml" target="_blank" rel="noopener noreferrer">Submit a Job</a> — Open a structured GitHub issue</li>
        <li><a href="https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-company.yml" target="_blank" rel="noopener noreferrer">Submit a Company</a> — Add a direct-hire employer</li>
        <li><a href="https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-github-source.yml" target="_blank" rel="noopener noreferrer">Submit a GitHub Source</a> — Propose a permissive-license open dataset</li>
      </ul>
      <div class="project-strip" style="margin-bottom:0;" aria-label="Open-data GitHub source projects">${renderProjectStripHtml({ includeStack: false, includeSources: true })}</div>
    </section>

    <section class="card" aria-labelledby="curl-heading">
      <h2 id="curl-heading" class="sec-head"><span class="sec-icon">${renderUiIcon("code", { size: 15 })}</span>Public REST Recipes (No Auth)</h2>
      <pre>curl "${base}/api/jobs?remote_scope=worldwide&amp;paged=true&amp;limit=10"
curl "${base}/api/jobs?remote_scope=all_remote&amp;employment_type=contract&amp;tech_only=false"
curl "${base}/api/analytics/market?remote_scope=all_remote"
curl "${base}/api/lists"
curl "${base}/api/lists/midwest-gems"
curl "${base}/lists/worldwide-remote/feed.xml"
curl "${base}/api/public-data/manifest"
curl "${base}/api/brand-icons"
curl "${base}/api/public-data/jobs.ndjson?remote_scope=worldwide&amp;limit=50"
curl "${base}/api/public-data/companies.ndjson?region=remote&amp;limit=50"</pre>
    </section>
  </main>
</body>
</html>`;
}
