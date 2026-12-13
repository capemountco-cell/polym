// The parameter table the user confirmed on Dec 13 2026. Changing any value
// here needs a new written "yes" from the user; startup refuses values out of
// the ranges below, and the order function checks every one before each order.

import { rangeErrors } from "@/lib/ranges";
import type { ManualIndicator, TimeInForce } from "@/exchange/types";

export const BOT = {
  /** NBA Eastern Conference Finals Qualifiers: Knicks. */
  marketSlug: "aqc-nba-ecf-2027-05-19-q-ny",
  /** Buy YES when the best ask is at or below this YES price. */
  triggerAsk: 0.4,
  /** Limit price of every order (YES): fills at this price or better. */
  limitPrice: 0.4,
  /** Contracts per order. */
  quantity: 2,
  /** Orders per start of the bot. */
  maxOrdersPerRun: 5,
  /** All-time spend cap in cents (worst-case cost: price paid plus the maximum fee). Never reset by the bot. */
  spendCapCents: 200,
  /** Seconds between market checks. */
  checkEverySeconds: 30,
  /** Least seconds between two orders (persisted). */
  minSecondsBetweenOrders: 60,
  /** An order more than this many ticks above the best ask is refused (a pricing bug). */
  maxTicksAboveAsk: 3,
  intent: "BUY_LONG" as const,
  tif: "IMMEDIATE_OR_CANCEL" as TimeInForce,
  manual: "AUTOMATIC" as ManualIndicator,
} as const;

export type BotConfig = typeof BOT;

const RANGES = {
  triggerAsk: [0.01, 0.99],
  limitPrice: [0.01, 0.99],
  quantity: [0.01, 2],
  maxOrdersPerRun: [1, 5],
  spendCapCents: [1, 200],
  checkEverySeconds: [30, 3600],
  minSecondsBetweenOrders: [60, 86_400],
  maxTicksAboveAsk: [0, 3],
} as const;

/** Problems with a config, as messages; empty when it is within the confirmed bounds. */
export function configErrors(c: BotConfig): string[] {
  const errors = rangeErrors(c as unknown as Record<keyof typeof RANGES, unknown>, RANGES);
  if (c.intent !== "BUY_LONG") errors.push("intent must be BUY_LONG");
  if (c.tif !== "IMMEDIATE_OR_CANCEL") errors.push("tif must be IMMEDIATE_OR_CANCEL");
  if (c.manual !== "AUTOMATIC") errors.push("manual must be AUTOMATIC");
  if (!c.marketSlug) errors.push("marketSlug is empty");
  return errors;
}
