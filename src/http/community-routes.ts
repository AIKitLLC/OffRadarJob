import type { Company, Job } from "../types/domain.js";
import {
  buildAllCuratedLists,
  buildCuratedList,
  isCuratedListSlug,
  type CuratedListSlug,
} from "../community/curated-lists.js";
import {
  buildCuratedListJson,
  buildCuratedListsIndexJson,
  renderCuratedListRss,
} from "../community/list-feed.js";
import {
  renderCuratedListDetailHtml,
  renderCuratedListsIndexHtml,
} from "../ui/curated-lists-page.js";
import { renderOgCardSvg } from "../ui/og-card.js";
import { classifyFreshnessSla, renderFreshnessBadgeSvg } from "../ui/freshness-badge.js";
import { buildDiscoveryLinkHeader } from "../ax/agent-discovery.js";

const CACHE_CONTROL_PUBLIC = "public, max-age=300";

function decodePathSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function buildListLinkHeader(slug?: CuratedListSlug): string {
  const base = buildDiscoveryLinkHeader();
  if (!slug) return base;
  return [
    base,
    `</lists/${slug}/feed.xml>; rel="alternate"; type="application/rss+xml"`,
    `</api/lists/${slug}>; rel="alternate"; type="application/json"`,
  ].join(", ");
}

