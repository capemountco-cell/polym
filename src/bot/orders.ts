// The ONE function through which the bot sends orders. In a dry run (the
// default) it checks everything, logs the order it would send and returns.
// It sends a real order only when POLYMARKET_LIVE_TRADING=1, which the user
// sets themselves.
//
// Before each order: stop file, the market (open, kind, window times, tick,
// minimum, fee), time left, every table value, price sanity against the ask
// of the side bought, orders this window and this run, pace, spend cap. Live only: buying
// power and an exchange preview (skip on failure). Then the worst-case cost is
// added to the saved total, and the order is sent ONCE. Any error or timeout
// on the send creates the stop file and ends the run: it is never retried.

import {
  ExchangeError,
  outcomeOf,
  pricePaid,
  type OrderRequest,
  type Quote,
  type MarketInfo,
  type Trading,
} from "@/exchange/types";
import { maxBuyCostCents } from "@/lib/fees";
import { inV1Range, isAlignedQty, isOnTick, toMicros } from "@/lib/price";
import type { Audit } from "./audit";
import type { BotConfig } from "./config";
import type { BotState } from "./state";
import {
  inWindow,
  marketProblem,
  timeProblem,
  windowKey,
  type Decision,
  type Plan,
} from "./strategy";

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

export type Buy = Extract<Decision, { action: "buy" }>;

/** How many orders this run's state holds for the plan's window (any phase). */
export function ordersInWindow(c: BotConfig, state: BotState, plan: Plan): number {
  const key = windowKey(c, plan);
  return new Set(
    state
      .records()
      .filter((r) => inWindow(key, r.marketSlug))
      .map((r) => r.seq),
  ).size;
}

/** Every check that doesn't need the exchange; a reason to refuse, or null. */
export function refusal(
  c: BotConfig,
  plan: Plan,
  market: MarketInfo,
  quote: Quote,
  order: OrderRequest,
  ordersThisRun: number,
  ordersThisWindow: number,
  nowMs: number,
): string | null {
  if (order.marketSlug !== market.slug || quote.slug !== market.slug)
    return "order, market and quote are not the same market";
  const bad = marketProblem(c, plan, market) ?? timeProblem(c, plan, nowMs);
  if (bad) return bad;
  if (order.tif !== c.shared.tif) return "not immediate-or-cancel";
  if (order.manual !== c.shared.manual) return "manualOrderIndicator must be AUTOMATIC";
  const tick = market.tick!;
  if (!inV1Range(order.yesPrice)) return "price outside 0.01-0.99";
  if (!isOnTick(order.yesPrice, tick)) return `price ${order.yesPrice} is not on the ${tick} tick`;
  if (!(order.quantity > 0) || !isAlignedQty(order.quantity, market.minQty!))
    return `quantity ${order.quantity} is not a positive multiple of the minimum ${market.minQty}`;

  // The ask of the side bought: YES ask, or NO ask = 1 - YES bid.
  const side = outcomeOf(order.intent);
  const yesQuote = side === "yes" ? quote.bestAsk : quote.bestBid;
  if (yesQuote === null)
    return side === "yes" ? "no ask on the book" : "no bid on the book (no NO ask)";
  const paid = pricePaid(order);
  const sideAsk = side === "yes" ? yesQuote : (1e6 - toMicros(yesQuote)) / 1e6;
  if (toMicros(paid) - toMicros(sideAsk) > c.shared.maxTicksAboveAsk * toMicros(tick))
    return `price ${paid} is more than ${c.shared.maxTicksAboveAsk} ticks above the ask ${sideAsk} (likely a pricing bug)`;

  if (plan.kind === "updown") {
    if (order.intent !== "BUY_LONG") return "Up/Down only buys YES (Up)";
    if (toMicros(order.yesPrice) !== toMicros(c.updown.limitPrice))
      return `price ${order.yesPrice} is not the confirmed ${c.updown.limitPrice}`;
    if (order.quantity > c.updown.quantity)
      return `quantity ${order.quantity} is above ${c.updown.quantity}`;
    if (yesQuote > c.updown.triggerAsk + 1e-9)
      return `best ask ${yesQuote} is above the trigger ${c.updown.triggerAsk}`;
    if (ordersThisWindow >= c.updown.maxOrdersPerWindow) return "already an order in this window";
  } else {
    if (order.intent !== "BUY_LONG" && order.intent !== "BUY_SHORT") return "the ladder only buys";
    if (paid < c.ladder.minPrice - 1e-9 || paid > c.ladder.maxPrice + 1e-9)
      return `price ${paid} is outside ${c.ladder.minPrice}-${c.ladder.maxPrice}`;
    if (toMicros(paid) !== toMicros(sideAsk))
      return `price ${paid} is not the ask seen (${sideAsk})`;
    if (order.quantity > c.ladder.quantity)
      return `quantity ${order.quantity} is above ${c.ladder.quantity}`;
    if (ordersThisWindow >= c.ladder.maxOrdersPerHour) return "already a ladder order this hour";
  }
  if (ordersThisRun >= c.shared.maxOrdersPerRun) return `already ${ordersThisRun} orders this run`;
  return null;
}

