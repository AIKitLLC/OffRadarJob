import { describe, expect, it } from "vitest";
import {
  replayVerifyCandidate,
  runReplayVerifyBatch,
  type ReplayCandidate,
} from "../src/quality/replay-verify.js";
import type { FetchLike } from "../src/services/guarded-apply-fetch.js";

function htmlRes(html: string, status = 200, url?: string, headers?: Record<string, string>): Response {
  const res = new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...(headers ?? {}) },
  });
  if (url) {
    Object.defineProperty(res, "url", { value: url });
  }
  return res;
}

describe("Issue #129: live ATS replay-verify promotion gate", () => {
  it("promotes a genuine HTTPS 200 job posting with matching title", async () => {
    const candidate: ReplayCandidate = {
      id: "job_ok_1",
      title: "Senior Backend Engineer",
      companyName: "Acme Labs",
      applyTarget: "https://boards.greenhouse.io/acmelabs/jobs/12345",
    };
    const fetchMock: FetchLike = async (url) =>
      htmlRes(
        "<html><head><title>Senior Backend Engineer at Acme Labs</title></head><body><h1>Senior Backend Engineer</h1><p>Apply below.</p></body></html>",
        200,
        url
      );

    const res = await replayVerifyCandidate(candidate, { fetchImpl: fetchMock });
    expect(res.status).toBe("PASS");
    expect(res.decision).toBe("promote");
    expect(res.httpStatus).toBe(200);
    expect(res.subrequests).toBe(1);
  });

  it("rejects angel.co 404, tractian 307 without Location, and flexport 302 ?error=true", async () => {
    const angel = await replayVerifyCandidate(
      {
        id: "job_angel_404",
        title: "Fullstack Engineer",
        applyTarget: "https://angel.co/company/example/jobs/999",
      },
      {
        fetchImpl: async () => htmlRes("<html><title>Not Found</title></html>", 404),
      }
    );
    expect(angel.status).toBe("FAIL");
    expect(angel.decision).toBe("reject");
    expect(angel.reason).toBe("http_404");

    const tractian = await replayVerifyCandidate(
      {
        id: "job_tractian_307",
        title: "Software Engineer",
        applyTarget: "https://careers.tractian.com/jobs/123",
      },
      {
        fetchImpl: async () => new Response(null, { status: 307 }),
      }
    );
    expect(tractian.status).toBe("FAIL");
    expect(tractian.decision).toBe("reject");
    expect(tractian.reason).toBe("redirect_without_location_307");

    const flexport = await replayVerifyCandidate(
      {
        id: "job_flexport_err",
        title: "Platform Engineer",
        applyTarget: "https://job-boards.greenhouse.io/flexport/jobs/8245878",
      },
      {
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://job-boards.greenhouse.io/flexport?error=true" },
          }),
      }
    );
    expect(flexport.status).toBe("FAIL");
    expect(flexport.decision).toBe("reject");
    expect(flexport.reason).toBe("error_param");
  });

  it("rejects HTTP 200 HTML 404 tombstones and closed-posting banners", async () => {
    const tombstone = await replayVerifyCandidate(
      {
        id: "job_tombstone",
        title: "Data Engineer",
        applyTarget: "https://jobs.lever.co/example/abc-123",
      },
      {
        fetchImpl: async (url) =>
          htmlRes(
            "<html><head><title>404 - Page Not Found</title></head><body><h1>404</h1></body></html>",
            200,
            url
          ),
      }
    );
    expect(tombstone.status).toBe("FAIL");
    expect(tombstone.decision).toBe("reject");
    expect(tombstone.reason).toBe("title_404_tombstone");

    const closed = await replayVerifyCandidate(
      {
        id: "job_closed_body",
        title: "Data Engineer",
        applyTarget: "https://jobs.lever.co/example/def-456",
      },
      {
        fetchImpl: async (url) =>
          htmlRes(
            "<html><head><title>Data Engineer</title></head><body><p>Sorry, we are no longer accepting applications for this role.</p></body></html>",
            200,
            url
          ),
      }
    );
    expect(closed.status).toBe("FAIL");
    expect(closed.decision).toBe("reject");
    expect(closed.reason).toContain("no longer accepting applications");
  });

  it("holds Astranis title drift and Noso single-page landing drift instead of promoting", async () => {
    const astranis = await replayVerifyCandidate(
      {
        id: "job_astranis_drift",
        title: "Flight Software Engineer",
        companyName: "Astranis",
        applyTarget: "https://www.astranis.com/careers/flight-software",
      },
      {
        fetchImpl: async (url) =>
          htmlRes(
            "<html><head><title>High orbit infrastructure</title></head><body><h1>High orbit infrastructure</h1></body></html>",
            200,
            url
          ),
      }
    );
    expect(astranis.status).toBe("FAIL");
    expect(astranis.decision).toBe("hold_drift");
    expect(astranis.reason).toBe("title_drift");

    const noso = await replayVerifyCandidate(
      {
        id: "job_noso_drift",
        title: "Founding ML Engineer",
        companyName: "Noso",
        applyTarget: "https://noso.example/careers/founding-ml",
      },
      {
        fetchImpl: async () =>
          htmlRes(
            "<html><head><title>Noso - Modern Commerce</title></head><body><h1>Welcome to Noso</h1></body></html>",
            200,
            "https://noso.example/"
          ),
      }
    );
    expect(noso.status).toBe("FAIL");
    expect(noso.decision).toBe("hold_drift");
    expect(noso.reason).toBe("single_page_landing_drift");
  });

  it("emits RATE_LIMITED / UNATTESTED / UNKNOWN honestly on 403, 429, WAF challenge, and network errors", async () => {
    const res403 = await replayVerifyCandidate(
      {
        id: "job_403",
        title: "Staff Engineer",
        applyTarget: "https://jobs.ashbyhq.com/example/role-1",
      },
      { fetchImpl: async () => htmlRes("Forbidden", 403) }
    );
    expect(res403.status).toBe("RATE_LIMITED");
    expect(res403.decision).toBe("hold_unverified");

    const res429 = await replayVerifyCandidate(
      {
        id: "job_429",
        title: "Staff Engineer",
        applyTarget: "https://jobs.ashbyhq.com/example/role-2",
      },
      { fetchImpl: async () => htmlRes("Too many requests", 429) }
    );
    expect(res429.status).toBe("RATE_LIMITED");
    expect(res429.decision).toBe("hold_unverified");

    const waf = await replayVerifyCandidate(
      {
        id: "job_waf",
        title: "Staff Engineer",
        applyTarget: "https://jobs.ashbyhq.com/example/role-3",
      },
      {
        fetchImpl: async (url) =>
          htmlRes("<html><title>Just a moment...</title></html>", 200, url, {
            "cf-mitigated": "challenge",
          }),
      }
    );
    expect(waf.status).toBe("UNATTESTED");
    expect(waf.decision).toBe("hold_unverified");

    const timeout = await replayVerifyCandidate(
      {
        id: "job_timeout",
        title: "Staff Engineer",
        applyTarget: "https://jobs.ashbyhq.com/example/role-4",
      },
      {
        fetchImpl: async () => {
          throw new Error("timeout");
        },
      }
    );
    expect(timeout.status).toBe("UNKNOWN");
    expect(timeout.decision).toBe("hold_unverified");
  });

  it("blocks non-HTTPS and SSRF targets (loopback, RFC1918, link-local, redirect to loopback) before connecting", async () => {
    const called: string[] = [];
    const fetchGuard: FetchLike = async (url) => {
      called.push(url);
      if (url === "https://public.example/jobs/redirect-ssrf") {
        return new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1:8080/internal" },
        });
      }
      return htmlRes("<html><title>Unexpected</title></html>", 200, url);
    };

    const blockedUrls = [
      "http://example.com/jobs/1",
      "https://localhost/jobs/1",
      "https://127.0.0.1/jobs/1",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.5/jobs/1",
      "https://192.168.1.10/jobs/1",
      "https://[::1]/jobs/1",
    ];

    for (const url of blockedUrls) {
      const res = await replayVerifyCandidate(
        { id: url, title: "Engineer", applyTarget: url },
        { fetchImpl: fetchGuard }
      );
      expect(res.status, url).toBe("FAIL");
      expect(res.decision, url).toBe("reject");
      expect(res.subrequests, url).toBe(0);
    }
    expect(called.length).toBe(0);

    const redirected = await replayVerifyCandidate(
      {
        id: "job_redir_ssrf",
        title: "Engineer",
        applyTarget: "https://public.example/jobs/redirect-ssrf",
      },
      { fetchImpl: fetchGuard }
    );
    expect(redirected.status).toBe("FAIL");
    expect(redirected.decision).toBe("reject");
    expect(called).toEqual(["https://public.example/jobs/redirect-ssrf"]);
  });

  it("summarizes mixed batch outcomes cleanly without auto-promoting ambiguous rows", async () => {
    const summary = await runReplayVerifyBatch(
      [
        { id: "ok", title: "Rust Engineer", applyTarget: "https://jobs.lever.co/a/1" },
        { id: "dead", title: "Rust Engineer", applyTarget: "https://jobs.lever.co/a/2" },
        { id: "rl", title: "Rust Engineer", applyTarget: "https://jobs.lever.co/a/3" },
        { id: "drift", title: "Rust Engineer", applyTarget: "https://jobs.lever.co/a/4" },
      ],
      {
        fetchImpl: async (url) => {
          if (url.endsWith("/1")) return htmlRes("<title>Rust Engineer</title>", 200, url);
          if (url.endsWith("/2")) return htmlRes("gone", 404, url);
          if (url.endsWith("/3")) return htmlRes("limit", 429, url);
          return htmlRes("<title>High orbit infrastructure</title>", 200, url);
        },
      }
    );

    expect(summary.total).toBe(4);
    expect(summary.promoted).toBe(1);
    expect(summary.rejected).toBe(1);
    expect(summary.rateLimited).toBe(1);
    expect(summary.holdDrift).toBe(1);
    expect(summary.unattested).toBe(0);
    expect(summary.unknown).toBe(0);
  });
});
