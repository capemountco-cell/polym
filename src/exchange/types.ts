// The one exchange interface Polym trades through. Replaces edart-api's Kalshi
// layer (kalshi.ts plus the account half of apitrade.ts).
//
// It has two halves on purpose:
// - MarketData: public market data, no keys. Safe for scripts and dry runs.
// - Trading: account reads, previews and order creation. Needs keys.
// Code that must never be able to send an order imports MarketData only.
//
// Prices follow Polymarket US: `yesPrice` is ALWAYS the YES price in dollars
// (0.01-0.99 on Orders v1). Buying NO at q means BUY_SHORT at yesPrice 1 - q.

export type Intent = "BUY_LONG" | "SELL_LONG" | "BUY_SHORT" | "SELL_SHORT";
export type TimeInForce = "IMMEDIATE_OR_CANCEL" | "FILL_OR_KILL" | "GOOD_TILL_CANCEL";
export type ManualIndicator = "AUTOMATIC" | "MANUAL";

export type MarketInfo = {
  slug: string;
  /** The outcome this YES/NO market is about (e.g. a team). */
  title: string;
  question: string | null;
  eventSlug: string | null;
  /** Raw status, e.g. MARKET_STATUS_OPEN. */
  status: string;
  /** status is MARKET_STATUS_OPEN. */
  open: boolean;
  /** Price tick in dollars (e.g. 0.01, 0.005); null when the market doesn't say. */
  tick: number | null;
  /** Smallest order quantity in contracts; null when the market doesn't say. */
  minQty: number | null;
  /** YES best bid/ask from the market object, when present. */
  bestBid: number | null;
  bestAsk: number | null;
  endDate: string | null;
  /** The taker fee coefficient the market lists (crypto markets: 0.11); null when absent. */
  feeCoefficient: number | null;
  /** Crypto price terms (Up/Down windows, above/below strikes); null for other markets. */
  terms: AssetTerms | null;
  /** The "Yes" side is the long side (BUY_LONG buys Yes); null when the market doesn't say. */
  yesIsLong: boolean | null;
};

/** assetPriceTerms of a crypto market. */
export type AssetTerms = {
  /** e.g. ASSET_PRICE_MARKET_TYPE_UP_DOWN, ASSET_PRICE_MARKET_TYPE_ABOVE_BELOW. */
  marketType: string;
  /** Lower case, e.g. "btc". */
  symbol: string | null;
  /** e.g. "15m", "1h", "hourly". */
  horizon: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  /** Up/Down: the index price at the window start; null until it is set. */
  priceToBeat: number | null;
  /** Above/below: the strike. */
  strike: number | null;
};

export type EventSummary = {
  slug: string;
  title: string;
  active: boolean;
  closed: boolean;
  markets: MarketInfo[];
};

/** Top of book in YES terms. Any side can be missing. */
export type Quote = {
  slug: string;
  bestBid: number | null;
  bestAsk: number | null;
  lastTrade: number | null;
  /** When this process read it (ISO). The public feed can be up to ~30 s old. */
  readAt: string;
};

export type Balance = { currentBalance: number; buyingPower: number };

/** Held contracts in one market: YES is long, NO is short. */
export type Position = { side: "yes" | "no" | "none"; contracts: number; cost: number };

export type OrderRequest = {
  marketSlug: string;
  intent: Intent;
  /** Limit price, YES terms, on the market's tick. */
  yesPrice: number;
  /** Contracts, aligned to the market's minimum quantity. */
  quantity: number;
  tif: TimeInForce;
  manual: ManualIndicator;
};

export type OrderState = {
  id: string;
  state: string;
  filled: number;
  remaining: number;
  avgPrice: number | null;
};

export type Placed = { id: string };

export interface MarketData {
  market(slug: string): Promise<MarketInfo>;
  quote(slug: string): Promise<Quote>;
  /** One event by slug, with all its markets (any status). */
  event(slug: string): Promise<EventSummary>;
  /** Active, not-closed events matching a search, with their markets. */
  search(query: string, limit: number): Promise<EventSummary[]>;
  /** A page of active, not-closed events. */
  openEvents(limit: number, offset: number): Promise<EventSummary[]>;
}

export interface Trading {
  balance(): Promise<Balance>;
  position(slug: string): Promise<Position>;
  /** Exchange preview of an order: no order is created. */
  preview(order: OrderRequest): Promise<OrderState>;
  /** Sends ONE real order. Never retried by the implementation. */
  create(order: OrderRequest): Promise<Placed>;
  order(id: string): Promise<OrderState>;
}

export type Exchange = MarketData & Trading;

/** Why an exchange call failed, sorted the way the bot must react. */
export type ErrorKind =
  | "auth" // 401/403: stop
  | "rate" // 429: back off
  | "rejected" // 400/404/409: the request was refused; nothing happened
  | "ambiguous"; // timeout, connection loss, 5xx: the outcome is unknown

export class ExchangeError extends Error {
  constructor(
    message: string,
    readonly kind: ErrorKind,
    readonly status: number,
  ) {
    super(message);
  }
}

/** BUY_LONG buys YES; BUY_SHORT buys NO. */
export const isBuy = (intent: Intent) => intent === "BUY_LONG" || intent === "BUY_SHORT";
/** The outcome an intent trades: LONG is YES, SHORT is NO. */
export const outcomeOf = (intent: Intent): "yes" | "no" =>
  intent === "BUY_LONG" || intent === "SELL_LONG" ? "yes" : "no";

/** What one contract costs (buys) or brings (sells) in dollars: the YES price for YES, 1 - yesPrice for NO. */
export const pricePaid = (order: Pick<OrderRequest, "intent" | "yesPrice">): number =>
  outcomeOf(order.intent) === "yes" ? order.yesPrice : Math.round((1 - order.yesPrice) * 1e6) / 1e6;
