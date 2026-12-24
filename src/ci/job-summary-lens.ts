/**
 * Zero-secret CI Lens Job Summary generator (#123).
 *
 * Produces deterministic Markdown with Unicode bars and Mermaid charts
 * suitable for `$GITHUB_STEP_SUMMARY` with strictly read-only CI permissions.
 */

import type { PublicDatasetManifest } from "../public-data/schemas.js";
import type { SourceTrustSnapshot } from "../public-data/source-trust.js";

export interface CiSummaryInput {
  datasetManifest: PublicDatasetManifest;
  sourceTrust: SourceTrustSnapshot;
  scoreboard?: {
    pullDate: string;
    cleanPct: number;
    duplicatePct: number;
    nonJobPct: number;
    unverified14dPct: number;
    deadLinkPct: number;
  } | null;
}

export function renderUnicodeBar(pct: number, width: number = 16): string {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const safeWidth = Math.max(4, Math.min(32, Math.round(width)));
  const filled = Math.round((clamped / 100) * safeWidth);
  return `${"█".repeat(filled)}${"░".repeat(safeWidth - filled)}`;
}

export function renderCiSummaryMarkdown(input: CiSummaryInput): string {
  const { datasetManifest: m, sourceTrust: t, scoreboard } = input;
  const total = Math.max(1, t.summary.totalSources);
  const verifiedPct = Math.round((t.summary.VERIFIED / total) * 1000) / 10;
  const scorecardPct = Math.round((t.summary.scorecardVerified / total) * 1000) / 10;

  const pieSlices = [
    ["VERIFIED", t.summary.VERIFIED],
    ["ARCHIVED", t.summary.ARCHIVED],
    ["UNREACHABLE", t.summary.UNREACHABLE],
    ["RATE_LIMITED", t.summary.RATE_LIMITED],
    ["UNATTESTED", t.summary.UNATTESTED],
    ["UNKNOWN", t.summary.UNKNOWN],
  ] as const;

  const nonZeroSlices = pieSlices.filter(([, count]) => count > 0);
  const mermaidPie =
    nonZeroSlices.length > 0
      ? [
          "```mermaid",
          "pie showData",
          '  title "Open-Data Source Trust Status"',
          ...nonZeroSlices.map(([label, count]) => `  "${label}" : ${count}`),
          "```",
        ]
      : [];

  const remoteEntries = Object.entries(m.byRemoteScope).sort((a, b) => b[1] - a[1]);
  const remoteMermaid =
    remoteEntries.length > 0
      ? [
          "```mermaid",
          "xychart-beta",
          '  title "Published Jobs by Remote Scope"',
          `  x-axis [${remoteEntries.map(([k]) => `"${k}"`).join(", ")}]`,
          `  bar [${remoteEntries.map(([, v]) => v).join(", ")}]`,
          "```",
        ]
      : [];

  const scoreboardSection = scoreboard
    ? [
        "",
        `### Quality Scoreboard Snapshot (${scoreboard.pullDate})`,
        "| Metric | Value | Bar |",
        "|---|---:|---|",
        `| Clean % | ${scoreboard.cleanPct.toFixed(1)}% | \`${renderUnicodeBar(scoreboard.cleanPct)}\` |`,
        `| Duplicate % | ${scoreboard.duplicatePct.toFixed(1)}% | \`${renderUnicodeBar(scoreboard.duplicatePct)}\` |`,
        `| Non-job % | ${scoreboard.nonJobPct.toFixed(1)}% | \`${renderUnicodeBar(scoreboard.nonJobPct)}\` |`,
        `| Unverified >14d % | ${scoreboard.unverified14dPct.toFixed(1)}% | \`${renderUnicodeBar(scoreboard.unverified14dPct)}\` |`,
        `| Dead link % | ${scoreboard.deadLinkPct.toFixed(1)}% | \`${renderUnicodeBar(scoreboard.deadLinkPct)}\` |`,
      ]
    : [];

  const lines = [
    "## OffRadarJob CI Lens Summary",
    "",
    "> Zero-secret, read-only summary (`contents: read`). Missing / `403` / `404` / `429` signals remain `UNKNOWN` / `UNATTESTED` / `RATE_LIMITED`.",
    "",
    "### Published Open Dataset (`data/published/manifest.json`)",
    "| Artifact | Count | Bytes | SHA-256 (prefix) |",
    "|---|---:|---:|---|",
    `| \`companies.ndjson\` | ${m.counts.companies.toLocaleString("en-US")} | ${m.files.companies.bytes.toLocaleString("en-US")} | \`${m.files.companies.sha256.slice(0, 12)}\` |`,
    `| \`jobs.ndjson\` | ${m.counts.jobs.toLocaleString("en-US")} | ${m.files.jobs.bytes.toLocaleString("en-US")} | \`${m.files.jobs.sha256.slice(0, 12)}\` |`,
    "",
    "### Source Trust & Provenance (`data/trust/source-trust-v1.json`)",
    `- Repo reachable & active: **${t.summary.VERIFIED}/${t.summary.totalSources}** (${verifiedPct}%) \`${renderUnicodeBar(verifiedPct)}\``,
    `- OpenSSF Scorecard attested: **${t.summary.scorecardVerified}/${t.summary.totalSources}** (${scorecardPct}%) \`${renderUnicodeBar(scorecardPct)}\``,
    "",
    "| Status | Count |",
    "|---|---:|",
    `| \`VERIFIED\` | ${t.summary.VERIFIED} |`,
    `| \`ARCHIVED\` | ${t.summary.ARCHIVED} |`,
    `| \`UNREACHABLE\` | ${t.summary.UNREACHABLE} |`,
    `| \`RATE_LIMITED\` | ${t.summary.RATE_LIMITED} |`,
    `| \`UNATTESTED\` | ${t.summary.UNATTESTED} |`,
    `| \`UNKNOWN\` | ${t.summary.UNKNOWN} |`,
    "",
    ...mermaidPie,
    "",
    ...remoteMermaid,
    ...scoreboardSection,
    "",
  ];

  return lines.join("\n");
}
