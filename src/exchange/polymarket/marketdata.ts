// Public market data from gateway.polymarket.us. The client is built WITHOUT
// keys, so nothing here can reach an account or an order endpoint.

import { PolymarketUS } from "polymarket-us";
import type { EventSummary, MarketData, MarketInfo, Quote } from "../types";
import { errorFrom, marketFrom, openEventsFrom, quoteFrom } from "./mapping";

export class PolymarketMarketData implements MarketData {
  private readonly client: PolymarketUS;

  constructor(client: PolymarketUS = new PolymarketUS({ timeout: 10_000 })) {
    if (client.keyId || client.secretKey)
      throw new Error("PolymarketMarketData must use a client built without keys");
    this.client = client;
  }

  async market(slug: string): Promise<MarketInfo> {
    try {
      const r = (await this.client.markets.retrieveBySlug(slug)) as unknown as { market?: unknown };
      return marketFrom(r.market);
    } catch (e) {
      throw errorFrom(e);
    }
  }

  async quote(slug: string): Promise<Quote> {
    try {
      return quoteFrom(await this.client.markets.bbo(slug), slug, Date.now());
    } catch (e) {
      throw errorFrom(e);
    }
  }

  async search(query: string, limit: number): Promise<EventSummary[]> {
    try {
      return openEventsFrom(await this.client.search.query({ query, limit }));
    } catch (e) {
      throw errorFrom(e);
    }
  }

  async openEvents(limit: number, offset: number): Promise<EventSummary[]> {
    try {
      return openEventsFrom(
        await this.client.events.list({ active: true, closed: false, limit, offset }),
      );
    } catch (e) {
      throw errorFrom(e);
    }
  }
}
