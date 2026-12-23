/**
 * 100% Offline Local Stdio MCP 2026-07-28 Server backed by rul-sqlite v0.3.0 WASM.
 *
 * Usage:
 *   npm run mcp:offline
 *   npm run mcp:offline -- --info
 *   npm run mcp:offline -- --snapshot ./jobs.json
 *   npm run mcp:offline -- --sqlite ./offradar.sqlite
 *
 * Zero outbound network calls, zero authentication required.
 * Protocol messages are written strictly to stdout (newline-delimited JSON-RPC 2.0);
 * diagnostics go strictly to stderr.
 */

import readline from "node:readline";
import { pathToFileURL } from "node:url";
import { McpServerHandler } from "./mcp-server.js";
import {
  loadOfflineDataset,
  type OfflineDatasetOptions,
  type OfflineDatasetResult,
} from "./offline-dataset.js";

export interface OfflineMcpRuntime {
  handler: McpServerHandler;
  dataset: OfflineDatasetResult;
  handleLine(line: string): Promise<string | null>;
}

export async function createOfflineMcpRuntime(
  opts: OfflineDatasetOptions = {}
): Promise<OfflineMcpRuntime> {
  const dataset = await loadOfflineDataset(opts);
  const handler = new McpServerHandler(dataset.jobRepo, dataset.companyRepo);

  const handleLine = async (rawLine: string): Promise<string | null> => {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error: invalid JSON line" },
      });
    }

    // Per MCP stdio transport specification, notifications (messages without id) receive no response.
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      !("id" in parsed)
    ) {
      return null;
    }

    const { response } = await handler.handleJsonRpcWithMeta(parsed, null, {});
    return JSON.stringify(response);
  };

  return { handler, dataset, handleLine };
}

interface ParsedCliArgs {
  options: OfflineDatasetOptions;
  info: boolean;
  once: string | undefined;
}

function parseCliArgs(argv: string[]): ParsedCliArgs {
  const options: OfflineDatasetOptions = {
    snapshotPath: process.env["OFFRADAR_SNAPSHOT_PATH"] || undefined,
    sqlitePath: process.env["OFFRADAR_SQLITE_PATH"] || undefined,
  };
  let info = false;
  let once: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--info") {
      info = true;
    } else if (arg === "--snapshot" && argv[i + 1]) {
      options.snapshotPath = argv[++i];
    } else if (arg === "--sqlite" && argv[i + 1]) {
      options.sqlitePath = argv[++i];
    } else if (arg === "--once" && argv[i + 1]) {
      once = argv[++i];
    } else if (arg === "--no-directory") {
      options.includeBuiltInDirectory = false;
    } else if (arg === "--no-seeds") {
      options.includeCuratedSeeds = false;
    }
  }

  return { options, info, once };
}

async function main(): Promise<void> {
  const { options, info, once } = parseCliArgs(process.argv.slice(2));
  const runtime = await createOfflineMcpRuntime(options);

  if (info) {
    process.stdout.write(`${JSON.stringify(runtime.dataset.stats, null, 2)}\n`);
    return;
  }

  if (once !== undefined) {
    const out = await runtime.handleLine(once);
    if (out !== null) process.stdout.write(`${out}\n`);
    return;
  }

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    try {
      const out = await runtime.handleLine(line);
      if (out !== null) {
        process.stdout.write(`${out}\n`);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[off-radar-mcp-offline] ${message}\n`);
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32603, message: `Internal error: ${message}` },
        })}\n`
      );
    }
  }
}

const isEntryPoint =
  typeof process !== "undefined" &&
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[off-radar-mcp-offline] Fatal: ${message}\n`);
    process.exit(1);
  });
}
