// The ONE function through which the bot sends orders. In a dry run (the
// default) it checks everything, logs the order it would send and returns.
// It sends a real order only when POLYMARKET_LIVE_TRADING=1, which the user
// sets themselves.
//
// Before each order: stop file, market open, every table value, price sanity
// against the best ask, orders this run, pace, spend cap. Live only: buying
// power and an exchange preview (skip on failure). Then the worst-case cost is
// added to the saved total, and the order is sent ONCE. Any error or timeout
// on the send creates the stop file and ends the run: it is never retried.

import {
  ExchangeError,
  isBuy,
  pricePaid,
  type MarketInfo,
  type OrderRequest,
  type Quote,
  type Trading,
} from "@/exchange/types";
import { maxBuyCostCents } from "@/lib/fees";
import { inV1Range, isAlignedQty, isOnTick, toMicros } from "@/lib/price";
import type { Audit } from "./audit";
import type { BotConfig } from "./config";
import type { BotState } from "./state";

export const LIVE_ENV = "POLYMARKET_LIVE_TRADING";
export const isLive = (env: NodeJS.ProcessEnv = process.env): boolean => env[LIVE_ENV] === "1";

/** Ends the run: the stop file has been created (or must not be bypassed). */
export class FatalStop extends Error {}

export type OrderContext = {
  config: BotConfig;
  state: BotState;
  audit: Audit;
  /** Present only in live mode. */
  trading: Trading | null;
  ordersThisRun: number;
  nowMs: number;
};

export type OrderOutcome =
  | { status: "skipped"; reason: string }
  | { status: "dry-run"; maxCostCents: number }
  | { status: "sent"; id: string; maxCostCents: number };

/** Every check that doesn't need the exchange; a reason to refuse, or null. */
export function refusal(
  c: BotConfig,
  market: MarketInfo,
  quote: Quote,
  order: OrderRequest,
  ordersThisRun: number,
): string | null {
  if (order.marketSlug !== c.marketSlug || market.slug !== c.marketSlug)
    return "not the confirmed market";
  if (!market.open) return `market is not open (${market.status})`;
  if (order.intent !== c.intent || !isBuy(order.intent)) return "not the confirmed side (buy YES)";
  if (order.tif !== c.tif) return "not immediate-or-cancel";
  if (order.manual !== c.manual) return "manualOrderIndicator must be AUTOMATIC";
  if (toMicros(order.yesPrice) !== toMicros(c.limitPrice))
    return `price ${order.yesPrice} is not the confirmed ${c.limitPrice}`;
  if (order.quantity <= 0 || order.quantity > c.quantity)
    return `quantity ${order.quantity} is not within 1-${c.quantity}`;
  if (market.tick === null) return "the market gives no tick size";
  if (market.minQty === null) return "the market gives no minimum quantity";
  if (!inV1Range(order.yesPrice)) return "price outside 0.01-0.99";
  if (!isOnTick(order.yesPrice, market.tick))
    return `price ${order.yesPrice} is not on the ${market.tick} tick`;
  if (!isAlignedQty(order.quantity, market.minQty))
    return `quantity ${order.quantity} is not a multiple of the minimum ${market.minQty}`;
  if (quote.bestAsk === null) return "no ask on the book";
  if (quote.bestAsk > c.triggerAsk + 1e-9)
    return `best ask ${quote.bestAsk} is above the trigger ${c.triggerAsk}`;
  if (
    toMicros(order.yesPrice) - toMicros(quote.bestAsk) >
    c.maxTicksAboveAsk * toMicros(market.tick)
  ) {
    return `price ${order.yesPrice} is more than ${c.maxTicksAboveAsk} ticks above the best ask ${quote.bestAsk} (likely a pricing bug)`;
  }
  if (ordersThisRun >= c.maxOrdersPerRun) return `already ${ordersThisRun} orders this run`;
  return null;
}

