import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPublicDataset } from "../src/public-data/builder.js";
import {
  gatherAllSources,
  parseMarkdownTableOrList,
  type FetchLike,
} from "../src/public-data/github-gather.js";
import { SourceRegistryFileSchema } from "../src/public-data/schemas.js";

const NOW = "2027-01-01T00:00:00.000Z";
const source = SourceRegistryFileSchema.parse(
  JSON.parse(readFileSync(join(process.cwd(), "data", "registry", "sources.json"), "utf8"))
).sources.find((s) => s.id === "hiring-without-whiteboards")!;
const RAW_URL = `https://raw.githubusercontent.com/${source.repo}/main/README.md`;

const README = [
  "### Discussion and other reads",
  "- [How to hire without the BS](https://jes.al/2023/03/how-to-hire)",
  "## A - C",
  "- [Albert](https://jobs.lever.co/meetalbert/) | Los Angeles, CA | Take home project",
  "- [BDG](https://jobs.lever.co/BDG?team=Engineering) | New York, NY | Pair programming",
  "- [Able](https://able.co/careers) | Lima, PE / Remote | Coding interview",
  "## Also see:",
  "- [They Whiteboarded Me!](https://they.whiteboarded.me)",
].join("\n");

function stubFetch(spdxId: string, urls: string[]): FetchLike {
  return async (input) => {
    const url = String(input);
    urls.push(url);
    return url.startsWith("https://api.github.com/")
      ? new Response(JSON.stringify({ license: { spdx_id: spdxId } }))
      : new Response(README);
  };
}

describe("hiring-without-whiteboards source", () => {
  it("skips article and sister-list sections", () => {
    const { companies } = parseMarkdownTableOrList(README, source, RAW_URL, NOW);
    expect(companies.map((c) => c.name)).toEqual(["Albert", "BDG", "Able"]);
  });

  it("keeps employers on one shared ATS host as separate companies with unique ids", () => {
    const { companies } = parseMarkdownTableOrList(README, source, RAW_URL, NOW);
    const built = buildPublicDataset({
      companies: [...companies, ...companies],
      jobs: [],
      generatedAt: NOW,
    });
    expect(built.companies.map((c) => c.name).sort()).toEqual(["Able", "Albert", "BDG"]);
    expect(new Set(built.companies.map((c) => c.id)).size).toBe(3);
  });

  it("reads past the old 400-record cut-off", () => {
    const list = Array.from({ length: 750 }, (_, i) => `- [Co ${i}](https://co${i}.com) | Remote`);
    const { companies } = parseMarkdownTableOrList(list.join("\n"), source, RAW_URL, NOW);
    expect(companies).toHaveLength(750);
  });

  it("re-verifies the license, then reads the default branch", async () => {
    const urls: string[] = [];
    const snapshot = await gatherAllSources([source], { fetchFn: stubFetch("MIT", urls), now: NOW });
    expect(urls).toEqual([`https://api.github.com/repos/${source.repo}/license`, RAW_URL]);
    expect(snapshot.companies).toHaveLength(3);
  });

  it("publishes nothing new when the upstream license changes", async () => {
    const urls: string[] = [];
    const snapshot = await gatherAllSources([source], {
      fetchFn: stubFetch("GPL-3.0", urls),
      now: NOW,
    });
    expect(urls).not.toContain(RAW_URL);
    expect(snapshot.companies).toHaveLength(0);
    expect(snapshot.sources[0]?.warnings[0]).toContain("License re-verification failed");
  });
});
