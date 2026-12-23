import { readFileSync } from "node:fs";
import { Engine, initSync } from "../vendor/rul-sqlite-wasm/rul_sqlite_wasm.js";

export const RUL_SQLITE_WASM_VERSION = "0.3.0";
export const RUL_SQLITE_WASM_COMMIT = "e9f8ac9";
export const RUL_SQLITE_ENGINE_HEADER = `rul-sqlite-wasm/${RUL_SQLITE_WASM_VERSION}`;

let registeredWasm: WebAssembly.Module | Uint8Array | ArrayBuffer | null = null;
let initialized = false;
let initError: string | null = null;

/**
 * Registers a pre-bundled WebAssembly module or raw bytes (used by Cloudflare Workers
 * via static .wasm import in src/index.ts).
 */
export function registerRulSqliteWasm(
  moduleOrBytes: WebAssembly.Module | Uint8Array | ArrayBuffer
): void {
  registeredWasm = moduleOrBytes;
  if (!initialized) {
    initError = null;
  }
}

/**
 * Idempotently initializes the vendored rul-sqlite v0.3.0 WASM module once per runtime.
 * Uses the registered module on Cloudflare Workers and falls back to local node:fs
 * bytes under Node.js (CLI / offline stdio MCP / tests) with zero network access.
 */
export function ensureRulSqliteReady(): boolean {
  if (initialized) return true;
  if (initError !== null) return false;
  try {
    if (registeredWasm !== null) {
      initSync({ module: registeredWasm });
      initialized = true;
      return true;
    }
    if (typeof process !== "undefined" && Boolean(process.versions?.node)) {
      const wasmPath = new URL("../vendor/rul-sqlite-wasm/rul_sqlite_wasm_bg.wasm", import.meta.url);
      const bytes = readFileSync(wasmPath);
      initSync({ module: bytes });
      initialized = true;
      return true;
    }
    initError = "rul-sqlite WASM module not registered";
    return false;
  } catch (err) {
    initError = err instanceof Error ? err.message : String(err);
    return false;
  }
}

export function getRulSqliteInitError(): string | null {
  return initError;
}

/**
 * Returns a fresh rul-sqlite Engine instance backed by the initialized WASM module.
 */
export function createRulSqliteEngine(): Engine {
  if (!ensureRulSqliteReady()) {
    throw new Error(`rul-sqlite WASM failed to initialize: ${initError ?? "unknown error"}`);
  }
  return new Engine();
}

export type { Engine };