function notFoundResponse(isJson: boolean): Response {
  if (isJson) {
    return Response.json(
      { error: "Curated list not found" },
      {
        status: 404,
        headers: {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      }
    );
  }
  return new Response("Curated list not found", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export interface HandleCommunityRoutesInput {
  request: Request;
  path: string;
  origin: string;
  loadDataset: () => Promise<{ jobs: Job[]; companies: Company[] }>;
  nowMs?: number | undefined;
}

export async function handleCommunityRoutes(
  input: HandleCommunityRoutesInput
): Promise<Response | null> {
  const { request, path, origin } = input;
  if (request.method !== "GET") return null;

  const isListsIndex = path === "/lists" || path === "/lists/";
  const isApiIndex = path === "/api/lists" || path === "/api/lists/";
  const isListsSubpath = path.startsWith("/lists/");
  const isApiSubpath = path.startsWith("/api/lists/");
  const isBadgeSubpath = path.startsWith("/badge/list/");

  if (!isListsIndex && !isApiIndex && !isListsSubpath && !isApiSubpath && !isBadgeSubpath) {
    return null;
  }

  // Freshness SLA SVG badge endpoint: /badge/list/:slug.svg
  if (isBadgeSubpath) {
    const badgeMatch = path.match(/^\/badge\/list\/([^/]+)\.svg$/);
    const rawSlug = badgeMatch ? decodePathSegment(badgeMatch[1] ?? "") : null;
    if (!rawSlug || !isCuratedListSlug(rawSlug)) {
      return notFoundResponse(false);
    }
    const { jobs, companies } = await input.loadDataset();
    const list = buildCuratedList(rawSlug, { jobs, companies, nowMs: input.nowMs });
    let freshestMs: number | null = null;
    for (const item of list.items) {
      const ts = Date.parse(item.verifiedAt);
      if (Number.isFinite(ts) && ts > 0 && (freshestMs === null || ts > freshestMs)) {
        freshestMs = ts;
      }
    }
    const sla = classifyFreshnessSla(freshestMs, input.nowMs);
    const value = `${list.totalItems} ${list.totalItems === 1 ? "role" : "roles"} · ${sla.text}`;
    const svg = renderFreshnessBadgeSvg({
      label: `list:${list.slug}`,
      value,
      color: sla.color,
      ariaLabel: `${list.title}: ${value}`,
    });
    return new Response(svg, {
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": CACHE_CONTROL_PUBLIC,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  // Index endpoints: /lists and /api/lists
  if (isListsIndex || isApiIndex) {
    const { jobs, companies } = await input.loadDataset();
    const { generatedAt, summaries } = buildAllCuratedLists({
      jobs,
      companies,
      nowMs: input.nowMs,
    });

    if (isApiIndex) {
      return Response.json(buildCuratedListsIndexJson(summaries, origin, generatedAt), {
        headers: {
          "Cache-Control": CACHE_CONTROL_PUBLIC,
          "X-Content-Type-Options": "nosniff",
          Link: buildListLinkHeader(),
        },
      });
    }

    return new Response(renderCuratedListsIndexHtml(summaries, origin, generatedAt), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": CACHE_CONTROL_PUBLIC,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "X-Frame-Options": "DENY",
        Link: buildListLinkHeader(),
      },
    });
  }

  // SVG OpenGraph card endpoint: /lists/:slug/og.svg
  const ogMatch = path.match(/^\/lists\/([^/]+)\/og\.svg$/);
  if (ogMatch) {
    const rawSlug = decodePathSegment(ogMatch[1] ?? "");
    if (!rawSlug || !isCuratedListSlug(rawSlug)) {
      return notFoundResponse(false);
    }
    const { jobs, companies } = await input.loadDataset();
    const list = buildCuratedList(rawSlug, { jobs, companies, nowMs: input.nowMs });
    const svg = renderOgCardSvg({
      title: list.title,
      subtitle: list.description,
      statsText: `${list.totalItems} open ${list.totalItems === 1 ? "role" : "roles"} · RSS 2.0 + JSON · Direct ATS links`,
      badge: "CURATED JOB LIST",
      siteLabel: `jobs.ai-kit.net/lists/${list.slug}`,
    });
    return new Response(svg, {
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  // RSS feed endpoint: /lists/:slug/feed.xml
  const feedMatch = path.match(/^\/lists\/([^/]+)\/feed\.xml$/);
  if (feedMatch) {
    const rawSlug = decodePathSegment(feedMatch[1] ?? "");
    if (!rawSlug || !isCuratedListSlug(rawSlug)) {
      return notFoundResponse(false);
    }
    const { jobs, companies } = await input.loadDataset();
    const list = buildCuratedList(rawSlug, { jobs, companies, nowMs: input.nowMs });
    return new Response(renderCuratedListRss(list, origin), {
      headers: {
        "Content-Type": "application/rss+xml; charset=utf-8",
        "Cache-Control": CACHE_CONTROL_PUBLIC,
        "X-Content-Type-Options": "nosniff",
        Link: buildListLinkHeader(rawSlug),
      },
    });
  }

  // JSON detail endpoint: /api/lists/:slug
  const apiSlugMatch = path.match(/^\/api\/lists\/([^/]+)$/);
  if (apiSlugMatch) {
    const rawSlug = decodePathSegment(apiSlugMatch[1] ?? "");
    if (!rawSlug || !isCuratedListSlug(rawSlug)) {
      return notFoundResponse(true);
    }
    const { jobs, companies } = await input.loadDataset();
    const list = buildCuratedList(rawSlug, { jobs, companies, nowMs: input.nowMs });
    return Response.json(buildCuratedListJson(list, origin), {
      headers: {
        "Cache-Control": CACHE_CONTROL_PUBLIC,
        "X-Content-Type-Options": "nosniff",
        Link: buildListLinkHeader(rawSlug),
      },
    });
  }

  // HTML detail endpoint: /lists/:slug
  const htmlSlugMatch = path.match(/^\/lists\/([^/]+)$/);
  if (htmlSlugMatch) {
    const rawSlug = decodePathSegment(htmlSlugMatch[1] ?? "");
    if (!rawSlug || !isCuratedListSlug(rawSlug)) {
      return notFoundResponse(false);
    }
    const { jobs, companies } = await input.loadDataset();
    const { lists, summaries } = buildAllCuratedLists({
      jobs,
      companies,
      nowMs: input.nowMs,
    });
    const list = lists.find((entry) => entry.slug === rawSlug);
    if (!list) return notFoundResponse(false);

    return new Response(renderCuratedListDetailHtml(list, summaries, origin), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": CACHE_CONTROL_PUBLIC,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "X-Frame-Options": "DENY",
        Link: buildListLinkHeader(rawSlug),
      },
    });
  }

  // Any other unmatched subpath under /lists/* or /api/lists/*
  return notFoundResponse(isApiSubpath);
}
