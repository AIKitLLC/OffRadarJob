/**
 * Outbound Streamable HTTP JSON-RPC 2.0 client for AI Kit Studio MCP.
 * Fail-closed, SSRF-safe (HTTPS only + blocked-host guard), zero secret leakage.
 */

import { isBlockedApplyHost } from "../services/apply-url-guard.js";

export const DEFAULT_STUDIO_MCP_PROTOCOL_VERSION = "2026-07-28";
export const DEFAULT_STUDIO_KB_ID = 22;
export const MAX_STUDIO_RESPONSE_BYTES = 1_048_576; // 1 MiB
export const DEFAULT_STUDIO_TIMEOUT_MS = 10_000;
export const MIN_STUDIO_TOKEN_LENGTH = 16;

export const STUDIO_READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "studio_get_started",
  "studio_search",
]);

export interface StudioMcpConfig {
  serverUrl?: string | undefined;
  apiToken?: string | undefined;
  enabled?: boolean | undefined;
  defaultOrgId?: number | undefined;
  defaultProjectId?: number | undefined;
  defaultKnowledgeBaseId?: number | undefined;
}

export type StudioUrlValidation =
  | { ok: true; normalizedUrl: string; origin: string }
  | { ok: false; reason: string };

export interface StudioMcpStatus {
  configured: boolean;
  enabled: boolean;
  hasServerUrl: boolean;
  serverUrlError: string | null;
  hasApiToken: boolean;
  serverOrigin: string | null;
  protocolVersion: string;
  defaultKnowledgeBaseId: number;
  missingConfig: string[];
}

export interface CallStudioMcpOptions {
  config: StudioMcpConfig;
  method?: "tools/list" | "tools/call" | undefined;
  toolName?: string | undefined;
  toolArguments?: Record<string, unknown> | undefined;
  dryRun?: boolean | undefined;
  confirmWrite?: boolean | undefined;
  fetchImpl?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
}

export interface StudioMcpCallResult {
  ok: boolean;
  status:
    | "OK"
    | "DRY_RUN_READY"
    | "VALIDATION_FAILED"
    | "CONFIRMATION_REQUIRED"
    | "NOT_CONFIGURED"
    | "UPSTREAM_ERROR"
    | "TIMEOUT"
    | "INVALID_RESPONSE";
  dryRun: boolean;
  method: "tools/list" | "tools/call";
  toolName: string | null;
  httpStatus?: number | undefined;
  protocolVersion?: string | undefined;
  rpcId?: number | undefined;
  result?: unknown;
  payloadPreview?: Record<string, unknown> | undefined;
  missingConfig?: string[] | undefined;
  error?: string | undefined;
  statusSnapshot?: StudioMcpStatus | undefined;
}

export interface PushCheckpointOptions {
  config: StudioMcpConfig;
  knowledgeBaseId?: number | undefined;
  name: string;
  content: string;
  dryRun?: boolean | undefined;
  confirmWrite?: boolean | undefined;
  fetchImpl?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
}

export function validateStudioMcpUrl(rawUrl?: string): StudioUrlValidation {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!trimmed) {
    return { ok: false, reason: "AIKIT_STUDIO_MCP_URL is missing" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "AIKIT_STUDIO_MCP_URL is not a valid URL" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "AIKIT_STUDIO_MCP_URL must use https:" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "AIKIT_STUDIO_MCP_URL must not embed credentials" };
  }
  if (isBlockedApplyHost(parsed.hostname)) {
    return { ok: false, reason: "AIKIT_STUDIO_MCP_URL points to a blocked or private host" };
  }
  return {
    ok: true,
    normalizedUrl: parsed.toString(),
    origin: parsed.origin,
  };
}

