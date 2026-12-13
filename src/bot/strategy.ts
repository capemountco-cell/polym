// The trading rule, pure: from the market and its top of book, what to do.
// Imports no order code, so the keyless check script can use it.

import type { MarketInfo, OrderRequest, Quote } from "@/exchange/types";
import { maxBuyCostCents } from "@/lib/fees";
import type { BotConfig } from "./config";

export type Decision =
  | { action: "wait"; reason: string }
  | { action: "stop"; reason: string }
  | { action: "buy"; reason: string; order: OrderRequest; maxCostCents: number };

/** Buy YES when the best ask is at or below the trigger. Never uses the last trade price. */
export function decide(c: BotConfig, market: MarketInfo, quote: Quote): Decision {
  if (market.slug !== c.marketSlug)
    return { action: "stop", reason: `wrong market ${market.slug}` };
  if (!market.open) return { action: "stop", reason: `market is not open (${market.status})` };
  if (quote.bestAsk === null) return { action: "wait", reason: "no ask on the book" };
  if (quote.bestAsk > c.triggerAsk + 1e-9) {
    return {
      action: "wait",
      reason: `best ask ${quote.bestAsk.toFixed(2)} is above ${c.triggerAsk.toFixed(2)}`,
    };
  }
  const order: OrderRequest = {
    marketSlug: c.marketSlug,
    intent: c.intent,
    yesPrice: c.limitPrice,
    quantity: c.quantity,
    tif: c.tif,
    manual: c.manual,
  };
  return {
    action: "buy",
    reason: `best ask ${quote.bestAsk.toFixed(2)} is at or below ${c.triggerAsk.toFixed(2)}`,
    order,
    maxCostCents: maxBuyCostCents(order.quantity, order.yesPrice),
  };
}
