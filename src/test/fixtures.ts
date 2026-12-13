// Test fixtures: markets shaped like the mapped Polymarket US answers, a fake
// market-data source and a fake order client that records every call. No
// network, no keys.

import { ExchangeError } from "@/exchange/types";
import type {
  Balance,
  EventSummary,
  MarketData,
  MarketInfo,
  OrderRequest,
  OrderState,
  Placed,
  Position,
  Quote,
  Trading,
} from "@/exchange/types";
import { CONFIG, type UpDownSeries } from "@/bot/config";
import { slugTime } from "@/bot/windows";

export const MIN = 60_000;
/** Sunday Dec 13 2026, 01:20 UTC: 15m window 01:15-01:30, hour 01:00-02:00. */
export const T0 = Date.UTC(2026, 11, 13, 1, 20, 0);
/** 01:45:30 UTC: 870 s before the 02:00 ladder settles. */
export const T_LADDER = Date.UTC(2026, 11, 13, 1, 45, 30);
export const SETTLE = Date.UTC(2026, 11, 13, 2, 0, 0);

export const S15 = CONFIG.updown.series[0]!;
export const S1H = CONFIG.updown.series[1]!;
const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");

function base(slug: string): MarketInfo {
  return {
    slug,
    title: "Yes",
    question: null,
    eventSlug: null,
    status: "MARKET_STATUS_OPEN",
    open: true,
    tick: 0.01,
    minQty: 0.01,
    bestBid: null,
    bestAsk: null,
    endDate: null,
    feeCoefficient: 0.11,
    terms: null,
    yesIsLong: true,
  };
}

export function updownMarket(
  series: UpDownSeries,
  startMs: number,
  over: Partial<MarketInfo> = {},
  priceToBeat: number | null = 47750,
): MarketInfo {
  return {
    ...base(series.slugPrefix + slugTime(startMs)),
    terms: {
      marketType: "ASSET_PRICE_MARKET_TYPE_UP_DOWN",
      symbol: "btc",
      horizon: series.horizon,
      windowStart: iso(startMs),
      windowEnd: iso(startMs + series.minutes * MIN),
      priceToBeat,
      strike: null,
    },
    ...over,
  };
}

export function ladderMarket(
  settleMs: number,
  strike: number,
  over: Partial<MarketInfo> = {},
): MarketInfo {
  return {
    ...base(`${CONFIG.ladder.slugPrefix}${slugTime(settleMs)}-${strike}`),
    terms: {
      marketType: "ASSET_PRICE_MARKET_TYPE_ABOVE_BELOW",
      symbol: "btc",
      horizon: "hourly",
      windowStart: null,
      windowEnd: iso(settleMs),
      priceToBeat: null,
      strike,
    },
    ...over,
  };
}

export const quote = (slug: string, bid: number | null, ask: number | null): Quote => ({
  slug,
  bestBid: bid,
  bestAsk: ask,
  lastTrade: null,
  readAt: "2026-12-13T01:20:00.000Z",
});

/** Market data from maps; unknown slugs answer like a 404. */
export class FakeMarketData implements MarketData {
  markets = new Map<string, MarketInfo>();
  quotes = new Map<string, Quote>();
  events = new Map<string, EventSummary>();
  calls: string[] = [];
  fail: Error | null = null;

  add(m: MarketInfo, bid: number | null, ask: number | null): this {
    this.markets.set(m.slug, m);
    this.quotes.set(m.slug, quote(m.slug, bid, ask));
    return this;
  }
  addLadder(settleMs: number, rows: [number, number | null, number | null][]): this {
    const markets = rows.map(([k, bid, ask]) => {
      const m = ladderMarket(settleMs, k);
      this.add(m, bid, ask);
      return m;
    });
    const slug = CONFIG.ladder.eventPrefix + slugTime(settleMs);
    this.events.set(slug, { slug, title: "BTC", active: true, closed: false, markets });
    return this;
  }
  private get<T>(map: Map<string, T>, slug: string, what: string): T {
    this.calls.push(`${what} ${slug}`);
    if (this.fail) throw this.fail;
    const v = map.get(slug);
    if (!v) throw new ExchangeError(`404 ${slug}`, "rejected", 404);
    return v;
  }
  async market(slug: string) {
    return this.get(this.markets, slug, "market");
  }
  async quote(slug: string) {
    return this.get(this.quotes, slug, "quote");
  }
  async event(slug: string) {
    return this.get(this.events, slug, "event");
  }
  async search(): Promise<EventSummary[]> {
    return [];
  }
  async openEvents(): Promise<EventSummary[]> {
    return [];
  }
}

/** The fake order client: records every call; behaviour set per test. */
export class FakeTrading implements Trading {
  calls: { method: string; order?: OrderRequest }[] = [];
  buyingPower = 100;
  balanceError: Error | null = null;
  previewError: Error | null = null;
  createError: Error | null = null;

  async balance(): Promise<Balance> {
    this.calls.push({ method: "balance" });
    if (this.balanceError) throw this.balanceError;
    return { currentBalance: this.buyingPower, buyingPower: this.buyingPower };
  }
  async position(): Promise<Position> {
    this.calls.push({ method: "position" });
    return { side: "none", contracts: 0, cost: 0 };
  }
  async preview(order: OrderRequest): Promise<OrderState> {
    this.calls.push({ method: "preview", order });
    if (this.previewError) throw this.previewError;
    return {
      id: "",
      state: "ORDER_STATE_NEW",
      filled: 0,
      remaining: order.quantity,
      avgPrice: null,
    };
  }
  async create(order: OrderRequest): Promise<Placed> {
    this.calls.push({ method: "create", order });
    if (this.createError) throw this.createError;
    return { id: `o${this.calls.filter((c) => c.method === "create").length}` };
  }
  async order(id: string): Promise<OrderState> {
    this.calls.push({ method: "order" });
    return { id, state: "ORDER_STATE_FILLED", filled: 2, remaining: 0, avgPrice: 0.4 };
  }
  count(method: string): number {
    return this.calls.filter((c) => c.method === method).length;
  }
}
