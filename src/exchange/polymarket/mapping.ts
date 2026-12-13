// Pure translation between Polymarket US responses/requests and Polym's
// exchange types. Field names come from the docs schemas: the polymarket-us
// TypeScript SDK (0.1.1) leaves some out (status, orderPriceMinTickSize,
// minimumTradeQty, bestBidQuote/bestAskQuote, the *Decimal position fields)
// and types bbo() as unwrapped although the response is {marketData}.

import { APIError, type CreateOrderParams } from "polymarket-us";
import { priceString } from "@/lib/price";
import {
  ExchangeError,
  type AssetTerms,
  type Balance,
  type EventSummary,
  type MarketInfo,
  type OrderRequest,
  type OrderState,
  type Position,
  type Quote,
} from "../types";

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (typeof v === "object" && v !== null ? (v as Raw) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** A positive finite number from a number or decimal string, else null. */
export function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** An Amount ({value: "0.42", currency: "USD"}) as a number, else null. */
export const amount = (v: unknown): number | null => num(obj(v)["value"]);

export function marketFrom(raw: unknown): MarketInfo {
  const m = obj(raw);
  const slug = str(m["slug"]);
  if (!slug) throw new ExchangeError("market without a slug", "rejected", 0);
  const status = str(m["status"]) ?? "MARKET_STATUS_UNSPECIFIED";
  const tick = num(m["orderPriceMinTickSize"]);
  const minQty = num(m["minimumTradeQty"]);
  return {
    slug,
    title: str(m["title"]) ?? str(m["outcome"]) ?? slug,
    question: str(m["question"]),
    eventSlug: str(m["eventSlug"]),
    status,
    open: status === "MARKET_STATUS_OPEN",
    tick: tick !== null && tick > 0 ? tick : null,
    minQty: minQty !== null && minQty > 0 ? minQty : null,
    bestBid: amount(m["bestBidQuote"]),
    bestAsk: amount(m["bestAskQuote"]),
    endDate: str(m["endDate"]),
    feeCoefficient: num(m["feeCoefficient"]),
    terms: termsFrom(m["assetPriceTerms"]),
    yesIsLong: yesIsLongFrom(m["marketSides"]),
  };
}

function termsFrom(raw: unknown): AssetTerms | null {
  const t = obj(raw);
  const marketType = str(t["marketType"]);
  if (!marketType) return null;
  const symbol = str(obj(t["asset"])["symbol"]);
  return {
    marketType,
    symbol: symbol ? symbol.toLowerCase() : null,
    horizon: str(t["horizon"]),
    windowStart: str(t["windowStart"]),
    windowEnd: str(t["windowEnd"]),
    priceToBeat: amount(t["priceToBeat"]),
    strike: amount(t["strike"]),
  };
}

/** From marketSides: true when the side described "Yes" is long, false when it is short; null if unclear. */
function yesIsLongFrom(raw: unknown): boolean | null {
  if (!Array.isArray(raw)) return null;
  const yes = raw.map(obj).filter((x) => str(x["description"])?.toLowerCase() === "yes");
  if (yes.length !== 1) return null;
  const long = yes[0]!["long"];
  return typeof long === "boolean" ? long : null;
}

export function eventFrom(raw: unknown): EventSummary | null {
  const e = obj(raw);
  const slug = str(e["slug"]);
  if (!slug) return null;
  const markets: MarketInfo[] = [];
  for (const m of Array.isArray(e["markets"]) ? e["markets"] : []) {
    try {
      markets.push(marketFrom(m));
    } catch {
      // A market without a slug can't be traded; leave it out.
    }
  }
  return {
    slug,
    title: str(e["title"]) ?? slug,
    active: e["active"] === true,
    closed: e["closed"] === true,
    markets,
  };
}

/** Events that are active and not closed (filtered here: the search status param isn't relied on). */
export function openEventsFrom(raw: unknown): EventSummary[] {
  const events = obj(raw)["events"];
  return (Array.isArray(events) ? events : [])
    .map(eventFrom)
    .filter((e): e is EventSummary => e !== null && e.active && !e.closed);
}

/** GET /v1/markets/{slug}/bbo answers {marketData: {...}}. */
export function quoteFrom(raw: unknown, slug: string, nowMs: number): Quote {
  const d = obj(obj(raw)["marketData"]);
  return {
    slug,
    bestBid: amount(d["bestBid"]),
    bestAsk: amount(d["bestAsk"]),
    lastTrade: amount(d["lastTradePx"]),
    readAt: new Date(nowMs).toISOString(),
  };
}

export function balanceFrom(raw: unknown): Balance {
  const list = obj(raw)["balances"];
  const b = obj(Array.isArray(list) ? list[0] : undefined);
  const currentBalance = num(b["currentBalance"]);
  const buyingPower = num(b["buyingPower"]);
  if (currentBalance === null || buyingPower === null) {
    throw new ExchangeError("balance answer had no currentBalance/buyingPower", "rejected", 0);
  }
  return { currentBalance, buyingPower };
}

/** One market's position from GET /v1/portfolio/positions (a map keyed by slug). NO is a negative netPositionDecimal. */
export function positionFrom(raw: unknown, slug: string): Position {
  const p = obj(obj(obj(raw)["positions"])[slug]);
  const net = num(p["netPositionDecimal"]);
  if (net === null || Math.abs(net) < 1e-9) return { side: "none", contracts: 0, cost: 0 };
  return {
    side: net > 0 ? "yes" : "no",
    contracts: Math.abs(net),
    cost: Math.abs(amount(p["cost"]) ?? 0),
  };
}

/** The SDK's CreateOrderParams for an order: a limit order at the YES price. */
export function orderParams(order: OrderRequest): CreateOrderParams {
  return {
    marketSlug: order.marketSlug,
    intent: `ORDER_INTENT_${order.intent}`,
    type: "ORDER_TYPE_LIMIT",
    price: { value: priceString(order.yesPrice), currency: "USD" },
    quantity: order.quantity,
    tif: `TIME_IN_FORCE_${order.tif}`,
    manualOrderIndicator: `MANUAL_ORDER_INDICATOR_${order.manual}`,
  };
}

/** An order from {order: {...}} (retrieve and preview). */
export function orderStateFrom(raw: unknown): OrderState {
  const o = obj(obj(raw)["order"]);
  return {
    id: str(o["id"]) ?? "",
    state: str(o["state"]) ?? "UNKNOWN",
    filled: num(o["cumQuantity"]) ?? 0,
    remaining: num(o["leavesQuantity"]) ?? 0,
    avgPrice: amount(o["avgPx"]),
  };
}

/**
 * Any failure as an ExchangeError, sorted by what the caller must do. A
 * timeout (the SDK's 408), a dropped connection (status 0), a 5xx, or
 * anything unexpected is "ambiguous": an order may or may not exist.
 */
export function errorFrom(e: unknown): ExchangeError {
  if (e instanceof ExchangeError) return e;
  if (e instanceof APIError) {
    const s = e.status;
    const kind =
      s === 401 || s === 403
        ? "auth"
        : s === 429
          ? "rate"
          : s === 400 || s === 404 || s === 409
            ? "rejected"
            : "ambiguous";
    const text = String(e.message);
    // Cloudflare answers with an HTML page; keep it out of logs.
    const msg = /^\s*</.test(text)
      ? /\b1015\b|rate.?limit/i.test(text)
        ? "Cloudflare rate limit page"
        : "HTML error page"
      : text.slice(0, 160);
    return new ExchangeError(`Polymarket US answered ${s}: ${msg}`, kind, s);
  }
  return new ExchangeError(
    `Polymarket US call failed: ${e instanceof Error ? e.message.slice(0, 160) : "unknown error"}`,
    "ambiguous",
    0,
  );
}
