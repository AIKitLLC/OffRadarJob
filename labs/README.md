# OffRadarJob Deterministic 2x2 Micro-Labs (`labs/`)

Offline, zero-secret, zero-network micro-benchmark suites backing headline OffRadarJob claims ([#126](https://github.com/AIKitLLC/OffRadarJob/issues/126)).

## Suites

1. **Analytics (`rul-sqlite-wasm` vs JS linear scan):** `2x2` matrix (`{wasm, js_linear} x {cold, warm}`) plus bare no-op floor across representative filter queries (`region=midwest`, `remote_scope=us_only`, `minScore=60`) on `data/published/jobs.ndjson`. Asserts bit-exact result parity between WASM and JS reference.
2. **Dedup reduction:** Compares `naive_url_only` vs `canonical_multi_signal` (`planPostingDedup` + `measureDedup`) across golden fixtures (including distinct city-specific ATS requisitions that must not false-merge) and the published corpus.
3. **Link verifier accuracy & false-positive rate:** Compares `naive_http_200` vs `replayVerifyCandidate` across 7 deterministic mock fixtures (`200 OK`, `302 ?error=true`, `307` no `Location`, `404`, `429`, timeout, and `127.0.0.1` SSRF block).

## Run Offline

```bash
npm run labs:run
npm run labs:run -- --out-dir /tmp/offradar-labs
```

Outputs:
- `labs-report.json`: Raw metrics with `minMs`, `medianMs`, `maxMs`, and `iqrMs`.
- `labs-metrics.tsv`: Tab-separated metrics for trend comparison.
- `labs-summary.md`: Mermaid `xychart-beta` chart and Markdown summary table suitable for `ci-lens` Job Summary.
