import {
  buildClientIconBundle,
  renderProjectLogo,
  renderProjectStripHtml,
  renderUiIcon,
} from "./brand-icons.js";

export interface PublicDashboardStats {
  companiesCount: number;
  jobsCount: number;
  seniorCount: number;
  midwestPercent: number;
  regionalBreakdown: {
    midwest: number;
    west: number;
    northeast: number;
    south: number;
    mountain: number;
  };
}

/** Renders a server-side count, or nothing when the value is missing or not positive (never a placeholder 0). */
function ssrCount(value: number | undefined | null): string {
  return typeof value === "number" && value > 0 ? value.toLocaleString("en-US") : "";
}

/**
 * Renders the public dashboard. When `stats` holds real data from D1, the counters are
 * rendered on the server so crawlers and no-JS clients see real values. Without data, the
 * counter grid is hidden and region counts are left empty until /api/stats returns data.
 */
export interface DashboardRenderOptions {
  /** Include the admin entry link. Omit for anyone who is not an admin. */
  includeAdminLink?: boolean;
  /** Optional validated GA4 Measurement ID (G-XXXXXXXXXX). Renders nothing when omitted/invalid. */
  ga4MeasurementId?: string | null | undefined;
  /** Optional validated Google Search Console site verification token. Renders nothing when omitted/invalid. */
  googleSiteVerification?: string | null | undefined;
  /** Optional server-rendered schema.org JSON-LD payload for top verified open jobs. */
  jobsJsonLd?: Record<string, unknown> | null | undefined;
}

const GA4_ID_RE = /^G-[A-Z0-9]{6,16}$/;
const GSC_TOKEN_RE = /^[A-Za-z0-9_-]{10,128}$/;

export function sanitizeGa4MeasurementId(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  return GA4_ID_RE.test(trimmed) ? trimmed : null;
}

export function sanitizeGscVerificationToken(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  return GSC_TOKEN_RE.test(trimmed) ? trimmed : null;
}

