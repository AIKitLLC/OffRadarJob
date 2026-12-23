// Generate the runtime projection from the vendored immutable source, never network.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const dir = new URL("../vendor/jobs-offline-api/", import.meta.url);
const bytes = readFileSync(new URL("canonical.tsv", dir));
const manifest = JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8"));
if (createHash("sha256").update(bytes).digest("hex") !== manifest.sha256 ||
    manifest.license !== "CC0-1.0" || manifest.proof?.diffs !== 0) {
  throw new Error("Unverified snapshot");
}
const { source, license, upstream_version, sha256, retrieved_at, total_rows, proof, tables } = manifest;
const projection = { source, license, upstream_version, sha256, retrieved_at, total_rows,
  proof: { diffs: proof.diffs }, tables: tables.map(({name, rows, columns}) => ({name, rows, columns})) };
const content = '// Generated from vendor/jobs-offline-api/canonical.tsv; do not edit by hand.\n' +
  'import type { RemoteDirectoryManifest } from "./remote-directory-snapshot.js";\n\n' +
  'export const directoryTsv = ' + JSON.stringify(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)) + ';\n' +
  'export const directoryManifest: RemoteDirectoryManifest = ' + JSON.stringify(projection) + ';\n';
writeFileSync(new URL("../src/seeds/remote-directory-data.ts", import.meta.url), content);
