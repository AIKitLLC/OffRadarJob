/**
 * Post-redaction dot-path field projection & compact payload formatting for MCP tools.
 *
 * Security invariants (AIKitLLC ecosystem playbook):
 * 1. Secret redaction ALWAYS runs BEFORE field projection.
 * 2. Prototype-pollution segments (__proto__, constructor, prototype) are forbidden.
 * 3. Any field path referencing a sensitive/redacted key is rejected (-32602).
 */

export const FORBIDDEN_PROJECTION_SEGMENTS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export const REDACTED_KEYS: ReadonlySet<string> = new Set([
  "apitoken",
  "api_token",
  "token",
  "secret",
  "password",
  "authorization",
  "cookie",
  "set-cookie",
  "admintoken",
  "admin_token",
  "adminsessionsecret",
  "admin_session_secret",
  "telegrambottoken",
  "telegram_bot_token",
  "webhooksecret",
  "webhook_secret",
  "sessionsecret",
  "session_secret",
  "apikey",
  "api_key",
  "privatekey",
  "private_key",
]);

export const MAX_PROJECTION_FIELDS = 32;
export const MAX_PROJECTION_DEPTH = 8;

export class InvalidFieldProjectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidFieldProjectionError";
  }
}

export function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase();
  if (REDACTED_KEYS.has(normalized)) return true;
  if (normalized.endsWith("_token") || normalized.endsWith("_secret") || normalized.endsWith("_password")) {
    return true;
  }
  return false;
}

/**
 * Recursively clones a JSON-like value, redacting sensitive keys in place on the clone.
 * Handles circular references safely.
 */
export function redactSecrets(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, seen));
  }

  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const key of Object.keys(input)) {
    if (FORBIDDEN_PROJECTION_SEGMENTS.has(key)) continue;
    if (isSensitiveKey(key)) {
      output[key] = "[REDACTED]";
    } else {
      output[key] = redactSecrets(input[key], seen);
    }
  }
  return output;
}

/**
 * Validates requested dot-path projection fields before execution.
 * Throws InvalidFieldProjectionError on forbidden or malformed paths.
 */
export function validateFieldPaths(fields: readonly string[]): string[][] {
  if (fields.length > MAX_PROJECTION_FIELDS) {
    throw new InvalidFieldProjectionError(
      `Too many projection fields (${fields.length}); maximum is ${MAX_PROJECTION_FIELDS}.`
    );
  }

  const parsed: string[][] = [];
  for (const rawPath of fields) {
    if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
      throw new InvalidFieldProjectionError("Projection field path must be a non-empty string.");
    }
    const segments = rawPath.trim().split(".");
    if (segments.length > MAX_PROJECTION_DEPTH) {
      throw new InvalidFieldProjectionError(
        `Projection path '${rawPath}' exceeds max depth (${MAX_PROJECTION_DEPTH}).`
      );
    }
    for (const seg of segments) {
      if (seg.length === 0) {
        throw new InvalidFieldProjectionError(`Projection path '${rawPath}' contains an empty segment.`);
      }
      if (FORBIDDEN_PROJECTION_SEGMENTS.has(seg)) {
        throw new InvalidFieldProjectionError(`Projection segment '${seg}' is forbidden.`);
      }
      if (isSensitiveKey(seg)) {
        throw new InvalidFieldProjectionError(`Projection field '${seg}' targets a redacted secret key.`);
      }
    }
    parsed.push(segments);
  }
  return parsed;
}

function getAtPath(obj: Record<string, unknown>, segments: readonly string[]): { found: boolean; value: unknown } {
  let current: unknown = obj;
  for (const seg of segments) {
    if (current === null || current === undefined || typeof current !== "object" || Array.isArray(current)) {
      return { found: false, value: undefined };
    }
    const rec = current as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(rec, seg)) {
      return { found: false, value: undefined };
    }
    current = rec[seg];
  }
  return { found: true, value: current };
}

function setAtPath(target: Record<string, unknown>, segments: readonly string[], value: unknown): void {
  let current: Record<string, unknown> = target;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    const existing = current[seg];
    if (typeof existing === "object" && existing !== null && !Array.isArray(existing)) {
      current = existing as Record<string, unknown>;
    } else {
      const next: Record<string, unknown> = {};
      current[seg] = next;
      current = next;
    }
  }
  const leaf = segments[segments.length - 1]!;
  current[leaf] = value;
}

function projectSingleObject(
  obj: Record<string, unknown>,
  parsedPaths: readonly (readonly string[])[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const segments of parsedPaths) {
    const hit = getAtPath(obj, segments);
    if (hit.found) {
      setAtPath(out, segments, hit.value);
    }
  }
  return out;
}

/**
 * Projects validated dot-paths over an ALREADY-REDACTED value.
 */
export function projectFields(redacted: unknown, parsedPaths: readonly (readonly string[])[]): unknown {
  if (parsedPaths.length === 0) return redacted;
  if (Array.isArray(redacted)) {
    return redacted.map((item) =>
      typeof item === "object" && item !== null && !Array.isArray(item)
        ? projectSingleObject(item as Record<string, unknown>, parsedPaths)
        : item
    );
  }
  if (typeof redacted === "object" && redacted !== null) {
    return projectSingleObject(redacted as Record<string, unknown>, parsedPaths);
  }
  return redacted;
}

export interface FormattedMcpToolOutput {
  text: string;
  structuredContent?: unknown;
  rawBytes: number;
  wireBytes: number;
}

/**
 * Formats an MCP tool result with guaranteed secret redaction BEFORE projection,
 * optional dot-path field filtering, and compact JSON encoding.
 */
export function formatMcpToolOutput(
  raw: unknown,
  opts: { fields?: readonly string[] | undefined; compact?: boolean | undefined } = {}
): FormattedMcpToolOutput {
  const encoder = new TextEncoder();
  const redacted = redactSecrets(raw);
  const fullJson = typeof redacted === "string" ? redacted : JSON.stringify(redacted, null, 2);
  const rawBytes = encoder.encode(fullJson).byteLength;

  let finalValue: unknown = redacted;
  if (opts.fields && opts.fields.length > 0) {
    const parsedPaths = validateFieldPaths(opts.fields);
    finalValue = projectFields(redacted, parsedPaths);
  }

  const compact = opts.compact === true;
  const text =
    typeof finalValue === "string"
      ? finalValue
      : compact
        ? JSON.stringify(finalValue)
        : JSON.stringify(finalValue, null, 2);
  const wireBytes = encoder.encode(text).byteLength;

  if (compact) {
    return { text, rawBytes, wireBytes };
  }
  return {
    text,
    ...(typeof finalValue === "string" ? {} : { structuredContent: finalValue }),
    rawBytes,
    wireBytes,
  };
}