export function getStudioMcpStatus(config: StudioMcpConfig): StudioMcpStatus {
  const urlCheck = validateStudioMcpUrl(config.serverUrl);
  const hasApiToken =
    typeof config.apiToken === "string" &&
    config.apiToken.trim().length >= MIN_STUDIO_TOKEN_LENGTH;
  const enabled = config.enabled === true;
  const missingConfig: string[] = [];

  if (!urlCheck.ok) {
    missingConfig.push("AIKIT_STUDIO_MCP_URL");
  }
  if (!hasApiToken) {
    missingConfig.push("AIKIT_STUDIO_MCP_TOKEN");
  }
  if (!enabled) {
    missingConfig.push("AIKIT_STUDIO_MCP_ENABLED=true");
  }

  const rawKbId = config.defaultKnowledgeBaseId;
  const defaultKnowledgeBaseId =
    typeof rawKbId === "number" && Number.isInteger(rawKbId) && rawKbId > 0
      ? rawKbId
      : DEFAULT_STUDIO_KB_ID;

  return {
    configured: urlCheck.ok && hasApiToken && enabled,
    enabled,
    hasServerUrl: urlCheck.ok,
    serverUrlError: urlCheck.ok ? null : urlCheck.reason,
    hasApiToken,
    serverOrigin: urlCheck.ok ? urlCheck.origin : null,
    protocolVersion: DEFAULT_STUDIO_MCP_PROTOCOL_VERSION,
    defaultKnowledgeBaseId,
    missingConfig,
  };
}

/**
 * Scrubs emails and common API/bearer secret patterns before uploading text
 * to an external AI Kit Studio Knowledge Base.
 */
export function scrubCheckpointText(input: string): string {
  return input
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]")
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}/g, "[redacted-gh-token]")
    .replace(/\borp_[A-Za-z0-9_-]{8,}/g, "[redacted-orp-token]")
    .replace(/\bsk-[A-Za-z0-9_-]{12,}/g, "[redacted-sk-token]")
    .replace(/\bAIza[0-9A-Za-z_-]{16,}/g, "[redacted-google-key]");
}

/**
 * Parses Streamable HTTP MCP payloads supporting both application/json
 * and text/event-stream (extracting the last valid JSON-RPC `data:` frame).
 */
export function parseMcpHttpPayload(
  contentType: string,
  rawText: string
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  const ct = (contentType || "").toLowerCase();
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: "Empty response body from Studio MCP" };
  }

  if (ct.includes("text/event-stream") || /^data:/m.test(trimmed)) {
    const lines = trimmed.split(/\r?\n/);
    let lastJson: Record<string, unknown> | null = null;
    let currentDataLines: string[] = [];

    const flushEvent = () => {
      if (currentDataLines.length === 0) return;
      const joined = currentDataLines.join("\n").trim();
      currentDataLines = [];
      if (!joined || joined === "[DONE]") return;
      try {
        const parsed = JSON.parse(joined);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          lastJson = parsed as Record<string, unknown>;
        }
      } catch {
        // Ignore non-JSON heartbeat or status frames.
      }
    };

    for (const line of lines) {
      if (line.trim() === "") {
        flushEvent();
      } else if (line.startsWith("data:")) {
        currentDataLines.push(line.slice(5).trimStart());
      }
    }
    flushEvent();

    if (lastJson) {
      return { ok: true, data: lastJson };
    }
    return { ok: false, error: "No valid JSON-RPC data frame found in SSE stream" };
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ok: true, data: parsed as Record<string, unknown> };
    }
    return { ok: false, error: "Studio MCP returned non-object JSON payload" };
  } catch {
    return { ok: false, error: "Studio MCP returned malformed JSON payload" };
  }
}

