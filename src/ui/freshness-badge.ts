/**
 * Pure XML-escaped dynamic SVG Freshness SLA badges (#122).
 *
 * Classifies dataset/list freshness strictly from real timestamps:
 * - <= 7 days  -> FRESH   (#059669)
 * - 8..30 days -> AGING   (#d97706)
 * - > 30 days  -> STALE   (#dc2626)
 * - missing    -> UNKNOWN (#475569) -- never fabricate FRESH/PASS
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export type FreshnessSlaStatus = "FRESH" | "AGING" | "STALE" | "UNKNOWN";

export interface FreshnessSlaResult {
  status: FreshnessSlaStatus;
  ageDays: number | null;
  color: string;
  text: string;
}

export interface FreshnessBadgeInput {
  label: string;
  value: string;
  color: string;
  ariaLabel?: string | undefined;
}

function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function estimateTextWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    if ("ilI.,:;!| ".includes(ch)) width += 3.8;
    else if ("mwMW@%".includes(ch)) width += 8.6;
    else width += 6.5;
  }
  return Math.ceil(width);
}

export function classifyFreshnessSla(
  timestamp: string | number | null | undefined,
  nowMs: number = Date.now()
): FreshnessSlaResult {
  let tsMs: number | null = null;
  if (typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0) {
    tsMs = timestamp;
  } else if (typeof timestamp === "string" && timestamp.trim().length > 0) {
    const parsed = Date.parse(timestamp.trim());
    if (Number.isFinite(parsed) && parsed > 0) tsMs = parsed;
  }

  if (tsMs === null) {
    return {
      status: "UNKNOWN",
      ageDays: null,
      color: "#475569",
      text: "UNKNOWN",
    };
  }

  const ageDays = Math.max(0, Math.floor((nowMs - tsMs) / DAY_MS));
  if (ageDays <= 7) {
    return {
      status: "FRESH",
      ageDays,
      color: "#059669",
      text: ageDays === 0 ? "FRESH (today)" : `FRESH (${ageDays}d)`,
    };
  }
  if (ageDays <= 30) {
    return {
      status: "AGING",
      ageDays,
      color: "#d97706",
      text: `AGING (${ageDays}d)`,
    };
  }
  return {
    status: "STALE",
    ageDays,
    color: "#dc2626",
    text: `STALE (${ageDays}d)`,
  };
}

export function renderFreshnessBadgeSvg(input: FreshnessBadgeInput): string {
  const rawLabel = input.label.trim().slice(0, 40) || "status";
  const rawValue = input.value.trim().slice(0, 48) || "UNKNOWN";
  const safeColor = /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : "#475569";

  const labelWidth = Math.max(44, estimateTextWidth(rawLabel) + 16);
  const valueWidth = Math.max(54, estimateTextWidth(rawValue) + 16);
  const totalWidth = labelWidth + valueWidth;

  const labelX = Math.round(labelWidth / 2);
  const valueX = Math.round(labelWidth + valueWidth / 2);

  const label = escapeXml(rawLabel);
  const value = escapeXml(rawValue);
  const aria = escapeXml(input.ariaLabel ?? `${rawLabel}: ${rawValue}`);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${aria}">
  <title>${aria}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#fff" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".12"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="${totalWidth}" height="20" rx="4" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="20" fill="#1e293b"/>
    <rect x="${labelWidth}" width="${valueWidth}" height="20" fill="${safeColor}"/>
    <rect width="${totalWidth}" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${labelX}" y="14" fill="#0f172a" fill-opacity=".35">${label}</text>
    <text x="${labelX}" y="13.5">${label}</text>
    <text x="${valueX}" y="14" fill="#0f172a" fill-opacity=".35">${value}</text>
    <text x="${valueX}" y="13.5" font-weight="600">${value}</text>
  </g>
</svg>`;
}
