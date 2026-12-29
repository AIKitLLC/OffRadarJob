# OffRadarJob Dataset & WASM Reproducibility Specification (`v1`)

Implements reproducible-central / Apache Trusted Releases style offline integrity verification for OffRadarJob (`AIKitLLC/OffRadarJob`), tracked under [#125](https://github.com/AIKitLLC/OffRadarJob/issues/125).

## Goals

- Verify byte-for-byte determinism for published open-data artifacts (`companies.ndjson`, `jobs.ndjson`, `manifest.json`) when inputs and `generatedAt` are pinned.
- Verify pinned SHA-256 digests and byte lengths for `data/registry/project-icons.json` and the vendored `rul-sqlite-wasm` `v0.3.0` runtime (commit `e9f8ac9`).
- Verify every entry in `data/registry/sources.json` uses a strictly permissive SPDX license (`CC0-1.0`, `MIT`, `Apache-2.0`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`, `Unlicense`, `CC-BY-4.0`).
- Emit a deterministic, schema-validated CycloneDX `1.5` SBOM covering runtime dependencies, vendored WASM assets, published dataset artifacts, and upstream dataset sources.
- Emit honest L5 attestation statuses (`PASS`, `FAIL`, `UNATTESTED`, `RATE_LIMITED`, `UNKNOWN`) — never fabricating `PASS` on HTTP `403`, `404`, `429`, missing git tags, or network errors.

## Pinned Artifacts & Checksums

### Vendored `rul-sqlite-wasm` `v0.3.0` (`AIKitLLC/rul-sqlite` @ `e9f8ac9`)

Mirrors `src/vendor/rul-sqlite-wasm/PROVENANCE.md` (`--target web`, `RUSTFLAGS="-C target-feature=+simd128"`, MIT / Apache-2.0):

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `src/vendor/rul-sqlite-wasm/rul_sqlite_wasm.js` | 21,077 | `9dfdafe341fc21b3caeae062b9e673c9476362dc5c78e4ddb29c396bfe02cef1` |
| `src/vendor/rul-sqlite-wasm/rul_sqlite_wasm.d.ts` | 6,142 | `7ac0492c0e9687eedd2aa66db30598018ae410995980c0f1d16ab2ec88ffa307` |
| `src/vendor/rul-sqlite-wasm/rul_sqlite_wasm_bg.wasm` | 369,672 | `a01eefe641cce7e245e71ec18a18c5d5ae67666dc2a1ede209a2de088b95dee3` |
| `src/vendor/rul-sqlite-wasm/rul_sqlite_wasm_bg.wasm.d.ts` | 2,084 | `46d2b595b67a5af4adb59364a4460e3bd42585650be1d0f80d129c7248cafb09` |

### Static Registry Checksum (`data/registry/project-icons.json`)

- **Schema version:** `1`
- **Canonical icon count:** `96` (`projects: 20`, `ats: 11`, `tech: 23`, `ui: 42`)
- **Bytes:** `51,379`
- **SHA-256:** `928ea77c2761ae27454d2e3304abe61cf7f3fe887b0eac9ab965598828847c69`

### Dynamic Published Dataset Artifacts (`data/published/`)

Published datasets refresh via `data/public-sync` PRs; authoritative digests, byte sizes, and record counts live inside `data/published/manifest.json` (`files.companies`, `files.jobs`) and are verified offline against disk contents on every run.

## Deterministic Build Inputs & Sorting Rules

1. **Inputs:** `data/published/companies.ndjson`, `data/published/jobs.ndjson`, `data/contributions/{companies,jobs}/*.json`, and `data/registry/sources.json`.
2. **Timestamp pinning:** Call `buildPublicDataset({ ..., generatedAt })` with a fixed ISO-8601 UTC timestamp (default verifier pins to `manifest.generatedAt`).
3. **Sorting:** Companies, jobs, skills, `bySource`, `byLicense`, `byRemoteScope`, `byEmploymentType`, and CycloneDX SBOM `components` are sorted deterministically before serialization.
4. **Reproducible double-build:** Running `buildPublicDataset` twice with identical inputs and pinned `generatedAt` must produce byte-for-byte identical SHA-256 digests for `companies.ndjson`, `jobs.ndjson`, and `manifest.json`.

## Offline Verification (Zero Secrets, No `contents: write`)

```bash
npm run trust:repro
```

To emit a validated CycloneDX `1.5` SBOM artifact to a temporary path without mutating tracked repository files:

```bash
npm run trust:repro -- --write-sbom /tmp/offradar-sbom.cdx.json
```

To additionally probe zero-auth Tier 1 GitHub API reachability and release tags live:

```bash
npm run trust:repro -- --live
```

## L5 Attestation Status Semantics

| Signal | Condition | Status |
| --- | --- | --- |
| `sourceRepoReachable` | HTTP `200` (active or archived repo JSON; `archived` noted explicitly) | `PASS` |
| `sourceRepoReachable` | HTTP `404` | `FAIL` |
| `sourceRepoReachable` | HTTP `403` or `429` | `RATE_LIMITED` |
| `sourceRepoReachable` | Invalid slug or skipped | `UNATTESTED` |
| `sourceRepoReachable` | Network error, timeout, or non-200/403/404/429 | `UNKNOWN` |
| `releaseTagPresent` | Tag exists and matches expected SHA (when provided) | `PASS` |
| `releaseTagPresent` | Tag exists but SHA mismatches expected SHA | `FAIL` |
| `releaseTagPresent` | No git tags locally or HTTP `404` for tag ref | `UNATTESTED` |
| `releaseTagPresent` | HTTP `403` or `429` | `RATE_LIMITED` |
| `releaseTagPresent` | Network error, timeout, or non-200/403/404/429 | `UNKNOWN` |

## Guardrails

- Zero fabrication: never emit `PASS` for `403`, `404`, `429`, missing tags, or offline/error paths.
- Verification jobs never require `contents: write` or secret tokens.
- Generated SBOMs exclude secrets, credentials, tokens, and personal contact info.
