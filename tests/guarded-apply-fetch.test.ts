import { describe, it, expect } from "vitest";
import {
  fetchValidatedApplyUrl,
  MAX_APPLY_REDIRECTS,
  type FetchLike,
} from "../src/services/guarded-apply-fetch.js";

function redirectResponse(status: number, location: string): Response {
  return new Response(null, {
    status,
    headers: { location },
  });
}

describe("fetchValidatedApplyUrl", () => {
  it("follows exactly MAX_APPLY_REDIRECTS hops and returns the final response", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetchFn: FetchLike = async (url, init) => {
      calls.push({ url, method: init?.method ?? "GET" });
      const idx = calls.length - 1;
      if (idx < MAX_APPLY_REDIRECTS) {
        return redirectResponse(302, `https://example.com/hop-${idx + 1}`);
      }
      return new Response("ok", { status: 200 });
    };

    const result = await fetchValidatedApplyUrl(
      "https://example.com/hop-0",
      fetchFn,
      "GET",
      { timeoutMs: 1000 }
    );

    expect(result.outcome).toBe("response");
    if (result.outcome === "response") {
      expect(result.response.status).toBe(200);
      expect(result.finalUrl).toBe(`https://example.com/hop-${MAX_APPLY_REDIRECTS}`);
      expect(result.subrequests).toBe(MAX_APPLY_REDIRECTS + 1);
    }
    expect(calls).toHaveLength(MAX_APPLY_REDIRECTS + 1);
  });

  it("returns outcome 'network' when redirects exceed MAX_APPLY_REDIRECTS without fetching the excess hop", async () => {
    const calls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      calls.push(url);
      return redirectResponse(302, `https://example.com/hop-${calls.length}`);
    };

    const result = await fetchValidatedApplyUrl(
      "https://example.com/hop-0",
      fetchFn,
      "GET",
      { timeoutMs: 1000 }
    );

    expect(result).toEqual({
      outcome: "network",
      finalUrl: `https://example.com/hop-${MAX_APPLY_REDIRECTS + 1}`,
      subrequests: MAX_APPLY_REDIRECTS + 1,
    });
    expect(calls).toHaveLength(MAX_APPLY_REDIRECTS + 1);
  });

  it("detects a redirect loop (A -> B -> A) and stops without further requests", async () => {
    const calls: string[] = [];
    const routes: Record<string, string> = {
      "https://example.com/a": "https://example.com/b",
      "https://example.com/b": "https://example.com/a",
    };
    const fetchFn: FetchLike = async (url) => {
      calls.push(url);
      return redirectResponse(302, routes[url] ?? "");
    };

    const result = await fetchValidatedApplyUrl(
      "https://example.com/a",
      fetchFn,
      "GET",
      { timeoutMs: 1000 }
    );

    expect(result).toEqual({
      outcome: "network",
      finalUrl: "https://example.com/a",
      subrequests: 2,
    });
    expect(calls).toEqual([
      "https://example.com/a",
      "https://example.com/b",
    ]);
  });

  it("switches HEAD to GET on 303 redirects", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetchFn: FetchLike = async (url, init) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      if (url === "https://example.com/start") {
        return redirectResponse(303, "https://example.com/final");
      }
      return new Response("ok", { status: 200 });
    };

    const result = await fetchValidatedApplyUrl(
      "https://example.com/start",
      fetchFn,
      "HEAD",
      { timeoutMs: 1000 }
    );

    expect(result.outcome).toBe("response");
    expect(result.finalUrl).toBe("https://example.com/final");
    expect(calls).toEqual([
      { url: "https://example.com/start", method: "HEAD" },
      { url: "https://example.com/final", method: "GET" },
    ]);
  });

  it.each([301, 302, 307, 308])(
    "preserves HEAD method across %i redirects",
    async (status) => {
      const calls: Array<{ url: string; method: string }> = [];
      const fetchFn: FetchLike = async (url, init) => {
        const method = init?.method ?? "GET";
        calls.push({ url, method });
        if (url === "https://example.com/start") {
          return redirectResponse(status, "https://example.com/next");
        }
        return new Response(null, { status: 200 });
      };

      const result = await fetchValidatedApplyUrl(
        "https://example.com/start",
        fetchFn,
        "HEAD",
        { timeoutMs: 1000 }
      );

      expect(result.outcome).toBe("response");
      expect(calls).toEqual([
        { url: "https://example.com/start", method: "HEAD" },
        { url: "https://example.com/next", method: "HEAD" },
      ]);
    }
  );

  it("returns outcome 'budget' and makes no request when allowSubrequest returns false", async () => {
    const calls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      calls.push(url);
      return new Response("ok", { status: 200 });
    };

    const result = await fetchValidatedApplyUrl(
      "https://example.com/job",
      fetchFn,
      "GET",
      { timeoutMs: 1000, allowSubrequest: () => false }
    );

    expect(result).toEqual({
      outcome: "budget",
      finalUrl: "https://example.com/job",
      subrequests: 0,
    });
    expect(calls).toHaveLength(0);
  });

  it("returns outcome 'budget' mid-chain when subrequest budget is exhausted before a redirect hop", async () => {
    const calls: string[] = [];
    let remaining = 1;
    const fetchFn: FetchLike = async (url) => {
      calls.push(url);
      return redirectResponse(302, "https://example.com/second");
    };

    const result = await fetchValidatedApplyUrl(
      "https://example.com/first",
      fetchFn,
      "GET",
      {
        timeoutMs: 1000,
        allowSubrequest: () => {
          if (remaining <= 0) return false;
          remaining--;
          return true;
        },
      }
    );

    expect(result).toEqual({
      outcome: "budget",
      finalUrl: "https://example.com/second",
      subrequests: 1,
    });
    expect(calls).toEqual(["https://example.com/first"]);
  });

  it("returns outcome 'rejected' with reason 'malformed' for an unparseable Location header", async () => {
    const calls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      calls.push(url);
      return redirectResponse(302, "http://[::1");
    };

    const result = await fetchValidatedApplyUrl(
      "https://example.com/start",
      fetchFn,
      "GET",
      { timeoutMs: 1000 }
    );

    expect(result).toEqual({
      outcome: "rejected",
      reason: "malformed",
      finalUrl: "https://example.com/start",
      subrequests: 1,
    });
    expect(calls).toEqual(["https://example.com/start"]);
  });

  it("returns outcome 'network' when fetch throws", async () => {
    const fetchFn: FetchLike = async () => {
      throw new Error("socket hang up");
    };

    const result = await fetchValidatedApplyUrl(
      "https://example.com/job",
      fetchFn,
      "GET",
      { timeoutMs: 1000 }
    );

    expect(result).toEqual({
      outcome: "network",
      finalUrl: "https://example.com/job",
      subrequests: 1,
    });
  });

  it("returns outcome 'network' when fetch aborts on timeout", async () => {
    const fetchFn: FetchLike = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });

    const result = await fetchValidatedApplyUrl(
      "https://example.com/slow",
      fetchFn,
      "GET",
      { timeoutMs: 20 }
    );

    expect(result).toEqual({
      outcome: "network",
      finalUrl: "https://example.com/slow",
      subrequests: 1,
    });
  });

  it("never requests a rejected initial URL or a rejected redirect hop", async () => {
    const calls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      calls.push(url);
      return redirectResponse(302, "http://127.0.0.1/internal");
    };

    const initialRejected = await fetchValidatedApplyUrl(
      "http://127.0.0.1/internal",
      fetchFn,
      "GET",
      { timeoutMs: 1000 }
    );
    expect(initialRejected.outcome).toBe("rejected");
    expect(initialRejected.subrequests).toBe(0);
    expect(calls).toHaveLength(0);

    const hopRejected = await fetchValidatedApplyUrl(
      "https://example.com/apply",
      fetchFn,
      "GET",
      { timeoutMs: 1000 }
    );
    expect(hopRejected.outcome).toBe("rejected");
    expect(hopRejected.finalUrl).toBe("http://127.0.0.1/internal");
    expect(hopRejected.subrequests).toBe(1);
    expect(calls).toEqual(["https://example.com/apply"]);
  });
});
