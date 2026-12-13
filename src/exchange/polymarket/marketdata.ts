// Public market data from gateway.polymarket.us. The client is built WITHOUT
// keys, so nothing here can reach an account or an order endpoint.
//
// Calls are spaced out (by default at most 4 a second; the documented public
// limit is 20 a second per IP, and Cloudflare blocks bursts below that).

import { PolymarketUS } from "polymarket-us";
import type { EventSummary, MarketData, MarketInfo, Quote } from "../types";
import { ExchangeError } from "../types";
import { errorFrom, eventFrom, marketFrom, openEventsFrom, quoteFrom } from "./mapping";

export type Pacing = {
  /** Least milliseconds between two calls. */
  gapMs: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

const realPacing: Pacing = {
  gapMs: 250,
  now: Date.now,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export class PolymarketMarketData implements MarketData {
  private readonly client: PolymarketUS;
  private readonly pacing: Pacing;
  private nextAt = 0;

  constructor(
    client: PolymarketUS = new PolymarketUS({ timeout: 10_000 }),
    pacing: Pacing = realPacing,
  ) {
    if (client.keyId || client.secretKey)
      throw new Error("PolymarketMarketData must use a client built without keys");
    this.client = client;
    this.pacing = pacing;
  }

  private async call<T>(f: () => Promise<T>): Promise<T> {
    const now = this.pacing.now();
    const wait = this.nextAt - now;
    this.nextAt = Math.max(now, this.nextAt) + this.pacing.gapMs;
    if (wait > 0) await this.pacing.sleep(wait);
    try {
      return await f();
    } catch (e) {
      throw errorFrom(e);
    }
  }

  async market(slug: string): Promise<MarketInfo> {
    const r = await this.call(() => this.client.markets.retrieveBySlug(slug));
    return marketFrom((r as unknown as { market?: unknown }).market);
  }

  async quote(slug: string): Promise<Quote> {
    const r = await this.call(() => this.client.markets.bbo(slug));
    return quoteFrom(r, slug, this.pacing.now());
  }

  async event(slug: string): Promise<EventSummary> {
    const r = await this.call(() => this.client.events.retrieveBySlug(slug));
    const e = eventFrom((r as unknown as { event?: unknown }).event);
    if (!e) throw new ExchangeError(`event ${slug} came back without a slug`, "rejected", 0);
    return e;
  }

  async search(query: string, limit: number): Promise<EventSummary[]> {
    return openEventsFrom(await this.call(() => this.client.search.query({ query, limit })));
  }

  async openEvents(limit: number, offset: number): Promise<EventSummary[]> {
    return openEventsFrom(
      await this.call(() =>
        this.client.events.list({ active: true, closed: false, limit, offset }),
      ),
    );
  }
}