export async function sendOrder(ctx: OrderContext, buy: Buy): Promise<OrderOutcome> {
  const { config: c, state, audit, nowMs } = ctx;
  const { plan, market, quote, order } = buy;
  const skip = (reason: string): OrderOutcome => {
    audit("order-skipped", { reason });
    return { status: "skipped", reason };
  };

  if (state.stopped()) throw new FatalStop("stop file present");
  const bad = refusal(
    c,
    plan,
    market,
    quote,
    order,
    ctx.ordersThisRun,
    ordersInWindow(c, state, plan),
    nowMs,
  );
  if (bad) return skip(bad);

  // Pace and cap from disk (throws, and so stops, if a saved file can't be read).
  const last = state.lastOrderAt();
  if (last !== null && nowMs - last < c.shared.minSecondsBetweenOrders * 1000) {
    return skip(
      `last order ${Math.round((nowMs - last) / 1000)} s ago; the least is ${c.shared.minSecondsBetweenOrders} s`,
    );
  }
  const maxCostCents = maxBuyCostCents(order.quantity, pricePaid(order));
  const spent = state.spentCents();
  if (spent + maxCostCents > c.shared.spendCapCents) {
    return skip(
      `spend cap: ${spent}c spent + ${maxCostCents}c worst case > ${c.shared.spendCapCents}c`,
    );
  }

  const summary = {
    plan: plan.kind,
    marketSlug: order.marketSlug,
    side: outcomeOf(order.intent) === "yes" ? "buy YES" : "buy NO",
    intent: order.intent,
    yesPrice: order.yesPrice,
    quantity: order.quantity,
    tif: order.tif,
    maxCostCents,
    spentBefore: spent,
  };

  if (!ctx.trading) {
    // Dry run: no keys, no preview. Counts against the dry run's own total so it behaves like live.
    const seq = state.nextSeq();
    state.raiseSpent(spent + maxCostCents, nowMs);
    state.markOrderTime(nowMs);
    state.record({
      seq,
      at: new Date(nowMs).toISOString(),
      phase: "would-send",
      plan: plan.kind,
      intent: order.intent,
      marketSlug: order.marketSlug,
      yesPrice: order.yesPrice,
      quantity: order.quantity,
      maxCostCents,
    });
    audit("would-send", { ...summary, seq, preview: "skipped (dry run, no keys)" });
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
    plan: plan.kind,
    intent: order.intent,
    marketSlug: order.marketSlug,
    yesPrice: order.yesPrice,
    quantity: order.quantity,
    maxCostCents,
  };
  state.raiseSpent(spent + maxCostCents, nowMs);
  state.markOrderTime(nowMs);
  state.record({ ...base, at: new Date(nowMs).toISOString(), phase: "sending" });
  audit("sending", { ...summary, seq });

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
      seq,
      error: msg,
      kind: e instanceof ExchangeError ? e.kind : "ambiguous",
      reason: "stop file created; never retried",
    });
    throw new FatalStop(msg);
  }
  state.record({ ...base, at: new Date(nowMs).toISOString(), phase: "sent", id });
  audit("sent", { ...summary, seq, id });

  // Read back the result (a read; a failure here changes nothing).
  try {
    const o = await ctx.trading.order(id);
    audit("order-result", {
      seq,
      id,
      state: o.state,
      filled: o.filled,
      remaining: o.remaining,
      avgPrice: o.avgPrice,
    });
  } catch (e) {
    audit("order-result-unavailable", {
      seq,
      id,
      error: e instanceof Error ? e.message : "unknown",
    });
  }
  return { status: "sent", id, maxCostCents };
}
