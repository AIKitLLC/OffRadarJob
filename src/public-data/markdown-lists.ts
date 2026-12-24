/**
 * Deterministic GitHub-browsable Markdown list generator for OffRadarJob
 * open datasets (`data/lists/*.md`).
 *
 * Security & hygiene guarantees:
 * - Strict Markdown/HTML escaping on all table cells (`\`, `|`, `[`, `]`, `<`, `>`, newlines).
 * - Strips tracking query params from all links and rejects unsafe URL schemes.
 * - Never emits personal email addresses (role-based hiring mailboxes only).
 * - Zero timestamps beyond the dataset manifest's `generatedAt`, ensuring byte-identical output.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRoleBasedEmail } from "../quality/role-based-email.js";
import type { PublicDatasetManifest, PublicJobRecord } from "./schemas.js";
import { stripTrackingParams } from "./sanitize.js";

export const REPO_URL = "https://github.com/AIKitLLC/OffRadarJob";
export const SUBMIT_JOB_URL = `${REPO_URL}/issues/new?template=submit-job.yml`;
export const SUBMIT_COMPANY_URL = `${REPO_URL}/issues/new?template=submit-company.yml`;
export const SUBMIT_SOURCE_URL = `${REPO_URL}/issues/new?template=submit-github-source.yml`;
export const LIVE_LISTS_URL = "https://jobs.ai-kit.net/lists";
export const MAX_ROWS_PER_MARKDOWN_LIST = 600;

export interface MarkdownListDefinition {
  filename: string;
  title: string;
  description: string;
  filter: (job: PublicJobRecord) => boolean;
}

export const MARKDOWN_LIST_DEFINITIONS: readonly MarkdownListDefinition[] = [
  {
    filename: "WORLDWIDE-REMOTE.md",
    title: "Worldwide Remote Tech Jobs",
    description:
      "Open roles explicitly marked remote worldwide (no country or regional restriction detected).",
    filter: (job) => job.isRemote && job.remoteScope === "worldwide",
  },
  {
    filename: "ALL-REMOTE.md",
    title: "All Remote Tech Jobs",
    description:
      "All open remote roles across worldwide, US-only, Americas, EMEA/EU, APAC, and timezone-bound scopes.",
    filter: (job) => job.isRemote,
  },
  {
    filename: "MIDWEST-TECH.md",
    title: "US-Midwest Tech Jobs",
    description:
      "Open technical roles located in US-Midwest states (IL, OH, MI, IN, MN, WI, MO, IA, KS, NE, ND, SD).",
    filter: (job) => job.usRegion === "midwest" && job.isTechRole,
  },
  {
    filename: "NEW-GRAD-AND-INTERN.md",
    title: "New Grad & Internship Tech Jobs",
    description:
      "Open internship, co-op, and new-grad / early-career positions from permissive-licensed public sources.",
    filter: (job) =>
      job.seniorityLevel === "new_grad" ||
      job.seniorityLevel === "intern" ||
      job.employmentType === "internship",
  },
  {
    filename: "CONTRACT-AND-ASYNC.md",
    title: "Contract & Async-Friendly Tech Jobs",
    description:
      "Open contract, freelance, and explicitly async-friendly roles across all regions.",
    filter: (job) => job.employmentType === "contract" || job.isAsyncFriendly,
  },
];

export interface GeneratedMarkdownList {
  filename: string;
  title: string;
  totalMatching: number;
  renderedRows: number;
  content: string;
}

export interface BuildMarkdownListsResult {
  files: GeneratedMarkdownList[];
  indexMarkdown: string;
  totalBytes: number;
}

/**
 * Escapes untrusted text for safe inclusion inside a GitHub-Flavored Markdown table cell.
 * Neutralizes pipe separators, brackets, angle brackets (HTML/script tags), backslashes,
 * control characters, and newlines.
 */
export function escapeMarkdownCell(raw: string | null | undefined, maxLen = 140): string {
  if (!raw) return "—";
  const normalized = raw
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return "—";
  const clipped =
    normalized.length > maxLen ? `${normalized.slice(0, Math.max(1, maxLen - 3)).trimEnd()}...` : normalized;
  return clipped
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sanitizeMarkdownHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(stripTrackingParams(trimmed));
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  return parsed
    .toString()
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/\|/g, "%7C")
    .replace(/\[/g, "%5B")
    .replace(/\]/g, "%5D");
}

