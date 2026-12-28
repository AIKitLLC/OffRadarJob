import type {
  CuratedListJobItem,
  CuratedListResult,
  CuratedListSummary,
} from "../community/curated-lists.js";
import { SUBMIT_JOB_URL } from "../community/list-feed.js";
import {
  getCuratedListIconKey,
  renderAtsBadgeHtml,
  renderCompanyAvatarHtml,
  renderProjectLogo,
  renderTechBadgeHtml,
  renderUiIcon,
} from "./brand-icons.js";

/** Strictly escapes HTML text and attribute values: & < > " ' */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function safeJsonLd(payload: unknown): string {
  return JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, "");
}

function formatSalary(item: CuratedListJobItem): string | null {
  const currency = item.salaryCurrency ?? "USD";
  if (item.salaryMin && item.salaryMax) {
    return `${currency} ${item.salaryMin.toLocaleString("en-US")} - ${item.salaryMax.toLocaleString("en-US")}`;
  }
  if (item.salaryMin) return `${currency} ${item.salaryMin.toLocaleString("en-US")}+`;
  if (item.salaryMax) return `Up to ${currency} ${item.salaryMax.toLocaleString("en-US")}`;
  return null;
}

function humanizeToken(token: string): string {
  return token.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

const SHARED_STYLES = `
  :root {
    --bg: #090d16;
    --card: #131b2e;
    --card-alt: #0f172a;
    --border: #253352;
    --text: #f1f5f9;
    --text-secondary: #cbd5e1;
    --muted: #94a3b8;
    --accent: #7dd3fc;
    --accent-border: rgba(56, 189, 248, 0.45);
    --accent-bg: rgba(56, 189, 248, 0.14);
    --success: #6ee7b7;
    --success-bg: rgba(16, 185, 129, 0.14);
    --success-border: rgba(16, 185, 129, 0.35);
    --badge-bg: rgba(148, 163, 184, 0.14);
    --badge-border: rgba(148, 163, 184, 0.3);
  }
  * { box-sizing: border-box; }
  html { color-scheme: dark; }
  body {
    margin: 0;
    padding: 24px 16px 48px;
    background: var(--bg);
    color: var(--text);
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    line-height: 1.6;
  }
  .container { max-width: 1080px; margin: 0 auto; }
  .skip-link {
    position: absolute;
    left: -9999px;
    top: 8px;
    z-index: 1000;
    padding: 10px 16px;
    border-radius: 8px;
    background: #0284c7;
    color: #ffffff;
    font-weight: 700;
    text-decoration: none;
  }
  .skip-link:focus { left: 16px; }
  :focus-visible { outline: 2px solid #38bdf8; outline-offset: 2px; }
  a { color: var(--accent); }
  a:hover { color: #bae6fd; }
  .site-header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    padding-bottom: 20px;
    margin-bottom: 24px;
    border-bottom: 1px solid var(--border);
  }
  .nav-group { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 40px;
    padding: 8px 14px;
    border-radius: 8px;
    border: 1px solid var(--accent-border);
    background: var(--accent-bg);
    color: var(--accent);
    font-size: 14px;
    font-weight: 600;
    text-decoration: none;
  }
  .btn:hover { background: rgba(56, 189, 248, 0.24); color: #e0f2fe; }
  .btn-primary {
    background: #0369a1;
    border-color: #38bdf8;
    color: #ffffff;
  }
  .btn-primary:hover { background: #0284c7; color: #ffffff; }
  .btn-subtle {
    border-color: var(--border);
    background: var(--card);
    color: var(--text-secondary);
  }
  .btn-subtle:hover { border-color: var(--accent-border); color: var(--text); }
  h1 { margin: 0 0 8px; font-size: clamp(1.6rem, 3vw, 2.2rem); line-height: 1.25; }
  h2 { margin: 0 0 10px; font-size: 1.25rem; line-height: 1.3; }
  h3 { margin: 0 0 6px; font-size: 1.12rem; line-height: 1.35; }
  .lead { margin: 0 0 16px; color: var(--text-secondary); max-width: 72ch; }
  .meta-note { margin: 0; font-size: 0.9rem; color: var(--muted); }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    gap: 16px;
    margin-top: 20px;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .card-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
  .card-title-row { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .icon-badge {
    width: 32px;
    height: 32px;
    border-radius: 9px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background: var(--accent-bg);
    border: 1px solid var(--accent-border);
    color: var(--accent);
  }
  .brand-mark {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: rgba(56, 189, 248, 0.14);
    border: 1px solid rgba(56, 189, 248, 0.42);
    box-shadow: 0 0 18px rgba(56, 189, 248, 0.15);
    flex-shrink: 0;
  }
  .co-avatar {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 10px;
    border: 1px solid var(--border);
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
    border: 1px solid var(--border);
    font-size: 0.76rem;
    font-weight: 600;
    white-space: nowrap;
  }
  .skill-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .inline-meta {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .reason-item {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .count-badge {
    display: inline-flex;
    align-items: center;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--success-bg);
    border: 1px solid var(--success-border);
    color: var(--success);
    font-size: 0.82rem;
    font-weight: 700;
    white-space: nowrap;
  }
  .tag-row { display: flex; flex-wrap: wrap; gap: 8px; }
  .tag {
    display: inline-flex;
    align-items: center;
    padding: 3px 9px;
    border-radius: 999px;
    background: var(--badge-bg);
    border: 1px solid var(--badge-border);
    color: var(--text-secondary);
    font-size: 0.78rem;
    font-weight: 600;
  }
  .tag-accent {
    background: var(--accent-bg);
    border-color: var(--accent-border);
    color: var(--accent);
  }
  .job-list { list-style: none; margin: 20px 0 0; padding: 0; display: flex; flex-direction: column; gap: 16px; }
  .job-card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 20px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
  }
  .job-body { flex: 1 1 560px; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .job-company { color: var(--accent); font-weight: 600; font-size: 0.95rem; }
  .job-summary { margin: 0; color: var(--text-secondary); font-size: 0.95rem; }
  .reasons-list {
    margin: 4px 0 0;
    padding-left: 18px;
    color: var(--success);
    font-size: 0.88rem;
  }
  .criteria-box {
    background: var(--card-alt);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 14px 16px;
    margin-top: 14px;
  }
  .pill-nav { display: flex; flex-wrap: wrap; gap: 8px; margin: 20px 0 0; }
  .pill-link {
    display: inline-flex;
    align-items: center;
    padding: 6px 12px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--card-alt);
    color: var(--text-secondary);
    text-decoration: none;
    font-size: 0.85rem;
    font-weight: 600;
  }
  .pill-link[aria-current="page"] {
    background: var(--accent-bg);
    border-color: var(--accent-border);
    color: var(--accent);
  }
  .empty-state {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 28px;
    text-align: center;
    margin-top: 20px;
  }
  .site-footer {
    margin-top: 40px;
    padding-top: 20px;
    border-top: 1px solid var(--border);
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 14px;
    font-size: 0.9rem;
    color: var(--muted);
  }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }
`;

export function renderCuratedListsIndexHtml(
  summaries: readonly CuratedListSummary[],
  origin: string,
  generatedAtIso: string
): string {
  const base = normalizeOrigin(origin);
  const canonicalUrl = `${base}/lists`;
  const apiUrl = `${base}/api/lists`;
  const pageTitle = "Curated Public Job Lists | OffRadarJob";
  const pageDescription =
    "Deterministic, open-data job collections with direct employer links, RSS 2.0 feeds, and JSON APIs across Midwest hubs, visa-friendly SMBs, new grad roles, and remote teams.";

  const jsonLd = safeJsonLd({
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: pageTitle,
    description: pageDescription,
    url: canonicalUrl,
    inLanguage: "en-US",
    dateModified: generatedAtIso,
  });

  const cardsHtml = summaries
    .map((summary) => {
      const detailHref = `/lists/${encodeURIComponent(summary.slug)}`;
      const feedHref = `/lists/${encodeURIComponent(summary.slug)}/feed.xml`;
      const jsonHref = `/api/lists/${encodeURIComponent(summary.slug)}`;
      const tagsHtml = summary.tags
        .map((tag) => `<span class="tag">${escapeHtml(humanizeToken(tag))}</span>`)
        .join("");
      const iconKey = getCuratedListIconKey(summary.slug);

      return `<article class="card">
        <div class="card-header">
          <div class="card-title-row">
            <span class="icon-badge">${renderUiIcon(iconKey, { size: 16 })}</span>
            <h2><a href="${escapeHtml(detailHref)}">${escapeHtml(summary.title)}</a></h2>
          </div>
          <span class="count-badge">${escapeHtml(`${summary.count} ${summary.count === 1 ? "role" : "roles"}`)}</span>
        </div>
        <p class="job-summary">${escapeHtml(summary.description)}</p>
        <p class="meta-note"><strong>Criteria:</strong> ${escapeHtml(summary.criteriaSummary)}</p>
        <div class="tag-row">${tagsHtml}</div>
        <div class="nav-group" style="margin-top: auto;">
          <a class="btn" href="${escapeHtml(detailHref)}">${renderUiIcon("arrow-up-right", { size: 14 })}<span>Browse List</span></a>
          <a class="btn btn-subtle" href="${escapeHtml(feedHref)}">${renderUiIcon("rss", { size: 13 })}<span>RSS Feed</span></a>
          <a class="btn btn-subtle" href="${escapeHtml(jsonHref)}">${renderUiIcon("code", { size: 13 })}<span>JSON</span></a>
          <a class="btn btn-subtle" href="${escapeHtml(`/badge/list/${encodeURIComponent(summary.slug)}.svg`)}">${renderUiIcon("shield-check", { size: 13 })}<span>Badge</span></a>
        </div>
      </article>`;
    })
    .join("\n");

  const rssAlternates = summaries
    .map(
      (summary) =>
        `  <link rel="alternate" type="application/rss+xml" href="${escapeHtml(`${base}/lists/${summary.slug}/feed.xml`)}" title="${escapeHtml(`${summary.title} RSS Feed`)}">`
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en-US">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(pageTitle)}</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <meta name="description" content="${escapeHtml(pageDescription)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  <link rel="alternate" type="application/json" href="${escapeHtml(apiUrl)}" title="Curated Lists JSON Index">
${rssAlternates}
  <link rel="alternate" type="text/markdown" href="/llms.txt" title="LLM and AI Agent Guide">
  <meta property="og:title" content="${escapeHtml(pageTitle)}">
  <meta property="og:description" content="${escapeHtml(pageDescription)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta property="og:image" content="${escapeHtml(`${base}/og-image.svg`)}">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="en_US">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(pageTitle)}">
  <meta name="twitter:description" content="${escapeHtml(pageDescription)}">
  <meta name="twitter:image" content="${escapeHtml(`${base}/og-image.svg`)}">
  <script type="application/ld+json">${jsonLd}</script>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to curated lists</a>
  <div class="container">
    <header class="site-header">
      <nav aria-label="Primary navigation" class="nav-group">
        <a class="btn btn-subtle" href="/">${renderProjectLogo("offradarjob", { size: 16 })}<span>OffRadarJob Board</span></a>
        <a class="btn" href="/lists" aria-current="page">${renderUiIcon("layers", { size: 14 })}<span>Curated Lists</span></a>
        <a class="btn btn-subtle" href="/api/lists">${renderUiIcon("code", { size: 14 })}<span>JSON Index</span></a>
        <a class="btn btn-subtle" href="/api/brand-icons">${renderUiIcon("sparkles", { size: 14 })}<span>Icons API</span></a>
        <a class="btn btn-subtle" href="/agents.html">${renderUiIcon("terminal", { size: 14 })}<span>AI Agents / MCP</span></a>
      </nav>
      <a class="btn btn-primary" href="${escapeHtml(SUBMIT_JOB_URL)}" target="_blank" rel="noopener noreferrer">${renderUiIcon("plus", { size: 14 })}<span>Submit a Job</span></a>
    </header>
    <main id="main-content">
      <h1>Curated Public Job Lists</h1>
      <p class="lead">${escapeHtml(pageDescription)}</p>
      <p class="meta-note">Deterministic ranking over open, valid-link, non-aggregator roles. Updated snapshot: ${escapeHtml(generatedAtIso)}.</p>
      <section aria-label="Available curated lists" class="grid">
        ${cardsHtml}
      </section>
    </main>
    <footer class="site-footer">
      <div><strong>OffRadarJob Curated Lists</strong> &mdash; Open, direct-hire job discovery with RSS 2.0 and JSON feeds.</div>
      <nav aria-label="Footer navigation" class="nav-group">
        <a href="${escapeHtml(SUBMIT_JOB_URL)}" target="_blank" rel="noopener noreferrer">Submit a Job</a>
        <a href="/api/public-data/manifest">Open Data</a>
        <a href="/api/lists">Lists API</a>
        <a href="/agents.html">AI Agents / MCP</a>
        <a href="/llms.txt">llms.txt</a>
      </nav>
    </footer>
  </div>
</body>
</html>`;
}

export function renderCuratedListDetailHtml(
  list: CuratedListResult,
  allSummaries: readonly CuratedListSummary[],
  origin: string
): string {
  const base = normalizeOrigin(origin);
  const canonicalUrl = `${base}/lists/${list.slug}`;
  const apiUrl = `${base}/api/lists/${list.slug}`;
  const feedUrl = `${base}/lists/${list.slug}/feed.xml`;
  const pageTitle = `${list.title} | OffRadarJob Curated Lists`;
  const ogDescription = `${list.description} (${list.totalItems} open ${list.totalItems === 1 ? "role" : "roles"})`;
  const robotsMeta =
    list.totalItems === 0 ? '\n  <meta name="robots" content="noindex,follow">' : "";

  const jsonLd = safeJsonLd({
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: list.title,
    description: list.description,
    url: canonicalUrl,
    numberOfItems: list.items.length,
    itemListElement: list.items.map((item, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: item.companyName ? `${item.title} at ${item.companyName}` : item.title,
      url: safeHref(item.applyTarget) ?? safeHref(item.companyWebsite) ?? canonicalUrl,
    })),
  });

  const navPillsHtml = allSummaries
    .map((summary) => {
      const currentAttr = summary.slug === list.slug ? ' aria-current="page"' : "";
      return `<a class="pill-link" href="${escapeHtml(`/lists/${encodeURIComponent(summary.slug)}`)}"${currentAttr}>${escapeHtml(summary.shortTitle)} (${summary.count})</a>`;
    })
    .join("\n");

  const bodyHtml =
    list.items.length === 0
      ? `<section class="empty-state" aria-label="No matching roles">
          <h2>No matching roles right now</h2>
          <p class="lead" style="margin: 0 auto 16px;">No currently active, verified-link postings match this list's criteria. Subscribe to the RSS feed to catch new listings as they arrive, or contribute a direct-hire role.</p>
          <div class="nav-group" style="justify-content: center;">
            <a class="btn btn-primary" href="${escapeHtml(SUBMIT_JOB_URL)}" target="_blank" rel="noopener noreferrer">Submit a Job</a>
            <a class="btn" href="${escapeHtml(feedUrl)}">Subscribe via RSS</a>
            <a class="btn btn-subtle" href="/lists">View All Lists</a>
          </div>
        </section>`
      : `<ul class="job-list" aria-label="${escapeHtml(`${list.title} job listings`)}">
          ${list.items
            .map((item) => {
              const applyHref = safeHref(item.applyTarget);
              const companyHref = safeHref(item.companyWebsite);
              const salary = formatSalary(item);
              const tags = [
                humanizeToken(item.remoteScope),
                humanizeToken(item.employmentType),
                humanizeToken(item.seniorityLevel),
                humanizeToken(item.techCategory),
              ];
              if (item.isAsyncFriendly) tags.push("Async-Friendly");
              if (item.sponsorshipSignal === "yes") tags.push("Visa Sponsorship Signal");
              if (salary) tags.push(salary);

              const companyBlock = item.companyName
                ? companyHref
                  ? `<a class="job-company" href="${escapeHtml(companyHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.companyName)}</a>`
                  : `<span class="job-company">${escapeHtml(item.companyName)}</span>`
                : "";

              const reasonsHtml = item.reasons
                .map((reason) => `<li class="reason-item">${renderUiIcon("shield-check", { size: 13, color: "#6ee7b7" })}<span>${escapeHtml(reason)}</span></li>`)
                .join("");

              const tagsHtml = tags
                .map((tag, index) => {
                  const cls = index === 0 ? "tag tag-accent" : "tag";
                  return `<span class="${cls}">${escapeHtml(tag)}</span>`;
                })
                .join("");

              const atsBadge = renderAtsBadgeHtml(item.applyTarget);
              const avatarHtml = renderCompanyAvatarHtml(
                item.companyName || "Employer",
                item.companyWebsite ?? item.applyTarget,
                null,
                40
              );

              const skillChipsHtml = (item.skills ?? [])
                .slice(0, 6)
                .map((skill) => renderTechBadgeHtml(skill, escapeHtml))
                .join("");

              const ctaHtml = applyHref
                ? `<a class="btn btn-primary" href="${escapeHtml(applyHref)}" target="_blank" rel="noopener noreferrer"><span>Apply Direct</span>${renderUiIcon("arrow-up-right", { size: 14 })}</a>`
                : companyHref
                  ? `<a class="btn" href="${escapeHtml(companyHref)}" target="_blank" rel="noopener noreferrer"><span>Visit Company</span>${renderUiIcon("external-link", { size: 14 })}</a>`
                  : `<span class="meta-note">Direct email on job board</span>`;

              return `<li class="job-card">
                <div class="job-body">
                  <div class="card-title-row" style="align-items:flex-start;">
                    ${avatarHtml}
                    <div style="min-width:0;">
                      <h3>${escapeHtml(item.title)}</h3>
                      <div class="inline-meta" style="flex-wrap:wrap;gap:8px;">
                        ${companyBlock}
                        ${item.location ? `<span class="meta-note inline-meta">${renderUiIcon("map-pin", { size: 12 })}<span>${escapeHtml(item.location)}</span></span>` : ""}
                        ${atsBadge}
                      </div>
                    </div>
                  </div>
                  ${item.summary ? `<p class="job-summary">${escapeHtml(item.summary)}</p>` : ""}
                  <div class="tag-row">${tagsHtml}${skillChipsHtml}</div>
                  ${reasonsHtml ? `<ul class="reasons-list" style="list-style:none;padding-left:0;" aria-label="Why this role is included">${reasonsHtml}</ul>` : ""}
                  <p class="meta-note inline-meta">${renderUiIcon("shield-check", { size: 12, color: "#6ee7b7" })}<span>Quality score: ${escapeHtml(`${item.qualityScore}/100`)} &middot; Verified: ${escapeHtml(item.verifiedAt)}</span></p>
                </div>
                <div>${ctaHtml}</div>
              </li>`;
            })
            .join("\n")}
        </ul>`;

  return `<!DOCTYPE html>
<html lang="en-US">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(pageTitle)}</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">${robotsMeta}
  <meta name="description" content="${escapeHtml(list.description)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  <link rel="alternate" type="application/rss+xml" href="${escapeHtml(feedUrl)}" title="${escapeHtml(`${list.title} RSS Feed`)}">
  <link rel="alternate" type="application/json" href="${escapeHtml(apiUrl)}" title="${escapeHtml(`${list.title} JSON Feed`)}">
  <link rel="alternate" type="text/markdown" href="/llms.txt" title="LLM and AI Agent Guide">
  <meta property="og:title" content="${escapeHtml(list.title)}">
  <meta property="og:description" content="${escapeHtml(ogDescription)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta property="og:image" content="${escapeHtml(`${base}/lists/${list.slug}/og.svg`)}">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="en_US">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(list.title)}">
  <meta name="twitter:description" content="${escapeHtml(ogDescription)}">
  <meta name="twitter:image" content="${escapeHtml(`${base}/lists/${list.slug}/og.svg`)}">
  <script type="application/ld+json">${jsonLd}</script>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to job listings</a>
  <div class="container">
    <header class="site-header">
      <nav aria-label="Primary navigation" class="nav-group">
        <a class="btn btn-subtle" href="/">${renderProjectLogo("offradarjob", { size: 16 })}<span>OffRadarJob Board</span></a>
        <a class="btn" href="/lists">${renderUiIcon("layers", { size: 14 })}<span>All Curated Lists</span></a>
        <a class="btn btn-subtle" href="${escapeHtml(feedUrl)}">${renderUiIcon("rss", { size: 14 })}<span>RSS Feed</span></a>
        <a class="btn btn-subtle" href="${escapeHtml(apiUrl)}">${renderUiIcon("code", { size: 14 })}<span>JSON API</span></a>
      </nav>
      <a class="btn btn-primary" href="${escapeHtml(SUBMIT_JOB_URL)}" target="_blank" rel="noopener noreferrer">${renderUiIcon("plus", { size: 14 })}<span>Submit a Job</span></a>
    </header>
    <main id="main-content">
      <div class="card-title-row" style="margin-bottom:8px;">
        <span class="brand-mark">${renderUiIcon(getCuratedListIconKey(list.slug), { size: 20, color: "#7dd3fc" })}</span>
        <h1 style="margin:0;">${escapeHtml(list.title)}</h1>
      </div>
      <p class="lead">${escapeHtml(list.description)}</p>
      <div class="nav-group">
        <span class="count-badge">${escapeHtml(`${list.totalItems} open ${list.totalItems === 1 ? "role" : "roles"}`)}</span>
        <span class="meta-note">Snapshot: ${escapeHtml(list.generatedAt)}</span>
      </div>
      <div class="criteria-box">
        <p class="meta-note" style="margin: 0; color: var(--text-secondary);"><strong>Inclusion criteria:</strong> ${escapeHtml(list.criteriaSummary)}</p>
      </div>
      <nav aria-label="Switch curated list" class="pill-nav">
        ${navPillsHtml}
      </nav>
      ${bodyHtml}
    </main>
    <footer class="site-footer">
      <div><strong>OffRadarJob Curated Lists</strong> &mdash; Subscribe via <a href="${escapeHtml(feedUrl)}">RSS 2.0</a> or query <a href="${escapeHtml(apiUrl)}">JSON</a>.</div>
      <nav aria-label="Footer navigation" class="nav-group">
        <a href="${escapeHtml(SUBMIT_JOB_URL)}" target="_blank" rel="noopener noreferrer">Submit a Job</a>
        <a href="/lists">All Lists</a>
        <a href="/api/public-data/manifest">Open Data</a>
        <a href="/agents.html">AI Agents / MCP</a>
        <a href="/llms.txt">llms.txt</a>
      </nav>
    </footer>
  </div>
</body>
</html>`;
}