export async function sendOrder(
  ctx: OrderContext,
  market: MarketInfo,
  quote: Quote,
  order: OrderRequest,
): Promise<OrderOutcome> {
  const { config: c, state, audit, nowMs } = ctx;
  const skip = (reason: string): OrderOutcome => {
    audit("order-skipped", { reason });
    return { status: "skipped", reason };
  };

  if (state.stopped()) throw new FatalStop("stop file present");
  const bad = refusal(c, market, quote, order, ctx.ordersThisRun);
  if (bad) return skip(bad);

  // Pace and cap from disk (throws, and so stops, if a saved file can't be read).
  const last = state.lastOrderAt();
  if (last !== null && nowMs - last < c.minSecondsBetweenOrders * 1000) {
    return skip(
      `last order ${Math.round((nowMs - last) / 1000)} s ago; the least is ${c.minSecondsBetweenOrders} s`,
    );
  }
  const maxCostCents = maxBuyCostCents(order.quantity, pricePaid(order));
  const spent = state.spentCents();
  if (spent + maxCostCents > c.spendCapCents) {
    return skip(`spend cap: ${spent}c spent + ${maxCostCents}c worst case > ${c.spendCapCents}c`);
  }

  const summary = {
    marketSlug: order.marketSlug,
    side: "buy YES",
    yesPrice: order.yesPrice,
    quantity: order.quantity,
    tif: order.tif,
    maxCostCents,
    spentBefore: spent,
  };

  if (!ctx.trading) {
    // Dry run: no keys, no preview. Counts against the dry run's own total so it behaves like live.
    state.raiseSpent(spent + maxCostCents, nowMs);
    state.markOrderTime(nowMs);
    state.record({
      seq: state.nextSeq(),
      at: new Date(nowMs).toISOString(),
      phase: "would-send",
      marketSlug: order.marketSlug,
      yesPrice: order.yesPrice,
      quantity: order.quantity,
      maxCostCents,
    });
    audit("would-send", { ...summary, preview: "skipped (dry run, no keys)" });
    return { status: "dry-run", maxCostCents };
  }

  // Live: buying power, then the exchange's preview. A failed read or preview skips the order.
  try {
    const bal = await ctx.trading.balance();
    if (bal.buyingPower * 100 < maxCostCents)
      return skip(
        `buying power $${bal.buyingPower.toFixed(2)} is below the worst case ${maxCostCents}c`,
      );
    const preview = await ctx.trading.preview(order);
    audit("preview", { ...summary, previewState: preview.state });
  } catch (e) {
    if (e instanceof ExchangeError && e.kind === "auth") {
      state.stop(`auth error before sending: ${e.message}`, nowMs);
      throw new FatalStop(e.message);
    }
    return skip(`balance or preview failed: ${e instanceof Error ? e.message : "unknown"}`);
  }

  // Raise the saved total and the pace BEFORE the order goes out.
  const seq = state.nextSeq();
  const base = {
    seq,
    marketSlug: order.marketSlug,
    yesPrice: order.yesPrice,
    quantity: order.quantity,
    maxCostCents,
  };
  state.raiseSpent(spent + maxCostCents, nowMs);
  state.markOrderTime(nowMs);
  state.record({ ...base, at: new Date(nowMs).toISOString(), phase: "sending" });
  audit("sending", summary);

  let id: string;
  try {
    id = (await ctx.trading.create(order)).id;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "unknown";
    state.record({ ...base, at: new Date(nowMs).toISOString(), phase: "failed", error: msg });
    state.stop(
      `order failed or outcome unknown: ${msg}. Check open orders and activity before deleting this file.`,
      nowMs,
    );
    audit("order-failed", {
      ...summary,
      error: msg,
      kind: e instanceof ExchangeError ? e.kind : "ambiguous",
      reason: "stop file created; never retried",
    });
    throw new FatalStop(msg);
  }
  state.record({ ...base, at: new Date(nowMs).toISOString(), phase: "sent", id });
  audit("sent", { ...summary, id });

  // Read back the result (a read; a failure here changes nothing).
  try {
    const o = await ctx.trading.order(id);
    audit("order-result", {
      id,
      state: o.state,
      filled: o.filled,
      remaining: o.remaining,
      avgPrice: o.avgPrice,
    });
  } catch (e) {
    audit("order-result-unavailable", { id, error: e instanceof Error ? e.message : "unknown" });
  }
  return { status: "sent", id, maxCostCents };
}