/**
 * Formats a job's Apply cell as a safe Markdown link or role-based mailbox code span.
 */
export function formatMarkdownApplyCell(job: Pick<PublicJobRecord, "applyType" | "applyTarget">): string {
  if (job.applyType === "email") {
    const email = job.applyTarget.trim().toLowerCase();
    if (!email.includes("@") || !isRoleBasedEmail(email)) return "—";
    return `\`${escapeMarkdownCell(email, 100)}\``;
  }
  const safeHref = sanitizeMarkdownHref(job.applyTarget);
  if (!safeHref) return "—";
  return `[Apply](${safeHref})`;
}

function sortJobsDeterministically(jobs: readonly PublicJobRecord[]): PublicJobRecord[] {
  return [...jobs].sort((a, b) => {
    const companyCmp = a.companyName.toLowerCase().localeCompare(b.companyName.toLowerCase());
    if (companyCmp !== 0) return companyCmp;
    const titleCmp = a.title.toLowerCase().localeCompare(b.title.toLowerCase());
    if (titleCmp !== 0) return titleCmp;
    return a.id.localeCompare(b.id);
  });
}

function renderJobTableFile(
  def: MarkdownListDefinition,
  allMatching: readonly PublicJobRecord[],
  generatedAt: string,
  maxRows: number
): GeneratedMarkdownList {
  const sorted = sortJobsDeterministically(allMatching);
  const rows = sorted.slice(0, maxRows);
  const truncatedNote =
    sorted.length > rows.length
      ? `Showing ${rows.length} of ${sorted.length} matching jobs. Download [\`data/published/jobs.ndjson\`](../published/jobs.ndjson) for the complete dataset.`
      : `Showing all ${rows.length} matching open jobs.`;

  const lines: string[] = [
    `# ${def.title}`,
    "",
    `> ${def.description}`,
    ">",
    `> **Snapshot:** \`${generatedAt}\` | **Matches:** ${sorted.length} | **License:** Per-row permissive SPDX (zero PII, zero tracking params)`,
    "",
    `[← All Lists](README.md) · [Submit a Job](${SUBMIT_JOB_URL}) · [Download Jobs NDJSON](../published/jobs.ndjson) · [Live Curated Lists](${LIVE_LISTS_URL})`,
    "",
    truncatedNote,
    "",
    "| Company | Role | Remote Scope | Employment | Location | Apply | License |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];

  if (rows.length === 0) {
    lines.push("| — | No matching open roles in current snapshot | — | — | — | — | — |");
  } else {
    for (const job of rows) {
      const company = escapeMarkdownCell(job.companyName, 60);
      const role = escapeMarkdownCell(job.title, 90);
      const scope = escapeMarkdownCell(job.remoteScope, 30);
      const employment = escapeMarkdownCell(job.employmentType, 24);
      const location = escapeMarkdownCell(job.location, 70);
      const apply = formatMarkdownApplyCell(job);
      const license = escapeMarkdownCell(job.license, 24);
      lines.push(`| ${company} | ${role} | ${scope} | ${employment} | ${location} | ${apply} | ${license} |`);
    }
  }

  lines.push(
    "",
    "---",
    "",
    `Generated deterministically from \`data/published/jobs.ndjson\`. Verify checksums in [\`data/published/manifest.json\`](../published/manifest.json).`,
    ""
  );

  return {
    filename: def.filename,
    title: def.title,
    totalMatching: sorted.length,
    renderedRows: rows.length,
    content: lines.join("\n"),
  };
}

function renderIndexReadme(
  lists: readonly GeneratedMarkdownList[],
  manifest: PublicDatasetManifest
): string {
  const lines: string[] = [
    "# OffRadarJob Open Job Lists",
    "",
    "Browsable, deterministic GitHub Markdown tables compiled from [`data/published/jobs.ndjson`](../published/jobs.ndjson) under strictly permissive SPDX licenses.",
    "",
    "## Quick Actions",
    "",
    `- **[Submit a Job (CC0-1.0)](${SUBMIT_JOB_URL})** — 1-click issue form validated by CI`,
    `- **[Submit a Company (CC0-1.0)](${SUBMIT_COMPANY_URL})** — add a remote-friendly or regional tech employer`,
    `- **[Suggest a GitHub Source](${SUBMIT_SOURCE_URL})** — propose a permissive-licensed dataset`,
    `- **[Download Jobs NDJSON](../published/jobs.ndjson)** (${manifest.counts.jobs} jobs, ${manifest.files.jobs.bytes.toLocaleString("en-US")} bytes)`,
    `- **[Download Companies NDJSON](../published/companies.ndjson)** (${manifest.counts.companies} companies, ${manifest.files.companies.bytes.toLocaleString("en-US")} bytes)`,
    `- **[Dataset Manifest & SHA-256 Checksums](../published/manifest.json)**`,
    `- **[Live Curated Lists & RSS/JSON Feeds](${LIVE_LISTS_URL})**`,
    "",
    "## Curated Tables",
    "",
    "| List | Matching Jobs | Rows Shown | Description |",
    "| --- | ---: | ---: | --- |",
  ];

  for (const list of lists) {
    const def = MARKDOWN_LIST_DEFINITIONS.find((d) => d.filename === list.filename);
    const desc = escapeMarkdownCell(def?.description ?? "", 160);
    lines.push(
      `| [${escapeMarkdownCell(list.title, 80)}](${list.filename}) | ${list.totalMatching} | ${list.renderedRows} | ${desc} |`
    );
  }

  lines.push(
    "",
    "## License Breakdown",
    "",
    "| SPDX License | Companies | Jobs |",
    "| --- | ---: | ---: |"
  );

  for (const license of Object.keys(manifest.byLicense).sort()) {
    const counts = manifest.byLicense[license];
    if (!counts) continue;
    lines.push(`| ${escapeMarkdownCell(license, 32)} | ${counts.companies} | ${counts.jobs} |`);
  }

  lines.push(
    "",
    "## Employment Type Breakdown",
    "",
    "| Employment Type | Jobs |",
    "| --- | ---: |"
  );

  for (const emp of Object.keys(manifest.byEmploymentType).sort()) {
    const count = manifest.byEmploymentType[emp];
    if (count === undefined) continue;
    lines.push(`| ${escapeMarkdownCell(emp, 32)} | ${count} |`);
  }

  lines.push(
    "",
    "## Data Policy",
    "",
    `- **Snapshot timestamp:** \`${manifest.generatedAt}\``,
    `- **Max job age:** ${manifest.policy.maxJobAgeDays} days`,
    `- **Max summary length:** ${manifest.policy.maxSummaryChars} characters`,
    "- **Privacy:** Zero personal email addresses, zero phone numbers, zero tracking parameters (`utm_*`, `gclid`, `fbclid`), zero secrets.",
    `- **Allowed SPDX licenses:** ${manifest.allowedLicenses.map((l) => `\`${l}\``).join(", ")}.`,
    ""
  );

  return lines.join("\n");
}

/**
 * Builds all Markdown list files in memory without touching the filesystem.
 */
export function buildMarkdownLists(
  jobs: readonly PublicJobRecord[],
  manifest: PublicDatasetManifest,
  options?: { maxRowsPerList?: number | undefined }
): BuildMarkdownListsResult {
  const maxRows = options?.maxRowsPerList ?? MAX_ROWS_PER_MARKDOWN_LIST;
  const openJobs = jobs.filter((job) => job.status === "open");

  const files = MARKDOWN_LIST_DEFINITIONS.map((def) => {
    const matching = openJobs.filter(def.filter);
    return renderJobTableFile(def, matching, manifest.generatedAt, maxRows);
  });

  const indexMarkdown = renderIndexReadme(files, manifest);

  let totalBytes = Buffer.byteLength(indexMarkdown, "utf8");
  for (const file of files) {
    totalBytes += Buffer.byteLength(file.content, "utf8");
  }

  return { files, indexMarkdown, totalBytes };
}

/**
 * Writes `data/lists/README.md` and all curated Markdown table files under `<dataDir>/lists/`.
 */
export function writeMarkdownLists(
  dataDir: string,
  result: BuildMarkdownListsResult
): void {
  const listsDir = join(dataDir, "lists");
  mkdirSync(listsDir, { recursive: true });
  writeFileSync(join(listsDir, "README.md"), result.indexMarkdown, "utf8");
  for (const file of result.files) {
    writeFileSync(join(listsDir, file.filename), file.content, "utf8");
  }
}
