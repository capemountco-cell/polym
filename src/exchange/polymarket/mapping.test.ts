import { describe, expect, it } from "vitest";
import { APIError } from "polymarket-us";
import {
  balanceFrom,
  errorFrom,
  marketFrom,
  openEventsFrom,
  orderParams,
  orderStateFrom,
  positionFrom,
  quoteFrom,
} from "./mapping";

// Shapes follow the docs schemas (docs.polymarket.us/api-reference/...).
const rawMarket = {
  slug: "will-it-rain",
  title: "Yes",
  question: "Will it rain?",
  status: "MARKET_STATUS_OPEN",
  orderPriceMinTickSize: 0.01,
  minimumTradeQty: 1,
  bestBidQuote: { value: "0.38", currency: "USD" },
  bestAskQuote: { value: "0.41", currency: "USD" },
  outcomes: '["Yes","No"]', // ignored, as the skill says
  outcomePrices: '["0.4","0.6"]',
};

describe("markets", () => {
  it("reads status, tick, minimum size and quotes", () => {
    expect(marketFrom(rawMarket)).toMatchObject({
      slug: "will-it-rain",
      open: true,
      tick: 0.01,
      minQty: 1,
      bestBid: 0.38,
      bestAsk: 0.41,
    });
  });
  it("leaves tick and minimum null when missing, never a guess", () => {
    const m = marketFrom({
      slug: "x",
      status: "MARKET_STATUS_HALTED",
      orderPriceMinTickSize: null,
    });
    expect(m).toMatchObject({
      open: false,
      tick: null,
      minQty: null,
      bestBid: null,
      bestAsk: null,
    });
  });
  it("keeps only active, not-closed events", () => {
    const events = openEventsFrom({
      events: [
        { slug: "a", active: true, closed: false, markets: [rawMarket, { title: "no slug" }] },
        { slug: "b", active: true, closed: true, markets: [] },
        { slug: "c", active: false, closed: false, markets: [] },
      ],
    });
    expect(events.map((e) => e.slug)).toEqual(["a"]);
    expect(events[0]!.markets).toHaveLength(1);
  });
});

describe("quotes", () => {
  it("unwraps {marketData} and allows missing sides", () => {
    const q = quoteFrom(
      { marketData: { bestBid: null, bestAsk: { value: "0.40", currency: "USD" } } },
      "s",
      0,
    );
    expect(q).toEqual({
      slug: "s",
      bestBid: null,
      bestAsk: 0.4,
      lastTrade: null,
      readAt: "1970-01-01T00:00:00.000Z",
    });
  });
});

describe("account", () => {
  it("reads the first balance", () => {
    expect(
      balanceFrom({ balances: [{ currentBalance: 12.5, buyingPower: 10, currency: "USD" }] }),
    ).toEqual({ currentBalance: 12.5, buyingPower: 10 });
    expect(() => balanceFrom({ balances: [] })).toThrow();
  });
  it("reads a position from the slug-keyed map; NO is negative", () => {
    const raw = {
      positions: {
        s: {
          netPositionDecimal: "-2.0000",
          netPosition: "-2",
          cost: { value: "1.20", currency: "USD" },
        },
      },
    };
    expect(positionFrom(raw, "s")).toEqual({ side: "no", contracts: 2, cost: 1.2 });
    expect(
      positionFrom(
        { positions: { s: { netPositionDecimal: "1.5", cost: { value: "0.60" } } } },
        "s",
      ),
    ).toEqual({ side: "yes", contracts: 1.5, cost: 0.6 });
    expect(positionFrom({ positions: {} }, "s")).toEqual({ side: "none", contracts: 0, cost: 0 });
  });
});

describe("orders", () => {
  it("builds a limit IOC order at the YES price", () => {
    expect(
      orderParams({
        marketSlug: "s",
        intent: "BUY_LONG",
        yesPrice: 0.4,
        quantity: 2,
        tif: "IMMEDIATE_OR_CANCEL",
        manual: "AUTOMATIC",
      }),
    ).toEqual({
      marketSlug: "s",
      intent: "ORDER_INTENT_BUY_LONG",
      type: "ORDER_TYPE_LIMIT",
      price: { value: "0.40", currency: "USD" },
      quantity: 2,
      tif: "TIME_IN_FORCE_IMMEDIATE_OR_CANCEL",
      manualOrderIndicator: "MANUAL_ORDER_INDICATOR_AUTOMATIC",
    });
  });
  it("reads fills from an order", () => {
    const raw = {
      order: {
        id: "o1",
        state: "ORDER_STATE_CANCELED",
        cumQuantity: 1,
        leavesQuantity: 0,
        avgPx: { value: "0.39", currency: "USD" },
      },
    };
    expect(orderStateFrom(raw)).toEqual({
      id: "o1",
      state: "ORDER_STATE_CANCELED",
      filled: 1,
      remaining: 0,
      avgPrice: 0.39,
    });
  });
});

describe("errors", () => {
  it("sorts failures by what the caller must do", () => {
    expect(errorFrom(new APIError(401, "nope")).kind).toBe("auth");
    expect(errorFrom(new APIError(403, "nope")).kind).toBe("auth");
    expect(errorFrom(new APIError(429, "slow down")).kind).toBe("rate");
    expect(errorFrom(new APIError(400, "bad")).kind).toBe("rejected");
    expect(errorFrom(new APIError(408, "Request timeout")).kind).toBe("ambiguous");
    expect(errorFrom(new APIError(0, "socket hang up")).kind).toBe("ambiguous");
    expect(errorFrom(new APIError(503, "maintenance")).kind).toBe("ambiguous");
    expect(errorFrom(new Error("weird")).kind).toBe("ambiguous");
  });
});
