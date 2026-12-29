import { describe, expect, it } from "vitest";
import { gatherFromSource } from "../src/public-data/github-gather.js";
import type { SourceRegistryEntry } from "../src/public-data/schemas.js";

const SAMPLE_BOARD: SourceRegistryEntry = {
  id: "sample-issues-board",
  name: "Sample Issues Board",
  repo: "example-org/sample-jobs-board",
  adapter: "github_issues_board",
  kind: "jobs",
  enabled: true,
  license: "MIT",
  licenseUrl: "https://github.com/example-org/sample-jobs-board/blob/main/LICENSE",
  licenseVerifiedAt: "2026-12-29",
  defaultBranch: "main",
  pinnedSha: "1111111111111111111111111111111111111111",
  maxRecords: 10,
  maxAgeDays: 60,
  attribution: "Example Org (MIT)",
  homepageUrl: "https://github.com/example-org/sample-jobs-board",
};

const VALID_ISSUE = {
  number: 42,
  title: "[Remote] Senior Backend Engineer @ Acme Labs",
  body: "Apply directly at https://jobs.lever.co/acmelabs/backend-42",
  state: "open",
  html_url: "https://github.com/example-org/sample-jobs-board/issues/42",
  created_at: "2026-12-28T00:00:00Z",
  updated_at: "2026-12-28T00:00:00Z",
};

function getAuthHeader(init?: RequestInit): string | undefined {
  const h = init?.headers;
  if (!h) return undefined;
  if (h instanceof Headers) return h.get("Authorization") ?? undefined;
  if (Array.isArray(h)) {
    const pair = h.find(([k]) => k.toLowerCase() === "authorization");
    return pair?.[1];
  }
  const rec = h as Record<string, string>;
  return rec["Authorization"] ?? rec["authorization"];
}

describe("github_issues_board unauthenticated fallback & empty warning", () => {
  it("retries unauthenticated when a repo-scoped token receives HTTP 200 []", async () => {
    const authSeen: Array<string | undefined> = [];
    const fetchMock = async (_url: string | URL, init?: RequestInit) => {
      const auth = getAuthHeader(init);
      authSeen.push(auth);
      if (auth) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify([VALID_ISSUE]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const res = await gatherFromSource(SAMPLE_BOARD, {
      githubToken: "sample-local-placeholder",
      fetchFn: fetchMock,
      now: "2026-12-29T17:00:00.000Z",
    });

    expect(authSeen.length).toBe(2);
    expect(authSeen[0]).toBe("Bearer sample-local-placeholder");
    expect(authSeen[1]).toBeUndefined();
    expect(res.jobs.length).toBe(1);
    expect(res.warnings).toEqual(["auth_empty_fallback"]);
  });

  it("retries unauthenticated when a repo-scoped token receives HTTP 403", async () => {
    const authSeen: Array<string | undefined> = [];
    const fetchMock = async (_url: string | URL, init?: RequestInit) => {
      const auth = getAuthHeader(init);
      authSeen.push(auth);
      if (auth) {
        return new Response("Forbidden", { status: 403 });
      }
      return new Response(JSON.stringify([VALID_ISSUE]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const res = await gatherFromSource(SAMPLE_BOARD, {
      githubToken: "sample-local-placeholder",
      fetchFn: fetchMock,
      now: "2026-12-29T17:00:00.000Z",
    });

    expect(authSeen.length).toBe(2);
    expect(authSeen[1]).toBeUndefined();
    expect(res.jobs.length).toBe(1);
    expect(res.warnings.some((w) => w.startsWith("auth_fallback:"))).toBe(true);
  });

  it("emits empty_issues_payload warning when unauthenticated response is also []", async () => {
    const fetchMock = async () =>
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const res = await gatherFromSource(SAMPLE_BOARD, {
      fetchFn: fetchMock,
      now: "2026-12-29T17:00:00.000Z",
    });

    expect(res.jobs.length).toBe(0);
    expect(res.warnings).toEqual(["empty_issues_payload"]);
  });
});