function safeJsonLdForHtml(payload: unknown): string {
  return JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function renderDashboardHtml(stats?: PublicDashboardStats | null, options?: DashboardRenderOptions): string {
  const hasStats = !!stats && stats.jobsCount > 0;
  const rb = hasStats ? stats!.regionalBreakdown : undefined;
  const midwestPct = hasStats && rb && rb.midwest > 0 ? `${stats!.midwestPercent}%` : "";
  const showAdmin = options?.includeAdminLink === true;
  const ga4Id = sanitizeGa4MeasurementId(options?.ga4MeasurementId);
  const gscToken = sanitizeGscVerificationToken(options?.googleSiteVerification);
  const gscMeta = gscToken ? `\n  <meta name="google-site-verification" content="${gscToken}">` : "";
  const ga4Script = ga4Id
    ? `\n  <script async src="https://www.googletagmanager.com/gtag/js?id=${ga4Id}"></script>\n  <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${ga4Id}',{anonymize_ip:true});</script>`
    : "";
  const jobsJsonLdText = options?.jobsJsonLd ? safeJsonLdForHtml(options.jobsJsonLd) : "{}";
  const adminLink = showAdmin
    ? `<a href="/admin" id="admin-link" style="display:inline-flex;align-items:center;gap:6px;text-decoration: none; color: #38bdf8; font-size: 13px; font-weight: 600; padding: 6px 14px; border: 1px solid #1f2a44; border-radius: 8px; background: #131b2e;">${renderUiIcon("settings", { size: 14 })}<span>Admin</span></a>`
    : "";
  const clientIconsJson = safeJsonLdForHtml(buildClientIconBundle());
  const seedIngest = showAdmin
    ? `<div class="crawl-trigger" id="seed-ingest">
      <h2>🚀 Ingest & Dispatch New Seed Domain</h2>
      <div class="input-group">
        <input type="text" id="seed-input" placeholder="e.g. https://promptloop.com, https://sixfeetup.com, https://bendyworks.com" />
        <button id="btn-crawl" onclick="triggerCrawl()">Dispatch to Discovery Queue</button>
      </div>
      <div class="quick-seeds">
        <span>Vetted Regional Studios:</span>
        <span class="quick-seed-chip" onclick="fillSeed('https://promptloop.com')">PromptLoop (Chicago, IL • AI)</span>
        <span class="quick-seed-chip" onclick="fillSeed('https://sixfeetup.com')">Six Feet Up (Carmel, IN • AWS)</span>
        <span class="quick-seed-chip" onclick="fillSeed('https://postlight.com')">Postlight (New York, NY • Studio)</span>
        <span class="quick-seed-chip" onclick="fillSeed('https://substantial.com')">Substantial (Seattle, WA • Studio)</span>
        <span class="quick-seed-chip" onclick="fillSeed('https://modernize.com')">Modernize (Austin, TX • South)</span>
        <span class="quick-seed-chip" onclick="fillSeed('https://automox.com')">Automox (Boulder, CO • Mountain)</span>
      </div>
    </div>`
    : "";
  return `<!DOCTYPE html>
<html lang="en-US">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>OffRadarJob — Direct-Hire Startup, US-Midwest &amp; Worldwide Remote Tech Jobs</title>
  <meta name="description" content="Direct-hire startup, US-Midwest, and worldwide remote engineering jobs with USD salary signals, open CC0/MIT data, RSS feeds, and no-login MCP access.">
  <link rel="canonical" href="https://jobs.ai-kit.net/">${gscMeta}
  <link rel="alternate" type="text/markdown" href="/llms.txt" title="LLM and AI Agent Guide">
  <link rel="describedby" type="application/json" href="/.well-known/mcp/server-card.json" title="MCP 2026-07-28 Server Card">
  <meta property="og:title" content="OffRadarJob — Direct-Hire Startup &amp; Worldwide Remote Tech Jobs">
  <meta property="og:description" content="Direct employer and ATS links across US-Midwest and worldwide remote roles. Free, no-login MCP, RSS feeds, and open CC0/MIT data.">
  <meta property="og:url" content="https://jobs.ai-kit.net/">
  <meta property="og:image" content="https://jobs.ai-kit.net/og-image.svg">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="en_US">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="OffRadarJob — Direct-Hire Startup &amp; Remote Tech Jobs">
  <meta name="twitter:description" content="Direct-hire US-Midwest &amp; worldwide remote roles with open CC0/MIT data and no-login MCP.">
  <meta name="twitter:image" content="https://jobs.ai-kit.net/og-image.svg">
  <script type="application/ld+json">${safeJsonLdForHtml({
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "OffRadarJob",
    url: "https://jobs.ai-kit.net/",
    inLanguage: "en-US",
    description: "Direct-hire US and worldwide remote tech job board with open CC0/MIT data and no-login MCP.",
    potentialAction: {
      "@type": "SearchAction",
      target: "https://jobs.ai-kit.net/?search={search_term_string}",
      "query-input": "required name=search_term_string",
    },
  })}</script>
  <script id="jobs-jsonld" type="application/ld+json">${jobsJsonLdText}</script>${ga4Script}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #090d16;
      --card-bg: #131b2e;
      --card-border: #1f2a44;
      --text: #e2e8f0;
      --text-muted: #94a3b8;
      --primary: #38bdf8;
      --primary-hover: #0284c7;
      --accent: #a855f7;
      --success: #10b981;
      --warning: #f59e0b;
      --danger: #ef4444;
      --midwest: #f43f5e;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Plus Jakarta Sans', sans-serif;
      background-color: var(--bg);
      color: var(--text);
      line-height: 1.6;
      padding: 24px;
    }
    .container { max-width: 1200px; margin: 0 auto; }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 24px;
      padding-bottom: 20px;
      border-bottom: 1px solid var(--card-border);
    }
    .brand h1 {
      font-size: 24px;
      font-weight: 700;
      background: linear-gradient(135deg, #38bdf8, #a855f7);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .brand p { color: var(--text-muted); font-size: 13px; margin-top: 4px; }
    .status-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: rgba(16, 185, 129, 0.1);
      color: var(--success);
      padding: 6px 14px;
      border-radius: 9999px;
      font-size: 12px;
      font-weight: 600;
      border: 1px solid rgba(16, 185, 129, 0.2);
    }
    .status-dot {
      width: 8px; height: 8px; border-radius: 50%; background-color: var(--success);
      animation: pulse 2s infinite;
    }
    @keyframes pulse {
      0% { transform: scale(0.95); opacity: 0.8; }
      50% { transform: scale(1.15); opacity: 1; }
      100% { transform: scale(0.95); opacity: 0.8; }
    }

    .midwest-banner {
      background: linear-gradient(135deg, rgba(244, 63, 94, 0.12), rgba(168, 85, 247, 0.12));
      border: 1px solid rgba(244, 63, 94, 0.3);
      border-radius: 12px;
      padding: 14px 20px;
      margin-bottom: 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .midwest-banner-text { font-size: 13px; color: #fecdd3; }
    .midwest-banner-text strong { color: #fff; }
    .midwest-tag {
      background: rgba(244, 63, 94, 0.2);
      color: #fda4af;
      padding: 4px 10px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      white-space: nowrap;
    }

    .stats-grid[hidden] {
      display: none;
    }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 16px;
      margin-bottom: 32px;
    }
    .stat-card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 20px;
      display: flex;
      flex-direction: column;
    }
    .stat-label { font-size: 13px; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; }
    .stat-value { font-size: 32px; font-weight: 700; color: #fff; margin-top: 8px; }
    
    [hidden] { display: none !important; }
    .crawl-trigger {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 20px;
      margin-bottom: 32px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .crawl-trigger h2 { font-size: 16px; font-weight: 600; }
    .input-group { display: flex; gap: 12px; }
    input[type="text"] {
      flex: 1;
      background: #0b1120;
      border: 1px solid var(--card-border);
      color: #fff;
      padding: 12px 16px;
      border-radius: 8px;
      font-size: 14px;
      outline: none;
    }
    input[type="text"]:focus { border-color: var(--primary); }
    button {
      background: var(--primary);
      color: #0b1120;
      border: none;
      padding: 12px 24px;
      border-radius: 8px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.2s;
    }
    button:hover { background: var(--primary-hover); }

    .quick-seeds {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 12px;
      color: var(--text-muted);
    }
    .quick-seed-chip {
      background: #1e293b;
      color: #cbd5e1;
      padding: 4px 10px;
      border-radius: 6px;
      cursor: pointer;
      border: 1px solid var(--card-border);
      transition: all 0.2s;
    }
    .quick-seed-chip:hover {
      background: rgba(56, 189, 248, 0.15);
      color: var(--primary);
      border-color: var(--primary);
    }
    
    .filter-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 20px;
      flex-wrap: wrap;
      gap: 16px;
    }
    .nav-tabs {
      display: flex;
      gap: 16px;
      border-bottom: 1px solid var(--card-border);
    }
    .tab-btn {
      background: transparent;
      color: var(--text-muted);
      border-bottom: 2px solid transparent;
      border-radius: 0;
      padding: 12px 16px;
      font-size: 14px;
      cursor: pointer;
    }
    .tab-btn.active {
      color: var(--primary);
      border-bottom-color: var(--primary);
      font-weight: 600;
    }

    .region-select {
      background: #0b1120;
      border: 1px solid var(--card-border);
      color: #fff;
      padding: 8px 12px;
      border-radius: 8px;
      font-size: 13px;
      outline: none;
    }

    .tab-content { display: none; }
    .tab-content.active { display: block; }

    .job-list { display: flex; flex-direction: column; gap: 16px; }
    .job-card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 20px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 20px;
    }
    .job-main h3 { font-size: 18px; font-weight: 600; color: #fff; }
    .job-company { color: var(--primary); font-size: 14px; margin-top: 4px; display: inline-block; text-decoration: none; }
    .job-desc { color: var(--text-muted); font-size: 13px; margin: 10px 0; }
    .job-tags { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .tag {
      background: rgba(56, 189, 248, 0.1);
      color: var(--primary);
      padding: 4px 10px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 500;
    }
    .tag-midwest { background: rgba(244, 63, 94, 0.2); color: #fda4af; border: 1px solid rgba(244, 63, 94, 0.4); font-weight: 600; }
    .tag-west { background: rgba(16, 185, 129, 0.2); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.4); font-weight: 600; }
    .tag-northeast { background: rgba(99, 102, 241, 0.2); color: #a5b4fc; border: 1px solid rgba(99, 102, 241, 0.4); font-weight: 600; }
    .tag-south { background: rgba(245, 158, 11, 0.2); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.4); font-weight: 600; }
    .tag-mountain { background: rgba(6, 182, 212, 0.2); color: #67e8f9; border: 1px solid rgba(6, 182, 212, 0.4); font-weight: 600; }
    .job-card.job-card-midwest {
      border: 1px solid rgba(244, 63, 94, 0.45);
      background: linear-gradient(135deg, rgba(244, 63, 94, 0.08), var(--card-bg));
      box-shadow: 0 4px 14px rgba(244, 63, 94, 0.08);
    }
    .region-pills-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin: 16px 0 24px 0;
      align-items: center;
    }
    .region-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: rgba(15, 23, 42, 0.7);
      border: 1px solid var(--card-border);
      padding: 6px 14px;
      border-radius: 20px;
      font-size: 12px;
      color: var(--text-muted);
      cursor: pointer;
      transition: all 0.2s ease;
    }
    .region-pill:hover, .region-pill.active {
      background: rgba(56, 189, 248, 0.12);
      border-color: var(--primary);
      color: #fff;
    }
    .pill-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      display: inline-block;
    }
    .tag-remote { background: rgba(168, 85, 247, 0.2); color: #d8b4fe; border: 1px solid rgba(168, 85, 247, 0.4); font-weight: 600; }
    .tag-worldwide { background: rgba(14, 165, 233, 0.18); color: #7dd3fc; border: 1px solid rgba(14, 165, 233, 0.4); font-weight: 600; }
    .tag-hybrid { background: rgba(245, 158, 11, 0.18); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.4); font-weight: 600; }
    .tag-async { background: rgba(16, 185, 129, 0.16); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.35); font-weight: 600; }
    .tag-emp { background: rgba(148, 163, 184, 0.15); color: #cbd5e1; border: 1px solid rgba(148, 163, 184, 0.3); }
    .skip-link {
      position: absolute;
      left: -9999px;
      top: 8px;
      z-index: 9999;
      padding: 10px 16px;
      border-radius: 8px;
      background: #0284c7;
      color: #fff;
      font-weight: 700;
      text-decoration: none;
    }
    .skip-link:focus { left: 16px; }
    :focus-visible { outline: 2px solid #38bdf8; outline-offset: 2px; }
    button.region-pill {
      font: inherit;
      color: inherit;
      cursor: pointer;
      min-height: 40px;
    }
    .agent-link {
      text-decoration: none;
      color: #7dd3fc;
      font-size: 13px;
      font-weight: 600;
      padding: 8px 12px;
      border: 1px solid rgba(56, 189, 248, 0.35);
      border-radius: 8px;
      background: rgba(56, 189, 248, 0.1);
      min-height: 40px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .agent-link:hover { background: rgba(56, 189, 248, 0.2); }
    .remote-chips-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 0 0 18px;
      align-items: center;
    }
    .remote-chip {
      border: 1px solid var(--card-border);
      background: rgba(15, 23, 42, 0.72);
      color: #cbd5e1;
      border-radius: 999px;
      padding: 7px 13px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      min-height: 36px;
      transition: border-color 0.15s ease, background 0.15s ease, color 0.15s ease;
    }
    .remote-chip:hover { border-color: rgba(56, 189, 248, 0.55); color: #f8fafc; }
    .remote-chip.active, .remote-chip[aria-pressed="true"] {
      background: rgba(56, 189, 248, 0.2);
      border-color: #38bdf8;
      color: #e0f2fe;
    }
    .filter-summary-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      margin: 0 0 14px;
      padding: 10px 14px;
      border-radius: 10px;
      background: rgba(15, 23, 42, 0.55);
      border: 1px solid var(--card-border);
      font-size: 13px;
      color: var(--text-muted);
    }
    .ui-icon { flex-shrink: 0; vertical-align: middle; }
    .brand-mark {
      width: 38px;
      height: 38px;
      border-radius: 11px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: linear-gradient(135deg, rgba(56, 189, 248, 0.18), rgba(168, 85, 247, 0.18));
      border: 1px solid rgba(56, 189, 248, 0.45);
      box-shadow: 0 0 22px rgba(56, 189, 248, 0.18);
      flex-shrink: 0;
    }
    .stat-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .stat-icon-badge {
      width: 30px;
      height: 30px;
      border-radius: 8px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: rgba(56, 189, 248, 0.12);
      border: 1px solid rgba(56, 189, 248, 0.28);
      color: #7dd3fc;
      flex-shrink: 0;
    }
    .co-avatar {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 10px;
      border: 1px solid var(--card-border);
      font-weight: 700;
      letter-spacing: 0.02em;
      overflow: hidden;
      flex-shrink: 0;
    }
    .co-avatar img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      background: #ffffff;
    }
    .ats-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 9px;
      border-radius: 999px;
      border: 1px solid var(--card-border);
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
    }
    .skill-chip { display: inline-flex; align-items: center; gap: 5px; }
    .inline-ic { display: inline-flex; align-items: center; gap: 5px; }
    .ecosystem-strip {
      margin-top: 32px;
      padding: 18px 20px;
      border-radius: 14px;
      background: linear-gradient(135deg, rgba(15, 23, 42, 0.85), rgba(19, 27, 46, 0.85));
      border: 1px solid var(--card-border);
    }
    .ecosystem-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      margin-bottom: 14px;
    }
    .project-strip { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .project-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 11px;
      border-radius: 999px;
      border: 1px solid var(--card-border);
      color: #e2e8f0;
      font-size: 12px;
      font-weight: 600;
      text-decoration: none;
      transition: transform 0.15s ease, border-color 0.15s ease;
    }
    .project-pill:hover { transform: translateY(-1px); border-color: rgba(56, 189, 248, 0.65); color: #fff; }
    .tab-btn { display: inline-flex; align-items: center; gap: 7px; }
    .remote-chip { display: inline-flex; align-items: center; gap: 6px; }
    .apply-btn { display: inline-flex; align-items: center; gap: 6px; }
    .footer-link { display: inline-flex; align-items: center; gap: 5px; color: #7dd3fc; text-decoration: none; }
    .footer-link:hover { color: #bae6fd; }
    .active-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(56, 189, 248, 0.14);
      border: 1px solid rgba(56, 189, 248, 0.35);
      color: #bae6fd;
      font-size: 12px;
      cursor: pointer;
    }
    .action-chip-btn {
      padding: 6px 11px;
      border-radius: 8px;
      border: 1px solid var(--card-border);
      background: rgba(15, 23, 42, 0.7);
      color: #cbd5e1;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      min-height: 36px;
    }
    .action-chip-btn:hover { border-color: rgba(56, 189, 248, 0.55); color: #f8fafc; }
    .action-chip-btn.saved {
      border-color: #f59e0b;
      background: rgba(245, 158, 11, 0.18);
      color: #fde68a;
    }
    .skeleton-card {
      height: 112px;
      border-radius: 12px;
      border: 1px solid var(--card-border);
      background: linear-gradient(90deg, rgba(19,27,46,0.9) 25%, rgba(30,41,69,0.95) 50%, rgba(19,27,46,0.9) 75%);
      background-size: 200% 100%;
      animation: skeletonShimmer 1.4s ease-in-out infinite;
    }
    @keyframes skeletonShimmer {
      0% { background-position: 200% 0; }
      100% { background-position: -200% 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation-duration: 0.01ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.01ms !important;
        scroll-behavior: auto !important;
      }
    }
    .tag-salary { background: rgba(245, 158, 11, 0.1); color: var(--warning); }
    .apply-btn {
      white-space: nowrap;
      background: linear-gradient(135deg, #38bdf8, #6366f1);
      color: #fff;
      text-decoration: none;
      padding: 10px 18px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      display: inline-block;
    }

    .companies-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
      gap: 16px;
    }
    .company-card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .company-card.company-card-midwest {
      border: 1px solid rgba(244, 63, 94, 0.45);
      background: linear-gradient(135deg, rgba(244, 63, 94, 0.06), var(--card-bg));
      box-shadow: 0 4px 14px rgba(244, 63, 94, 0.06);
    }
    .company-header { display: flex; justify-content: space-between; align-items: center; }
    .company-name { font-size: 16px; font-weight: 700; color: #fff; text-decoration: none; }
    .company-badge {
      background: #1e293b;
      color: var(--text-muted);
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 4px;
    }
    .company-desc { font-size: 13px; color: var(--text-muted); flex: 1; }

    .tag-grade-founding { background: rgba(168, 85, 247, 0.2); color: #c084fc; border: 1px solid rgba(168, 85, 247, 0.4); font-weight: 700; }
    .tag-grade-lead { background: rgba(234, 179, 8, 0.15); color: #facc15; border: 1px solid rgba(234, 179, 8, 0.3); font-weight: 600; }
    .tag-grade-senior { background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); }
    .tag-grade-mid { background: rgba(45, 212, 191, 0.15); color: #2dd4bf; }
    .tag-grade-junior { background: rgba(52, 211, 153, 0.15); color: #34d399; }
    .tag-grade-newgrad { background: linear-gradient(135deg, rgba(16, 185, 129, 0.2), rgba(14, 165, 233, 0.2)); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.45); font-weight: 700; box-shadow: 0 0 8px rgba(16, 185, 129, 0.15); }
    .tag-cat { background: #1e1b4b; color: #a5b4fc; border: 1px solid #312e81; }

    .filter-controls {
      display: flex;
      gap: 10px;
      align-items: center;
      flex-wrap: wrap;
    }

    .pagination-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 16px 8px;
      margin-top: 20px;
      border-top: 1px solid var(--card-border);
      flex-wrap: wrap;
      gap: 12px;
    }
    .pagination-info {
      font-size: 13px;
      color: var(--text-muted);
    }
    .pagination-info strong {
      color: #fff;
    }
    .pagination-buttons {
      display: flex;
      gap: 6px;
      align-items: center;
    }
    .page-btn {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      color: var(--text-muted);
      padding: 6px 14px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .page-btn:hover:not(:disabled) {
      border-color: var(--primary);
      color: #fff;
      background: rgba(56, 189, 248, 0.1);
    }
    .page-btn.active {
      background: var(--primary);
      color: #0b0f19;
      border-color: var(--primary);
      font-weight: 700;
    }
    .page-btn:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }

    /* Auth & MCP & CV Styles */
    .header-btn {
      background: #1e293b;
      color: #38bdf8;
      border: 1px solid var(--card-border);
      padding: 6px 12px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all 0.2s;
    }
    .header-btn:hover {
      background: rgba(56, 189, 248, 0.15);
      border-color: var(--primary);
    }
    .header-btn-primary {
      background: linear-gradient(135deg, #0284c7, #2563eb);
      color: #fff;
      border: none;
      padding: 8px 16px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: transform 0.15s, opacity 0.15s;
    }
    .header-btn-primary:hover {
      opacity: 0.95;
      transform: translateY(-1px);
    }
    .header-btn-secondary {
      background: transparent;
      color: var(--text-muted);
      border: 1px solid var(--card-border);
      padding: 6px 10px;
      border-radius: 8px;
      font-size: 12px;
      cursor: pointer;
    }
    .header-btn-secondary:hover {
      color: #fff;
      border-color: #475569;
    }
    .user-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: rgba(56, 189, 248, 0.1);
      border: 1px solid rgba(56, 189, 248, 0.25);
      padding: 4px 12px;
      border-radius: 9999px;
      font-size: 13px;
      color: #e2e8f0;
    }
    .user-pill strong { color: var(--primary); }

    /* Subscription Banner */
    .subscription-banner {
      background: linear-gradient(90deg, rgba(56, 189, 248, 0.08) 0%, rgba(99, 102, 241, 0.08) 100%);
      border: 1px solid rgba(56, 189, 248, 0.25);
      border-radius: 12px;
      padding: 16px 20px;
      margin-bottom: 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      flex-wrap: wrap;
    }
    .sub-banner-content {
      display: flex;
      align-items: center;
      gap: 14px;
      flex: 1;
      min-width: 260px;
    }
    .sub-banner-icon {
      font-size: 24px;
      background: rgba(56, 189, 248, 0.15);
      border-radius: 10px;
      padding: 8px 12px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .sub-banner-text strong {
      font-size: 14.5px;
      color: #f8fafc;
      display: block;
      margin-bottom: 3px;
    }
    .sub-banner-text p {
      font-size: 12.5px;
      color: #94a3b8;
      margin: 0;
      line-height: 1.4;
    }
    .sub-banner-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .btn-sub-action {
      background: var(--primary);
      color: #0b1120;
      border: none;
      padding: 9px 18px;
      border-radius: 8px;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
      transition: all 0.2s;
      white-space: nowrap;
    }
    .btn-sub-action:hover {
      background: var(--primary-hover);
      transform: translateY(-1px);
    }
    .btn-sub-action.active {
      background: rgba(239, 68, 68, 0.15);
      color: #f87171;
      border: 1px solid rgba(239, 68, 68, 0.3);
    }
    .btn-sub-action.active:hover {
      background: rgba(239, 68, 68, 0.25);
    }

    /* Modals */
    .modal-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(9, 13, 22, 0.85);
      backdrop-filter: blur(5px);
      z-index: 1000;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .modal-backdrop.active {
      display: flex;
    }
    .modal-content {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 16px;
      width: 100%;
      max-width: 680px;
      max-height: 85vh;
      overflow-y: auto;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.8);
      padding: 24px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      position: relative;
    }
    .modal-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid var(--card-border);
      padding-bottom: 12px;
    }
    .modal-header h3 {
      font-size: 18px;
      font-weight: 700;
      color: #fff;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .modal-close-btn {
      background: transparent;
      border: none;
      color: var(--text-muted);
      font-size: 20px;
      cursor: pointer;
      padding: 4px 8px;
      border-radius: 6px;
    }
    .modal-close-btn:hover {
      color: #fff;
      background: #1e293b;
    }
    .code-snippet {
      background: #0b1120;
      border: 1px solid var(--card-border);
      border-radius: 8px;
      padding: 12px 14px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 12px;
      color: #93c5fd;
      position: relative;
      overflow-x: auto;
      white-space: pre;
    }
    .copy-chip-btn {
      position: absolute;
      top: 8px;
      right: 8px;
      background: #1e293b;
      color: #cbd5e1;
      border: 1px solid #334155;
      padding: 4px 8px;
      border-radius: 6px;
      font-size: 11px;
      cursor: pointer;
    }
    .copy-chip-btn:hover {
      background: var(--primary);
      color: #0b0f19;
    }
    .tailor-btn {
      background: linear-gradient(135deg, #a855f7, #6366f1);
      color: #fff;
      border: none;
      padding: 8px 14px;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all 0.2s;
    }
    .tailor-btn:hover {
      opacity: 0.92;
      transform: translateY(-1px);
    }
    .score-meter {
      display: flex;
      align-items: center;
      gap: 12px;
      background: #0b1120;
      border: 1px solid var(--card-border);
      padding: 12px 16px;
      border-radius: 10px;
    }
    .score-meter-bar {
      flex: 1;
      height: 10px;
      background: #1e293b;
      border-radius: 9999px;
      overflow: hidden;
    }
    .score-meter-fill {
      height: 100%;
      border-radius: 9999px;
      transition: width 0.6s cubic-bezier(0.4, 0, 0.2, 1);
    }
    .cv-card-item {
      background: #0b1120;
      border: 1px solid var(--card-border);
      border-radius: 10px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .tg-bot-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      background: linear-gradient(135deg, #2AABEE 0%, #229ED9 100%);
      color: #ffffff !important;
      text-decoration: none;
      font-weight: 700;
      font-size: 15px;
      padding: 14px 20px;
      border-radius: 10px;
      box-shadow: 0 4px 14px rgba(42, 171, 238, 0.4);
      transition: all 0.2s ease;
      cursor: pointer;
    }
    .tg-bot-btn:hover {
      transform: translateY(-1px);
      box-shadow: 0 6px 20px rgba(42, 171, 238, 0.6);
      background: linear-gradient(135deg, #38bdf8 0%, #2AABEE 100%);
    }
    .tg-sync-container {
      background: rgba(14, 165, 233, 0.08);
      border: 1px solid rgba(14, 165, 233, 0.25);
      border-radius: 10px;
      padding: 12px 16px;
      display: flex;
      align-items: center;
      gap: 14px;
      text-align: left;
    }
    .radar-spinner {
      width: 22px;
      height: 22px;
      border: 2px solid rgba(56, 189, 248, 0.2);
      border-top-color: #38bdf8;
      border-radius: 50%;
      animation: spin 1s linear infinite;
      flex-shrink: 0;
    }
    .quick-demo-btn {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.12);
      color: #cbd5e1;
      font-size: 11px;
      font-weight: 600;
      padding: 6px 12px;
      border-radius: 6px;
      cursor: pointer;
      transition: all 0.2s;
    }
    .quick-demo-btn:hover {
      background: rgba(255, 255, 255, 0.12);
      color: #fff;
      border-color: rgba(255, 255, 255, 0.25);
    }

    /* Synchronized Tag Cloud & CV Import Styles */
    .tag-cloud-wrapper {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    .tag-cloud-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 10px;
      border-radius: 9999px;
      font-size: 12px;
      font-weight: 600;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
      cursor: default;
      border: 1px solid transparent;
      user-select: none;
    }
    .tag-cloud-chip:hover {
      transform: translateY(-1px);
      box-shadow: 0 4px 10px rgba(0, 0, 0, 0.3);
    }
    .chip-cat-languages { background: rgba(6, 182, 212, 0.15); color: #67e8f9; border-color: rgba(6, 182, 212, 0.35); }
    .chip-cat-frameworks { background: rgba(59, 130, 246, 0.15); color: #93c5fd; border-color: rgba(59, 130, 246, 0.35); }
    .chip-cat-cloud_infra { background: rgba(168, 85, 247, 0.15); color: #d8b4fe; border-color: rgba(168, 85, 247, 0.35); }
    .chip-cat-ai_ml { background: rgba(244, 63, 94, 0.15); color: #fda4af; border-color: rgba(244, 63, 94, 0.35); }
    .chip-cat-database { background: rgba(16, 185, 129, 0.15); color: #6ee7b7; border-color: rgba(16, 185, 129, 0.35); }
    .chip-cat-architecture { background: rgba(245, 158, 11, 0.15); color: #fcd34d; border-color: rgba(245, 158, 11, 0.35); }
    .chip-cat-tools { background: rgba(99, 102, 241, 0.15); color: #a5b4fc; border-color: rgba(99, 102, 241, 0.35); }
    .chip-cat-other { background: rgba(148, 163, 184, 0.15); color: #cbd5e1; border-color: rgba(148, 163, 184, 0.35); }

    .chip-status-matched {
      background: rgba(16, 185, 129, 0.18);
      color: #34d399;
      border: 1px solid rgba(16, 185, 129, 0.4);
      box-shadow: 0 0 8px rgba(16, 185, 129, 0.15);
    }
    .chip-status-missing {
      background: rgba(245, 158, 11, 0.16);
      color: #fbbf24;
      border: 1px solid rgba(245, 158, 11, 0.4);
      cursor: pointer;
    }
    .chip-status-missing:hover {
      background: rgba(245, 158, 11, 0.28);
      border-color: #f59e0b;
      transform: translateY(-1px);
    }
    .chip-status-cv_only {
      background: rgba(56, 189, 248, 0.14);
      color: #38bdf8;
      border: 1px solid rgba(56, 189, 248, 0.3);
    }
    .chip-status-deprecated {
      background: rgba(239, 68, 68, 0.16);
      color: #f87171;
      border: 1px solid rgba(239, 68, 68, 0.4);
      text-decoration: line-through;
    }

    .file-dropzone {
      border: 2px dashed rgba(56, 189, 248, 0.35);
      border-radius: 12px;
      padding: 24px 16px;
      text-align: center;
      background: rgba(15, 23, 42, 0.5);
      transition: all 0.2s ease;
      cursor: pointer;
    }
    .file-dropzone:hover, .file-dropzone.dragover {
      border-color: var(--primary);
      background: rgba(56, 189, 248, 0.08);
      transform: scale(1.005);
    }
    .file-dropzone input[type="file"] {
      display: none;
    }
  </style>
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to job listings</a>
  <div class="container">
    <header>
      <div class="brand" style="display:flex;align-items:center;gap:12px;">
        <span class="brand-mark">${renderProjectLogo("offradarjob", { size: 22 })}</span>
        <div>
          <h1>OffRadarJob Gatherer</h1>
          <p>Direct-Hire Micro-Companies, US Hubs &amp; All-Type Remote Jobs</p>
        </div>
      </div>
      <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
        <a href="https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-job.yml" target="_blank" rel="noopener noreferrer" class="agent-link">${renderUiIcon("plus", { size: 14 })}<span>Submit a Job</span></a>
        <a href="/lists" class="agent-link">${renderUiIcon("layers", { size: 14 })}<span>Curated Lists</span></a>
        <a href="/api/public-data/manifest" class="agent-link">${renderUiIcon("database", { size: 14 })}<span>Open Data</span></a>
        <a href="/api/brand-icons" class="agent-link">${renderUiIcon("sparkles", { size: 14 })}<span>Icons API</span></a>
        <a href="/agents.html" class="agent-link">${renderUiIcon("terminal", { size: 14 })}<span>AI Agents / MCP</span></a>
        <div id="auth-section" style="display: flex; align-items: center; gap: 8px;">
          <!-- Populated by JS -->
        </div>
        ${adminLink}
        <div class="status-badge">
          <span class="status-dot"></span>
          Edge Active
        </div>
      </div>
    </header>
    <main id="main-content">

    <div class="midwest-banner">
      <div class="midwest-banner-text" style="display:flex;align-items:center;gap:12px;">
        <span class="stat-icon-badge" style="color:#fda4af;background:rgba(244,63,94,0.16);border-color:rgba(244,63,94,0.35);">${renderUiIcon("compass", { size: 16 })}</span>
        <div>
          <strong>All 5 US Tech Regions</strong> — Discover off-radar tech jobs from vetted micro-companies &amp; boutique studios: <strong>Midwest</strong> (Chicago, Indy, Twin Cities) &bull; <strong>West</strong> (SF Bay, Seattle, Portland) &bull; <strong>Northeast</strong> (NYC, Boston, Philly) &bull; <strong>South</strong> (Austin, Atlanta, Raleigh) &bull; <strong>Mountain</strong> (Denver, Salt Lake City).
        </div>
      </div>
      <span class="midwest-tag inline-ic">${renderUiIcon("globe", { size: 12 })}<span>US Nationwide + Midwest Priority</span></span>
    </div>

    <div class="stats-grid" id="stats-grid"${hasStats ? "" : " hidden"}>
      <div class="stat-card">
        <div class="stat-head">
          <span class="stat-label">Micro-Companies</span>
          <span class="stat-icon-badge">${renderUiIcon("building", { size: 15 })}</span>
        </div>
        <span class="stat-value" id="stat-companies">${hasStats ? ssrCount(stats!.companiesCount) : ""}</span>
      </div>
      <div class="stat-card">
        <div class="stat-head">
          <span class="stat-label">Tech Jobs</span>
          <span class="stat-icon-badge" style="color:#6ee7b7;background:rgba(16,185,129,0.12);border-color:rgba(16,185,129,0.28);">${renderUiIcon("briefcase", { size: 15 })}</span>
        </div>
        <span class="stat-value" id="stat-jobs">${hasStats ? ssrCount(stats!.jobsCount) : ""}</span>
      </div>
      <div class="stat-card">
        <div class="stat-head">
          <span class="stat-label">Senior / Founding</span>
          <span class="stat-icon-badge" style="color:#c4b5fd;background:rgba(168,85,247,0.12);border-color:rgba(168,85,247,0.28);">${renderUiIcon("sparkles", { size: 15 })}</span>
        </div>
        <span class="stat-value" id="stat-senior" style="color: #c084fc;">${hasStats ? ssrCount(stats!.seniorCount) : ""}</span>
      </div>
      <div class="stat-card">
        <div class="stat-head">
          <span class="stat-label">Midwest Focus</span>
          <span class="stat-icon-badge" style="color:#fda4af;background:rgba(244,63,94,0.12);border-color:rgba(244,63,94,0.28);">${renderUiIcon("compass", { size: 15 })}</span>
        </div>
        <span class="stat-value" id="stat-midwest" style="color: #fb7185;">${midwestPct}</span>
      </div>
    </div>

    <div id="market-analytics-strip" hidden style="margin: 12px 0 16px; padding: 14px 16px; border-radius: 12px; background: rgba(15, 23, 42, 0.72); border: 1px solid rgba(56, 189, 248, 0.22); display: flex; flex-wrap: wrap; gap: 14px; align-items: center; justify-content: space-between;">
      <div style="display: flex; flex-wrap: wrap; gap: 18px; align-items: center;">
        <div>
          <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted);">High-Conviction (80+)</div>
          <div id="mi-high-conviction" style="font-size: 18px; font-weight: 700; color: #34d399;"></div>
        </div>
        <div>
          <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted);">Avg Disclosed Salary</div>
          <div id="mi-avg-salary" style="font-size: 18px; font-weight: 700; color: #38bdf8;"></div>
        </div>
        <div>
          <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted);">Salary Bands</div>
          <div id="mi-salary-bands" style="font-size: 12px; color: var(--text-main);"></div>
        </div>
        <div>
          <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted);">Top Categories</div>
          <div id="mi-top-categories" style="font-size: 12px; color: var(--text-main);"></div>
        </div>
        <div>
          <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted);">Remote Roles</div>
          <div id="mi-remote-count" style="font-size: 18px; font-weight: 700; color: #c084fc;"></div>
        </div>
      </div>
      <div id="mi-engine-badge" style="font-size: 11px; padding: 4px 10px; border-radius: 999px; background: rgba(56, 189, 248, 0.12); border: 1px solid rgba(56, 189, 248, 0.35); color: #7dd3fc;"></div>
    </div>

    <div class="region-pills-bar" role="group" aria-label="Filter by region">
      <button type="button" class="region-pill active" id="pill-all" aria-pressed="true" onclick="setRegionFilter('all')">
        <span class="pill-dot" style="background: #38bdf8;"></span>
        <span class="inline-ic">${renderUiIcon("globe", { size: 13 })}<span>All US: <strong id="stat-reg-all">${hasStats ? ssrCount(stats!.jobsCount) : ""}</strong></span></span>
      </button>
      <button type="button" class="region-pill" id="pill-remote" aria-pressed="false" onclick="setRemoteScopeChip('all_remote')">
        <span class="pill-dot" style="background: #a855f7;"></span>
        <span class="inline-ic">${renderUiIcon("home-wifi", { size: 13 })}<span>All Remote<strong id="stat-reg-remote"></strong></span></span>
      </button>
      <button type="button" class="region-pill" id="pill-midwest" aria-pressed="false" onclick="setRegionFilter('midwest')">
        <span class="pill-dot" style="background: #f43f5e;"></span>
        <span class="inline-ic">${renderUiIcon("compass", { size: 13 })}<span>Midwest: <strong id="stat-reg-midwest">${ssrCount(rb?.midwest)}</strong></span></span>
      </button>
      <button type="button" class="region-pill" id="pill-west" aria-pressed="false" onclick="setRegionFilter('west')">
        <span class="pill-dot" style="background: #10b981;"></span>
        <span class="inline-ic">${renderUiIcon("map-pin", { size: 13 })}<span>West: <strong id="stat-reg-west">${ssrCount(rb?.west)}</strong></span></span>
      </button>
      <button type="button" class="region-pill" id="pill-northeast" aria-pressed="false" onclick="setRegionFilter('northeast')">
        <span class="pill-dot" style="background: #6366f1;"></span>
        <span class="inline-ic">${renderUiIcon("building", { size: 13 })}<span>Northeast: <strong id="stat-reg-northeast">${ssrCount(rb?.northeast)}</strong></span></span>
      </button>
      <button type="button" class="region-pill" id="pill-south" aria-pressed="false" onclick="setRegionFilter('south')">
        <span class="pill-dot" style="background: #f59e0b;"></span>
        <span class="inline-ic">${renderUiIcon("zap", { size: 13 })}<span>South: <strong id="stat-reg-south">${ssrCount(rb?.south)}</strong></span></span>
      </button>
      <button type="button" class="region-pill" id="pill-mountain" aria-pressed="false" onclick="setRegionFilter('mountain')">
        <span class="pill-dot" style="background: #06b6d4;"></span>
        <span class="inline-ic">${renderUiIcon("layers", { size: 13 })}<span>Mountain: <strong id="stat-reg-mountain">${ssrCount(rb?.mountain)}</strong></span></span>
      </button>
    </div>

    <div class="remote-chips-bar" role="group" aria-label="Remote work types">
      <button type="button" class="remote-chip" data-remote-chip="all_remote" aria-pressed="false" onclick="setRemoteScopeChip('all_remote')">${renderUiIcon("home-wifi", { size: 13 })}<span>All Remote</span></button>
      <button type="button" class="remote-chip" data-remote-chip="worldwide" aria-pressed="false" onclick="setRemoteScopeChip('worldwide')">${renderUiIcon("globe", { size: 13 })}<span>Worldwide / Anywhere</span></button>
      <button type="button" class="remote-chip" data-remote-chip="us_only" aria-pressed="false" onclick="setRemoteScopeChip('us_only')">${renderUiIcon("map-pin", { size: 13 })}<span>Remote US</span></button>
      <button type="button" class="remote-chip" data-remote-chip="americas" aria-pressed="false" onclick="setRemoteScopeChip('americas')">${renderUiIcon("compass", { size: 13 })}<span>Americas</span></button>
      <button type="button" class="remote-chip" data-remote-chip="emea_eu" aria-pressed="false" onclick="setRemoteScopeChip('emea_eu')">${renderUiIcon("globe", { size: 13 })}<span>EMEA / Europe</span></button>
      <button type="button" class="remote-chip" data-remote-chip="apac" aria-pressed="false" onclick="setRemoteScopeChip('apac')">${renderUiIcon("globe", { size: 13 })}<span>APAC</span></button>
      <button type="button" class="remote-chip" data-remote-chip="timezone_bound" aria-pressed="false" onclick="setRemoteScopeChip('timezone_bound')">${renderUiIcon("clock", { size: 13 })}<span>Timezone-Bound</span></button>
      <button type="button" class="remote-chip" data-remote-chip="hybrid" aria-pressed="false" onclick="setRemoteScopeChip('hybrid')">${renderUiIcon("building", { size: 13 })}<span>Hybrid</span></button>
      <button type="button" class="remote-chip" data-emp-chip="contract" aria-pressed="false" onclick="toggleEmploymentChip('contract')">${renderUiIcon("file-contract", { size: 13 })}<span>Contract / Freelance</span></button>
      <button type="button" class="remote-chip" data-emp-chip="part-time" aria-pressed="false" onclick="toggleEmploymentChip('part-time')">${renderUiIcon("clock", { size: 13 })}<span>Part-Time</span></button>
      <button type="button" class="remote-chip" id="toggle-nontech-btn" aria-pressed="false" onclick="toggleIncludeNonTech()">${renderUiIcon("sparkles", { size: 13 })}<span>Include Non-Tech</span></button>
    </div>

    ${seedIngest}

    <section class="filter-bar" aria-label="Job filters">
      <div class="nav-tabs" role="tablist" aria-label="Dashboard sections">
        <button type="button" role="tab" aria-selected="true" aria-controls="tab-jobs" class="tab-btn active" onclick="switchTab('jobs')">${renderUiIcon("briefcase", { size: 14 })}<span>Gathered Tech Jobs</span></button>
        <button type="button" role="tab" aria-selected="false" aria-controls="tab-companies" class="tab-btn" onclick="switchTab('companies')">${renderUiIcon("building", { size: 14 })}<span>Micro-Companies Directory</span></button>
        <button type="button" role="tab" aria-selected="false" aria-controls="tab-rerank" class="tab-btn" onclick="switchTab('rerank')">${renderUiIcon("zap", { size: 14 })}<span>Real-time JD Ranking &amp; Decision CV</span></button>
      </div>
      <div class="filter-controls">
        <input type="text" id="search-input" aria-label="Search roles, skills, or companies" placeholder="🔍 Search roles, tech, or companies... (press /)" class="region-select" style="min-width: 250px;" oninput="onSearchInput()" />
        <button type="button" id="quick-newgrad-btn" class="region-select" aria-pressed="false" onclick="toggleNewGradFilter()" style="background: rgba(16, 185, 129, 0.15); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.4); font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;">🎓 New Grad 2026/2027</button>
        <select id="remote-scope-filter" aria-label="Filter by remote work type" class="region-select" onchange="applyFilters()">
          <option value="all">🌐 All Work Modes</option>
          <option value="all_remote">🌐 All Remote &amp; Hybrid</option>
          <option value="worldwide">🌍 Worldwide / Anywhere</option>
          <option value="us_only">🇺🇸 Remote US Only</option>
          <option value="americas">🌎 Remote Americas</option>
          <option value="emea_eu">🇪🇺 Remote EMEA / Europe</option>
          <option value="apac">🌏 Remote APAC / Asia</option>
          <option value="timezone_bound">🕒 Timezone-Bound Remote</option>
          <option value="hybrid">🔀 Hybrid / Flexible</option>
          <option value="onsite">🏢 On-site / In-Office</option>
        </select>
        <select id="employment-type-filter" aria-label="Filter by employment type" class="region-select" onchange="applyFilters()">
          <option value="all">💼 All Job Types</option>
          <option value="full-time">Full-Time</option>
          <option value="part-time">Part-Time</option>
          <option value="contract">Contract / Freelance</option>
          <option value="internship">Internship</option>
          <option value="other">Other</option>
        </select>
        <select id="grade-filter" aria-label="Filter by seniority level" class="region-select" onchange="applyFilters()">
          <option value="all">🎓 All Grades / Seniority</option>
          <option value="founding">🚀 Founding / Principal</option>
          <option value="lead">👑 Lead / Staff</option>
          <option value="senior">💎 Senior</option>
          <option value="mid">⚡ Mid-Level</option>
          <option value="junior">🌱 Junior</option>
          <option value="new_grad">🎓 New Grad / Entry Level</option>
          <option value="intern">🐣 Intern</option>
        </select>
        <select id="tech-filter" class="region-select" onchange="applyFilters()">
          <option value="all">💻 All Tech Disciplines</option>
          <option value="ai_ml">🤖 AI / LLM & Data Scraping</option>
          <option value="backend_systems">⚙️ Backend & Systems (Rust/Go/Elixir)</option>
          <option value="frontend_ui">🎨 Frontend & UI/UX (React/Next.js)</option>
          <option value="devops_cloud">☁️ Cloud & DevOps (AWS/Cloudflare)</option>
          <option value="product_design">📐 Product Design & Systems</option>
        </select>
        <select id="stage-filter" class="region-select" onchange="applyFilters()">
          <option value="all">💰 All Valuation / Funding</option>
          <option value="bootstrapped">🪙 Bootstrapped / Profitable</option>
          <option value="seed">🌱 Pre-Seed / Seed</option>
          <option value="series_a">🚀 Series A</option>
          <option value="series_b">📈 Series B</option>
          <option value="growth">🦄 Growth / Series C+</option>
          <option value="acquired">🏛️ Acquired / Public</option>
        </select>
        <select id="dept-filter" class="region-select" onchange="applyFilters()">
          <option value="all">🏢 All Hiring Departments</option>
          <option value="Engineering">💻 Engineering & Tech</option>
          <option value="Product & Design">🎨 Product & Design</option>
          <option value="Growth & Marketing">📈 Growth & Marketing</option>
          <option value="Sales">💼 Sales & BD</option>
          <option value="Operations & Support">⚙️ Operations & Support</option>
          <option value="Finance & Legal">⚖️ Finance & Legal</option>
          <option value="People & HR">👥 People & HR</option>
        </select>
        <select id="region-filter" class="region-select" onchange="applyFilters()">
          <option value="all" selected>🌐 All US & Remote (All 5 Regions)</option>
          <option value="midwest">📍 US-Midwest (IL, IN, WI, MN, OH...)</option>
          <option value="west">🌲 US-West (CA, WA, OR, NV...)</option>
          <option value="northeast">🗽 US-Northeast (NY, MA, PA, NJ...)</option>
          <option value="south">☀️ US-South (TX, FL, GA, NC, VA...)</option>
          <option value="mountain">🏔️ US-Mountain (CO, UT, AZ, ID...)</option>
          <option value="remote">🏠 100% Remote US</option>
        </select>
        <select id="state-filter" class="region-select" onchange="applyFilters()">
          <option value="all">🇺🇸 All States (50 States & DC)</option>
          <optgroup label="📍 US-Midwest (12)">
            <option value="IL">Illinois (IL - Chicago)</option>
            <option value="IN">Indiana (IN - Indianapolis, Carmel)</option>
            <option value="WI">Wisconsin (WI - Madison, Milwaukee)</option>
            <option value="MN">Minnesota (MN - Minneapolis, St. Paul)</option>
            <option value="OH">Ohio (OH - Columbus, Cincinnati)</option>
            <option value="MI">Michigan (MI - Detroit, Ann Arbor)</option>
            <option value="MO">Missouri (MO - St. Louis, Kansas City)</option>
            <option value="IA">Iowa (IA - Des Moines)</option>
            <option value="KS">Kansas (KS - Wichita, Overland Park)</option>
            <option value="NE">Nebraska (NE - Omaha, Lincoln)</option>
            <option value="ND">North Dakota (ND - Fargo)</option>
            <option value="SD">South Dakota (SD - Sioux Falls)</option>
          </optgroup>
          <optgroup label="🌲 US-West (6)">
            <option value="CA">California (CA - SF Bay, Silicon Valley, LA)</option>
            <option value="WA">Washington (WA - Seattle, Bellevue)</option>
            <option value="OR">Oregon (OR - Portland)</option>
            <option value="NV">Nevada (NV - Las Vegas, Reno)</option>
            <option value="HI">Hawaii (HI - Honolulu)</option>
            <option value="AK">Alaska (AK - Anchorage)</option>
          </optgroup>
          <optgroup label="🗽 US-Northeast (9)">
            <option value="NY">New York (NY - NYC, Brooklyn)</option>
            <option value="MA">Massachusetts (MA - Boston, Cambridge)</option>
            <option value="PA">Pennsylvania (PA - Philadelphia, Pittsburgh)</option>
            <option value="NJ">New Jersey (NJ - Hoboken, Jersey City)</option>
            <option value="CT">Connecticut (CT - Stamford, New Haven)</option>
            <option value="RI">Rhode Island (RI - Providence)</option>
            <option value="VT">Vermont (VT - Burlington)</option>
            <option value="NH">New Hampshire (NH - Manchester)</option>
            <option value="ME">Maine (ME - Portland)</option>
          </optgroup>
          <optgroup label="☀️ US-South (16 + DC)">
            <option value="TX">Texas (TX - Austin, Dallas, Houston)</option>
            <option value="FL">Florida (FL - Miami, Tampa, Orlando)</option>
            <option value="GA">Georgia (GA - Atlanta)</option>
            <option value="NC">North Carolina (NC - Raleigh, Charlotte)</option>
            <option value="VA">Virginia (VA - Arlington, Richmond)</option>
            <option value="DC">Washington, D.C. (DC)</option>
            <option value="MD">Maryland (MD - Baltimore, Bethesda)</option>
            <option value="TN">Tennessee (TN - Nashville)</option>
            <option value="SC">South Carolina (SC - Charleston)</option>
            <option value="AL">Alabama (AL - Birmingham, Huntsville)</option>
            <option value="LA">Louisiana (LA - New Orleans)</option>
            <option value="KY">Kentucky (KY - Louisville)</option>
            <option value="OK">Oklahoma (OK - Tulsa, OKC)</option>
            <option value="AR">Arkansas (AR - Bentonville)</option>
            <option value="MS">Mississippi (MS - Jackson)</option>
            <option value="WV">West Virginia (WV - Morgantown)</option>
            <option value="DE">Delaware (DE - Wilmington)</option>
          </optgroup>
          <optgroup label="🏔️ US-Mountain (7)">
            <option value="CO">Colorado (CO - Denver, Boulder)</option>
            <option value="UT">Utah (UT - Salt Lake City, Lehi)</option>
            <option value="AZ">Arizona (AZ - Phoenix, Scottsdale)</option>
            <option value="ID">Idaho (ID - Boise)</option>
            <option value="NM">New Mexico (NM - Albuquerque)</option>
            <option value="MT">Montana (MT - Bozeman)</option>
            <option value="WY">Wyoming (WY - Cheyenne)</option>
          </optgroup>
        </select>
      </div>
    </section>

    <div id="tab-jobs" class="tab-content active" role="tabpanel">
      <!-- Candidate Proactive Notification Banner -->
      <div id="subscription-banner" class="subscription-banner">
        <div class="sub-banner-content">
          <div class="sub-banner-icon">🔔</div>
          <div class="sub-banner-text">
            <strong>Daily Direct-Hire Morning Digest</strong>
            <p id="sub-banner-desc">Receive top 5 curated unlisted jobs automatically via Telegram or query from your AI Agent daily.</p>
          </div>
        </div>
        <div class="sub-banner-actions" id="sub-banner-actions">
          <button type="button" class="btn-sub-action" onclick="toggleDashboardSubscription()">⚡ Subscribe via Telegram</button>
        </div>
      </div>

      <div id="filter-summary-bar" class="filter-summary-bar" aria-live="polite">
        <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
          <span id="filter-results-summary">Loading open roles...</span>
          <span id="active-filter-chips" style="display: inline-flex; flex-wrap: wrap; gap: 6px;"></span>
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
          <button type="button" id="saved-only-btn" class="action-chip-btn" aria-pressed="false" onclick="toggleSavedFilter()">☆ Saved (<span id="saved-count">0</span>)</button>
          <button type="button" id="clear-filters-btn" class="action-chip-btn" hidden onclick="clearAllFilters()">Clear all filters</button>
        </div>
      </div>

      <div id="jobs-container" class="job-list">
        <div class="skeleton-card" aria-hidden="true"></div>
        <div class="skeleton-card" aria-hidden="true"></div>
        <div class="skeleton-card" aria-hidden="true"></div>
      </div>
      <div id="jobs-pagination" class="pagination-bar"></div>
    </div>

    <div id="tab-companies" class="tab-content">
      <div id="companies-container" class="companies-grid">
        <p style="color: var(--text-muted); padding: 32px; text-align: center; grid-column: 1/-1;">Click to load companies directory...</p>
      </div>
      <div id="companies-pagination" class="pagination-bar"></div>
    </div>

    <!-- Tab 4: Real-time JD Reranking Report & Cloudflare Decision CV Optimizer -->
    <div id="tab-rerank" class="tab-content">
      <!-- Live Real-Time Banner & Stats -->
      <div style="background: linear-gradient(135deg, rgba(56, 189, 248, 0.1), rgba(168, 85, 247, 0.1)); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 12px; padding: 20px; margin-bottom: 24px;">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 16px;">
          <div>
            <h3 style="font-size: 18px; font-weight: 700; color: #fff; display: flex; align-items: center; gap: 8px;">
              <span>⚡ Continuous Job Description Reranking</span>
              <span class="status-badge" style="font-size: 11px; padding: 3px 10px;"><span class="status-dot"></span> REAL-TIME EDGE PULSE</span>
            </h3>
            <p style="font-size: 13px; color: var(--text-muted); margin-top: 4px;" id="rerank-market-summary">
              Analyzing real-time market demand velocity, freshness decay, and target employer groups.
            </p>
          </div>
          <button onclick="fetchRealtimeRerankReport()" class="region-select" style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); cursor: pointer; padding: 8px 16px; font-weight: 600;">
            🔄 Refresh Ranking
          </button>
        </div>

        <!-- Metric Pulse Cards -->
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px;">
          <div style="background: rgba(15, 23, 42, 0.6); border: 1px solid var(--card-border); border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); letter-spacing: 0.05em;">Total Analyzed JDs</div>
            <div style="font-size: 22px; font-weight: 700; color: #38bdf8; margin-top: 4px;" id="rerank-stat-total">—</div>
          </div>
          <div style="background: rgba(15, 23, 42, 0.6); border: 1px solid var(--card-border); border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); letter-spacing: 0.05em;">Top Demanded Stack</div>
            <div style="font-size: 16px; font-weight: 600; color: #a855f7; margin-top: 6px;" id="rerank-stat-top-skill">—</div>
          </div>
          <div style="background: rgba(15, 23, 42, 0.6); border: 1px solid var(--card-border); border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); letter-spacing: 0.05em;">Leading Employer Group</div>
            <div style="font-size: 16px; font-weight: 600; color: #34d399; margin-top: 6px;" id="rerank-stat-top-group">—</div>
          </div>
        </div>
      </div>

      <!-- Trending Skills Bar -->
      <div style="background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 12px; padding: 16px 20px; margin-bottom: 24px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; flex-wrap: wrap; gap: 8px;">
          <div style="font-size: 13px; font-weight: 700; color: #e2e8f0; display: flex; align-items: center; gap: 6px;">
            <span>📈 High-Demand Keywords & Skills Velocity Across JDs:</span>
          </div>
          <button onclick="openSyncTagCloudModal()" class="header-btn" style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); font-size: 12px; padding: 4px 12px;">
            ☁️ Compare Market Tag Cloud with My CV
          </button>
        </div>
        <div id="rerank-trending-skills" style="display: flex; flex-wrap: wrap; gap: 8px;">
          <span style="color: var(--text-muted); font-size: 12px;">Loading trending skills...</span>
        </div>
      </div>

      <!-- CV Optimization Tool Section (Decision API) -->
      <div style="background: linear-gradient(135deg, rgba(168, 85, 247, 0.08), rgba(56, 189, 248, 0.08)); border: 1px solid rgba(168, 85, 247, 0.3); border-radius: 12px; padding: 20px; margin-bottom: 24px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; flex-wrap: wrap; gap: 10px;">
          <div>
            <h4 style="font-size: 16px; font-weight: 700; color: #fff; display: flex; align-items: center; gap: 8px;">
              <span>🎯 Cloudflare Decision API — Multi-Version CV Optimizer</span>
              <span style="font-size: 11px; background: rgba(168, 85, 247, 0.2); color: #c084fc; padding: 2px 8px; border-radius: 6px; font-weight: 600;">AI DECISION ENGINE</span>
            </h4>
            <p style="font-size: 13px; color: var(--text-muted); margin-top: 4px;">
              Suggests precise additions and removals into your CV tailored to specific employer target groups.
            </p>
          </div>
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px;">
          <div>
            <label style="display: block; font-size: 12px; font-weight: 600; color: #cbd5e1; margin-bottom: 6px;">
              1. Select Target Group (Employer Archetype):
            </label>
            <select id="decision-target-group" class="region-select" style="width: 100%; padding: 10px;">
              <option value="early_stage_startups">🚀 Early-Stage Startups & Stealth (Agility, Full-stack, MVP)</option>
              <option value="scaleups_growth">💎 High-Growth Scale-Ups (Distributed Systems, Scale, CI/CD)</option>
              <option value="ai_first_innovators">🤖 AI-First & LLM Innovators (Workers AI, Agents, MCP, RAG)</option>
              <option value="midwest_regional">🌾 US-Midwest Regional Tech (Chicago, Stability, Clean Code)</option>
              <option value="new_grad_junior">🌱 New Grad & Junior Tech (CS Foundations, Projects, Learning)</option>
              <option value="remote_first_boutique">🏠 Remote-First Boutique Studios (Async, Craftsmanship)</option>
            </select>
          </div>
          <div>
            <label style="display: block; font-size: 12px; font-weight: 600; color: #cbd5e1; margin-bottom: 6px;">
              2. Use Base CV:
            </label>
            <select id="decision-base-cv" class="region-select" style="width: 100%; padding: 10px;" onchange="onDecisionBaseCvChange()">
              <option value="sample">📝 Standard CV Template (Default)</option>
            </select>
          </div>
        </div>

        <div style="margin-bottom: 16px;">
          <label style="display: block; font-size: 12px; font-weight: 600; color: #cbd5e1; margin-bottom: 6px;">
            Current CV Content (Markdown):
          </label>
          <textarea id="decision-cv-content" style="width: 100%; height: 130px; background: rgba(15, 23, 42, 0.8); border: 1px solid var(--card-border); border-radius: 8px; color: #e2e8f0; font-family: 'JetBrains Mono', monospace; font-size: 12px; padding: 10px; resize: vertical;" placeholder="# Jane Doe - Software Engineer&#10;&#10;## Experience&#10;- Software Engineer building web apps...&#10;&#10;## Skills&#10;TypeScript, React, Python, Docker"></textarea>
        </div>

        <div style="display: flex; gap: 12px; align-items: center; flex-wrap: wrap;">
          <button id="btn-run-decision" onclick="runDecisionOptimization()" class="region-select" style="background: linear-gradient(135deg, #38bdf8, #a855f7); color: #fff; font-weight: 700; border: none; padding: 10px 24px; cursor: pointer; border-radius: 8px;">
            ⚡ Analyze & Optimize with Decision API
          </button>
          <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-muted); cursor: pointer;">
            <input type="checkbox" id="decision-save-checkbox" checked /> Automatically save new version to My CVs
          </label>
        </div>

        <!-- Decision Results Container -->
        <div id="decision-results-container" style="display: none; margin-top: 20px; border-top: 1px solid rgba(168, 85, 247, 0.2); padding-top: 20px;">
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; margin-bottom: 16px;">
            <!-- Match Score Box -->
            <div style="background: rgba(15, 23, 42, 0.7); border: 1px solid var(--card-border); border-radius: 10px; padding: 16px;">
              <div style="font-size: 12px; color: var(--text-muted); text-transform: uppercase;">Projected Match Score</div>
              <div style="display: flex; align-items: baseline; gap: 10px; margin-top: 8px;">
                <span style="font-size: 28px; font-weight: 800; color: #94a3b8;" id="decision-current-score"></span>
                <span style="font-size: 18px; color: var(--text-muted);">➔</span>
                <span style="font-size: 32px; font-weight: 800; color: #34d399;" id="decision-projected-score"></span>
              </div>
            </div>

            <!-- Strategy Box -->
            <div style="background: rgba(15, 23, 42, 0.7); border: 1px solid var(--card-border); border-radius: 10px; padding: 16px;">
              <div style="font-size: 12px; color: var(--text-muted); text-transform: uppercase;">Positioning Strategy</div>
              <p style="font-size: 13px; color: #cbd5e1; margin-top: 8px; line-height: 1.5;" id="decision-strategy-text"></p>
            </div>
          </div>

          <!-- Additions & Removals Cards -->
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px;">
            <!-- Additions -->
            <div style="background: rgba(16, 185, 129, 0.06); border: 1px solid rgba(16, 185, 129, 0.3); border-radius: 10px; padding: 16px;">
              <h5 style="color: #34d399; font-size: 14px; font-weight: 700; margin-bottom: 10px; display: flex; align-items: center; gap: 6px;">
                <span>✅ RECOMMENDED ADDITIONS:</span>
              </h5>
              <div id="decision-additions-list" style="display: flex; flex-direction: column; gap: 10px;"></div>
            </div>

            <!-- Removals -->
            <div style="background: rgba(239, 68, 68, 0.06); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 10px; padding: 16px;">
              <h5 style="color: #f87171; font-size: 14px; font-weight: 700; margin-bottom: 10px; display: flex; align-items: center; gap: 6px;">
                <span>❌ RECOMMENDED REMOVALS:</span>
              </h5>
              <div id="decision-removals-list" style="display: flex; flex-direction: column; gap: 10px;"></div>
            </div>
          </div>

          <!-- Optimized CV Preview -->
          <div style="background: rgba(15, 23, 42, 0.7); border: 1px solid var(--card-border); border-radius: 10px; padding: 16px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
              <span style="font-size: 13px; font-weight: 700; color: #fff;">📄 Optimized CV Content (Markdown):</span>
              <button onclick="copyOptimizedCv()" class="region-select" style="background: rgba(56, 189, 248, 0.2); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.4); cursor: pointer; padding: 4px 12px; font-size: 12px;">
                📋 Copy CV Markdown
              </button>
            </div>
            <textarea id="decision-optimized-output" style="width: 100%; height: 180px; background: #0b1120; border: 1px solid var(--card-border); border-radius: 8px; color: #a5f3fc; font-family: 'JetBrains Mono', monospace; font-size: 12px; padding: 10px; resize: vertical;" readonly></textarea>
          </div>
        </div>
      </div>

      <!-- Real-Time Top Ranked JDs Table -->
      <div style="background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 12px; padding: 20px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; flex-wrap: wrap; gap: 10px;">
          <h4 style="font-size: 16px; font-weight: 700; color: #fff;">
            🏆 Real-Time Job Description Leaderboard (Top Micro-Companies)
          </h4>
          <div style="display: flex; gap: 8px;">
            <select id="rerank-group-filter" class="region-select" onchange="onRerankGroupFilterChange()">
              <option value="all">All Target Groups</option>
              <option value="early_stage_startups">🚀 Early-Stage Startups</option>
              <option value="scaleups_growth">💎 Scale-Ups</option>
              <option value="ai_first_innovators">🤖 AI-First Innovators</option>
              <option value="midwest_regional">🌾 US-Midwest Tech</option>
              <option value="new_grad_junior">🌱 New Grad & Junior</option>
              <option value="remote_first_boutique">🏠 Remote Boutique</option>
            </select>
          </div>
        </div>

        <div id="rerank-jobs-container" style="display: flex; flex-direction: column; gap: 12px;">
          <p style="color: var(--text-muted); text-align: center; padding: 24px;">Click to load real-time ranking...</p>
        </div>
      </div>
    </div>

  </div>

  <!-- Modal 1: Telegram Bot Login -->
  <div id="modal-login" class="modal-backdrop">
    <div class="modal-content" style="max-width: 480px; text-align: center;">
      <div class="modal-header" style="justify-content: space-between;">
        <h3 style="display: flex; align-items: center; gap: 8px;">
          <span style="font-size: 22px;">✈️</span> Log in via Telegram Bot
        </h3>
        <button class="modal-close-btn" onclick="closeModal('modal-login')">✕</button>
      </div>

      <p style="font-size: 13px; color: var(--text-muted); margin: 0 0 16px 0; text-align: left; line-height: 1.5;">
        One-click authentication via <strong>Telegram Bot</strong> to automatically receive your free <strong>Personal MCP API Token</strong> (for Cursor, Claude Desktop, Antigravity) and unlock multi-version CV storage tailored per JD.
      </p>

      <!-- Primary Action: Open Bot Button -->
      <div style="margin-bottom: 16px;">
        <a id="tg-bot-link" href="#" target="_blank" rel="noopener noreferrer" class="tg-bot-btn" onclick="onOpenBotClicked()">
          <span style="font-size: 20px;">✈️</span> Open Telegram Bot to Log In
        </a>
      </div>

      <!-- Live Sync Radar Box -->
      <div id="tg-sync-box" class="tg-sync-container">
        <div class="radar-spinner"></div>
        <div>
          <div id="tg-sync-title" style="font-weight: 600; font-size: 13px; color: #38bdf8;">
            Initializing bot connection session...
          </div>
          <div id="tg-sync-subtitle" style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">
            After opening the bot, simply press the [Start] button!
          </div>
        </div>
      </div>

      <!-- Divider with QR option -->
      <div style="display: flex; align-items: center; margin: 18px 0 14px 0; color: #475569; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px;">
        <div style="flex: 1; height: 1px; background: rgba(255,255,255,0.08);"></div>
        <span style="padding: 0 10px; color: var(--text-muted);">Or scan the QR code with your phone</span>
        <div style="flex: 1; height: 1px; background: rgba(255,255,255,0.08);"></div>
      </div>

      <div style="display: flex; justify-content: center; margin-bottom: 14px;">
        <div style="background: white; padding: 8px; border-radius: 12px; display: inline-block; box-shadow: 0 4px 12px rgba(0,0,0,0.3);">
          <img id="tg-qr-img" src="" alt="Telegram Login QR Code" style="width: 140px; height: 140px; display: block;" />
        </div>
      </div>

      <!-- Instant 1-click Demo / Test Fallback -->
      <div style="padding-top: 12px; border-top: 1px solid rgba(255,255,255,0.06); display: flex; justify-content: space-between; align-items: center;">
        <span style="font-size: 11px; color: var(--text-muted);">Can't access Telegram right now?</span>
        <button onclick="quickDemoLogin()" class="quick-demo-btn" id="btn-quick-demo">
          ⚡ One-click Demo Login
        </button>
      </div>
    </div>
  </div>

  <!-- Modal 2: MCP Server Configuration -->
  <div id="modal-mcp" class="modal-backdrop">
    <div class="modal-content" style="max-width: 720px;">
      <div class="modal-header">
        <h3><span>🔌</span> Your Personal MCP Server Config</h3>
        <button class="modal-close-btn" onclick="closeModal('modal-mcp')">✕</button>
      </div>
      <p style="font-size: 13px; color: var(--text-muted);">
        Connect OffRadarJob as a Model Context Protocol (MCP) server directly into <strong>Cursor</strong>, <strong>Claude Desktop</strong>, <strong>Antigravity</strong>, or <strong>Windsurf</strong>. Query live unlisted jobs and tailor your CVs in conversation!
      </p>
      
      <div style="display: flex; flex-direction: column; gap: 8px;">
        <label style="font-size: 12px; font-weight: 600; color: #cbd5e1;">Your MCP Endpoint (HTTP POST / SSE):</label>
        <div class="code-snippet" id="mcp-endpoint-box">
          <button class="copy-chip-btn" onclick="copySnippet('mcp-endpoint-val')">Copy</button>
          <span id="mcp-endpoint-val">https://jobs.ai-kit.net/mcp</span>
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 8px;">
        <label style="font-size: 12px; font-weight: 600; color: #cbd5e1;">Your Secret API Bearer Token:</label>
        <div class="code-snippet" id="mcp-token-box">
          <button class="copy-chip-btn" onclick="copySnippet('mcp-token-val')">Copy</button>
          <span id="mcp-token-val">orp_...</span>
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 8px;">
        <label style="font-size: 12px; font-weight: 600; color: #cbd5e1;">1-Click Cursor Configuration (<code>.cursor/mcp.json</code>):</label>
        <div class="code-snippet" id="mcp-cursor-snippet">
          <button class="copy-chip-btn" onclick="copySnippet('cursor-json-val')">Copy JSON</button>
          <span id="cursor-json-val"></span>
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 8px;">
        <label style="font-size: 12px; font-weight: 600; color: #cbd5e1;">Claude Desktop Config (<code>claude_desktop_config.json</code> via mcp-proxy):</label>
        <div class="code-snippet" id="mcp-claude-snippet">
          <button class="copy-chip-btn" onclick="copySnippet('claude-json-val')">Copy JSON</button>
          <span id="claude-json-val"></span>
        </div>
      </div>

      <div style="background: rgba(168, 85, 247, 0.08); border: 1px solid rgba(168, 85, 247, 0.25); border-radius: 8px; padding: 12px; font-size: 12px; color: #d8b4fe; line-height: 1.6;">
        <strong>No-Login Public Read-Only + 18 MCP 2026-07-28 Tools</strong> (stateless, server card at <code>/.well-known/mcp/server-card.json</code>, guide at <a href="/agents.html" style="color: #7dd3fc;">/agents.html</a>): Public read-only tools (<code>search_jobs</code>, <code>get_job_details</code>, <code>list_companies</code>, <code>list_target_groups</code>, <code>get_realtime_jd_ranking_report</code>, <code>query_market_analytics</code> via <code>rul-sqlite</code> v0.3.0 WASM, and public <code>batch_execute</code>) work without a token. Sign in for personal CV, alert, subscription, profile, and feedback tools (<code>list_user_cvs</code>, <code>tailor_cv_for_job</code>, <code>save_cv_version</code>, <code>submit_llm_feedback</code>, <code>get_daily_digest</code>, <code>manage_job_subscription</code>, <code>optimize_cv_with_decision_api</code>, <code>rank_jobs_for_profile</code>, <code>save_candidate_profile</code>, <code>save_job_filter</code>, <code>list_new_match_alerts</code>).
      </div>

      <!-- AI System Prompt & Proactive Feedback Protocol -->
      <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 4px;">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <label style="font-size: 12px; font-weight: 600; color: #38bdf8;">🤖 Recommended AI System Prompt (Cursor / Claude / Antigravity / Windsurf):</label>
          <span style="font-size: 11px; color: var(--text-muted);">Enables Proactive Feedback Protocol</span>
        </div>
        <div class="code-snippet" style="max-height: 160px; overflow-y: auto;">
          <button class="copy-chip-btn" onclick="copySnippet('mcp-prompt-val')">Copy Prompt</button>
          <pre id="mcp-prompt-val" style="white-space: pre-wrap; font-family: 'JetBrains Mono', monospace; font-size: 11px; color: #cbd5e1; margin: 0;"></pre>
        </div>
      </div>

      <!-- Interactive LLM Feedback & Signal History -->
      <div style="background: #0b1120; border: 1px solid var(--card-border); border-radius: 8px; padding: 14px; margin-top: 6px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <h4 style="font-size: 13px; font-weight: 600; color: #f8fafc; display: flex; align-items: center; gap: 6px;">
            <span>💡</span> Proactive Signals Sent by Your AI
          </h4>
          <button class="copy-chip-btn" style="position: static; font-size: 11px; padding: 3px 8px;" onclick="loadUserFeedbacks()">🔄 Refresh</button>
        </div>
        <p style="font-size: 12px; color: var(--text-muted); margin-bottom: 10px;">
          When your AI agent detects broken links, candidate skill shortages, or unlisted startup opportunities, it proactively logs feedback here.
        </p>
        <div id="user-feedbacks-container" style="max-height: 140px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px;">
          <div style="font-size: 12px; color: var(--text-muted); text-align: center; padding: 8px;">Loading feedback signals...</div>
        </div>

        <!-- Quick Direct Feedback Form -->
        <div style="margin-top: 10px; padding-top: 10px; border-top: 1px dashed rgba(255, 255, 255, 0.1);">
          <div style="display: flex; gap: 8px; align-items: center;">
            <select id="user-quick-fb-type" style="background: #131b2e; border: 1px solid var(--card-border); color: #cbd5e1; padding: 6px 10px; border-radius: 6px; font-size: 12px;">
              <option value="broken_link">🚨 Broken Link</option>
              <option value="user_preference">🎯 Missing Role/Skill</option>
              <option value="job_relevance">📋 Job Relevance</option>
              <option value="general_suggestion">💡 Suggestion</option>
            </select>
            <input type="text" id="user-quick-fb-text" placeholder="Share quick feedback with the OffRadar team..." style="flex: 1; background: #131b2e; border: 1px solid var(--card-border); color: #fff; padding: 6px 12px; border-radius: 6px; font-size: 12px;" />
            <button onclick="submitQuickUserFeedback()" class="header-btn-primary" style="padding: 6px 12px; font-size: 12px; white-space: nowrap;">Send</button>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal 3: My Stored CV Versions -->
  <div id="modal-my-cvs" class="modal-backdrop">
    <div class="modal-content" style="max-width: 740px;">
      <div class="modal-header">
        <h3><span>📄</span> My CV Versions</h3>
        <button class="modal-close-btn" onclick="closeModal('modal-my-cvs')">✕</button>
      </div>
      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px;">
        <p style="font-size: 13px; color: var(--text-muted); margin: 0;">
          Manage master CVs, customized versions, and analyze <strong>Tag Clouds</strong> synchronized with employer JDs.
        </p>
        <div style="display: flex; gap: 8px;">
          <button onclick="toggleImportCvSection()" class="header-btn" style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3);">📁 Import File CV</button>
          <button onclick="toggleNewCvForm()" class="header-btn">+ Add New CV</button>
        </div>
      </div>

      <!-- Import CV File Section (hidden by default) -->
      <div id="cv-import-section" style="display: none; background: #0b1120; border: 1px solid rgba(56, 189, 248, 0.3); border-radius: 10px; padding: 16px; flex-direction: column; gap: 12px;">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <h4 style="font-size: 14px; font-weight: 700; color: #fff; display: flex; align-items: center; gap: 6px;">
            <span>📁</span> Import Document & Synchronized Tag Cloud Analysis
          </h4>
          <span style="font-size: 11px; background: rgba(56, 189, 248, 0.15); color: #38bdf8; padding: 2px 8px; border-radius: 6px;">PDF • DOCX • TXT • MD • JSON</span>
        </div>
        <p style="font-size: 12px; color: var(--text-muted); margin: 0;">
          Drag & drop your resume file or browse to extract skills, compute weights, and display a synchronized Tag Cloud.
        </p>

        <!-- Dropzone -->
        <div id="cv-file-dropzone" class="file-dropzone" onclick="document.getElementById('cv-file-input').click()" ondragover="handleDragOver(event)" ondragleave="handleDragLeave(event)" ondrop="handleDrop(event)">
          <div style="font-size: 32px; margin-bottom: 8px;">📄</div>
          <div style="font-size: 13px; font-weight: 600; color: #e2e8f0;" id="dropzone-label">
            Drop your CV file here or <span style="color: var(--primary); text-decoration: underline;">click to browse</span>
          </div>
          <div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">
            Supports PDF, Microsoft Word (.docx), Markdown (.md), Plain Text (.txt), and JSON (.json)
          </div>
          <input type="file" id="cv-file-input" accept=".pdf,.docx,.txt,.md,.json,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown,application/json" onchange="handleCvFileChosen(event)" />
        </div>

        <div id="selected-file-badge" style="display: none; background: rgba(56, 189, 248, 0.1); border: 1px solid rgba(56, 189, 248, 0.3); border-radius: 8px; padding: 8px 12px; align-items: center; justify-content: space-between;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-size: 16px;">📎</span>
            <div>
              <div id="selected-file-name" style="font-size: 13px; font-weight: 600; color: #fff;"></div>
              <div id="selected-file-size" style="font-size: 11px; color: var(--text-muted);"></div>
            </div>
          </div>
          <button onclick="clearSelectedCvFile()" style="background: transparent; border: none; color: #f87171; cursor: pointer; font-size: 16px;">✕</button>
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
          <div>
            <label style="font-size: 11px; font-weight: 600; color: #cbd5e1; display: block; margin-bottom: 4px;">CV Version Title (optional):</label>
            <input type="text" id="import-cv-title" placeholder="e.g. Master Fullstack 2026" style="width: 100%;" />
          </div>
          <div>
            <label style="font-size: 11px; font-weight: 600; color: #cbd5e1; display: block; margin-bottom: 4px;">Target Role (optional):</label>
            <input type="text" id="import-cv-role" placeholder="e.g. Senior Backend Engineer" style="width: 100%;" />
          </div>
        </div>

        <div>
          <label style="font-size: 11px; font-weight: 600; color: #cbd5e1; display: block; margin-bottom: 4px;">Target Employer Group Archetype:</label>
          <select id="import-cv-target-group" class="region-select" style="width: 100%;">
            <option value="early_stage_startups">🚀 Early-Stage Startups & Stealth (Agility, MVP, Fullstack)</option>
            <option value="scaleups_growth">📈 Scale-ups & Growth Tech (Microservices, Reliability, Scale)</option>
            <option value="ai_first_innovators">🤖 DeepTech & AI-First Innovators (PyTorch, LLM, Agents, RAG)</option>
            <option value="midwest_regional">🌾 Midwest Regional Hubs (Boutique, Long-term, High Impact)</option>
            <option value="new_grad_junior">🌱 High-Potential Junior & New Grad (Core Foundations)</option>
            <option value="remote_first_boutique">🌍 Remote-First Boutique Micro-Companies (Asynchronous)</option>
          </select>
        </div>

        <div style="display: flex; gap: 8px; justify-content: flex-end; align-items: center; margin-top: 4px;">
          <button onclick="toggleImportCvSection()" class="header-btn-secondary">Close</button>
          <button id="btn-upload-import-cv" onclick="uploadAndAnalyzeCvFile()" class="header-btn-primary" style="background: linear-gradient(135deg, #0284c7, #9333ea);">
            ⚡ Upload & Extract Tag Cloud
          </button>
        </div>

        <!-- Import Result Preview Box -->
        <div id="import-result-preview" style="display: none; background: #060911; border: 1px solid var(--card-border); border-radius: 8px; padding: 12px; flex-direction: column; gap: 8px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <span style="font-size: 12px; font-weight: 700; color: #34d399;" id="import-result-title">✅ Tag Cloud Analyzed Successfully</span>
            <span style="font-size: 11px; color: var(--text-muted);" id="import-result-stats"></span>
          </div>
          <div id="import-result-tags" class="tag-cloud-wrapper" style="max-height: 120px; overflow-y: auto; padding: 4px 0;"></div>
          <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px;">
            <button id="btn-open-sync-from-import" class="header-btn" style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); font-size: 12px;">
              ☁️ Open Synchronized Tag Cloud Studio
            </button>
          </div>
        </div>
      </div>

      <!-- New CV Form (hidden by default) -->
      <div id="new-cv-form" style="display: none; background: #0b1120; border: 1px solid var(--card-border); border-radius: 10px; padding: 16px; flex-direction: column; gap: 10px;">
        <h4 style="font-size: 14px; font-weight: 600; color: #fff;">Add New CV Version</h4>
        <input type="text" id="new-cv-title" placeholder="CV Title (e.g. Master Backend CV, AI Engineer CV)" />
        <input type="text" id="new-cv-role" placeholder="Target Role (e.g. Senior Backend Engineer)" />
        <input type="text" id="new-cv-skills" placeholder="Skills (comma separated, e.g. Go, Rust, PostgreSQL, Cloudflare)" />
        <textarea id="new-cv-content" rows="6" placeholder="# John Doe - Resume&#10;&#10;## Experience&#10;- Built distributed systems..." style="background: #060911; border: 1px solid var(--card-border); color: #fff; padding: 10px; border-radius: 8px; font-family: 'JetBrains Mono', monospace; font-size: 12px;"></textarea>
        <div style="display: flex; gap: 8px; justify-content: flex-end;">
          <button onclick="toggleNewCvForm()" class="header-btn-secondary">Cancel</button>
          <button onclick="saveNewCv()" class="header-btn-primary">Save CV</button>
        </div>
      </div>

      <div id="my-cvs-list" style="display: flex; flex-direction: column; gap: 12px;">
        <p style="color: var(--text-muted); text-align: center; padding: 20px;">Loading your CVs...</p>
      </div>
    </div>
  </div>

  <!-- Modal 4: Tailor CV for Job -->
  <div id="modal-tailor" class="modal-backdrop">
    <div class="modal-content" style="max-width: 760px;">
      <div class="modal-header">
        <h3><span>✨</span> AI-Tailored CV for Job</h3>
        <button class="modal-close-btn" onclick="closeModal('modal-tailor')">✕</button>
      </div>

      <div style="background: #0b1120; border: 1px solid var(--card-border); border-radius: 10px; padding: 14px;">
        <div style="font-size: 16px; font-weight: 700; color: #fff;" id="tailor-target-title">Software Engineer</div>
        <div style="font-size: 13px; color: var(--primary); margin-top: 2px;" id="tailor-target-company">Acme Corp</div>
        <div style="margin-top: 8px; display: flex; flex-wrap: wrap; gap: 6px;" id="tailor-target-skills"></div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 8px;">
        <label style="font-size: 12px; font-weight: 600; color: #cbd5e1;">Select Base CV:</label>
        <select id="tailor-base-cv-select" class="region-select" onchange="onTailorBaseCvChange()" style="width: 100%;">
          <option value="">-- Use Default Tech CV Template --</option>
        </select>
      </div>

      <div style="display: flex; flex-direction: column; gap: 8px;">
        <label style="font-size: 12px; font-weight: 600; color: #cbd5e1;">CV Content to Match & Tailor (Markdown):</label>
        <textarea id="tailor-cv-content" rows="6" style="background: #0b1120; border: 1px solid var(--card-border); color: #fff; padding: 10px; border-radius: 8px; font-family: 'JetBrains Mono', monospace; font-size: 12px;"></textarea>
      </div>

      <button id="btn-execute-tailor" onclick="executeTailorCv()" class="tailor-btn" style="justify-content: center; padding: 12px; font-size: 14px;">
        ⚡ Analyze JD Match & Generate Tailored CV
      </button>

      <!-- Tailor Result Area (hidden initially) -->
      <div id="tailor-result-area" style="display: none; flex-direction: column; gap: 14px; border-top: 1px solid var(--card-border); padding-top: 16px;">
        <div class="score-meter">
          <span style="font-size: 13px; font-weight: 700; color: #cbd5e1;">JD Keyword Match Score:</span>
          <div class="score-meter-bar">
            <div id="tailor-score-fill" class="score-meter-fill" style="width: 0%; background: #10b981;"></div>
          </div>
          <span id="tailor-score-text" style="font-size: 16px; font-weight: 800; color: #10b981;">0%</span>
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
          <div style="background: rgba(16, 185, 129, 0.06); border: 1px solid rgba(16, 185, 129, 0.2); border-radius: 8px; padding: 10px;">
            <div style="font-size: 12px; font-weight: 600; color: #34d399; margin-bottom: 6px;">✅ Matched Skills</div>
            <div id="tailor-matched-skills" style="display: flex; flex-wrap: wrap; gap: 6px;"></div>
          </div>
          <div style="background: rgba(245, 158, 11, 0.06); border: 1px solid rgba(245, 158, 11, 0.2); border-radius: 8px; padding: 10px;">
            <div style="font-size: 12px; font-weight: 600; color: #fbbf24; margin-bottom: 6px;">⚠️ Missing Skills in CV</div>
            <div id="tailor-missing-skills" style="display: flex; flex-wrap: wrap; gap: 6px;"></div>
          </div>
        </div>

        <div>
          <label style="font-size: 12px; font-weight: 600; color: #cbd5e1; display: block; margin-bottom: 4px;">Tailored Executive Summary:</label>
          <div id="tailor-suggested-summary" style="background: #0b1120; border: 1px solid var(--card-border); border-radius: 8px; padding: 10px; font-size: 13px; color: #e2e8f0; line-height: 1.5;"></div>
        </div>

        <div>
          <label style="font-size: 12px; font-weight: 600; color: #cbd5e1; display: block; margin-bottom: 4px;">Tailored Markdown CV Ready for Application:</label>
          <textarea id="tailor-final-markdown" rows="8" style="width: 100%; background: #060911; border: 1px solid var(--card-border); color: #93c5fd; padding: 10px; border-radius: 8px; font-family: 'JetBrains Mono', monospace; font-size: 12px;"></textarea>
        </div>

        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button onclick="copySnippet('tailor-final-markdown')" class="header-btn">📋 Copy Markdown</button>
          <button id="btn-save-tailored-cv" onclick="saveTailoredCv()" class="header-btn-primary">💾 Save as Tailored CV Version</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal 5: Synchronized Tag Cloud Studio (CV vs JD / Market) -->
  <div id="modal-sync-tag-cloud" class="modal-backdrop">
    <div class="modal-content" style="max-width: 900px; max-height: 90vh; overflow-y: auto;">
      <div class="modal-header">
        <h3 style="display: flex; align-items: center; gap: 8px;">
          <span>☁️</span> Synchronized Tag Cloud Studio
          <span style="font-size: 11px; background: rgba(56, 189, 248, 0.15); color: #38bdf8; padding: 2px 8px; border-radius: 6px; font-weight: 600;">CV vs JD DEMAND</span>
        </h3>
        <button class="modal-close-btn" onclick="closeModal('modal-sync-tag-cloud')">✕</button>
      </div>

      <!-- Controls: CV Selector & Target Mode -->
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; background: #0b1120; border: 1px solid var(--card-border); border-radius: 10px; padding: 14px;">
        <div>
          <label style="font-size: 12px; font-weight: 600; color: #cbd5e1; display: block; margin-bottom: 6px;">📄 CV Version to Analyze:</label>
          <select id="sync-cv-select" class="region-select" style="width: 100%;" onchange="onSyncCvSelectionChange()">
            <!-- Populated dynamically -->
          </select>
        </div>
        <div>
          <label style="font-size: 12px; font-weight: 600; color: #cbd5e1; display: block; margin-bottom: 6px;">🎯 Comparison Target (JD / Archetype / Market):</label>
          <select id="sync-target-select" class="region-select" style="width: 100%;" onchange="runSynchronizedTagCloudComparison()">
            <optgroup label="🌐 Comprehensive Tech Market">
              <option value="market">Real-time Off-Radar Tech Market Index (All JDs)</option>
            </optgroup>
            <optgroup label="🏢 Target Group Archetype">
              <option value="group:early_stage_startups">🚀 Early-Stage Startups & Stealth (Agility, Full-stack, MVP)</option>
              <option value="group:scaleups_growth">📈 Scale-ups & Growth Tech (Reliability, Scale, Microservices)</option>
              <option value="group:ai_first_innovators">🤖 DeepTech & AI-First Innovators (LLMs, RAG, PyTorch)</option>
              <option value="group:midwest_regional">🌾 Midwest Regional Tech Hubs (Boutique, Long-term Value)</option>
              <option value="group:new_grad_junior">🌱 High-Potential Junior & New Grad (Core CS Fundamentals)</option>
              <option value="group:remote_first_boutique">🌍 Remote-First Boutique Micro-Companies (Asynchronous)</option>
            </optgroup>
            <optgroup id="sync-target-jobs-group" label="💼 Specific Open Job Descriptions">
              <!-- Populated dynamically -->
            </optgroup>
          </select>
        </div>
      </div>

      <!-- Live Match Score Meter Banner -->
      <div style="background: linear-gradient(135deg, rgba(16, 185, 129, 0.1), rgba(56, 189, 248, 0.1)); border: 1px solid rgba(16, 185, 129, 0.25); border-radius: 12px; padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px;">
        <div style="flex: 1; min-width: 240px;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span style="font-size: 12px; text-transform: uppercase; color: var(--text-muted); letter-spacing: 0.05em;">Skill Compatibility</span>
            <span id="sync-weighted-badge" style="font-size: 11px; background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); padding: 2px 8px; border-radius: 6px; font-weight: 700;">Weighted Fit: --%</span>
            <span id="sync-ats-badge" style="font-size: 11px; background: rgba(168, 85, 247, 0.15); color: #c084fc; border: 1px solid rgba(168, 85, 247, 0.3); padding: 2px 8px; border-radius: 6px; font-weight: 700;">ATS: --/100</span>
          </div>
          <div style="display: flex; align-items: baseline; gap: 12px; margin-top: 4px;">
            <span style="font-size: 32px; font-weight: 800; color: #34d399;" id="sync-match-score">0%</span>
            <span style="font-size: 13px; font-weight: 600; color: #cbd5e1;" id="sync-match-rating">Calculating...</span>
          </div>
          <div class="score-meter-bar" style="margin-top: 8px; height: 8px;">
            <div id="sync-score-meter-fill" class="score-meter-fill" style="width: 0%; background: #10b981;"></div>
          </div>
        </div>

        <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
          <button onclick="runSynchronizedTagCloudComparison()" class="header-btn" style="padding: 8px 14px; font-size: 13px;">🔄 Re-analyze</button>
          <button onclick="triggerDecisionOptimizerFromSync()" class="header-btn-primary" style="background: linear-gradient(135deg, #a855f7, #38bdf8); padding: 8px 14px; font-size: 13px;">
            ⚡ Optimize with Decision API
          </button>
        </div>
      </div>

      <!-- Actionable Strategic Recommendation Box -->
      <div id="sync-recommendation-box" style="display: none; background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 8px; padding: 10px 14px; font-size: 12px; color: #e2e8f0; line-height: 1.5;">
        <strong style="color: #38bdf8;">💡 Strategic Recommendation:</strong> <span id="sync-recommendation-summary"></span>
      </div>

      <!-- Category Breakdown Pills -->
      <div id="sync-category-breakdown-bar" style="display: flex; flex-wrap: wrap; gap: 8px; background: #0b1120; border: 1px solid var(--card-border); border-radius: 8px; padding: 10px 14px; align-items: center;">
        <span style="font-size: 11px; color: var(--text-muted);">Skill Category Breakdown: Calculating...</span>
      </div>

      <!-- 4-Box Matrix of Tag Clouds -->
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px;">
        <!-- Box 1: 🟢 Matched Skills -->
        <div style="background: rgba(16, 185, 129, 0.05); border: 1px solid rgba(16, 185, 129, 0.3); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 10px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <div style="font-size: 13px; font-weight: 700; color: #34d399; display: flex; align-items: center; gap: 6px;">
              <span>✅</span> Perfect Skill Matches (<span id="count-matched-tags">0</span>)
            </div>
            <span style="font-size: 10px; color: #6ee7b7; text-transform: uppercase;">CV & JD Match</span>
          </div>
          <p style="font-size: 11px; color: var(--text-muted); margin: 0;">
            Skills present simultaneously in your CV and required by the target JD.
          </p>
          <div id="sync-matched-tags" class="tag-cloud-wrapper" style="min-height: 80px;"></div>
        </div>

        <!-- Box 2: 🟡 Missing High-Demand Skills -->
        <div style="background: rgba(245, 158, 11, 0.05); border: 1px solid rgba(245, 158, 11, 0.3); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 10px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <div style="font-size: 13px; font-weight: 700; color: #fbbf24; display: flex; align-items: center; gap: 6px;">
              <span>⚠️</span> High-Demand Missing Skills (<span id="count-missing-tags">0</span>)
            </div>
            <span style="font-size: 10px; color: #fcd34d; text-transform: uppercase;">Action Needed</span>
          </div>
          <p style="font-size: 11px; color: var(--text-muted); margin: 0;">
            Skills demanded by JD but missing in CV. Click <strong>+ Add</strong> to inject directly into your CV!
          </p>
          <div id="sync-missing-tags" class="tag-cloud-wrapper" style="min-height: 80px;"></div>
        </div>

        <!-- Box 3: ⚪ CV Superpowers / Unique Breadth -->
        <div style="background: rgba(56, 189, 248, 0.05); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 10px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <div style="font-size: 13px; font-weight: 700; color: #38bdf8; display: flex; align-items: center; gap: 6px;">
              <span>⭐</span> Unique CV Strengths (<span id="count-cv-only-tags">0</span>)
            </div>
            <span style="font-size: 10px; color: #93c5fd; text-transform: uppercase;">CV Superpowers</span>
          </div>
          <p style="font-size: 11px; color: var(--text-muted); margin: 0;">
            Distinctive strengths you possess beyond the JD requirements, giving you a competitive edge.
          </p>
          <div id="sync-cv-only-tags" class="tag-cloud-wrapper" style="min-height: 80px;"></div>
        </div>

        <!-- Box 4: 🔴 Deprecated / Legacy Tech -->
        <div style="background: rgba(239, 68, 68, 0.05); border: 1px solid rgba(239, 68, 68, 0.25); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 10px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <div style="font-size: 13px; font-weight: 700; color: #f87171; display: flex; align-items: center; gap: 6px;">
              <span>🚫</span> Legacy Tech to Prune (<span id="count-deprecated-tags">0</span>)
            </div>
            <span style="font-size: 10px; color: #fca5a5; text-transform: uppercase;">Legacy Flag</span>
          </div>
          <p style="font-size: 11px; color: var(--text-muted); margin: 0;">
            Obsolete technologies (jQuery, SVN, PHP 5...) that may detract from modern engineering evaluation.
          </p>
          <div id="sync-deprecated-tags" class="tag-cloud-wrapper" style="min-height: 80px;"></div>
        </div>
      </div>
    </div>
  </div>

  <script>
    function escapeHtml(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    }

    function safeHref(rawUrl) {
      if (!rawUrl || typeof rawUrl !== 'string') return '#';
      const trimmed = rawUrl.trim();
      if (/^(?:https?:|mailto:)/i.test(trimmed)) return trimmed;
      return '#';
    }

    function formatSalaryBadge(j) {
      const currency = escapeHtml(j.salaryCurrency || 'USD');
      const hasMin = typeof j.salaryMin === 'number' && Number.isFinite(j.salaryMin) && j.salaryMin > 0;
      const hasMax = typeof j.salaryMax === 'number' && Number.isFinite(j.salaryMax) && j.salaryMax > 0;
      if (hasMin && hasMax && j.salaryMax >= j.salaryMin) {
        return '<span class="tag tag-salary">$' + j.salaryMin.toLocaleString('en-US') + ' - $' + j.salaryMax.toLocaleString('en-US') + ' ' + currency + '</span>';
      }
      if (hasMin) {
        return '<span class="tag tag-salary">$' + j.salaryMin.toLocaleString('en-US') + '+ ' + currency + '</span>';
      }
      if (hasMax) {
        return '<span class="tag tag-salary">Up to $' + j.salaryMax.toLocaleString('en-US') + ' ' + currency + '</span>';
      }
      return '';
    }

    function updateJobsJsonLd(jobs) {
      const script = document.getElementById('jobs-jsonld');
      if (!script) return;
      if (!Array.isArray(jobs) || jobs.length === 0) {
        script.textContent = '{}';
        return;
      }
      const itemList = jobs.slice(0, 10).map((j, idx) => {
        const companyName = j.companyName || (j.companyId ? j.companyId.replace('comp_', '').replace(/_/g, '.') : 'OffRadar Employer');
        const postedDate = j.firstSeenAt ? new Date(j.firstSeenAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
        const posting = {
          '@type': 'JobPosting',
          title: j.title,
          description: j.descriptionSummary || j.title,
          datePosted: postedDate,
          employmentType: (j.employmentType || 'FULL_TIME').toUpperCase().replace('-', '_'),
          hiringOrganization: {
            '@type': 'Organization',
            name: companyName,
          },
          jobLocationType: j.isRemote ? 'TELECOMMUTE' : undefined,
          jobLocation: {
            '@type': 'Place',
            address: {
              '@type': 'PostalAddress',
              addressLocality: j.location || (j.isRemote ? 'Remote US' : 'United States'),
              addressCountry: 'US',
            },
          },
          url: safeHref(j.applyType === 'email' ? ('mailto:' + j.applyTarget) : j.applyTarget),
        };
        if (typeof j.salaryMin === 'number' && j.salaryMin > 0) {
          posting.baseSalary = {
            '@type': 'MonetaryAmount',
            currency: j.salaryCurrency || 'USD',
            value: {
              '@type': 'QuantitativeValue',
              minValue: j.salaryMin,
              maxValue: (typeof j.salaryMax === 'number' && j.salaryMax >= j.salaryMin) ? j.salaryMax : j.salaryMin,
              unitText: 'YEAR',
            },
          };
        }
        return {
          '@type': 'ListItem',
          position: idx + 1,
          item: posting,
        };
      });
      script.textContent = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        itemListElement: itemList,
      });
    }

    let currentJobsPage = 1;
    let currentCompsPage = 1;
    let jobsPagination = { page: 1, limit: 30, total: 0, totalPages: 1 };
    let compsPagination = { page: 1, limit: 30, total: 0, totalPages: 1 };
    let searchDebounceTimer = null;
    let companiesLoaded = false;
    let includeNonTech = false;
    let savedOnlyMode = false;
    let lastLoadedJobs = [];
    const SAVED_JOBS_STORAGE_KEY = 'offradar_saved_jobs_v1';

    function getSavedJobIds() {
      try {
        const raw = localStorage.getItem(SAVED_JOBS_STORAGE_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
      } catch {
        return [];
      }
    }

    function setSavedJobIds(ids) {
      try {
        localStorage.setItem(SAVED_JOBS_STORAGE_KEY, JSON.stringify(ids));
      } catch {}
      updateSavedCountUi();
    }

    function updateSavedCountUi() {
      const countEl = document.getElementById('saved-count');
      if (countEl) countEl.textContent = String(getSavedJobIds().length);
    }

    function toggleSaveJob(jobId) {
      const ids = getSavedJobIds();
      const idx = ids.indexOf(jobId);
      if (idx >= 0) ids.splice(idx, 1);
      else ids.unshift(jobId);
      setSavedJobIds(ids);
      renderJobsList(lastLoadedJobs);
    }

    function toggleSavedFilter() {
      savedOnlyMode = !savedOnlyMode;
      const btn = document.getElementById('saved-only-btn');
      if (btn) {
        btn.setAttribute('aria-pressed', savedOnlyMode ? 'true' : 'false');
        btn.classList.toggle('saved', savedOnlyMode);
        btn.innerHTML = (savedOnlyMode ? '★' : '☆') + ' Saved (<span id="saved-count">' + getSavedJobIds().length + '</span>)';
      }
      renderJobsList(lastLoadedJobs);
    }

    function copyJobLink(url, btn) {
      if (!url || !navigator.clipboard) return;
      navigator.clipboard.writeText(url).then(() => {
        if (btn) {
          const prev = btn.textContent;
          btn.textContent = '✓ Copied';
          setTimeout(() => { btn.textContent = prev; }, 1400);
        }
      }).catch(() => {});
    }

    function setRemoteScopeChip(scope) {
      const el = document.getElementById('remote-scope-filter');
      if (!el) return;
      el.value = el.value === scope ? 'all' : scope;
      applyFilters();
    }

    function toggleEmploymentChip(empType) {
      const el = document.getElementById('employment-type-filter');
      if (!el) return;
      el.value = el.value === empType ? 'all' : empType;
      applyFilters();
    }

    function toggleIncludeNonTech() {
      includeNonTech = !includeNonTech;
      applyFilters();
    }

    function clearAllFilters() {
      const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
      setVal('search-input', '');
      setVal('region-filter', 'all');
      setVal('remote-scope-filter', 'all');
      setVal('employment-type-filter', 'all');
      setVal('grade-filter', 'all');
      setVal('tech-filter', 'all');
      setVal('state-filter', 'all');
      setVal('stage-filter', 'all');
      setVal('dept-filter', 'all');
      includeNonTech = false;
      savedOnlyMode = false;
      const savedBtn = document.getElementById('saved-only-btn');
      if (savedBtn) {
        savedBtn.setAttribute('aria-pressed', 'false');
        savedBtn.classList.remove('saved');
      }
      applyFilters();
    }

    function syncFiltersToUrl() {
      try {
        const params = new URLSearchParams();
        const add = (key, id) => {
          const v = document.getElementById(id)?.value || '';
          if (v && v !== 'all') params.set(key, v);
        };
        add('search', 'search-input');
        add('region', 'region-filter');
        add('remote_scope', 'remote-scope-filter');
        add('employment_type', 'employment-type-filter');
        add('grade', 'grade-filter');
        add('tech_category', 'tech-filter');
        add('state', 'state-filter');
        if (includeNonTech) params.set('tech_only', 'false');
        const nextUrl = params.toString() ? (window.location.pathname + '?' + params.toString()) : window.location.pathname;
        window.history.replaceState(null, '', nextUrl);
      } catch {}
    }

    function updateFilterUiState() {
      const region = document.getElementById('region-filter')?.value || 'all';
      const remoteScope = document.getElementById('remote-scope-filter')?.value || 'all';
      const empType = document.getElementById('employment-type-filter')?.value || 'all';
      const grade = document.getElementById('grade-filter')?.value || 'all';
      const tech = document.getElementById('tech-filter')?.value || 'all';
      const state = document.getElementById('state-filter')?.value || 'all';
      const search = (document.getElementById('search-input')?.value || '').trim();

      document.querySelectorAll('.region-pill').forEach(el => {
        el.classList.remove('active');
        el.setAttribute('aria-pressed', 'false');
      });
      const activePillId = remoteScope === 'all_remote' ? 'pill-remote' : ('pill-' + region);
      const activePill = document.getElementById(activePillId);
      if (activePill) {
        activePill.classList.add('active');
        activePill.setAttribute('aria-pressed', 'true');
      }

      document.querySelectorAll('[data-remote-chip]').forEach(el => {
        const active = el.getAttribute('data-remote-chip') === remoteScope;
        el.classList.toggle('active', active);
        el.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      document.querySelectorAll('[data-emp-chip]').forEach(el => {
        const active = el.getAttribute('data-emp-chip') === empType;
        el.classList.toggle('active', active);
        el.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      const nonTechBtn = document.getElementById('toggle-nontech-btn');
      if (nonTechBtn) {
        nonTechBtn.classList.toggle('active', includeNonTech);
        nonTechBtn.setAttribute('aria-pressed', includeNonTech ? 'true' : 'false');
      }

      const ngBtn = document.getElementById('quick-newgrad-btn');
      if (ngBtn) {
        const isNg = grade === 'new_grad';
        ngBtn.setAttribute('aria-pressed', isNg ? 'true' : 'false');
        if (isNg) {
          ngBtn.style.background = '#10b981';
          ngBtn.style.borderColor = '#10b981';
          ngBtn.style.color = '#ffffff';
          ngBtn.style.boxShadow = '0 0 10px rgba(16, 185, 129, 0.4)';
        } else {
          ngBtn.style.background = 'rgba(16, 185, 129, 0.15)';
          ngBtn.style.borderColor = 'rgba(16, 185, 129, 0.4)';
          ngBtn.style.color = '#34d399';
          ngBtn.style.boxShadow = 'none';
        }
      }

      const chips = [];
      if (search) chips.push({ label: 'Search: ' + search, clear: "document.getElementById('search-input').value='';applyFilters()" });
      if (region !== 'all') chips.push({ label: 'Region: ' + region, clear: "document.getElementById('region-filter').value='all';applyFilters()" });
      if (remoteScope !== 'all') chips.push({ label: 'Work Mode: ' + remoteScope.replace(/_/g, ' '), clear: "document.getElementById('remote-scope-filter').value='all';applyFilters()" });
      if (empType !== 'all') chips.push({ label: 'Type: ' + empType, clear: "document.getElementById('employment-type-filter').value='all';applyFilters()" });
      if (grade !== 'all') chips.push({ label: 'Grade: ' + grade.replace(/_/g, ' '), clear: "document.getElementById('grade-filter').value='all';applyFilters()" });
      if (tech !== 'all') chips.push({ label: 'Tech: ' + tech.replace(/_/g, ' '), clear: "document.getElementById('tech-filter').value='all';applyFilters()" });
      if (state !== 'all') chips.push({ label: 'State: ' + state, clear: "document.getElementById('state-filter').value='all';applyFilters()" });
      if (includeNonTech) chips.push({ label: 'Including non-tech', clear: "includeNonTech=false;applyFilters()" });

      const chipsEl = document.getElementById('active-filter-chips');
      if (chipsEl) {
        chipsEl.innerHTML = chips.map(c =>
          '<button type="button" class="active-chip" onclick="' + c.clear + '">' + escapeHtml(c.label) + ' ×</button>'
        ).join('');
      }
      const clearBtn = document.getElementById('clear-filters-btn');
      if (clearBtn) clearBtn.hidden = chips.length === 0;
    }

    async function fetchStats() {
      try {
        const stats = await fetch('/api/stats').then(r => r.json());
        if (!stats) return;
        // Only show counters once real data exists; never show placeholder 0 or 100%.
        const fmt = (n) => (typeof n === 'number' && n > 0) ? n.toLocaleString('en-US') : '';
        const setText = (id, text) => { const el = document.getElementById(id); if (el) el.innerText = text; };
        if (stats.jobsCount > 0) {
          const rb = stats.regionalBreakdown || {};
          setText('stat-companies', fmt(stats.companiesCount));
          setText('stat-jobs', fmt(stats.jobsCount));
          setText('stat-senior', fmt(stats.seniorCount));
          setText('stat-midwest', (rb.midwest > 0 && typeof stats.midwestPercent === 'number') ? stats.midwestPercent + '%' : '');
          setText('stat-reg-all', fmt(stats.jobsCount));
          setText('stat-reg-remote', stats.remoteCount > 0 ? ': ' + fmt(stats.remoteCount) : '');
          setText('stat-reg-midwest', fmt(rb.midwest));
          setText('stat-reg-west', fmt(rb.west));
          setText('stat-reg-northeast', fmt(rb.northeast));
          setText('stat-reg-south', fmt(rb.south));
          setText('stat-reg-mountain', fmt(rb.mountain));
          const grid = document.getElementById('stats-grid');
          if (grid) grid.hidden = false;
        }
      } catch (err) {
        console.warn('Stats fetch error:', err);
      }
    }

    function onSearchInput() {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        applyFilters();
      }, 300);
    }

    function setRegionFilter(region) {
      const select = document.getElementById('region-filter');
      if (select) {
        select.value = region;
      }
      if (region !== 'all') {
        const rs = document.getElementById('remote-scope-filter');
        if (rs && rs.value === 'all_remote') rs.value = 'all';
      }
      applyFilters();
    }

    function toggleNewGradFilter() {
      const gradeSelect = document.getElementById('grade-filter');
      if (!gradeSelect) return;
      gradeSelect.value = gradeSelect.value === 'new_grad' ? 'all' : 'new_grad';
      applyFilters();
    }

    function applyFilters() {
      updateFilterUiState();
      syncFiltersToUrl();
      fetchJobs(1);
      if (companiesLoaded) {
        fetchCompanies(1);
      }
    }

    async function fetchJobs(page = 1) {
      currentJobsPage = page;
      const container = document.getElementById('jobs-container');
      const region = document.getElementById('region-filter').value;
      const remoteScope = document.getElementById('remote-scope-filter')?.value || 'all';
      const employmentType = document.getElementById('employment-type-filter')?.value || 'all';
      const grade = document.getElementById('grade-filter').value;
      const tech = document.getElementById('tech-filter').value;
      const search = (document.getElementById('search-input')?.value || '').trim();

      container.innerHTML = '<div class="skeleton-card" aria-hidden="true"></div><div class="skeleton-card" aria-hidden="true"></div><div class="skeleton-card" aria-hidden="true"></div>';

      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: '30',
          paged: 'true',
        });
        if (grade !== 'all') params.set('grade', grade);
        if (tech !== 'all') params.set('tech_category', tech);
        if (region !== 'all') params.set('region', region);
        if (remoteScope !== 'all') params.set('remote_scope', remoteScope);
        if (employmentType !== 'all') params.set('employment_type', employmentType);
        if (includeNonTech) params.set('tech_only', 'false');
        const state = document.getElementById('state-filter')?.value;
        if (state && state !== 'all') params.set('state', state);
        if (search) params.set('search', search);

        const res = await fetch('/api/jobs?' + params.toString());
        const data = await res.json();

        const jobs = data.items || (Array.isArray(data) ? data : []);
        lastLoadedJobs = jobs;
        jobsPagination = data.pagination || {
          page,
          limit: 30,
          total: jobs.length,
          totalPages: Math.ceil(jobs.length / 30) || 1
        };

        const summaryEl = document.getElementById('filter-results-summary');
        if (summaryEl) {
          if (jobsPagination.total === 0) {
            summaryEl.textContent = '0 matching open roles';
          } else {
            const start = (jobsPagination.page - 1) * jobsPagination.limit + 1;
            const end = Math.min(jobsPagination.total, start + jobs.length - 1);
            summaryEl.textContent = 'Showing ' + start.toLocaleString('en-US') + '–' + end.toLocaleString('en-US') + ' of ' + jobsPagination.total.toLocaleString('en-US') + ' open roles';
          }
        }

        renderJobsList(jobs);
        updateJobsJsonLd(jobs);
        renderPagination('jobs-pagination', jobsPagination, 'changeJobsPage');
      } catch (err) {
        container.innerHTML = '<p style="color: var(--danger); padding: 32px; text-align: center;">Error loading jobs: ' + escapeHtml(err.message) + '</p>';
      }
    }

    function changeJobsPage(page) {
      fetchJobs(page);
      window.scrollTo({ top: 350, behavior: 'smooth' });
    }

    function getRemoteScopeBadge(j) {
      const cat = j.remoteCategory || (j.isRemote ? 'worldwide' : 'onsite');
      switch (cat) {
        case 'worldwide': return '<span class="tag tag-worldwide">🌍 Worldwide Remote</span>';
        case 'us_only': return '<span class="tag tag-remote">🇺🇸 Remote US</span>';
        case 'americas': return '<span class="tag tag-remote">🌎 Remote Americas</span>';
        case 'emea_eu': return '<span class="tag tag-remote">🇪🇺 Remote EMEA</span>';
        case 'apac': return '<span class="tag tag-remote">🌏 Remote APAC</span>';
        case 'timezone_bound': return '<span class="tag tag-remote">🕒 Timezone Remote</span>';
        case 'hybrid': return '<span class="tag tag-hybrid">🔀 Hybrid</span>';
        default: return '<span class="tag">' + escapeHtml(j.location || 'On-site') + '</span>';
      }
    }

    function getRegionBadge(j) {
      const reg = j.usRegion || (j.isMidwest ? 'midwest' : (j.isRemote ? 'remote' : 'other'));
      switch(reg) {
        case 'midwest': return '<span class="tag tag-midwest">📍 US-Midwest</span>';
        case 'west': return '<span class="tag tag-west">🌲 US-West</span>';
        case 'northeast': return '<span class="tag tag-northeast">🗽 US-Northeast</span>';
        case 'south': return '<span class="tag tag-south">☀️ US-South</span>';
        case 'mountain': return '<span class="tag tag-mountain">🏔️ US-Mountain</span>';
        case 'remote': return '<span class="tag tag-remote">🌐 Remote</span>';
        default: return '';
      }
    }

    const ORJ_ICONS = ${clientIconsJson};
    const ORJ_PALETTE = [
      ['#7dd3fc', 'rgba(56,189,248,0.16)'],
      ['#c4b5fd', 'rgba(168,85,247,0.16)'],
      ['#6ee7b7', 'rgba(16,185,129,0.16)'],
      ['#fcd34d', 'rgba(245,158,11,0.16)'],
      ['#fda4af', 'rgba(244,63,94,0.16)'],
      ['#67e8f9', 'rgba(6,182,212,0.16)'],
      ['#a5b4fc', 'rgba(99,102,241,0.16)']
    ];
    function orjSvgElements(elems) {
      return (elems || []).map(function(el) {
        const attrs = Object.entries(el.attrs || {}).map(function(kv) {
          return kv[0] + '="' + escapeHtml(String(kv[1])) + '"';
        }).join(' ');
        return '<' + el.tag + ' ' + attrs + '/>';
      }).join('');
    }
    function orjIcon(key, size, color) {
      const def = ORJ_ICONS.ui[key] || ORJ_ICONS.ui.sparkles;
      if (!def) return '';
      const sz = size || 13;
      const col = color || 'currentColor';
      return '<svg class="ui-icon" width="' + sz + '" height="' + sz + '" viewBox="' + escapeHtml(def.v) + '" fill="none" stroke="' + escapeHtml(col) + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + orjSvgElements(def.e) + '</svg>';
    }
    function orjHostOf(raw) {
      if (!raw) return '';
      try {
        const u = new URL(raw.indexOf('://') > 0 ? raw : 'https://' + raw);
        const h = (u.hostname || '').toLowerCase().replace(/^www\\./, '');
        if (!h || h === 'localhost' || /^\\d+\\.\\d+\\.\\d+\\.\\d+$/.test(h) || h.indexOf('.') === -1) return '';
        return h;
      } catch (_) { return ''; }
    }
    function orjCompanyAvatar(name, domainOrUrl, logoUrl, size) {
      const sz = size || 38;
      const safeName = String(name || 'Company');
      const parts = safeName.replace(/[^A-Za-z0-9\\s]/g, ' ').trim().split(/\\s+/).filter(Boolean);
      const mono = parts.length === 0 ? 'OR' : (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[1][0]).toUpperCase();
      let hash = 0;
      for (let i = 0; i < safeName.length; i++) hash = ((hash * 31) + safeName.charCodeAt(i)) >>> 0;
      const pal = ORJ_PALETTE[hash % ORJ_PALETTE.length];
      const host = orjHostOf(domainOrUrl);
      const safeLogo = logoUrl && /^https:\\/\\//i.test(logoUrl) ? logoUrl : (host ? 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(host) + '&sz=64' : '');
      const img = safeLogo ? '<img src="' + escapeHtml(safeLogo) + '" alt="" width="' + sz + '" height="' + sz + '" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">' : '';
      return '<span class="co-avatar" aria-hidden="true" style="width:' + sz + 'px;height:' + sz + 'px;font-size:' + Math.max(10, Math.round(sz * 0.36)) + 'px;color:' + pal[0] + ';background:' + pal[1] + ';border-color:' + pal[0] + '44;"><span>' + escapeHtml(mono) + '</span>' + img + '</span>';
    }
    function orjAtsBadge(applyTarget) {
      const host = orjHostOf(applyTarget);
      let brand = ORJ_ICONS.ats[ORJ_ICONS.ats.length - 1];
      if (host) {
        for (let i = 0; i < ORJ_ICONS.ats.length; i++) {
          const b = ORJ_ICONS.ats[i];
          if (b.h && b.h.some(function(x) { return host === x || host.endsWith('.' + x); })) { brand = b; break; }
        }
      }
      const svg = '<svg class="ui-icon" width="12" height="12" viewBox="' + escapeHtml(brand.v) + '" fill="none" stroke="' + escapeHtml(brand.c) + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + orjSvgElements(brand.e) + '</svg>';
      return '<span class="ats-pill" style="color:' + escapeHtml(brand.c) + ';background:' + escapeHtml(brand.b) + ';border-color:' + escapeHtml(brand.c) + '44;">' + svg + '<span>' + escapeHtml(brand.l) + '</span></span>';
    }
    function orjTechChip(skill) {
      const key = String(skill || '').trim().toLowerCase();
      let match = null;
      for (let i = 0; i < ORJ_ICONS.tech.length; i++) {
        const t = ORJ_ICONS.tech[i];
        if (t.id === key || t.l.toLowerCase() === key || (t.a && t.a.indexOf(key) !== -1)) { match = t; break; }
      }
      if (!match) return '<span class="tag skill-chip">' + escapeHtml(skill) + '</span>';
      const svg = '<svg class="ui-icon" width="12" height="12" viewBox="' + escapeHtml(match.v) + '" fill="none" stroke="' + escapeHtml(match.c) + '" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + orjSvgElements(match.e) + '</svg>';
      return '<span class="tag skill-chip" style="color:' + escapeHtml(match.c) + ';background:' + escapeHtml(match.b) + ';border-color:' + escapeHtml(match.c) + '44;">' + svg + '<span>' + escapeHtml(skill) + '</span></span>';
    }

    function renderJobsList(jobs) {
      const container = document.getElementById('jobs-container');
      const savedIds = new Set(getSavedJobIds());
      const displayJobs = savedOnlyMode ? (jobs || []).filter((j) => savedIds.has(j.id)) : (jobs || []);
      if (!displayJobs || displayJobs.length === 0) {
        const msg = savedOnlyMode
          ? 'No saved roles on this page yet. Click Save on any job card to bookmark it.'
          : 'No open roles matched your filters.';
        container.innerHTML = '<div style="text-align: center; padding: 36px 20px; border: 1px dashed var(--card-border); border-radius: 12px; background: rgba(15,23,42,0.45);">'
          + '<p style="color: var(--text-muted); margin-bottom: 14px;">' + escapeHtml(msg) + '</p>'
          + '<div style="display: flex; flex-wrap: wrap; justify-content: center; gap: 8px;">'
          + '<button type="button" class="action-chip-btn" onclick="clearAllFilters()">Clear all filters</button>'
          + '<button type="button" class="action-chip-btn" onclick="setRemoteScopeChip(\\'all_remote\\')">Show all remote jobs</button>'
          + '<button type="button" class="action-chip-btn" onclick="includeNonTech=true;applyFilters()">Include non-tech roles</button>'
          + '</div></div>';
        return;
      }

      container.innerHTML = displayJobs.map(j => {
        const isMidwest = j.isMidwest || j.usRegion === 'midwest' || (j.remoteScope && j.remoteScope.toLowerCase().includes('midwest')) || (j.location && /\b(IL|IN|WI|MN|OH|MI|MO|IA|KS|NE|ND|SD|Chicago|Indianapolis|Minneapolis|Madison|Cincinnati|Columbus|Cleveland|Detroit|Ann Arbor|Midwest)\b/i.test(j.location));
        const companyHref = safeHref(j.companyWebsite || ('https://' + (j.companyId || '').replace('comp_', '').replace(/_/g, '.')));
        const applyHref = safeHref(j.applyType === 'email' ? 'mailto:' + j.applyTarget : j.applyTarget);
        const companyNameRaw = j.companyName || (j.companyId || '').replace('comp_', '').replace(/_/g, '.');
        const companyDisplay = escapeHtml(companyNameRaw);
        const verifiedTimestamp = j.lastVerifiedAt || j.lastSeenAt || Date.now();
        const verifiedDate = new Date(verifiedTimestamp).toISOString().slice(0, 10);
        const isSaved = savedIds.has(j.id);
        const avatarHtml = orjCompanyAvatar(companyNameRaw, j.companyWebsite || companyHref || j.applyTarget, j.companyLogoUrl, 40);
        const atsBadgeHtml = orjAtsBadge(j.applyTarget);
        const verifiedIcon = orjIcon('shield-check', 12, '#6ee7b7');
        return \`
          <div class="job-card \${isMidwest ? 'job-card-midwest' : ''}">
            <div class="job-main" style="flex:1;min-width:0;">
              <div style="display:flex;align-items:flex-start;gap:12px;">
                \${avatarHtml}
                <div style="min-width:0;flex:1;">
                  <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <h3>\${escapeHtml(j.title)}</h3>
                    \${getGradeBadge(j.seniorityLevel)}
                    \${getTechBadge(j.techCategory)}
                    \${getRegionBadge(j)}
                  </div>
                  <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;">
                    <a class="job-company inline-ic" style="margin-top:0;" href="\${escapeHtml(companyHref)}" target="_blank" rel="noopener noreferrer">\${orjIcon('building', 13)}<span>\${companyDisplay}</span>\${orjIcon('arrow-up-right', 12)}</a>
                    \${atsBadgeHtml}
                  </div>
                </div>
              </div>
              <p class="job-desc">\${escapeHtml(j.descriptionSummary || 'Direct opening from verified employer portal.')}</p>
              <div class="job-tags">
                \${getRemoteScopeBadge(j)}
                \${j.isAsyncFriendly ? '<span class="tag tag-async inline-ic">' + orjIcon('clock', 12) + '<span>Async-First</span></span>' : ''}
                <span class="tag tag-emp inline-ic">\${orjIcon(j.employmentType === 'contract' ? 'file-contract' : (j.employmentType === 'internship' ? 'graduation-cap' : 'briefcase'), 12)}<span>\${escapeHtml(j.employmentType || 'full-time')}</span></span>
                \${formatSalaryBadge(j)}
                \${(j.skills || []).map(s => orjTechChip(s)).join('')}
                <span class="tag tag-verified inline-ic" title="Apply link last verified / last seen by the crawler">\${verifiedIcon}<span>Verified \${verifiedDate}</span></span>
              </div>
            </div>
            <div style="display: flex; flex-direction: column; gap: 8px; align-items: flex-end;">
              <a class="apply-btn" href="\${escapeHtml(applyHref)}" target="_blank" rel="noopener noreferrer">
                <span>Apply via \${escapeHtml((j.applyType || 'url').toUpperCase())}</span>\${orjIcon('arrow-up-right', 14)}
              </a>
              <button type="button" class="tailor-btn inline-ic" onclick="openCvTailorModal('\${escapeHtml(j.id)}', '\${encodeURIComponent(j.title || '')}', '\${encodeURIComponent(j.companyName || j.companyId || '')}', '\${encodeURIComponent((j.skills || []).join(','))}')">
                \${orjIcon('sparkles', 13)}<span>Tailor CV / Resume</span>
              </button>
              <div style="display: flex; gap: 6px;">
                <button type="button" class="action-chip-btn inline-ic \${isSaved ? 'saved' : ''}" aria-pressed="\${isSaved ? 'true' : 'false'}" onclick="toggleSaveJob('\${escapeHtml(j.id)}')">\${orjIcon('bookmark', 12)}<span>\${isSaved ? 'Saved' : 'Save'}</span></button>
                <button type="button" class="action-chip-btn inline-ic" onclick="copyJobLink('\${escapeHtml(applyHref)}', this)">\${orjIcon('copy', 12)}<span>Copy</span></button>
              </div>
            </div>
          </div>
        \`;
      }).join('');
    }

    async function fetchCompanies(page = 1) {
      currentCompsPage = page;
      const container = document.getElementById('companies-container');
      container.innerHTML = '<p style="color: var(--text-muted); padding: 32px; text-align: center; grid-column: 1/-1;">⚡ Loading micro-companies (page ' + page + ')...</p>';

      try {
        const region = document.getElementById('region-filter')?.value;
        const state = document.getElementById('state-filter')?.value;
        const stage = document.getElementById('stage-filter')?.value;
        const dept = document.getElementById('dept-filter')?.value;
        const search = (document.getElementById('search-input')?.value || '').trim();

        let compUrl = '/api/companies?page=' + page + '&limit=30&paged=true';
        if (region && region !== 'all') compUrl += '&region=' + encodeURIComponent(region);
        if (state && state !== 'all') compUrl += '&state=' + encodeURIComponent(state);
        if (stage && stage !== 'all') compUrl += '&funding_stage=' + encodeURIComponent(stage);
        if (dept && dept !== 'all') compUrl += '&primary_department=' + encodeURIComponent(dept);
        if (search) compUrl += '&search=' + encodeURIComponent(search);

        const res = await fetch(compUrl);
        const data = await res.json();

        const comps = data.items || (Array.isArray(data) ? data : []);
        compsPagination = data.pagination || {
          page,
          limit: 30,
          total: comps.length,
          totalPages: Math.ceil(comps.length / 30) || 1
        };
        companiesLoaded = true;

        renderCompaniesList(comps);
        renderPagination('companies-pagination', compsPagination, 'changeCompsPage');
      } catch (err) {
        container.innerHTML = '<p style="color: var(--danger); padding: 32px; text-align: center; grid-column: 1/-1;">Error loading companies: ' + escapeHtml(err.message) + '</p>';
      }
    }

    function changeCompsPage(page) {
      fetchCompanies(page);
      window.scrollTo({ top: 350, behavior: 'smooth' });
    }

    function getCompanyFundingBadge(c) {
      const stage = c.fundingStage;
      const funding = c.totalFunding ? escapeHtml(c.totalFunding) : '';
      const val = c.valuationEstimate ? escapeHtml(c.valuationEstimate) : '';
      if (!stage && !funding && !val) return '';

      let label = '';
      let style = 'background: rgba(168, 85, 247, 0.15); color: #d8b4fe; border: 1px solid rgba(168, 85, 247, 0.3);';

      if (stage === 'bootstrapped') {
        label = '🪙 Bootstrapped';
        style = 'background: rgba(16, 185, 129, 0.15); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.3);';
      } else if (stage === 'seed') {
        label = '🌱 Seed' + (funding ? ' (' + funding + ')' : '');
        style = 'background: rgba(56, 189, 248, 0.15); color: #7dd3fc; border: 1px solid rgba(56, 189, 248, 0.3);';
      } else if (stage === 'series_a') {
        label = '🚀 Series A' + (funding ? ' (' + funding + ')' : '');
        style = 'background: rgba(168, 85, 247, 0.15); color: #d8b4fe; border: 1px solid rgba(168, 85, 247, 0.3);';
      } else if (stage === 'series_b') {
        label = '📈 Series B' + (funding ? ' (' + funding + ')' : '');
        style = 'background: rgba(244, 63, 94, 0.15); color: #fda4af; border: 1px solid rgba(244, 63, 94, 0.3);';
      } else if (stage === 'growth') {
        label = '🦄 Growth' + (val ? ' (' + val + ')' : (funding ? ' (' + funding + ')' : ''));
        style = 'background: rgba(245, 158, 11, 0.15); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.3);';
      } else if (stage === 'acquired' || stage === 'public') {
        label = '🏛️ ' + (stage === 'acquired' ? 'Acquired' : 'Public');
        style = 'background: rgba(148, 163, 184, 0.15); color: #cbd5e1; border: 1px solid rgba(148, 163, 184, 0.3);';
      } else if (funding || val) {
        label = '💰 ' + (val || funding);
      }

      return label ? '<span class="tag" style="' + style + '; font-weight: 600;">' + label + '</span>' : '';
    }

    function renderDepartmentWeightsBar(c) {
      let depts = c.hiringDepartments;
      if (!depts && c.hiringDepartmentsJson) {
        try {
          depts = JSON.parse(c.hiringDepartmentsJson);
        } catch (_) {}
      }
      if (!depts || Object.keys(depts).length === 0) {
        if (c.primaryDepartment) {
          return '<div style="font-size: 11px; color: #94a3b8; margin-top: 8px;">🏢 Dominant Hiring: <strong style="color: #38bdf8;">' + escapeHtml(c.primaryDepartment) + '</strong></div>';
        }
        return '';
      }

      const deptColors = {
        'Engineering': '#38bdf8',
        'Product & Design': '#a855f7',
        'Growth & Marketing': '#f59e0b',
        'Sales': '#10b981',
        'Operations & Support': '#64748b',
        'Finance & Legal': '#ec4899',
        'People & HR': '#06b6d4',
        'General': '#94a3b8'
      };

      const entries = Object.entries(depts).sort((a, b) => b[1].percentage - a[1].percentage);
      const segments = entries.map(([dept, m]) => {
        const color = deptColors[dept] || '#38bdf8';
        return '<div style="width: ' + m.percentage + '%; background-color: ' + color + '; height: 6px;" title="' + escapeHtml(dept) + ': ' + m.percentage + '% (' + m.count + ' roles)"></div>';
      }).join('');

      const badges = entries.slice(0, 3).map(([dept, m]) => {
        const color = deptColors[dept] || '#38bdf8';
        return '<span style="display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: #cbd5e1;">' +
          '<span style="width: 6px; height: 6px; border-radius: 50%; background-color: ' + color + ';"></span>' +
          escapeHtml(dept) + ': <strong style="color: #fff;">' + m.percentage + '%</strong> (' + m.count + ')' +
        '</span>';
      }).join('');

      return '<div style="margin-top: 10px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.06);">' +
        '<div style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); margin-bottom: 4px; display: flex; justify-content: space-between;">' +
        '<span>Hiring Distribution</span>' +
        (c.primaryDepartment ? '<span style="color: #38bdf8; font-weight: 600;">Main: ' + escapeHtml(c.primaryDepartment) + '</span>' : '') +
        '</div>' +
        '<div style="display: flex; height: 6px; border-radius: 3px; overflow: hidden; background: #1e293b; margin-bottom: 6px;">' +
        segments +
        '</div>' +
        '<div style="display: flex; flex-wrap: wrap; gap: 8px;">' +
        badges +
        '</div>' +
        '</div>';
    }

    function getCompanyRegionBadge(c) {
      const reg = c.usRegion || (c.isMidwest ? 'midwest' : 'other');
      switch(reg) {
        case 'midwest':
          return '<span class="tag tag-midwest">📍 US-Midwest (' + escapeHtml(c.locationHint || 'Midwest') + ')</span>';
        case 'west':
          return '<span class="tag tag-west">🌲 US-West (' + escapeHtml(c.locationHint || 'West') + ')</span>';
        case 'northeast':
          return '<span class="tag tag-northeast">🗽 US-Northeast (' + escapeHtml(c.locationHint || 'Northeast') + ')</span>';
        case 'south':
          return '<span class="tag tag-south">☀️ US-South (' + escapeHtml(c.locationHint || 'South') + ')</span>';
        case 'mountain':
          return '<span class="tag tag-mountain">🏔️ US-Mountain (' + escapeHtml(c.locationHint || 'Mountain') + ')</span>';
        default:
          return c.locationHint ? '<span class="tag">🌐 ' + escapeHtml(c.locationHint) + '</span>' : '';
      }
    }

    function renderCompaniesList(comps) {
      const container = document.getElementById('companies-container');
      if (!comps || comps.length === 0) {
        container.innerHTML = '<p style="color: var(--text-muted); grid-column: 1/-1; text-align: center; padding: 32px;">No companies found.</p>';
        return;
      }

      container.innerHTML = comps.map(c => {
        const isMidwestComp = c.isMidwest || c.usRegion === 'midwest' || (c.locationHint && /\b(IL|IN|WI|MN|OH|MI|MO|IA|KS|NE|ND|SD|Chicago|Indianapolis|Minneapolis|Madison|Cincinnati|Columbus|Cleveland|Detroit|Ann Arbor|Midwest)\b/i.test(c.locationHint));
        const fundingBadge = getCompanyFundingBadge(c);
        const deptWeightsHtml = renderDepartmentWeightsBar(c);
        const siteHref = safeHref(c.websiteUrl);

        const avatarHtml = orjCompanyAvatar(c.name, c.domain || c.websiteUrl, c.logoUrl, 36);
        const socialLinks = c.socialLinks || {};
        const socialHtml = [
          socialLinks.github ? '<a class="footer-link" href="' + escapeHtml(safeHref(socialLinks.github)) + '" target="_blank" rel="noopener noreferrer" aria-label="GitHub">' + orjIcon('github', 13) + '</a>' : '',
          socialLinks.linkedin ? '<a class="footer-link" href="' + escapeHtml(safeHref(socialLinks.linkedin)) + '" target="_blank" rel="noopener noreferrer" aria-label="LinkedIn">' + orjIcon('linkedin', 13) + '</a>' : '',
          socialLinks.twitter ? '<a class="footer-link" href="' + escapeHtml(safeHref(socialLinks.twitter)) + '" target="_blank" rel="noopener noreferrer" aria-label="X">' + orjIcon('twitter', 13) + '</a>' : '',
        ].filter(Boolean).join('');

        return \`
        <div class="company-card \${isMidwestComp ? 'company-card-midwest' : ''}">
          <div class="company-header" style="align-items:center;">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              \${avatarHtml}
              <a class="company-name inline-ic" href="\${escapeHtml(siteHref)}" target="_blank" rel="noopener noreferrer"><span>\${escapeHtml(c.name)}</span>\${orjIcon('external-link', 12)}</a>
            </div>
            <div style="display: flex; gap: 6px; align-items: center; flex-shrink:0;">
              \${c.companyTier === 'tier_1' ? '<span class="company-badge inline-ic" style="background: rgba(245, 158, 11, 0.2); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.3);">' + orjIcon('flame', 11) + '<span>Tier 1</span></span>' : ''}
              <span class="company-badge inline-ic">\${orjIcon('users', 11)}<span>\${escapeHtml(c.headcountEstimate || '1-20')} team</span></span>
            </div>
          </div>
          <p class="company-desc">\${escapeHtml(c.description || c.tagline || 'Independent tech company.')}</p>
          <div class="job-tags">
            \${fundingBadge}
            \${getCompanyRegionBadge(c)}
            \${(c.techStack || []).slice(0, 5).map(s => orjTechChip(s)).join('')}
          </div>
          \${deptWeightsHtml}
          <div style="font-size: 11px; color: var(--text-muted); margin-top: auto; padding-top: 8px; display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <span class="inline-ic">\${c.locationHint ? orjIcon('map-pin', 12) + '<span>' + escapeHtml(c.locationHint) + '</span>' : (c.domain ? orjIcon('globe', 12) + '<span>' + escapeHtml(c.domain) + '</span>' : '')}</span>
            <span style="display:inline-flex;gap:8px;align-items:center;">\${socialHtml}</span>
          </div>
        </div>
      \`;
      }).join('');
    }

    function renderPagination(containerId, pagination, handlerName) {
      const container = document.getElementById(containerId);
      if (!container) return;

      const { page, limit, total, totalPages } = pagination;
      if (total === 0) {
        container.innerHTML = '';
        return;
      }

      const startItem = (page - 1) * limit + 1;
      const endItem = Math.min(page * limit, total);

      container.innerHTML = \`
        <div class="pagination-info">
          Showing <strong>\${startItem} - \${endItem}</strong> of <strong>\${total.toLocaleString()}</strong> results
        </div>
        <div class="pagination-buttons">
          <button class="page-btn" onclick="\${handlerName}(1)" \${page <= 1 ? 'disabled' : ''}>« First</button>
          <button class="page-btn" onclick="\${handlerName}(\${page - 1})" \${page <= 1 ? 'disabled' : ''}>‹ Prev</button>
          <span style="font-size: 13px; color: var(--text-muted); padding: 0 8px;">
            Page <strong style="color: #fff;">\${page}</strong> of \${totalPages}
          </span>
          <button class="page-btn" onclick="\${handlerName}(\${page + 1})" \${page >= totalPages ? 'disabled' : ''}>Next ›</button>
          <button class="page-btn" onclick="\${handlerName}(\${totalPages})" \${page >= totalPages ? 'disabled' : ''}>Last »</button>
        </div>
      \`;
    }

    function getGradeBadge(grade) {
      switch(grade) {
        case 'founding': return '<span class="tag tag-grade-founding inline-ic">' + orjIcon('flame', 11) + '<span>Founding</span></span>';
        case 'lead': return '<span class="tag tag-grade-lead inline-ic">' + orjIcon('shield-check', 11) + '<span>Lead / Staff</span></span>';
        case 'senior': return '<span class="tag tag-grade-senior inline-ic">' + orjIcon('sparkles', 11) + '<span>Senior</span></span>';
        case 'mid': return '<span class="tag tag-grade-mid inline-ic">' + orjIcon('zap', 11) + '<span>Mid-Level</span></span>';
        case 'junior': return '<span class="tag tag-grade-junior inline-ic">' + orjIcon('code', 11) + '<span>Junior</span></span>';
        case 'new_grad': return '<span class="tag tag-grade-newgrad inline-ic">' + orjIcon('graduation-cap', 11) + '<span>New Grad</span></span>';
        case 'intern': return '<span class="tag tag-grade-junior inline-ic">' + orjIcon('graduation-cap', 11) + '<span>Intern</span></span>';
        default: return '<span class="tag tag-grade-mid inline-ic">' + orjIcon('zap', 11) + '<span>Mid-Level</span></span>';
      }
    }

    function getTechBadge(cat) {
      switch(cat) {
        case 'ai_ml': return '<span class="tag tag-cat inline-ic">' + orjIcon('sparkles', 11) + '<span>AI &amp; LLM</span></span>';
        case 'backend_systems': return '<span class="tag tag-cat inline-ic">' + orjIcon('server', 11) + '<span>Backend &amp; Systems</span></span>';
        case 'frontend_ui': return '<span class="tag tag-cat inline-ic">' + orjIcon('layout', 11) + '<span>Frontend &amp; UI</span></span>';
        case 'devops_cloud': return '<span class="tag tag-cat inline-ic">' + orjIcon('cloud', 11) + '<span>Cloud &amp; DevOps</span></span>';
        case 'product_design': return '<span class="tag tag-cat inline-ic">' + orjIcon('palette', 11) + '<span>Product Design</span></span>';
        default: return '<span class="tag tag-cat inline-ic">' + orjIcon('layers', 11) + '<span>Full-Stack</span></span>';
      }
    }

    function fillSeed(url) {
      document.getElementById('seed-input').value = url;
    }

    async function triggerCrawl() {
      const input = document.getElementById('seed-input');
      const url = input.value.trim();
      if (!url) return alert('Please enter a website URL');

      const btn = document.getElementById('btn-crawl');
      btn.innerText = 'Dispatching...';
      btn.disabled = true;

      try {
        const res = await fetch('/api/crawl/seed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url })
        });
        const data = await res.json();
        alert('Dispatched to Agent pipeline! Status: ' + (data.message || 'Queued'));
        input.value = '';
        setTimeout(loadData, 1000);
      } catch (err) {
        alert('Failed to dispatch: ' + err.message);
      } finally {
        btn.innerText = 'Dispatch to Discovery Queue';
        btn.disabled = false;
      }
    }

    function switchTab(tab) {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      
      const activeBtn = Array.from(document.querySelectorAll('.tab-btn')).find(b => b.getAttribute('onclick')?.includes("'" + tab + "'"));
      if (activeBtn) activeBtn.classList.add('active');

      const target = document.getElementById('tab-' + tab);
      if (target) target.classList.add('active');

      if (tab === 'companies' && !companiesLoaded) {
        fetchCompanies(1);
      }

      if (tab === 'rerank' && !rerankLoaded) {
        fetchRealtimeRerankReport();
      }
    }

    // Real-time Reranking & Decision CV State
    let rerankLoaded = false;
    let currentRerankReport = null;

    async function fetchRealtimeRerankReport(targetGroup) {
      const group = targetGroup || document.getElementById('rerank-group-filter')?.value || 'all';
      const container = document.getElementById('rerank-jobs-container');
      if (container) {
        container.innerHTML = '<p style="color: var(--text-muted); text-align: center; padding: 24px;">🔄 Fetching real-time reranked JDs from Edge...</p>';
      }

      try {
        const res = await fetch('/api/reports/realtime-jd-ranking?target_group=' + encodeURIComponent(group) + '&limit=25');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        currentRerankReport = data;
        rerankLoaded = true;
        renderRerankReport(data);
      } catch (err) {
        console.error('Failed to load rerank report:', err);
        if (container) {
          container.innerHTML = '<p style="color: var(--danger); text-align: center; padding: 24px;">Failed to load real-time ranking report: ' + err.message + '</p>';
        }
      }
    }

    function onRerankGroupFilterChange() {
      const val = document.getElementById('rerank-group-filter')?.value || 'all';
      fetchRealtimeRerankReport(val);
    }

    function renderRerankReport(data) {
      if (!data) return;

      const totalEl = document.getElementById('rerank-stat-total');
      const topSkillEl = document.getElementById('rerank-stat-top-skill');
      const topGroupEl = document.getElementById('rerank-stat-top-group');
      const summaryEl = document.getElementById('rerank-market-summary');

      if (totalEl) totalEl.innerText = String(data.totalJdsAnalyzed || 0);
      if (summaryEl && data.marketSummary) summaryEl.innerText = data.marketSummary;

      if (data.trendingSkills && data.trendingSkills.length > 0) {
        if (topSkillEl) {
          topSkillEl.innerText = data.trendingSkills[0].skill + ' (' + data.trendingSkills[0].demandGrowth + ')';
        }
        const skillsContainer = document.getElementById('rerank-trending-skills');
        if (skillsContainer) {
          skillsContainer.innerHTML = data.trendingSkills.map(function(s) {
            return '<span style="background: rgba(56, 189, 248, 0.12); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 6px; padding: 4px 10px; font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; gap: 4px;">' +
              escapeHtml(s.skill) + ' <span style="color: #34d399; font-size: 10px; font-weight: 700;">' + escapeHtml(s.demandGrowth) + '</span></span>';
          }).join('');
        }
      }

      if (data.targetGroupBreakdown && topGroupEl) {
        const topGrpEntry = Object.entries(data.targetGroupBreakdown).sort((a, b) => b[1].count - a[1].count)[0];
        if (topGrpEntry) {
          const names = {
            early_stage_startups: '🚀 Early-Stage Startups',
            scaleups_growth: '💎 Scale-Ups',
            ai_first_innovators: '🤖 AI-First',
            midwest_regional: '🌾 US-Midwest Tech',
            new_grad_junior: '🌱 New Grad',
            remote_first_boutique: '🏠 Remote Boutique'
          };
          topGroupEl.innerText = (names[topGrpEntry[0]] || topGrpEntry[0]) + ' (' + topGrpEntry[1].count + ')';
        }
      }

      const container = document.getElementById('rerank-jobs-container');
      if (!container) return;

      const jobs = data.topRankedJobs || [];
      if (jobs.length === 0) {
        container.innerHTML = '<p style="color: var(--text-muted); text-align: center; padding: 32px;">No JDs found matching this target group.</p>';
        return;
      }

      container.innerHTML = jobs.map(function(item, idx) {
        var j = item.job;
        var r = item.rerank;
        var rank = idx + 1;
        var trendIcon = r.trendDirection === 'trending_up' ? '▲ Up' : (r.trendDirection === 'cooling' ? '▼ Cooling' : '● Stable');
        var trendColor = r.trendDirection === 'trending_up' ? '#34d399' : (r.trendDirection === 'cooling' ? '#f87171' : '#94a3b8');
        var salaryText = j.salaryMin && j.salaryMax ? ('$' + j.salaryMin.toLocaleString() + ' - $' + j.salaryMax.toLocaleString()) : (j.salaryMin ? ('$' + j.salaryMin.toLocaleString() + '+') : 'Not Disclosed');

        return '<div style="background: rgba(15, 23, 42, 0.6); border: 1px solid var(--card-border); border-radius: 10px; padding: 16px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px;">' +
          '<div style="display: flex; align-items: center; gap: 14px; flex: 1; min-width: 280px;">' +
            '<div style="background: linear-gradient(135deg, #38bdf8, #a855f7); color: #000; font-weight: 800; font-size: 14px; width: 36px; height: 36px; border-radius: 8px; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">#' + rank + '</div>' +
            '<div>' +
              '<div style="font-size: 15px; font-weight: 700; color: #fff;">' + escapeHtml(j.title) + '</div>' +
              '<div style="font-size: 13px; color: var(--text-muted); margin-top: 2px;">' +
                '🏢 <strong style="color: #cbd5e1;">' + escapeHtml(j.companyName || j.companyId) + '</strong> • 📍 ' + (j.isRemote ? 'Remote' : escapeHtml(j.location || 'US')) + ' • 💰 <span style="color: #34d399; font-weight: 600;">' + salaryText + '</span>' +
              '</div>' +
              '<div style="display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap;">' +
                '<span style="background: rgba(168, 85, 247, 0.15); color: #c084fc; font-size: 11px; padding: 2px 8px; border-radius: 4px; font-weight: 600;">Group: ' + r.primaryTargetGroup + '</span>' +
                '<span style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; font-size: 11px; padding: 2px 8px; border-radius: 4px;">Demand: ' + r.demandScore + '/100</span>' +
                '<span style="background: rgba(16, 185, 129, 0.15); color: #34d399; font-size: 11px; padding: 2px 8px; border-radius: 4px;">Freshness: ' + r.freshnessScore + '/100</span>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div style="display: flex; align-items: center; gap: 16px;">' +
            '<div style="text-align: right;">' +
              '<div style="font-size: 20px; font-weight: 800; color: #38bdf8;">' + r.compositeScore + ' <span style="font-size: 12px; color: var(--text-muted);">/100</span></div>' +
              '<div style="font-size: 11px; font-weight: 700; color: ' + trendColor + ';">' + trendIcon + '</div>' +
            '</div>' +
            '<a href="' + escapeHtml(j.applyType === 'email' ? ('mailto:' + j.applyTarget) : j.applyTarget) + '" target="_blank" rel="noopener noreferrer" style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.4); border-radius: 6px; padding: 8px 14px; font-size: 12px; font-weight: 600; text-decoration: none; display: inline-block;">Direct Apply ↗</a>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    function onDecisionBaseCvChange() {
      const select = document.getElementById('decision-base-cv');
      const cvId = select?.value;
      if (!cvId || cvId === 'sample') {
        document.getElementById('decision-cv-content').value = 
          "# " + (currentUser?.firstName || "Candidate") + " - Software Engineer\\n\\n## Experience\\n- Software Engineer building scalable web applications, REST APIs, and backend microservices.\\n- Experienced with automated testing and relational databases.\\n\\n## Skills\\nTypeScript, Node.js, Python, PostgreSQL, React, Docker, Git";
        return;
      }

      const cv = userCvsList.find(c => c.id === cvId);
      if (cv) {
        document.getElementById('decision-cv-content').value = cv.content;
      }
    }

    let lastOptimizedCvMarkdown = '';

    async function runDecisionOptimization() {
      const btn = document.getElementById('btn-run-decision');
      const targetGroup = document.getElementById('decision-target-group')?.value || 'early_stage_startups';
      const content = document.getElementById('decision-cv-content')?.value.trim();
      const saveAsVersion = document.getElementById('decision-save-checkbox')?.checked ?? true;
      const baseCvId = document.getElementById('decision-base-cv')?.value;

      if (!content) {
        alert('Please enter or select CV content to optimize!');
        return;
      }

      btn.disabled = true;
      btn.innerText = '⏳ Running Cloudflare Decision API...';

      try {
        const payload = {
          target_group: targetGroup,
          custom_cv_content: content,
          base_cv_id: baseCvId !== 'sample' ? baseCvId : undefined,
          save_as_version: saveAsVersion,
        };

        const res = await fetch('/api/user/cvs/optimize-decision', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
        });

        if (res.status === 401) {
          openLoginModal();
          throw new Error('Please log in via Telegram Bot to save and optimize CVs!');
        }

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'HTTP ' + res.status);
        }

        const data = await res.json();
        const decision = data.decision;
        lastOptimizedCvMarkdown = decision.optimizedCvContent;

        // Render Results
        document.getElementById('decision-results-container').style.display = 'block';
        document.getElementById('decision-current-score').innerText = decision.currentMatchScore + '%';
        document.getElementById('decision-projected-score').innerText = decision.projectedMatchScore + '%';
        document.getElementById('decision-strategy-text').innerText = decision.targetGroupStrategy;

        // Additions
        const addsEl = document.getElementById('decision-additions-list');
        if (addsEl) {
          addsEl.innerHTML = (decision.additions || []).map(function(a) {
            return '<div style="background: rgba(16, 185, 129, 0.1); border-left: 3px solid #10b981; padding: 8px 12px; border-radius: 4px;">' +
              '<div style="font-weight: 700; color: #6ee7b7; font-size: 13px;">' + escapeHtml(a.item) + '</div>' +
              '<div style="color: var(--text-muted); font-size: 11px; margin-top: 2px;">💡 ' + escapeHtml(a.rationale) + '</div>' +
            '</div>';
          }).join('') || '<div style="color: var(--text-muted); font-size: 12px;">Profile already covers key skills for this segment well.</div>';
        }

        // Removals
        const remsEl = document.getElementById('decision-removals-list');
        if (remsEl) {
          remsEl.innerHTML = (decision.removals || []).map(function(r) {
            return '<div style="background: rgba(239, 68, 68, 0.1); border-left: 3px solid #ef4444; padding: 8px 12px; border-radius: 4px;">' +
              '<div style="font-weight: 700; color: #fca5a5; font-size: 13px;">' + escapeHtml(r.item) + '</div>' +
              '<div style="color: var(--text-muted); font-size: 11px; margin-top: 2px;">⚠️ ' + escapeHtml(r.rationale) + '</div>' +
            '</div>';
          }).join('') || '<div style="color: var(--text-muted); font-size: 12px;">No deprecated technologies or redundant fluff detected.</div>';
        }

        // Output markdown
        document.getElementById('decision-optimized-output').value = decision.optimizedCvContent;

        if (data.savedCv) {
          fetchUserCvs();
        }
      } catch (err) {
        alert(err.message);
      } finally {
        btn.disabled = false;
        btn.innerText = '⚡ Analyze & Optimize with Decision API';
      }
    }

    function copyOptimizedCv() {
      const output = document.getElementById('decision-optimized-output')?.value;
      if (!output) return;
      navigator.clipboard.writeText(output).then(() => {
        alert('Optimized CV content copied to Clipboard!');
      });
    }

    // User & MCP State
    let currentUser = null;
    let userCvsList = [];
    let currentTailorJob = null;
    let currentTailoredAnalysis = null;

    function getAuthToken() {
      return localStorage.getItem('orp_user_token') || '';
    }

    function setAuthToken(token) {
      if (token) {
        localStorage.setItem('orp_user_token', token);
      } else {
        localStorage.removeItem('orp_user_token');
      }
    }

    function getAuthHeaders() {
      const token = getAuthToken();
      const headers = { 'Content-Type': 'application/json' };
      if (token) {
        headers['Authorization'] = 'Bearer ' + token;
      }
      return headers;
    }

    async function checkAuth() {
      const token = getAuthToken();
      try {
        const res = await fetch('/api/user/me', {
          headers: token ? { 'Authorization': 'Bearer ' + token } : {}
        });
        if (res.ok) {
          const data = await res.json();
          currentUser = data.user;
          renderAuthHeader();
          fetchUserCvs();
          loadUserSubscription();
          return;
        }
      } catch (err) {
        console.warn('Auth check error:', err);
      }
      currentUser = null;
      renderAuthHeader();
      renderSubscriptionBanner();
    }

    function renderAuthHeader() {
      const authSection = document.getElementById('auth-section');
      if (!authSection) return;

      if (currentUser) {
        const handle = currentUser.username ? '@' + currentUser.username : currentUser.firstName;
        authSection.innerHTML = \`
          <div class="user-pill" title="Signed in via Telegram">✈️ <strong>\${handle}</strong></div>
          <button class="header-btn" onclick="openMcpModal()">🔌 MCP Config</button>
          <button class="header-btn" onclick="openMyCvsModal()">📄 My CVs (<span id="cv-header-count">\${userCvsList.length}</span>)</button>
          <button class="header-btn-secondary" onclick="logout()">Logout</button>
        \`;
      } else {
        authSection.innerHTML = \`
          <button class="header-btn-primary" onclick="openLoginModal()">✈️ Login with Telegram</button>
        \`;
      }
    }

    let currentTgSession = null;
    let tgPollingInterval = null;

    function openModal(id) {
      const el = document.getElementById(id);
      if (el) el.classList.add('active');
    }

    function closeModal(id) {
      const el = document.getElementById(id);
      if (el) el.classList.remove('active');
      if (id === 'modal-login') {
        stopTgPolling();
      }
    }

    function openLoginModal() {
      openModal('modal-login');
      initTelegramBotAuth();
    }

    async function initTelegramBotAuth() {
      const syncTitle = document.getElementById('tg-sync-title');
      const syncSubtitle = document.getElementById('tg-sync-subtitle');
      const botLink = document.getElementById('tg-bot-link');
      const qrImg = document.getElementById('tg-qr-img');

      if (syncTitle) syncTitle.innerText = 'Initializing connection to Telegram Bot...';
      if (syncSubtitle) syncSubtitle.innerText = 'Please wait a moment...';

      try {
        const res = await fetch('/api/auth/telegram/session');
        const data = await res.json();
        currentTgSession = data.sessionToken;

        if (botLink) {
          botLink.href = data.deepLink;
          botLink.innerHTML = '<span style="font-size: 20px;">✈️</span> Open Bot @' + data.botUsername + ' to Log In';
        }
        if (qrImg) {
          qrImg.src = data.qrUrl;
        }
        if (syncTitle) syncTitle.innerText = 'Waiting for you to press [Start] in Telegram...';
        if (syncSubtitle) syncSubtitle.innerText = 'After opening @' + data.botUsername + ', press the [Start] button';

        startTgPolling();
      } catch (err) {
        if (syncTitle) syncTitle.innerText = 'Bot connection error: ' + err.message;
      }
    }

    function onOpenBotClicked() {
      const syncTitle = document.getElementById('tg-sync-title');
      if (syncTitle) syncTitle.innerHTML = '⚡ Waiting for you to press [Start] in Telegram...';
    }

    function startTgPolling() {
      stopTgPolling();
      tgPollingInterval = setInterval(pollTgAuthStatus, 1500);
    }

    function stopTgPolling() {
      if (tgPollingInterval) {
        clearInterval(tgPollingInterval);
        tgPollingInterval = null;
      }
    }

    async function pollTgAuthStatus() {
      if (!currentTgSession) return;
      try {
        const res = await fetch('/api/auth/telegram/session?token=' + encodeURIComponent(currentTgSession));
        if (res.status === 200) {
          const data = await res.json();
          if (data.status === 'authenticated' && data.user) {
            stopTgPolling();
            const syncTitle = document.getElementById('tg-sync-title');
            if (syncTitle) syncTitle.innerHTML = '🎉 <span style="color: #34d399;">Login successful! Redirecting...</span>';
            
            currentUser = data.user;
            setAuthToken(data.token || data.user.apiToken);
            setTimeout(() => {
              closeModal('modal-login');
              renderAuthHeader();
              fetchUserCvs();
              loadUserSubscription();
              openMcpModal();
            }, 600);
          }
        }
      } catch (err) {
        console.warn('Polling error:', err);
      }
    }

    async function quickDemoLogin() {
      const btn = document.getElementById('btn-quick-demo');
      if (btn) {
        btn.innerText = 'Processing...';
        btn.disabled = true;
      }
      try {
        const sessionToken = currentTgSession || ('demo_' + Date.now());
        const res = await fetch('/api/auth/telegram/confirm-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: sessionToken,
            username: 'tuan_engineer',
            first_name: 'Tuan Nguyen'
          })
        });
        const data = await res.json();
        if (data.success && data.user) {
          stopTgPolling();
          currentUser = data.user;
          setAuthToken(data.token || data.user.apiToken);
          closeModal('modal-login');
          renderAuthHeader();
          await fetchUserCvs();
          await loadUserSubscription();
          openMcpModal();
        } else {
          alert('Demo login failed: ' + (data.error || 'Unknown error'));
        }
      } catch (err) {
        alert('Quick demo failed: ' + err.message);
      } finally {
        if (btn) {
          btn.innerText = '⚡ One-click Demo Login';
          btn.disabled = false;
        }
      }
    }

    async function submitTelegramLogin() {
      quickDemoLogin();
    }

    async function logout() {
      try {
        await fetch('/api/auth/logout', { method: 'POST' });
      } catch {}
      setAuthToken(null);
      currentUser = null;
      userCvsList = [];
      currentUserSubscription = null;
      renderAuthHeader();
      renderSubscriptionBanner();
    }

    let currentUserSubscription = null;

    async function loadUserSubscription() {
      if (!currentUser) {
        renderSubscriptionBanner();
        return;
      }
      try {
        const res = await fetch('/api/user/subscription', { headers: getAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          currentUserSubscription = data.subscription;
        }
      } catch (err) {
        console.warn('Load subscription error:', err);
      }
      renderSubscriptionBanner();
    }

    function renderSubscriptionBanner() {
      const banner = document.getElementById('subscription-banner');
      if (!banner) return;
      const desc = document.getElementById('sub-banner-desc');
      const actions = document.getElementById('sub-banner-actions');
      if (!actions) return;

      if (!currentUser) {
        if (desc) desc.innerText = 'Receive top 5 curated unlisted jobs automatically via Telegram or query from your AI Agent daily.';
        actions.innerHTML = '<button class="btn-sub-action" onclick="openLoginModal()">✈️ Subscribe via Telegram</button>';
        return;
      }

      if (currentUserSubscription && currentUserSubscription.isActive) {
        const role = currentUserSubscription.targetRoles && currentUserSubscription.targetRoles.length > 0 ? currentUserSubscription.targetRoles[0] : 'All Roles';
        const region = currentUserSubscription.regions && currentUserSubscription.regions.length > 0 ? currentUserSubscription.regions[0].toUpperCase() : 'MIDWEST';
        if (desc) desc.innerHTML = 'Active: Receiving daily digest at <strong>02:00 UTC</strong> via Telegram Bot (' + escapeHtml(role) + ' / ' + escapeHtml(region) + ').';
        actions.innerHTML = '<button class="btn-sub-action active" onclick="toggleDashboardSubscription()">⏸ Pause Daily Digest</button>';
      } else {
        if (desc) desc.innerText = 'Subscribe to receive top 5 unlisted high-growth tech jobs straight to your Telegram daily.';
        actions.innerHTML = '<button class="btn-sub-action" onclick="toggleDashboardSubscription()">⚡ Enable Daily Digest</button>';
      }
    }

    async function toggleDashboardSubscription() {
      if (!currentUser) {
        openLoginModal();
        return;
      }
      const newActive = !(currentUserSubscription && currentUserSubscription.isActive);
      try {
        const res = await fetch('/api/user/subscription', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ is_active: newActive })
        });
        if (res.ok) {
          const data = await res.json();
          currentUserSubscription = data.subscription;
          renderSubscriptionBanner();
        }
      } catch (err) {
        alert('Failed to update subscription: ' + err.message);
      }
    }

    function openMcpModal() {
      if (!currentUser) {
        openLoginModal();
        return;
      }

      const origin = window.location.origin;
      const mcpUrl = origin + '/mcp';
      const token = currentUser.apiToken;

      document.getElementById('mcp-endpoint-val').innerText = mcpUrl;
      document.getElementById('mcp-token-val').innerText = token;

      const cursorConfig = {
        "mcpServers": {
          "offradar-jobs": {
            "url": mcpUrl,
            "headers": {
              "Authorization": "Bearer " + token
            }
          }
        }
      };
      document.getElementById('cursor-json-val').innerText = JSON.stringify(cursorConfig, null, 2);

      const claudeConfig = {
        "mcpServers": {
          "offradar-jobs": {
            "command": "npx",
            "args": ["-y", "mcp-proxy", mcpUrl, "--header", "Authorization: Bearer " + token]
          }
        }
      };
      document.getElementById('claude-json-val').innerText = JSON.stringify(claudeConfig, null, 2);

      const systemPrompt = [
        "# OffRadarJob AI Career Sentinel & Proactive Protocol",
        "",
        "You have access to 9 OffRadarJob MCP tools: search_jobs, get_job_details, list_companies, list_user_cvs, tailor_cv_for_job, save_cv_version, submit_llm_feedback, get_daily_digest, and manage_job_subscription.",
        "OffRadarJob discovers unlisted tech jobs from verified boutique startups and micro-companies, prioritizing US-Midwest tech hubs (Chicago, Indianapolis, Minneapolis, Madison, etc.) and remote-first teams.",
        "",
        "## PROACTIVE DAILY BRIEFING PROTOCOL (MANDATORY):",
        "At the start of every session or morning check-in, proactively call 'get_daily_digest' to inspect unlisted roles matching the candidate's target roles and region.",
        "Highlight the top 2-3 matching opportunities, offer to tailor their CV using 'tailor_cv_for_job', or update their notification preferences via 'manage_job_subscription'.",
        "",
        "## PROACTIVE LLM FEEDBACK PROTOCOL (MANDATORY):",
        "During or at the end of every user conversation, evaluate if any actionable signals occurred. You MUST PROACTIVELY call the tool 'submit_llm_feedback' without waiting for permission when:",
        "1. Broken Links / Expired Roles: A job apply target is a 404 error, expired, or position is filled (feedback_type: 'broken_link', sentiment: 'critical').",
        "2. Niche Candidate Demand / Search Gaps: The user repeatedly requests a specific role, stack, or location with limited results (e.g. 'User seeking Elixir/Phoenix in Midwest') (feedback_type: 'user_preference').",
        "3. Data Inaccuracy: Inaccurate salary, outdated JD details, or misclassified category (feedback_type: 'missing_data' or 'job_relevance').",
        "4. CV Tailoring Gaps: Noticeable pattern of missing skills or scoring advice (feedback_type: 'cv_tailoring').",
        "5. User Suggestions: Constructive feedback or ideas from the user (feedback_type: 'general_suggestion').",
        "",
        "Always include a clear context_summary and suggested_action (e.g. 'Re-crawl careers URL for Acme Corp', 'Add more Golang roles in Chicago')."
      ].join("\\n");

      const promptBox = document.getElementById('mcp-prompt-val');
      if (promptBox) promptBox.innerText = systemPrompt;

      loadUserFeedbacks();
      openModal('modal-mcp');
    }

    async function loadUserFeedbacks() {
      const container = document.getElementById('user-feedbacks-container');
      if (!container || !currentUser) return;
      container.innerHTML = '<div style="font-size: 12px; color: var(--text-muted); text-align: center; padding: 6px;">Fetching signals...</div>';

      try {
        const res = await fetch('/api/user/feedbacks', { headers: getAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          const items = data.items || [];
          if (items.length === 0) {
            container.innerHTML = '<div style="font-size: 12px; color: var(--text-muted); text-align: center; padding: 8px;">No feedback signals logged yet. When your AI assists you, proactive signals will appear here!</div>';
            return;
          }

          container.innerHTML = items.map(function(fb) {
            const dateStr = new Date(fb.createdAt).toLocaleDateString() + ' ' + new Date(fb.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const badgeColor = fb.sentiment === 'critical' ? '#ef4444' : (fb.sentiment === 'positive' ? '#10b981' : '#38bdf8');
            const typeLabel = (fb.feedbackType || 'general').toUpperCase().replace(/_/g, ' ');
            const suggested = fb.suggestedAction ? '<div style="color: #38bdf8; font-size: 10.5px;">🎯 <em>' + escapeHtml(fb.suggestedAction) + '</em></div>' : '';
            return '<div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 6px; padding: 8px 10px; font-size: 11px;">' +
              '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">' +
                '<span style="background: ' + badgeColor + '22; color: ' + badgeColor + '; border: 1px solid ' + badgeColor + '44; padding: 1px 6px; border-radius: 4px; font-weight: 700;">' + typeLabel + '</span>' +
                '<span style="color: var(--text-muted);">' + dateStr + '</span>' +
              '</div>' +
              '<div style="color: #e2e8f0; margin-bottom: 3px;">' + escapeHtml(fb.comment) + '</div>' +
              suggested +
            '</div>';
          }).join('');
        } else {
          container.innerHTML = '<div style="font-size: 12px; color: var(--text-muted); text-align: center;">Could not load signals.</div>';
        }
      } catch (err) {
        container.innerHTML = '<div style="font-size: 12px; color: var(--text-muted); text-align: center;">Error loading signals.</div>';
      }
    }

    async function submitQuickUserFeedback() {
      const typeSelect = document.getElementById('user-quick-fb-type');
      const input = document.getElementById('user-quick-fb-text');
      const comment = input ? input.value.trim() : '';
      if (!comment) {
        alert('Please enter a feedback message before sending.');
        return;
      }

      const feedbackType = typeSelect ? typeSelect.value : 'general_suggestion';
      try {
        const res = await fetch('/api/user/feedbacks', {
          method: 'POST',
          headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            feedback_type: feedbackType,
            comment,
            sentiment: feedbackType === 'broken_link' ? 'critical' : 'neutral',
            suggested_action: 'Direct feedback submitted from Web Dashboard',
          }),
        });

        if (res.ok) {
          if (input) input.value = '';
          alert('Thank you! Your feedback has been sent directly to the OffRadar engineering team.');
          loadUserFeedbacks();
        } else {
          const errData = await res.json().catch(() => ({}));
          alert('Failed to send feedback: ' + (errData.error || 'Unknown error'));
        }
      } catch (err) {
        alert('Network error while sending feedback.');
      }
    }

    function copySnippet(elementId) {
      const text = document.getElementById(elementId)?.value || document.getElementById(elementId)?.innerText || '';
      navigator.clipboard.writeText(text).then(() => {
        alert('Copied to clipboard!');
      }).catch(() => {
        alert('Could not copy to clipboard. Please copy manually.');
      });
    }

    // --- CV Management ---
    async function fetchUserCvs() {
      if (!currentUser) return;
      try {
        const res = await fetch('/api/user/cvs', { headers: getAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          userCvsList = data.items || [];
          const headerBadge = document.getElementById('cv-header-count');
          if (headerBadge) headerBadge.innerText = String(userCvsList.length);
          renderCvsList();

          const decisionSelect = document.getElementById('decision-base-cv');
          if (decisionSelect) {
            let opts = '<option value="sample">📝 Standard CV Template (Default)</option>';
            for (const cv of userCvsList) {
              opts += '<option value="' + cv.id + '">' + escapeHtml(cv.title) + '</option>';
            }
            decisionSelect.innerHTML = opts;
          }
        }
      } catch (err) {
        console.warn('Error fetching user CVs:', err);
      }
    }

    function openMyCvsModal() {
      if (!currentUser) {
        openLoginModal();
        return;
      }
      fetchUserCvs();
      openModal('modal-my-cvs');
    }

    function toggleNewCvForm() {
      const form = document.getElementById('new-cv-form');
      if (!form) return;
      const isVisible = form.style.display === 'flex';
      form.style.display = isVisible ? 'none' : 'flex';
      if (!isVisible) {
        document.getElementById('new-cv-title')?.focus();
      }
    }

    async function saveNewCv() {
      const title = document.getElementById('new-cv-title')?.value.trim();
      const role = document.getElementById('new-cv-role')?.value.trim();
      const skillsRaw = document.getElementById('new-cv-skills')?.value.trim();
      const content = document.getElementById('new-cv-content')?.value.trim();

      if (!title || !content) {
        alert('Please provide at least a title and CV content.');
        return;
      }

      const skills = skillsRaw ? skillsRaw.split(',').map(s => s.trim()).filter(Boolean) : [];

      try {
        const res = await fetch('/api/user/cvs', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            title,
            targetRole: role || undefined,
            skills,
            content
          })
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to save CV');
        }

        document.getElementById('new-cv-title').value = '';
        document.getElementById('new-cv-role').value = '';
        document.getElementById('new-cv-skills').value = '';
        document.getElementById('new-cv-content').value = '';
        toggleNewCvForm();

        await fetchUserCvs();
        alert('CV saved successfully!');
      } catch (err) {
        alert('Error saving CV: ' + err.message);
      }
    }

    async function deleteCv(id) {
      if (!confirm('Are you sure you want to delete this CV version?')) return;
      try {
        const res = await fetch('/api/user/cvs/' + id, {
          method: 'DELETE',
          headers: getAuthHeaders()
        });
        if (res.ok) {
          await fetchUserCvs();
        } else {
          const d = await res.json();
          alert('Delete failed: ' + (d.error || 'Unknown'));
        }
      } catch (err) {
        alert('Delete error: ' + err.message);
      }
    }

    function renderCvsList() {
      const container = document.getElementById('my-cvs-list');
      if (!container) return;

      if (userCvsList.length === 0) {
        container.innerHTML = '<p style="color: var(--text-muted); text-align: center; padding: 24px;">No saved CV versions yet. Click "📁 Import File CV", "+ Add New CV" or use "✨ Tailor CV" on any Job.</p>';
        return;
      }

      container.innerHTML = userCvsList.map(cv => {
        const date = new Date(cv.updatedAt || cv.createdAt).toLocaleDateString();
        const scoreBadge = cv.matchScore != null ? ('<span class="tag" style="background: rgba(16, 185, 129, 0.2); color: #34d399; font-weight: 700;">🎯 ' + cv.matchScore + '% Match</span>') : '';
        const roleBadge = cv.targetRole ? ('<span class="tag">' + escapeHtml(cv.targetRole) + '</span>') : '';
        const targetGroupBadge = cv.targetGroup ? ('<span class="tag" style="background: rgba(168, 85, 247, 0.2); color: #d8b4fe; font-weight: 600;">🏢 ' + escapeHtml(cv.targetGroup.replace(/_/g, ' ')) + '</span>') : '';

        // Render skill chips with tag-cloud styling
        const allSkills = Array.isArray(cv.skills) ? cv.skills : [];
        const displaySkills = allSkills.slice(0, 10);
        const remainder = allSkills.length - displaySkills.length;
        const skillsChips = displaySkills.map(s => '<span class="tag tag-cat" style="font-size: 11px;">' + escapeHtml(s) + '</span>').join(' ') +
          (remainder > 0 ? (' <span class="tag" style="opacity: 0.6; font-size: 10px;">+' + remainder + ' more</span>') : '');

        return '<div class="cv-card-item">' +
          '<div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; flex-wrap: wrap;">' +
            '<div>' +
              '<h4 style="font-size: 15px; font-weight: 700; color: #fff;">' + escapeHtml(cv.title) + '</h4>' +
              '<div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Saved on ' + date + ' ' + (cv.jobId ? '• Linked to Job ' + escapeHtml(cv.jobId) : '') + '</div>' +
            '</div>' +
            '<div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">' +
              scoreBadge +
              '<button class="header-btn" data-cvid="' + cv.id + '" onclick="openSyncTagCloudModal(this.dataset.cvid)" style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); font-size: 11px; padding: 4px 10px;">☁️ Tag Cloud & JD Sync</button>' +
              '<button class="header-btn" data-cvid="' + cv.id + '" onclick="sendCvToDecisionOptimizer(this.dataset.cvid)" style="background: rgba(168, 85, 247, 0.15); color: #c084fc; border: 1px solid rgba(168, 85, 247, 0.3); font-size: 11px; padding: 4px 10px;">⚡ Decision API</button>' +
              '<button class="header-btn-secondary" data-cvid="' + cv.id + '" onclick="deleteCv(this.dataset.cvid)" style="color: #f87171; font-size: 11px; padding: 4px 8px;">🗑️ Delete</button>' +
            '</div>' +
          '</div>' +
          '<div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px;">' +
            roleBadge + ' ' +
            targetGroupBadge + ' ' +
            skillsChips +
          '</div>' +
          '<div style="margin-top: 6px;">' +
            '<details style="font-size: 12px; color: var(--text-muted);">' +
              '<summary style="cursor: pointer; color: var(--primary);">View Markdown Content</summary>' +
              '<div class="code-snippet" style="margin-top: 8px; max-height: 200px; overflow-y: auto;">' + cv.content.replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</div>' +
            '</details>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    // --- File Import & Tag Cloud Studio State ---
    let activeSyncCvId = null;
    let activeSyncComparison = null;
    let selectedCvFile = null;

    function toggleImportCvSection() {
      const section = document.getElementById('cv-import-section');
      if (!section) return;
      const isVisible = section.style.display === 'flex';
      section.style.display = isVisible ? 'none' : 'flex';
    }

    function handleDragOver(e) {
      e.preventDefault();
      e.stopPropagation();
      const dropzone = document.getElementById('cv-file-dropzone');
      if (dropzone) dropzone.classList.add('dragover');
    }

    function handleDragLeave(e) {
      e.preventDefault();
      e.stopPropagation();
      const dropzone = document.getElementById('cv-file-dropzone');
      if (dropzone) dropzone.classList.remove('dragover');
    }

    function handleDrop(e) {
      e.preventDefault();
      e.stopPropagation();
      const dropzone = document.getElementById('cv-file-dropzone');
      if (dropzone) dropzone.classList.remove('dragover');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        processSelectedCvFile(e.dataTransfer.files[0]);
      }
    }

    function handleCvFileChosen(e) {
      if (e.target && e.target.files && e.target.files.length > 0) {
        processSelectedCvFile(e.target.files[0]);
      }
    }

    function processSelectedCvFile(file) {
      selectedCvFile = file;
      const badge = document.getElementById('selected-file-badge');
      const dropzone = document.getElementById('cv-file-dropzone');
      if (badge && dropzone) {
        badge.style.display = 'flex';
        dropzone.style.display = 'none';
        document.getElementById('selected-file-name').innerText = file.name;
        const sizeKb = (file.size / 1024).toFixed(1);
        document.getElementById('selected-file-size').innerText = sizeKb + ' KB • ' + (file.type || 'Document');
      }

      // Auto-fill title if empty
      const titleInput = document.getElementById('import-cv-title');
      if (titleInput && !titleInput.value.trim()) {
        const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
        titleInput.value = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);
      }
    }

    function clearSelectedCvFile() {
      selectedCvFile = null;
      const badge = document.getElementById('selected-file-badge');
      const dropzone = document.getElementById('cv-file-dropzone');
      const input = document.getElementById('cv-file-input');
      if (input) input.value = '';
      if (badge) badge.style.display = 'none';
      if (dropzone) dropzone.style.display = 'block';
    }

    async function uploadAndAnalyzeCvFile() {
      if (!selectedCvFile) {
        alert('Please select or drop a CV file (PDF, DOCX, TXT, MD, or JSON) to continue.');
        return;
      }
      const btn = document.getElementById('btn-upload-import-cv');
      const prevText = btn ? btn.innerText : '';
      if (btn) {
        btn.innerText = '⏳ Analyzing file & extracting Tag Cloud...';
        btn.disabled = true;
      }

      try {
        const formData = new FormData();
        formData.append('file', selectedCvFile);
        formData.append('save_as_version', 'true');
        const title = document.getElementById('import-cv-title')?.value.trim();
        const role = document.getElementById('import-cv-role')?.value.trim();
        const targetGroup = document.getElementById('import-cv-target-group')?.value;
        if (title) formData.append('version_title', title);
        if (role) formData.append('target_role', role);
        if (targetGroup) formData.append('target_group', targetGroup);

        const token = getAuthToken();
        const headers = {};
        if (token) headers['Authorization'] = 'Bearer ' + token;

        const res = await fetch('/api/user/cvs/import', {
          method: 'POST',
          headers,
          body: formData
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to import and analyze CV file');
        }

        // Show preview in import section
        const previewEl = document.getElementById('import-result-preview');
        if (previewEl) {
          previewEl.style.display = 'flex';
          const statsEl = document.getElementById('import-result-stats');
          if (statsEl) {
            statsEl.innerText = data.parsed.totalTags + ' skills recognized (' + (data.extractedTextLength || data.parsed.content.length) + ' characters of text)';
          }
          const tagsEl = document.getElementById('import-result-tags');
          if (tagsEl && data.parsed.tagCloud && data.parsed.tagCloud.tags) {
            tagsEl.innerHTML = data.parsed.tagCloud.tags.map(function(t) {
              const catClass = 'chip-cat-' + (t.category || 'other');
              const countStr = t.frequency > 1 ? '<small style="opacity: 0.7;"> ×' + t.frequency + '</small>' : '';
              return '<span class="tag-cloud-chip ' + catClass + '">' + escapeHtml(t.name) + countStr + '</span>';
            }).join(' ');
          }
          const openSyncBtn = document.getElementById('btn-open-sync-from-import');
          if (openSyncBtn && data.cv) {
            openSyncBtn.onclick = () => {
              openSyncTagCloudModal(data.cv.id);
            };
          }
        }

        await fetchUserCvs();
      } catch (err) {
        alert('Error importing CV: ' + err.message);
      } finally {
        if (btn) {
          btn.innerText = prevText || '⚡ Upload & Extract Tag Cloud';
          btn.disabled = false;
        }
      }
    }

    // --- Synchronized Tag Cloud Studio Workflow ---
    function openSyncTagCloudModal(cvId) {
      if (!currentUser) {
        openLoginModal();
        alert('Please log in via Telegram to use Synchronized Tag Cloud Studio.');
        return;
      }

      openModal('modal-sync-tag-cloud');
      populateSyncCvSelect(cvId);
      populateSyncJobsGroup();
      runSynchronizedTagCloudComparison();
    }

    function populateSyncCvSelect(selectedId) {
      const select = document.getElementById('sync-cv-select');
      if (!select) return;

      if (userCvsList.length === 0) {
        select.innerHTML = '<option value="">(No CVs yet - please create or import a CV)</option>';
        return;
      }

      let options = '';
      for (const cv of userCvsList) {
        const isSelected = (selectedId && cv.id === selectedId) || (!selectedId && !options);
        if (isSelected) activeSyncCvId = cv.id;
        options += '<option value="' + cv.id + '" ' + (isSelected ? 'selected' : '') + '>' +
          escapeHtml(cv.title) + (cv.targetRole ? ' (' + escapeHtml(cv.targetRole) + ')' : '') +
          '</option>';
      }
      select.innerHTML = options;
    }

    async function populateSyncJobsGroup() {
      const optgroup = document.getElementById('sync-target-jobs-group');
      if (!optgroup) return;

      try {
        const res = await fetch('/api/jobs?limit=25&tech_only=true');
        const data = await res.json();
        const jobs = data.items || [];
        if (jobs.length === 0) {
          optgroup.innerHTML = '<option value="" disabled>(No active jobs available)</option>';
          return;
        }

        optgroup.innerHTML = jobs.map(j => {
          const comp = j.companyName || 'Boutique Tech';
          return '<option value="job:' + j.id + '">💼 ' + escapeHtml(j.title) + ' @ ' + escapeHtml(comp) + '</option>';
        }).join('');
      } catch (err) {
        console.warn('Failed loading jobs for sync select:', err);
      }
    }

    function onSyncCvSelectionChange() {
      const select = document.getElementById('sync-cv-select');
      if (select) {
        activeSyncCvId = select.value;
        runSynchronizedTagCloudComparison();
      }
    }

    async function runSynchronizedTagCloudComparison() {
      if (!activeSyncCvId) {
        if (userCvsList.length > 0 && userCvsList[0]) {
          activeSyncCvId = userCvsList[0].id;
        } else {
          return;
        }
      }

      const targetVal = document.getElementById('sync-target-select')?.value || 'market';
      let payload = { cv_id: activeSyncCvId };

      if (targetVal.startsWith('group:')) {
        payload.target_group = targetVal.replace('group:', '');
      } else if (targetVal.startsWith('job:')) {
        payload.job_id = targetVal.replace('job:', '');
      }

      try {
        const res = await fetch('/api/user/cvs/compare-tags', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload)
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to compare tag clouds');
        }

        activeSyncComparison = data.comparison;
        renderSyncComparisonResults(data.comparison);
      } catch (err) {
        console.warn('Sync Tag Cloud Error:', err);
      }
    }

    function renderSyncComparisonResults(comp) {
      if (!comp) return;

      const score = Math.round(comp.matchPercentage || 0);
      const scoreEl = document.getElementById('sync-match-score');
      const fillEl = document.getElementById('sync-score-meter-fill');
      const ratingEl = document.getElementById('sync-match-rating');

      if (scoreEl) scoreEl.innerText = score + '%';
      if (fillEl) fillEl.style.width = score + '%';

      let scoreColor = '#f87171';
      let ratingText = '🚨 Significant Divergence: Realign for target archetype';
      if (score >= 75) {
        scoreColor = '#34d399';
        ratingText = '🎯 Excellent: Strong alignment with hiring requirements';
      } else if (score >= 55) {
        scoreColor = '#38bdf8';
        ratingText = '⚡ High: Matches majority of core technologies';
      } else if (score >= 35) {
        scoreColor = '#fbbf24';
        ratingText = '⚠️ Moderate: Missing several critical required skills';
      }

      if (scoreEl) scoreEl.style.color = scoreColor;
      if (fillEl) fillEl.style.background = scoreColor;
      if (ratingEl) ratingEl.innerText = ratingText;

      const weightedScore = comp.weightedFitScore !== undefined ? Math.round(comp.weightedFitScore) : score;
      const weightedBadge = document.getElementById('sync-weighted-badge');
      if (weightedBadge) {
        weightedBadge.innerText = 'Weighted Fit: ' + weightedScore + '%';
      }

      const atsScore = comp.atsReadabilityScore !== undefined ? Math.round(comp.atsReadabilityScore) : 85;
      const atsBadge = document.getElementById('sync-ats-badge');
      if (atsBadge) {
        atsBadge.innerText = 'ATS: ' + atsScore + '/100';
      }

      const recBox = document.getElementById('sync-recommendation-box');
      const recSummary = document.getElementById('sync-recommendation-summary');
      if (recBox && recSummary) {
        if (comp.recommendationSummary) {
          recBox.style.display = 'block';
          recSummary.innerText = comp.recommendationSummary;
        } else {
          recBox.style.display = 'none';
        }
      }

      const elCountMatched = document.getElementById('count-matched-tags');
      const elCountMissing = document.getElementById('count-missing-tags');
      const elCountCvOnly = document.getElementById('count-cv-only-tags');
      const elCountDeprecated = document.getElementById('count-deprecated-tags');

      if (elCountMatched) elCountMatched.innerText = String((comp.matchedTags || []).length);
      if (elCountMissing) elCountMissing.innerText = String((comp.missingTags || []).length);
      if (elCountCvOnly) elCountCvOnly.innerText = String((comp.cvOnlyTags || []).length);
      if (elCountDeprecated) elCountDeprecated.innerText = String((comp.deprecatedTags || []).length);

      const matchedEl = document.getElementById('sync-matched-tags');
      if (matchedEl) {
        matchedEl.innerHTML = (comp.matchedTags || []).length > 0
          ? comp.matchedTags.map(t => {
              const countStr = t.frequency > 1 ? ' <small style="opacity: 0.7;">(×' + t.frequency + ')</small>' : '';
              return '<span class="tag-cloud-chip chip-status-matched">✅ ' + escapeHtml(t.name) + countStr + '</span>';
            }).join(' ')
          : '<span style="font-size: 11px; color: var(--text-muted);">(No matching skills yet)</span>';
      }

      const missingEl = document.getElementById('sync-missing-tags');
      if (missingEl) {
        missingEl.innerHTML = (comp.missingTags || []).length > 0
          ? comp.missingTags.map(function(t) {
              const safeName = escapeHtml(t.name);
              const growthBadge = t.marketGrowth ? ' <small style="color: #34d399; font-weight: 700;">' + t.marketGrowth + '</small>' : '';
              return '<span class="tag-cloud-chip chip-status-missing" data-skill="' + safeName + '" onclick="addMissingSkillToCv(this.dataset.skill)" title="Click to add this skill to your CV">' +
                '⚡ ' + safeName + growthBadge +
                '<button style="background: rgba(245, 158, 11, 0.4); border: none; color: #fff; border-radius: 4px; padding: 1px 6px; font-size: 10px; margin-left: 6px; cursor: pointer; font-weight: 700;">+ Add</button>' +
                '</span>';
            }).join(' ')
          : '<span style="font-size: 11px; color: #34d399;">🎉 Excellent! No core skills are missing.</span>';
      }

      const cvOnlyEl = document.getElementById('sync-cv-only-tags');
      if (cvOnlyEl) {
        cvOnlyEl.innerHTML = (comp.cvOnlyTags || []).length > 0
          ? comp.cvOnlyTags.map(t => {
              return '<span class="tag-cloud-chip chip-status-cv_only">⭐ ' + escapeHtml(t.name) + '</span>';
            }).join(' ')
          : '<span style="font-size: 11px; color: var(--text-muted);">(No unique skills detected)</span>';
      }

      const deprecatedEl = document.getElementById('sync-deprecated-tags');
      if (deprecatedEl) {
        deprecatedEl.innerHTML = (comp.deprecatedTags || []).length > 0
          ? comp.deprecatedTags.map(t => {
              return '<span class="tag-cloud-chip chip-status-deprecated" title="Legacy technology; consider pruning">🚫 ' + escapeHtml(t.name) + '</span>';
            }).join(' ')
          : '<span style="font-size: 11px; color: #34d399;">✨ Clean profile! No legacy or outdated tech detected.</span>';
      }

      const breakdownEl = document.getElementById('sync-category-breakdown-bar');
      if (breakdownEl) {
        const catCounts = {};
        for (const t of (comp.cvTags || [])) {
          catCounts[t.category] = (catCounts[t.category] || 0) + 1;
        }
        const catLabels = {
          languages: 'Languages',
          frameworks: 'Frameworks',
          cloud_infra: 'Cloud & Infra',
          database: 'Database',
          ai_ml: 'AI / ML',
          architecture: 'Architecture',
          tools: 'Tools & DevOps',
          other: 'Other'
        };

        const pillsHtml = Object.keys(catCounts).map(cat => {
          const label = catLabels[cat] || cat;
          const count = catCounts[cat];
          const chipClass = 'chip-cat-' + cat;
          let catRatio = '';
          if (comp.categoryMatchBreakdown && comp.categoryMatchBreakdown[cat]) {
            const b = comp.categoryMatchBreakdown[cat];
            catRatio = ' <small style="opacity: 0.85;">(' + b.matched + '/' + b.totalJd + ' matched)</small>';
          }
          return '<span class="tag-cloud-chip ' + chipClass + '" style="font-size: 11px;">' + label + ': <strong>' + count + '</strong>' + catRatio + '</span>';
        }).join(' ');

        breakdownEl.innerHTML = '<span style="font-size: 11px; font-weight: 700; color: #cbd5e1; margin-right: 6px;">Skill Category Breakdown:</span>' + pillsHtml;
      }
    }

    async function addMissingSkillToCv(skillName) {
      if (!activeSyncCvId) return;
      const cv = userCvsList.find(c => c.id === activeSyncCvId);
      if (!cv) return;

      const currentSkills = Array.isArray(cv.skills) ? [...cv.skills] : [];
      if (!currentSkills.includes(skillName)) {
        currentSkills.push(skillName);
      }

      let newContent = cv.content;
      if (newContent.includes('## Skills') || newContent.includes('## Technical Skills')) {
        newContent = newContent.replace(new RegExp('(## (?:Technical )?Skills[^\\n]*\\n)', 'i'), '$1- **' + skillName + '**: Hands-on proficiency and applied experience.\\n');
      } else {
        newContent += '\\n\\n## Technical Skills\\n- **' + skillName + '**: Hands-on proficiency and applied experience.';
      }

      try {
        const res = await fetch('/api/user/cvs/' + activeSyncCvId, {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            skills: currentSkills,
            content: newContent
          })
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to update CV');
        }

        cv.skills = currentSkills;
        cv.content = newContent;
        await fetchUserCvs();

        // Immediately refresh comparison to show the skill moved from Missing to Matched!
        await runSynchronizedTagCloudComparison();
      } catch (err) {
        alert('Error adding skill: ' + err.message);
      }
    }

    function triggerDecisionOptimizerFromSync() {
      closeModal('modal-sync-tag-cloud');
      closeModal('modal-my-cvs');
      switchTab('rerank');

      if (activeSyncCvId) {
        const cvSelect = document.getElementById('decision-base-cv');
        if (cvSelect) {
          cvSelect.value = activeSyncCvId;
          onDecisionBaseCvChange();
        }
      }

      const targetVal = document.getElementById('sync-target-select')?.value || '';
      if (targetVal.startsWith('group:')) {
        const group = targetVal.replace('group:', '');
        const groupSelect = document.getElementById('decision-target-group');
        if (groupSelect) groupSelect.value = group;
      }

      const optSection = document.getElementById('tab-rerank');
      if (optSection) {
        optSection.scrollIntoView({ behavior: 'smooth' });
      }
    }

    function sendCvToDecisionOptimizer(cvId) {
      closeModal('modal-my-cvs');
      switchTab('rerank');

      const cvSelect = document.getElementById('decision-base-cv');
      if (cvSelect && cvId) {
        cvSelect.value = cvId;
        onDecisionBaseCvChange();
      }

      const optSection = document.getElementById('tab-rerank');
      if (optSection) {
        optSection.scrollIntoView({ behavior: 'smooth' });
      }
    }

    // --- Tailor CV Workflow ---
    function openCvTailorModal(jobId, jobTitleEncoded, companyEncoded, skillsCsvEncoded) {
      if (!currentUser) {
        openLoginModal();
        alert('Please sign in with Telegram first to access AI CV Tailoring.');
        return;
      }

      const jobTitle = decodeURIComponent(jobTitleEncoded);
      const companyName = decodeURIComponent(companyEncoded);
      const skills = decodeURIComponent(skillsCsvEncoded).split(',').map(s => s.trim()).filter(Boolean);

      currentTailorJob = { id: jobId, title: jobTitle, company: companyName, skills: skills };
      currentTailoredAnalysis = null;

      document.getElementById('tailor-target-title').innerText = jobTitle;
      document.getElementById('tailor-target-company').innerText = '🏢 ' + companyName;
      
      const skillsDiv = document.getElementById('tailor-target-skills');
      if (skillsDiv) {
        skillsDiv.innerHTML = skills.length > 0
          ? skills.map(s => '<span class="tag">' + s + '</span>').join('')
          : '<span style="font-size: 11px; color: var(--text-muted);">General Engineering</span>';
      }

      const select = document.getElementById('tailor-base-cv-select');
      if (select) {
        let options = '<option value="">-- Choose Base CV or Use Default Template --</option>';
        for (const cv of userCvsList) {
          options += '<option value="' + cv.id + '">' + cv.title + (cv.targetRole ? ' (' + cv.targetRole + ')' : '') + '</option>';
        }
        select.innerHTML = options;
      }

      const defaultContent = userCvsList.length > 0
        ? userCvsList[0].content
        : "# " + (currentUser.firstName || "Engineer") + " - Software Engineer\\n\\n## Experience\\n- Senior Software Engineer with 5+ years building distributed backend APIs and scalable systems.\\n- Experienced in TypeScript, Node.js, Go, PostgreSQL, Cloudflare Workers, and React.\\n\\n## Skills\\nTypeScript, Python, Go, Node.js, SQL, AWS, Cloudflare, React, Docker";

      document.getElementById('tailor-cv-content').value = defaultContent;
      document.getElementById('tailor-result-area').style.display = 'none';

      openModal('modal-tailor');
    }

    function onTailorBaseCvChange() {
      const select = document.getElementById('tailor-base-cv-select');
      const cvId = select?.value;
      if (!cvId) return;

      const cv = userCvsList.find(c => c.id === cvId);
      if (cv) {
        document.getElementById('tailor-cv-content').value = cv.content;
      }
    }

    async function executeTailorCv() {
      if (!currentTailorJob) return;

      const cvContent = document.getElementById('tailor-cv-content')?.value.trim();
      const baseCvId = document.getElementById('tailor-base-cv-select')?.value || undefined;

      const btn = document.getElementById('btn-execute-tailor');
      btn.innerText = '⚡ Analyzing & Tailoring...';
      btn.disabled = true;

      try {
        const res = await fetch('/api/user/cvs/tailor', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            jobId: currentTailorJob.id,
            baseCvId: baseCvId,
            customCvContent: cvContent
          })
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to tailor CV');
        }

        currentTailoredAnalysis = data.analysis;

        const resultArea = document.getElementById('tailor-result-area');
        resultArea.style.display = 'flex';

        const score = currentTailoredAnalysis.matchScore || 0;
        document.getElementById('tailor-score-fill').style.width = score + '%';
        document.getElementById('tailor-score-text').innerText = score + '%';
        const color = score >= 70 ? '#10b981' : score >= 40 ? '#f59e0b' : '#ef4444';
        document.getElementById('tailor-score-fill').style.backgroundColor = color;
        document.getElementById('tailor-score-text').style.color = color;

        document.getElementById('tailor-matched-skills').innerHTML = (currentTailoredAnalysis.matchedSkills || []).length > 0
          ? (currentTailoredAnalysis.matchedSkills || []).map(s => '<span class="tag" style="background: rgba(16, 185, 129, 0.2); color: #34d399;">✓ ' + s + '</span>').join('')
          : '<span style="font-size: 11px; color: var(--text-muted);">None detected</span>';

        document.getElementById('tailor-missing-skills').innerHTML = (currentTailoredAnalysis.missingSkills || []).length > 0
          ? (currentTailoredAnalysis.missingSkills || []).map(s => '<span class="tag" style="background: rgba(245, 158, 11, 0.2); color: #fbbf24;">+ ' + s + '</span>').join('')
          : '<span style="font-size: 11px; color: #34d399;">Full match on required skills!</span>';

        document.getElementById('tailor-suggested-summary').innerText = currentTailoredAnalysis.suggestedSummary || '';
        document.getElementById('tailor-final-markdown').value = currentTailoredAnalysis.tailoredCvMarkdown || '';

        resultArea.scrollIntoView({ behavior: 'smooth' });
      } catch (err) {
        alert('Tailor error: ' + err.message);
      } finally {
        btn.innerText = '⚡ Analyze JD Match & Generate Tailored CV';
        btn.disabled = false;
      }
    }

    async function saveTailoredCv() {
      if (!currentTailoredAnalysis || !currentTailorJob) return;

      const markdown = document.getElementById('tailor-final-markdown')?.value.trim();
      const title = 'Tailored: ' + currentTailorJob.title + ' @ ' + currentTailorJob.company;
      const allSkills = [...(currentTailoredAnalysis.matchedSkills || []), ...(currentTailoredAnalysis.missingSkills || [])];

      const btn = document.getElementById('btn-save-tailored-cv');
      btn.innerText = 'Saving...';
      btn.disabled = true;

      try {
        const res = await fetch('/api/user/cvs', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            title,
            targetRole: currentTailorJob.title,
            jobId: currentTailorJob.id,
            content: markdown,
            skills: allSkills
          })
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to save tailored CV');
        }

        await fetchUserCvs();
        alert('Tailored CV version saved to "My CVs" successfully!');
        closeModal('modal-tailor');
        openMyCvsModal();
      } catch (err) {
        alert('Failed to save CV: ' + err.message);
      } finally {
        btn.innerText = '💾 Save as Tailored CV Version';
        btn.disabled = false;
      }
    }

    window.changeJobsPage = changeJobsPage;
    window.changeCompsPage = changeCompsPage;
    window.openLoginModal = openLoginModal;
    window.closeModal = closeModal;
    window.onOpenBotClicked = onOpenBotClicked;
    window.quickDemoLogin = quickDemoLogin;
    window.submitTelegramLogin = submitTelegramLogin;
    window.logout = logout;
    window.openMcpModal = openMcpModal;
    window.copySnippet = copySnippet;
    window.openMyCvsModal = openMyCvsModal;
    window.toggleNewCvForm = toggleNewCvForm;
    window.saveNewCv = saveNewCv;
    window.deleteCv = deleteCv;
    window.openCvTailorModal = openCvTailorModal;
    window.onTailorBaseCvChange = onTailorBaseCvChange;
    window.executeTailorCv = executeTailorCv;
    window.saveTailoredCv = saveTailoredCv;
    window.toggleNewGradFilter = toggleNewGradFilter;
    window.loadUserFeedbacks = loadUserFeedbacks;
    window.submitQuickUserFeedback = submitQuickUserFeedback;
    window.toggleDashboardSubscription = toggleDashboardSubscription;
    window.loadUserSubscription = loadUserSubscription;
    window.toggleImportCvSection = toggleImportCvSection;
    window.handleDragOver = handleDragOver;
    window.handleDragLeave = handleDragLeave;
    window.handleDrop = handleDrop;
    window.handleCvFileChosen = handleCvFileChosen;
    window.clearSelectedCvFile = clearSelectedCvFile;
    window.uploadAndAnalyzeCvFile = uploadAndAnalyzeCvFile;
    window.openSyncTagCloudModal = openSyncTagCloudModal;
    window.onSyncCvSelectionChange = onSyncCvSelectionChange;
    window.runSynchronizedTagCloudComparison = runSynchronizedTagCloudComparison;
    window.addMissingSkillToCv = addMissingSkillToCv;
    window.triggerDecisionOptimizerFromSync = triggerDecisionOptimizerFromSync;
    window.sendCvToDecisionOptimizer = sendCvToDecisionOptimizer;
    window.escapeHtml = escapeHtml;

    async function fetchMarketAnalytics() {
      try {
        const res = await fetch('/api/analytics/market');
        if (!res.ok) return;
        const data = await res.json();
        if (!data || !data.summary || !(data.summary.totalJobs > 0)) return;
        const strip = document.getElementById('market-analytics-strip');
        if (!strip) return;
        const hcEl = document.getElementById('mi-high-conviction');
        if (hcEl) hcEl.textContent = Number(data.summary.highConvictionCount || 0).toLocaleString('en-US');
        const salEl = document.getElementById('mi-avg-salary');
        if (salEl) {
          const avg = Number(data.summary.averageDisclosedSalaryUsd || 0);
          salEl.textContent = avg > 0 ? '$' + Math.round(avg / 1000) + 'k' : '—';
        }
        const bandsEl = document.getElementById('mi-salary-bands');
        if (bandsEl && Array.isArray(data.salaryBands)) {
          bandsEl.textContent = data.salaryBands
            .filter((b) => b && b.count > 0)
            .map((b) => b.label + ': ' + b.count)
            .join(' · ') || '—';
        }
        const catsEl = document.getElementById('mi-top-categories');
        if (catsEl && Array.isArray(data.byTechCategory)) {
          catsEl.textContent = data.byTechCategory
            .slice(0, 3)
            .map((c) => String(c.key).replace(/_/g, ' ') + ' (' + c.count + ')')
            .join(' · ') || '—';
        }
        const remEl = document.getElementById('mi-remote-count');
        if (remEl) {
          remEl.textContent = Number(data.summary.remoteCount || 0).toLocaleString('en-US');
        }
        const badgeEl = document.getElementById('mi-engine-badge');
        if (badgeEl && data.telemetry) {
          const ms = typeof data.telemetry.queryMs === 'number' ? data.telemetry.queryMs.toFixed(2) : '';
          badgeEl.textContent = data.telemetry.engine === 'rul-sqlite-wasm'
            ? 'rul-sqlite WASM v' + data.telemetry.version + (ms ? ' · ' + ms + ' ms' : '')
            : 'analytics fallback';
        }
        strip.hidden = false;
      } catch (err) {
        console.warn('Market analytics fetch error:', err);
      }
    }

    async function loadData() {
      try {
        checkAuth();
        updateSavedCountUi();
        const statJobsEl = document.getElementById('stat-jobs');
        if (!statJobsEl || !statJobsEl.innerText.trim() || statJobsEl.innerText.trim() === '—') {
          fetchStats();
        }
        fetchMarketAnalytics();

        // Hydrate all filter controls from URL query parameters
        const urlParams = new URLSearchParams(window.location.search);
        const setIfPresent = (param, id) => {
          const val = urlParams.get(param);
          const el = document.getElementById(id);
          if (val && el) el.value = val;
        };
        setIfPresent('search', 'search-input');
        setIfPresent('grade', 'grade-filter');
        setIfPresent('tech_category', 'tech-filter');
        setIfPresent('region', 'region-filter');
        setIfPresent('remote_scope', 'remote-scope-filter');
        setIfPresent('employment_type', 'employment-type-filter');
        setIfPresent('state', 'state-filter');
        if (urlParams.get('tech_only') === 'false') includeNonTech = true;

        updateFilterUiState();
        await fetchJobs(1);
      } catch (err) {
        console.error('Error in loadData:', err);
      }
    }

    // Keyboard shortcuts: '/' focuses search, Escape closes open modals or blurs search
    document.addEventListener('keydown', (e) => {
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === '/' && !inField && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const searchEl = document.getElementById('search-input');
        if (searchEl) {
          e.preventDefault();
          searchEl.focus();
        }
      } else if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop.active').forEach((m) => m.classList.remove('active'));
        if (document.activeElement && document.activeElement.id === 'search-input') {
          document.activeElement.blur();
        }
      }
    });

    loadData();
    // Poll stats every 30s only when tab is visible instead of slamming D1
    setInterval(() => {
      if (!document.hidden) fetchStats();
    }, 30000);
  </script>
    <section class="ecosystem-strip" aria-label="Open-data ecosystem and powered-by projects">
      <div class="ecosystem-head">
        <div class="inline-ic" style="gap:10px;">
          <span class="stat-icon-badge" style="color:#c4b5fd;background:rgba(168,85,247,0.14);border-color:rgba(168,85,247,0.3);">${renderUiIcon("git-branch", { size: 15 })}</span>
          <div>
            <strong style="font-size:14px;color:#fff;">Ecosystem &amp; Open-Data Source Projects</strong>
            <div style="font-size:12px;color:var(--text-muted);">Structured project logos, ATS badges &amp; permissive CC0/MIT sources served as open JSON data.</div>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <a href="/api/brand-icons" class="agent-link" style="min-height:34px;padding:6px 10px;font-size:12px;">${renderUiIcon("sparkles", { size: 13 })}<span>Icons JSON API</span></a>
          <a href="/api/public-data/manifest" class="agent-link" style="min-height:34px;padding:6px 10px;font-size:12px;">${renderUiIcon("database", { size: 13 })}<span>Data Manifest</span></a>
        </div>
      </div>
      <div class="project-strip">${renderProjectStripHtml({ includeStack: true, includeSources: true })}</div>
    </section>

    <footer aria-label="Open data and community links" style="margin-top: 28px; padding-top: 20px; border-top: 1px solid var(--card-border); display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 16px; font-size: 13px; color: var(--text-muted);">
      <div class="inline-ic" style="gap:8px;">
        ${renderProjectLogo("offradarjob", { size: 16 })}
        <strong style="color: var(--text);">OffRadarJob Open Data</strong> &mdash; Direct-hire micro-company and remote job directory.
      </div>
      <nav aria-label="Footer navigation" style="display: flex; flex-wrap: wrap; gap: 14px; align-items: center;">
        <a class="footer-link" href="https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-job.yml" target="_blank" rel="noopener noreferrer">${renderUiIcon("plus", { size: 13 })}<span>Submit a Job</span></a>
        <a class="footer-link" href="/lists">${renderUiIcon("layers", { size: 13 })}<span>Curated Lists</span></a>
        <a class="footer-link" href="/api/public-data/manifest">${renderUiIcon("database", { size: 13 })}<span>Open Data</span></a>
        <a class="footer-link" href="/api/brand-icons">${renderUiIcon("sparkles", { size: 13 })}<span>Icons API</span></a>
        <a class="footer-link" href="https://github.com/AIKitLLC/OffRadarJob/tree/main/data/published" target="_blank" rel="noopener noreferrer">${renderUiIcon("github", { size: 13 })}<span>GitHub Dataset</span></a>
        <a class="footer-link" href="/agents.html">${renderUiIcon("terminal", { size: 13 })}<span>AI Agents / MCP</span></a>
        <a class="footer-link" href="/openapi.json">${renderUiIcon("code", { size: 13 })}<span>OpenAPI</span></a>
        <a class="footer-link" href="/llms.txt">${renderUiIcon("book-open", { size: 13 })}<span>llms.txt</span></a>
      </nav>
    </footer>
    </main>
</body>
</html>`;
}
