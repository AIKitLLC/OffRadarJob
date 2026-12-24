/**
 * Pure deterministic SVG OpenGraph / social share card renderer (1200x630).
 * Zero external fonts, zero network requests, strict XML escaping.
 */

export interface OgCardInput {
  title: string;
  subtitle: string;
  statsText?: string | undefined;
  badge?: string | undefined;
  siteLabel?: string | undefined;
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

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word.slice(0, maxChars);
      continue;
    }
    if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        const last = lines[maxLines - 1] ?? "";
        lines[maxLines - 1] = last.length > maxChars - 3 ? `${last.slice(0, maxChars - 3)}...` : `${last}...`;
        return lines;
      }
      current = word.slice(0, maxChars);
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

export function renderOgCardSvg(input: OgCardInput): string {
  const badge = escapeXml((input.badge ?? "OPEN DATA + DIRECT HIRE").slice(0, 40).toUpperCase());
  const siteLabel = escapeXml((input.siteLabel ?? "jobs.ai-kit.net").slice(0, 48));
  const titleLines = wrapLines(input.title, 34, 2).map(escapeXml);
  const subtitleLines = wrapLines(input.subtitle, 62, 2).map(escapeXml);
  const statsText = input.statsText ? escapeXml(input.statsText.slice(0, 90)) : "";

  const titleSvg = titleLines
    .map(
      (line, idx) =>
        `<text x="72" y="${250 + idx * 70}" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="56" font-weight="700" fill="#f8fafc">${line}</text>`
    )
    .join("\n  ");

  const subtitleStartY = 250 + titleLines.length * 70 + 18;
  const subtitleSvg = subtitleLines
    .map(
      (line, idx) =>
        `<text x="72" y="${subtitleStartY + idx * 38}" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="27" font-weight="400" fill="#94a3b8">${line}</text>`
    )
    .join("\n  ");

  const statsPill = statsText
    ? `<rect x="72" y="486" width="1056" height="64" rx="14" fill="#0f172a" stroke="#1e293b" stroke-width="2"/>
  <g transform="translate(96, 504)" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="14" cy="14" r="10"/>
    <path d="M14 9v5l3.5 2"/>
  </g>
  <text x="136" y="527" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="23" font-weight="600" fill="#38bdf8">${statsText}</text>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${escapeXml(input.title)}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#090d16"/>
      <stop offset="55%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#13203d"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#a855f7"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect x="0" y="0" width="1200" height="10" fill="url(#accent)"/>
  <circle cx="1090" cy="140" r="180" fill="#38bdf8" fill-opacity="0.06"/>
  <circle cx="1020" cy="520" r="220" fill="#a855f7" fill-opacity="0.06"/>
  <rect x="72" y="84" width="48" height="48" rx="14" fill="#0ea5e9" fill-opacity="0.16" stroke="#38bdf8" stroke-opacity="0.55" stroke-width="1.8"/>
  <g transform="translate(84, 96)" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="9"/>
    <circle cx="12" cy="12" r="5"/>
    <path d="M12 12l5.5-5.5"/>
    <circle cx="12" cy="12" r="1.6" fill="#38bdf8" stroke="none"/>
  </g>
  <rect x="134" y="86" width="356" height="44" rx="22" fill="#0ea5e9" fill-opacity="0.16" stroke="#38bdf8" stroke-opacity="0.5"/>
  <text x="158" y="115" font-family="system-ui, -apple-system, sans-serif" font-size="18" font-weight="700" letter-spacing="1.2" fill="#7dd3fc">${badge}</text>
  <text x="1128" y="117" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="22" font-weight="600" fill="#cbd5e1">${siteLabel}</text>
  ${titleSvg}
  ${subtitleSvg}
  ${statsPill}
  <text x="72" y="592" font-family="system-ui, -apple-system, sans-serif" font-size="19" fill="#64748b">Direct employer &amp; ATS links · No login for public MCP · CC0/MIT Open Data</text>
</svg>`;
}
