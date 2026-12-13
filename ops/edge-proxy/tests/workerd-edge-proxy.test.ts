import * as esbuild from "esbuild";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";

const entryPoint = fileURLToPath(new URL("../src/index.ts", import.meta.url));

describe("bundled edge proxy in workerd", () => {
  let mf: Miniflare;

  beforeAll(async () => {
    const built = await esbuild.build({
      entryPoints: [entryPoint],
      bundle: true,
      format: "esm",
      platform: "neutral",
      write: false,
      logLevel: "silent",
    });
    const script = built.outputFiles[0]?.text;
    if (!script) throw new Error("edge proxy bundle was empty");
    mf = new Miniflare({
      workers: [
        {
          config: {
            name: "ai-kit-edge-proxy",
            compatibilityDate: "2025-02-24",
            manifest: {
              mainModule: "index.js",
              modules: {
                "index.js": { type: "esm", contents: script },
              },
            },
          },
        },
      ],
    });
    await mf.ready;
  });

  afterAll(async () => {
    await mf.dispose();
  });

  it("returns 404 for an unknown host", async () => {
    const response = await mf.dispatchFetch("https://unknown.ai-kit.net/secret");
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Not Found");
  });

  it("proxies the public hosts without an uncaught exception", async () => {
    const apex = await mf.dispatchFetch("https://ai-kit.net/");
    const apexText = await apex.text();
    expect(apex.status).toBe(200);
    expect(apex.headers.get("cache-control")).toBe("no-store");
    expect(apexText).not.toContain("Bad Gateway");
    expect(apexText).not.toContain("error code: 1101");
    expect(apexText.toLowerCase()).toContain("<!doctype html");

    // The aikit Worker is created by the app deploy. Until that origin exists,
    // workers.dev may answer with an error. The proxy must still finish the request.
    const jobs = await mf.dispatchFetch("https://jobs.ai-kit.net/");
    const jobsText = await jobs.text();
    expect(jobs.headers.get("cache-control")).toBe("no-store");
    expect(jobsText).not.toContain("error code: 1101");
    if (jobs.status === 200) {
      expect(jobsText.toLowerCase()).toContain("<!doctype html");
    } else {
      expect(jobs.status).toBeGreaterThanOrEqual(400);
      expect(jobs.status).toBeLessThan(600);
    }
    const data = await mf.dispatchFetch("https://data.ai-kit.net/");
    const dataBody = await data.text();
    expect(data.status).toBe(200);
    expect(data.headers.get("cache-control")).toBe("no-store");
    expect(dataBody).toContain("AI Kit Data");
    expect(dataBody).not.toContain("Bad Gateway");
  }, 20000);
});
