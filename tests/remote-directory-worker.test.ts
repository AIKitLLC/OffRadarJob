import { describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";
import { InMemoryD1Database } from "../src/db/in-memory-db.js";
import { REMOTE_DIRECTORY_CRON } from "../src/seeds/remote-directory-runner.js";

describe("remote directory Worker rollout #108", () => {
  it("disabled cron short-circuits and does not run the normal scheduled sweep", async () => {
    const send = vi.fn(async (_message: unknown) => {});
    const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn(), props: {} };
    await worker.scheduled({ cron: REMOTE_DIRECTORY_CRON },
      { DB: new InMemoryD1Database(), DISCOVERY_QUEUE: { send } }, ctx as unknown as ExecutionContext);
    expect(ctx.waitUntil).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("acks already queued directory messages without contacting an employer when disabled", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const send = vi.fn(async (_message: unknown) => {});
    try {
      const messages = [
        { type: "DISCOVER_SEED", source: "remote_directory", sourceUrl: "https://example.org" },
        { type: "PROFILE_COMPANY", discoverySource: "remote_directory" },
        { type: "HUNT_CAREERS", directoryHost: "example.org" },
        { type: "EXTRACT_JOBS", directoryHost: "example.org" },
      ].map((body, index) => ({ id: String(index), body, ack: vi.fn(), retry: vi.fn() }));
      await worker.queue({ queue: "discovery-queue", messages }, {
        DB: new InMemoryD1Database(), DISCOVERY_QUEUE: { send }, PROFILE_QUEUE: { send },
        HUNT_QUEUE: { send }, EXTRACT_QUEUE: { send },
      });
      expect(messages.every(m => m.ack.mock.calls.length === 1 && !m.retry.mock.calls.length)).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });
});
