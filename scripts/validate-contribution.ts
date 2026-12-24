/**
 * Validate community contributions, source registry, and published dataset.
 * Also supports parsing untrusted GitHub Issue Form payloads via env vars
 * and scaffolding blank JSON contribution templates.
 *
 * Usage:
 *   npm run contribute:validate
 *   npm run contribute:scaffold -- [job|company|source]
 *   ISSUE_TITLE=... ISSUE_BODY=... ISSUE_LABELS=... ISSUE_AUTHOR=... ISSUE_NUMBER=... \
 *     npm run contribute:validate -- --parse-issue --write-submission [--result-file out.json]
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  buildScaffoldTemplate,
  parseIssueSubmission,
  validateRepositoryData,
  writeIssueSubmission,
  type SubmissionKind,
} from "../src/public-data/contributor-validator.js";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return undefined;
}

function parseLabelsEnv(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.filter((v): v is string => typeof v === "string");
      }
    } catch {
      // fall through to comma split
    }
  }
  return trimmed
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function main(): void {
  const dataDir = resolve(getArg("--dir") ?? "data");

  // 1) Scaffold mode
  if (process.argv.includes("--scaffold")) {
    const idx = process.argv.indexOf("--scaffold");
    const maybeKind = process.argv[idx + 1];
    const kind: SubmissionKind =
      maybeKind === "company" || maybeKind === "source" || maybeKind === "job"
        ? maybeKind
        : "job";
    console.log(JSON.stringify(buildScaffoldTemplate(kind), null, 2));
    return;
  }

  // 2) Parse GitHub Issue Form mode (strictly from env vars, never shell interpolation)
  if (process.argv.includes("--parse-issue")) {
    const title = process.env["ISSUE_TITLE"] ?? "";
    const body = process.env["ISSUE_BODY"] ?? "";
    const labels = parseLabelsEnv(process.env["ISSUE_LABELS"]);
    const author = process.env["ISSUE_AUTHOR"] || undefined;
    const rawNum = process.env["ISSUE_NUMBER"];
    const issueNumber = rawNum && /^\d+$/.test(rawNum) ? Number(rawNum) : undefined;
    const resultFile = getArg("--result-file");

    const parsed = parseIssueSubmission(
      { title, body, labels, author, issueNumber },
      dataDir
    );

    let writtenPath: string | null = null;
    if (parsed.ok && process.argv.includes("--write-submission")) {
      writtenPath = writeIssueSubmission(dataDir, parsed);
    }

    const payload = {
      ok: parsed.ok,
      kind: parsed.kind,
      slug: parsed.slug,
      filePath: writtenPath ?? parsed.filePath,
      written: Boolean(writtenPath),
      errors: parsed.errors,
      submission: parsed.submission,
    };

    if (resultFile) {
      const resolvedOut = resolve(resultFile);
      mkdirSync(dirname(resolvedOut), { recursive: true });
      writeFileSync(resolvedOut, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    }

    if (!parsed.ok) {
      console.log("INVALID ISSUE SUBMISSION:");
      for (const e of parsed.errors) console.log(`  - ${e}`);
      process.exit(1);
    }

    console.log(`VALID ${parsed.kind?.toUpperCase()} SUBMISSION (slug: ${parsed.slug})`);
    if (writtenPath) {
      console.log(`Wrote submission to ${writtenPath}`);
    } else if (parsed.kind === "source") {
      console.log("Proposed source registry entry (disabled by default for maintainer review):");
      console.log(JSON.stringify(parsed.submission, null, 2));
    }
    return;
  }

  // 3) Full repository data validation mode
  const result = validateRepositoryData(dataDir);
  for (const w of result.warnings) {
    console.log(`WARN: ${w}`);
  }
  if (!result.ok) {
    console.log(`VALIDATION FAILED (${result.errors.length} error(s)):`);
    for (const e of result.errors) console.log(`  - ${e}`);
    process.exit(1);
  }
  console.log(
    `VALIDATION OK: ` +
      `${result.checked.registrySources} registry source(s), ` +
      `${result.checked.companySubmissions} company submission(s), ` +
      `${result.checked.jobSubmissions} job submission(s), ` +
      `${result.checked.publishedCompanies} published company record(s), ` +
      `${result.checked.publishedJobs} published job record(s).`
  );
}

main();
