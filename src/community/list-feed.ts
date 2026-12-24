import type {
  CuratedListJobItem,
  CuratedListResult,
  CuratedListSummary,
} from "./curated-lists.js";

export const SUBMIT_JOB_URL =
  "https://github.com/AIKitLLC/OffRadarJob/issues/new?template=submit-job.yml";

/** Strips illegal XML 1.0 control characters while preserving tab, LF, and CR. */
export function stripInvalidXmlChars(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
}

/** Strictly escapes XML special characters: & < > " ' */
export function escapeXml(value: string): string {
  return stripInvalidXmlChars(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, "");
}

function safeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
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

function toRfc2822(isoOrMs: string | number | null | undefined, fallbackIso: string): string {
  const parsed = isoOrMs ? new Date(isoOrMs) : new Date(fallbackIso);
  if (!Number.isFinite(parsed.getTime())) return new Date(fallbackIso).toUTCString();
  return parsed.toUTCString();
}

export interface CuratedListsIndexJson {
  schemaVersion: 1;
  format: "offradar-curated-lists-index/v1";
  generatedAt: string;
  canonicalUrl: string;
  submitJobUrl: string;
  totalLists: number;
  lists: Array<{
    slug: string;
    title: string;
    shortTitle: string;
    description: string;
    criteriaSummary: string;
    tags: readonly string[];
    count: number;
    url: string;
    apiUrl: string;
    feedUrl: string;
  }>;
}

export function buildCuratedListsIndexJson(
  summaries: readonly CuratedListSummary[],
  origin: string,
  generatedAt: string
): CuratedListsIndexJson {
  const base = normalizeOrigin(origin);
  return {
    schemaVersion: 1,
    format: "offradar-curated-lists-index/v1",
    generatedAt,
    canonicalUrl: `${base}/lists`,
    submitJobUrl: SUBMIT_JOB_URL,
    totalLists: summaries.length,
    lists: summaries.map((summary) => ({
      slug: summary.slug,
      title: summary.title,
      shortTitle: summary.shortTitle,
      description: summary.description,
      criteriaSummary: summary.criteriaSummary,
      tags: summary.tags,
      count: summary.count,
      url: `${base}/lists/${summary.slug}`,
      apiUrl: `${base}/api/lists/${summary.slug}`,
      feedUrl: `${base}/lists/${summary.slug}/feed.xml`,
    })),
  };
}

export interface CuratedListJson {
  schemaVersion: 1;
  format: "offradar-curated-list/v1";
  slug: string;
  title: string;
  shortTitle: string;
  description: string;
  criteriaSummary: string;
  tags: readonly string[];
  generatedAt: string;
  canonicalUrl: string;
  apiUrl: string;
  feedUrl: string;
  submitJobUrl: string;
  totalItems: number;
  count: number;
  items: CuratedListJobItem[];
}

export function buildCuratedListJson(
  list: CuratedListResult,
  origin: string
): CuratedListJson {
  const base = normalizeOrigin(origin);
  return {
    schemaVersion: 1,
    format: "offradar-curated-list/v1",
    slug: list.slug,
    title: list.title,
    shortTitle: list.shortTitle,
    description: list.description,
    criteriaSummary: list.criteriaSummary,
    tags: list.tags,
    generatedAt: list.generatedAt,
    canonicalUrl: `${base}/lists/${list.slug}`,
    apiUrl: `${base}/api/lists/${list.slug}`,
    feedUrl: `${base}/lists/${list.slug}/feed.xml`,
    submitJobUrl: SUBMIT_JOB_URL,
    totalItems: list.totalItems,
    count: list.items.length,
    items: list.items,
  };
}

function buildItemDescription(item: CuratedListJobItem): string {
  const parts: string[] = [];
  if (item.companyName) parts.push(`Company: ${item.companyName}`);
  if (item.location) parts.push(`Location: ${item.location}`);
  parts.push(`Remote scope: ${item.remoteScope}`);
  parts.push(`Employment: ${item.employmentType}`);
  parts.push(`Seniority: ${item.seniorityLevel}`);
  const salary = formatSalary(item);
  if (salary) parts.push(`Salary: ${salary}`);
  if (item.reasons.length > 0) parts.push(`Why listed: ${item.reasons.join("; ")}`);
  if (item.summary) parts.push(item.summary);
  return parts.join(" | ");
}

/**
 * Renders a valid RSS 2.0 XML document for a curated list (including when items is empty).
 * All interpolated values are strictly XML-escaped (& < > " ').
 */
export function renderCuratedListRss(
  list: CuratedListResult,
  origin: string
): string {
  const base = normalizeOrigin(origin);
  const channelLink = `${base}/lists/${list.slug}`;
  const selfFeedUrl = `${base}/lists/${list.slug}/feed.xml`;
  const lastBuildDate = toRfc2822(list.generatedAt, list.generatedAt);

  const itemsXml = list.items
    .map((item) => {
      const displayTitle = item.companyName
        ? `${item.title} — ${item.companyName}`
        : item.title;
      const itemLink =
        safeHttpUrl(item.applyTarget) ??
        safeHttpUrl(item.companyWebsite) ??
        channelLink;
      const guid = `offradar:${list.slug}:${item.id}`;
      const pubDate = toRfc2822(item.postedAt ?? item.verifiedAt, list.generatedAt);
      const description = buildItemDescription(item);
      const categories = [
        item.remoteScope,
        item.employmentType,
        item.seniorityLevel,
        item.techCategory,
      ]
        .filter((cat) => cat.length > 0)
        .map((cat) => `      <category>${escapeXml(cat)}</category>`)
        .join("\n");

      return [
        "    <item>",
        `      <title>${escapeXml(displayTitle)}</title>`,
        `      <link>${escapeXml(itemLink)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(guid)}</guid>`,
        `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
        `      <description>${escapeXml(description)}</description>`,
        categories,
        "    </item>",
      ]
        .filter((line) => line.length > 0)
        .join("\n");
    })
    .join("\n");

  const channelBody = [
    `    <title>${escapeXml(`OffRadarJob — ${list.title}`)}</title>`,
    `    <link>${escapeXml(channelLink)}</link>`,
    `    <description>${escapeXml(list.description)}</description>`,
    "    <language>en-us</language>",
    `    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>`,
    "    <generator>OffRadarJob</generator>",
    `    <atom:link href="${escapeXml(selfFeedUrl)}" rel="self" type="application/rss+xml" />`,
    itemsXml,
  ]
    .filter((line) => line.length > 0)
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    channelBody,
    "  </channel>",
    "</rss>",
  ].join("\n");
}
