// The parameter tables the user confirmed on Dec 13 2026: BTC Up or Down 15m
// and Hourly, and the BTC hourly ladder, under shared caps. Changing any value
// here needs a new written "yes" from the user; startup refuses values out of
// the ranges below, and the order function checks every one before each order.

import { rangeErrors } from "@/lib/ranges";
import type { ManualIndicator, TimeInForce } from "@/exchange/types";

/** Shared by every strategy. */
export const SHARED = {
  /** Orders per start of the bot, all strategies together. */
  maxOrdersPerRun: 5,
  /** All-time spend cap in cents (worst-case cost: price paid plus the maximum fee). Never reset by the bot. */
  spendCapCents: 200,
  /** Seconds between market checks. */
  checkEverySeconds: 30,
  /** Least seconds between two orders (persisted). */
  minSecondsBetweenOrders: 60,
  /** An order more than this many ticks above the best ask of the side bought is refused (a pricing bug). */
  maxTicksAboveAsk: 3,
  /** A market listing a higher taker fee coefficient is refused. */
  maxFeeCoefficient: 0.11,
  tif: "IMMEDIATE_OR_CANCEL" as TimeInForce,
  manual: "AUTOMATIC" as ManualIndicator,
} as const;

export type UpDownSeries = {
  name: string;
  /** Slug = prefix + window start (slugTime). */
  slugPrefix: string;
  /** assetPriceTerms.horizon. */
  horizon: string;
  minutes: number;
};

/** BTC Up or Down: buy YES (Up) when the ask is at or below the trigger. */
export const UPDOWN = {
  series: [
    { name: "BTC Up or Down 15m", slugPrefix: "cpc-btc-updown-15m-", horizon: "15m", minutes: 15 },
    { name: "BTC Up or Down Hourly", slugPrefix: "cpc-btc-updown-1h-", horizon: "1h", minutes: 60 },
  ] as readonly UpDownSeries[],
  triggerAsk: 0.4,
  limitPrice: 0.4,
  quantity: 2,
  /** No new order with less than this left in the window. */
  minSecondsLeft: 60,
  maxOrdersPerWindow: 1,
} as const;

/** BTC hourly ladder (ported from edart-api's hourlyFav, sizing dropped). */
export const LADDER = {
  name: "BTC hourly ladder",
  /** Event slug = prefix + settlement time; it holds every strike. */
  eventPrefix: "btc-above-hr-",
  /** Market slug = prefix + settlement time + "-" + strike. */
  slugPrefix: "cpc-btc-above-hr-",
  horizon: "hourly",
  /** The BTC reference: the start price of the 15m Up/Down window that begins 15 min before settlement. */
  referencePrefix: "cpc-btc-updown-15m-",
  /** The side bought (YES at its ask, NO at 1 - YES bid) must cost from minPrice to maxPrice. */
  minPrice: 0.9,
  maxPrice: 0.95,
  /** The pick is the price closest to this. */
  targetPrice: 0.925,
  /** Buy only with this many seconds left before settlement (14-15 min). */
  minSecondsLeft: 840,
  maxSecondsLeft: 900,
  /** Strike within this share of the BTC reference. */
  strikeBand: 0.02,
  quantity: 1,
  maxOrdersPerHour: 1,
} as const;

export const CONFIG = { shared: SHARED, updown: UPDOWN, ladder: LADDER };
export type BotConfig = typeof CONFIG;

const SHARED_RANGES = {
  maxOrdersPerRun: [1, 5],
  spendCapCents: [1, 200],
  checkEverySeconds: [30, 3600],
  minSecondsBetweenOrders: [60, 86_400],
  maxTicksAboveAsk: [0, 3],
  maxFeeCoefficient: [0, 0.11],
} as const;
const UPDOWN_RANGES = {
  triggerAsk: [0.01, 0.4],
  limitPrice: [0.01, 0.4],
  quantity: [0.01, 2],
  minSecondsLeft: [60, 3600],
  maxOrdersPerWindow: [1, 1],
} as const;
const LADDER_RANGES = {
  minPrice: [0.9, 0.95],
  maxPrice: [0.9, 0.95],
  targetPrice: [0.9, 0.95],
  minSecondsLeft: [840, 900],
  maxSecondsLeft: [840, 900],
  strikeBand: [0.001, 0.02],
  quantity: [0.01, 1],
  maxOrdersPerHour: [1, 1],
} as const;

/** Problems with a config, as messages; empty when it is within the confirmed bounds. */
export function configErrors(c: BotConfig): string[] {
  const e = [
    ...rangeErrors(
      c.shared as unknown as Record<keyof typeof SHARED_RANGES, unknown>,
      SHARED_RANGES,
    ),
    ...rangeErrors(
      c.updown as unknown as Record<keyof typeof UPDOWN_RANGES, unknown>,
      UPDOWN_RANGES,
    ),
    ...rangeErrors(
      c.ladder as unknown as Record<keyof typeof LADDER_RANGES, unknown>,
      LADDER_RANGES,
    ),
  ];
  if (c.shared.tif !== "IMMEDIATE_OR_CANCEL") e.push("tif must be IMMEDIATE_OR_CANCEL");
  if (c.shared.manual !== "AUTOMATIC") e.push("manual must be AUTOMATIC");
  if (c.updown.limitPrice > c.updown.triggerAsk) e.push("updown limitPrice is above triggerAsk");
  if (c.ladder.minPrice > c.ladder.maxPrice) e.push("ladder minPrice is above maxPrice");
  if (c.ladder.minSecondsLeft > c.ladder.maxSecondsLeft)
    e.push("ladder minSecondsLeft is above maxSecondsLeft");
  if (c.updown.series.length === 0) e.push("no Up/Down series");
  for (const s of c.updown.series)
    if (!s.slugPrefix.startsWith("cpc-btc-updown-")) e.push(`series ${s.name} is not BTC Up/Down`);
  return e;
}