async function readBoundedText(response: Response, maxBytes: number): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const parsedLength = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { ok: false, error: `Studio MCP response exceeded ${maxBytes} bytes limit` };
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      return { ok: false, error: `Studio MCP response exceeded ${maxBytes} bytes limit` };
    }
    return { ok: true, text };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let result = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, error: `Studio MCP response exceeded ${maxBytes} bytes limit` };
      }
      result += decoder.decode(value, { stream: true });
    }
    result += decoder.decode();
    return { ok: true, text: result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

export async function callStudioMcp(options: CallStudioMcpOptions): Promise<StudioMcpCallResult> {
  const method = options.method ?? "tools/call";
  const toolName =
    method === "tools/call" && typeof options.toolName === "string"
      ? options.toolName.trim()
      : null;

  if (method !== "tools/list" && method !== "tools/call") {
    return {
      ok: false,
      status: "VALIDATION_FAILED",
      dryRun: true,
      method: "tools/call",
      toolName: null,
      error: "Unsupported MCP method; allowed: tools/list, tools/call",
    };
  }

  if (method === "tools/call" && !toolName) {
    return {
      ok: false,
      status: "VALIDATION_FAILED",
      dryRun: true,
      method,
      toolName: null,
      error: "toolName is required for tools/call",
    };
  }

  const toolArgs =
    options.toolArguments &&
    typeof options.toolArguments === "object" &&
    !Array.isArray(options.toolArguments)
      ? options.toolArguments
      : {};

  const isReadOnly =
    method === "tools/list" ||
    (toolName !== null && STUDIO_READ_ONLY_TOOLS.has(toolName));

  // Mutating / arbitrary calls default to dryRun=true.
  const effectiveDryRun = isReadOnly
    ? options.dryRun === true
    : options.dryRun !== false;

  const statusSnapshot = getStudioMcpStatus(options.config);
  const rpcId = 1;
  const rpcPayload: Record<string, unknown> =
    method === "tools/list"
      ? { jsonrpc: "2.0", id: rpcId, method: "tools/list" }
      : {
          jsonrpc: "2.0",
          id: rpcId,
          method: "tools/call",
          params: {
            name: toolName,
            arguments: toolArgs,
          },
        };

  if (effectiveDryRun) {
    return {
      ok: true,
      status: "DRY_RUN_READY",
      dryRun: true,
      method,
      toolName,
      rpcId,
      payloadPreview: rpcPayload,
      statusSnapshot,
    };
  }

  if (!isReadOnly && options.confirmWrite !== true) {
    return {
      ok: false,
      status: "CONFIRMATION_REQUIRED",
      dryRun: false,
      method,
      toolName,
      error: "Mutating or arbitrary Studio MCP calls require confirmWrite=true when dryRun=false",
      statusSnapshot,
    };
  }

  const urlCheck = validateStudioMcpUrl(options.config.serverUrl);
  if (!statusSnapshot.configured || !urlCheck.ok) {
    return {
      ok: false,
      status: "NOT_CONFIGURED",
      dryRun: false,
      method,
      toolName,
      missingConfig: statusSnapshot.missingConfig,
      error: urlCheck.ok
        ? "AI Kit Studio MCP bridge is not fully configured"
        : urlCheck.reason,
      statusSnapshot,
    };
  }

  const token = options.config.apiToken!.trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs =
    typeof options.timeoutMs === "number" &&
    Number.isFinite(options.timeoutMs) &&
    options.timeoutMs > 0
      ? Math.min(options.timeoutMs, 30_000)
      : DEFAULT_STUDIO_TIMEOUT_MS;

  let response: Response;
  try {
    response = await fetchImpl(urlCheck.normalizedUrl, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token}`,
        "MCP-Protocol-Version": DEFAULT_STUDIO_MCP_PROTOCOL_VERSION,
      },
      body: JSON.stringify(rpcPayload),
    });
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    return {
      ok: false,
      status: isTimeout ? "TIMEOUT" : "UPSTREAM_ERROR",
      dryRun: false,
      method,
      toolName,
      error: isTimeout
        ? `Studio MCP request timed out after ${timeoutMs}ms`
        : "Studio MCP network request failed",
    };
  }

  if (response.status >= 300 && response.status < 400) {
    return {
      ok: false,
      status: "UPSTREAM_ERROR",
      dryRun: false,
      method,
      toolName,
      httpStatus: response.status,
      error: `Studio MCP unexpectedly redirected (HTTP ${response.status}); redirects are disabled`,
    };
  }

  const readRes = await readBoundedText(response, MAX_STUDIO_RESPONSE_BYTES);
  if (!readRes.ok) {
    return {
      ok: false,
      status: "INVALID_RESPONSE",
      dryRun: false,
      method,
      toolName,
      httpStatus: response.status,
      error: readRes.error,
    };
  }

  const responseProtocol =
    response.headers.get("MCP-Protocol-Version") ??
    response.headers.get("mcp-protocol-version") ??
    DEFAULT_STUDIO_MCP_PROTOCOL_VERSION;

  if (!response.ok) {
    return {
      ok: false,
      status: "UPSTREAM_ERROR",
      dryRun: false,
      method,
      toolName,
      httpStatus: response.status,
      protocolVersion: responseProtocol,
      error: `Studio MCP returned HTTP ${response.status}`,
    };
  }

  const parsedPayload = parseMcpHttpPayload(
    response.headers.get("content-type") ?? "",
    readRes.text
  );
  if (!parsedPayload.ok) {
    return {
      ok: false,
      status: "INVALID_RESPONSE",
      dryRun: false,
      method,
      toolName,
      httpStatus: response.status,
      protocolVersion: responseProtocol,
      error: parsedPayload.error,
    };
  }

  const rpcObj = parsedPayload.data;
  if (rpcObj.error && typeof rpcObj.error === "object") {
    const rpcErr = rpcObj.error as { message?: unknown; code?: unknown };
    const errMsg =
      typeof rpcErr.message === "string"
        ? rpcErr.message
        : "Studio MCP returned JSON-RPC error";
    return {
      ok: false,
      status: "UPSTREAM_ERROR",
      dryRun: false,
      method,
      toolName,
      httpStatus: response.status,
      protocolVersion: responseProtocol,
      rpcId: typeof rpcObj.id === "number" ? rpcObj.id : rpcId,
      error: errMsg,
    };
  }

  return {
    ok: true,
    status: "OK",
    dryRun: false,
    method,
    toolName,
    httpStatus: response.status,
    protocolVersion: responseProtocol,
    rpcId: typeof rpcObj.id === "number" ? rpcObj.id : rpcId,
    result: rpcObj.result,
  };
}

export async function pushCheckpointToStudioMcp(
  options: PushCheckpointOptions
): Promise<StudioMcpCallResult> {
  const cleanName = typeof options.name === "string" ? options.name.trim() : "";
  if (cleanName.length < 1 || cleanName.length > 160) {
    return {
      ok: false,
      status: "VALIDATION_FAILED",
      dryRun: true,
      method: "tools/call",
      toolName: "studio_execute",
      error: "Checkpoint 'name' must be between 1 and 160 characters",
    };
  }

  const rawContent = typeof options.content === "string" ? options.content.trim() : "";
  const scrubbedContent = scrubCheckpointText(rawContent);
  if (scrubbedContent.length < 1 || scrubbedContent.length > 40_000) {
    return {
      ok: false,
      status: "VALIDATION_FAILED",
      dryRun: true,
      method: "tools/call",
      toolName: "studio_execute",
      error: "Checkpoint 'content' must be between 1 and 40000 characters",
    };
  }

  const rawKbId =
    options.knowledgeBaseId ?? options.config.defaultKnowledgeBaseId ?? DEFAULT_STUDIO_KB_ID;
  if (!Number.isInteger(rawKbId) || rawKbId <= 0) {
    return {
      ok: false,
      status: "VALIDATION_FAILED",
      dryRun: true,
      method: "tools/call",
      toolName: "studio_execute",
      error: "knowledgeBaseId must be a positive integer",
    };
  }

  return callStudioMcp({
    config: options.config,
    method: "tools/call",
    toolName: "studio_execute",
    toolArguments: {
      tool: "post_knowledge_bases_datasets_upload",
      arguments: {
        id: rawKbId,
        body: {
          name: cleanName,
          type: "TEXT",
          content: scrubbedContent,
        },
      },
    },
    dryRun: options.dryRun !== false,
    confirmWrite: options.confirmWrite === true,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
  });
}
