import { Engine, initSync } from "../vendor/rul-sqlite-wasm/rul_sqlite_wasm.js";
import wasmModule from "../vendor/rul-sqlite-wasm/rul_sqlite_wasm_bg.wasm";

export const RUL_SQLITE_WASM_VERSION = "0.3.0";
export const RUL_SQLITE_WASM_COMMIT = "e9f8ac9";
export const RUL_SQLITE_ENGINE_HEADER = `rul-sqlite-wasm/${RUL_SQLITE_WASM_VERSION}`;

let initialized = false;
let initError: string | null = null;

/**
 * Idempotently initializes the vendored rul-sqlite v0.3.0 WASM module once per isolate.
 * Never throws uncaught exceptions at module load time.
 */
export function ensureRulSqliteReady(): boolean {
  if (initialized) return true;
  if (initError !== null) return false;
  try {
    initSync({ module: wasmModule });
    initialized = true;
    return true;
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
