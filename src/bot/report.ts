// Sends the bot's own audit events to the Polym feed (a Supabase function) so
// the iOS app can show them. Optional: on only when POLYM_FEED_URL and
// POLYM_FEED_TOKEN are set. It never blocks or stops the bot: events are
// queued, sent in batches, and dropped (with one console note) if the feed is
// down. Only fields the bot builds itself are sent; never keys or headers.

import type { Audit } from "./audit";

export type FeedConfig = { url: string; token: string };
type Post = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number }>;

/** The feed settings from the environment, or null when reporting is off. */
export function feedFromEnv(env: NodeJS.ProcessEnv = process.env): FeedConfig | null {
  const url = env["POLYM_FEED_URL"]?.trim();
  const token = env["POLYM_FEED_TOKEN"]?.trim();
  if (!url || !token) return null;
  if (!/^https:\/\//.test(url)) throw new Error("POLYM_FEED_URL must start with https://");
  return { url, token };
}

/** Events that are sent at once (an order or the run ending); the rest wait for the next flush. */
const URGENT = new Set([
  "would-send",
  "sending",
  "sent",
  "order-failed",
  "order-result",
  "run-start",
  "run-end",
  "balance",
]);
const MAX_QUEUE = 1000;

export function feedAudit(
  base: Audit,
  feed: FeedConfig,
  mode: "dry" | "live",
  now: () => number = Date.now,
  post: Post = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }),
): Audit & { flush: () => Promise<void> } {
  let queue: { at: string; mode: string; event: string; fields: Record<string, unknown> }[] = [];
  let sending: Promise<void> | null = null;
  let warned = false;

  const flush = async (): Promise<void> => {
    if (sending) await sending;
    if (queue.length === 0) return;
    const batch = queue;
    queue = [];
    sending = (async () => {
      try {
        const r = await post(feed.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-polym-token": feed.token },
          body: JSON.stringify({ events: batch }),
        });
        if (!r.ok) throw new Error(`feed answered ${r.status}`);
        warned = false;
      } catch (e) {
        if (!warned)
          console.warn(
            `feed: could not send ${batch.length} events (${e instanceof Error ? e.message : "error"}); the bot carries on`,
          );
        warned = true;
      }
    })();
    await sending;
    sending = null;
  };

  const audit = ((event: string, fields: Record<string, unknown> = {}) => {
    base(event, fields);
    queue.push({ at: new Date(now()).toISOString(), mode, event, fields });
    if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
    if (URGENT.has(event) || queue.length >= 50) void flush();
  }) as Audit & { flush: () => Promise<void> };
  audit.flush = flush;
  return audit;
}
