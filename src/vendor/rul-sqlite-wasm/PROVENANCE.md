# Vendored `rul-sqlite` WASM Runtime (`v0.3.0`)

- **Source repository:** https://github.com/AIKitLLC/rul-sqlite
- **Release tag:** `v0.3.0`
- **Commit SHA:** `e9f8ac9`
- **Source path:** `docs/wasm/` (`--target web`, compiled with `RUSTFLAGS="-C target-feature=+simd128"`)
- **License:** MIT / Apache-2.0 (see upstream `LICENSE-MIT`)
- **Upstream attribution:** Copyright (c) AIKit LLC & Tuan Nguyen

## Files & SHA-256 Checksums

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `rul_sqlite_wasm.js` | 21,077 | `9dfdafe341fc21b3caeae062b9e673c9476362dc5c78e4ddb29c396bfe02cef1` |
| `rul_sqlite_wasm.d.ts` | 6,142 | `7ac0492c0e9687eedd2aa66db30598018ae410995980c0f1d16ab2ec88ffa307` |
| `rul_sqlite_wasm_bg.wasm` | 369,672 | `a01eefe641cce7e245e71ec18a18c5d5ae67666dc2a1ede209a2de088b95dee3` |
| `rul_sqlite_wasm_bg.wasm.d.ts` | 2,084 | `46d2b595b67a5af4adb59364a4460e3bd42585650be1d0f80d129c7248cafb09` |

## Runtime Rationale (`--target web` + `initSync`)

The `--target web` build (`docs/wasm/`) is instantiated synchronously with `initSync({ module: wasmModule })` instead of using `--target bundler`. Under Cloudflare Workers (`workerd`), `--target bundler` fails at runtime with `__wbindgen_start is not a function` because the generated bundler shim cannot resolve its self-imported JS module. Using `--target web` with an imported `WebAssembly.Module` works identically in Cloudflare Workers (`workerd`) and in Node/Vitest (via the Vite plugin in `vitest.config.ts`).
