import { describe, expect, it, vi } from "vitest";
import { memoryAudit } from "./audit";
import { feedAudit, feedFromEnv } from "./report";

const feed = { url: "https://example.invalid/functions/v1/polym-ingest", token: "t".repeat(32) };

describe("feed reporter", () => {
  it("is off unless both settings are present, and https only", () => {
    expect(feedFromEnv({})).toBeNull();
    expect(feedFromEnv({ POLYM_FEED_URL: feed.url })).toBeNull();
    expect(feedFromEnv({ POLYM_FEED_URL: feed.url, POLYM_FEED_TOKEN: feed.token })).toEqual(feed);
    expect(() => feedFromEnv({ POLYM_FEED_URL: "http://x", POLYM_FEED_TOKEN: "y" })).toThrow(
      /https/,
    );
  });
  it("keeps the local log, sends order events at once with the token, batches checks", async () => {
    const base = memoryAudit();
    const post = vi.fn(async () => ({ ok: true, status: 200 }));
    const a = feedAudit(base, feed, "live", () => Date.UTC(2026, 11, 13, 1, 20), post);
    a("check", { strategy: "BTC Up or Down 15m", decision: "wait" });
    expect(post).not.toHaveBeenCalled();
    a("sent", { seq: 1, id: "o1" });
    await a.flush();
    expect(post).toHaveBeenCalledTimes(1);
    const [url, init] = post.mock.calls[0]! as unknown as [
      string,
      { headers: Record<string, string>; body: string },
    ];
    expect(url).toBe(feed.url);
    expect(init.headers["x-polym-token"]).toBe(feed.token);
    const body = JSON.parse(init.body);
    expect(body.events.map((e: { event: string }) => e.event)).toEqual(["check", "sent"]);
    expect(body.events[0]).toMatchObject({ mode: "live", at: "2026-12-13T01:20:00.000Z" });
    expect(base.events).toHaveLength(2);
  });
  it("never throws into the bot when the feed is down", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = feedAudit(memoryAudit(), feed, "dry", Date.now, async () => {
      throw new Error("offline");
    });
    expect(() => a("run-start", {})).not.toThrow();
    await a.flush();
    a("run-end", {});
    await a.flush();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
