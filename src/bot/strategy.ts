// The trading rules, pure: from markets, their top of book and the time, what
// to do. Imports no order code, so the keyless check script can use it.
//
// - Up/Down (15m and Hourly): buy YES (Up) at the limit when the ask is at or
//   below the trigger, at most once per window, not in the last minute.
// - Hourly ladder (from edart-api's pickFavourite): with 14-15 min left, the
//   strike within 2% of BTC whose YES ask or NO price (1 - YES bid) is
//   0.90-0.95, closest to 0.925. Bought at the price seen, never above 0.95.
// Never uses the last trade price.

import { pricePaid, type MarketInfo, type OrderRequest, type Quote } from "@/exchange/types";
import { maxBuyCostCents } from "@/lib/fees";
import { isOnTick, toMicros } from "@/lib/price";
import type { BotConfig, UpDownSeries } from "./config";
import { secondsUntil, slugTime, sameInstant, windowStartOf } from "./windows";

export type Plan =
  | { kind: "updown"; series: UpDownSeries; windowStartMs: number; slug: string }
  | { kind: "ladder"; settleMs: number; reference: number };

export type Decision =
  | { action: "wait"; reason: string }
  | {
      action: "buy";
      reason: string;
      plan: Plan;
      market: MarketInfo;
      quote: Quote;
      order: OrderRequest;
      maxCostCents: number;
    };

const MIN = 60_000;
const UP_DOWN = "ASSET_PRICE_MARKET_TYPE_UP_DOWN";
const ABOVE_BELOW = "ASSET_PRICE_MARKET_TYPE_ABOVE_BELOW";
const wait = (reason: string): Decision => ({ action: "wait", reason });
const fmt = (n: number) => n.toFixed(n * 100 === Math.round(n * 100) ? 2 : 3);

/** The Up/Down window of a series that contains now. */
export function updownPlan(series: UpDownSeries, nowMs: number): Plan & { kind: "updown" } {
  const windowStartMs = windowStartOf(nowMs, series.minutes);
  return {
    kind: "updown",
    series,
    windowStartMs,
    slug: series.slugPrefix + slugTime(windowStartMs),
  };
}

/** The slug of the 15m Up/Down window whose start price is the ladder's BTC reference. */
export const referenceSlug = (c: BotConfig, settleMs: number): string =>
  c.ladder.referencePrefix + slugTime(settleMs - 15 * MIN);

/** Slug prefix of every ladder market settling at settleMs (strike follows after "-"). */
export const ladderKey = (c: BotConfig, settleMs: number): string =>
  c.ladder.slugPrefix + slugTime(settleMs);

/** Orders of a plan's window are those whose slug is this key, or starts with it plus "-". */
export const windowKey = (c: BotConfig, plan: Plan): string =>
  plan.kind === "updown" ? plan.slug : ladderKey(c, plan.settleMs);

export const inWindow = (key: string, slug: string): boolean =>
  slug === key || slug.startsWith(key + "-");

/**
 * The BTC reference for the ladder: priceToBeat of the 15m Up/Down window that
 * starts 15 min before settlement, after checking it is that window. A reason
 * string when it can't be used.
 */
export function ladderReference(
  c: BotConfig,
  settleMs: number,
  ref: MarketInfo,
): { reference: number } | { reason: string } {
  const t = ref.terms;
  if (ref.slug !== referenceSlug(c, settleMs))
    return { reason: `reference ${ref.slug} is the wrong window` };
  if (!t || t.marketType !== UP_DOWN || t.symbol !== "btc")
    return { reason: "reference market is not BTC Up/Down" };
  if (!sameInstant(t.windowStart, settleMs - 15 * MIN) || !sameInstant(t.windowEnd, settleMs))
    return { reason: "reference window times don't match its slug" };
  if (t.priceToBeat === null || t.priceToBeat <= 0)
    return { reason: "reference start price is not set yet" };
  return { reference: t.priceToBeat };
}

/**
 * What the market itself must be for a plan: the right slug and kind, open,
 * window times matching the slug, tick, minimum and fee listed. Null when fine.
 */
export function marketProblem(c: BotConfig, plan: Plan, m: MarketInfo): string | null {
  const t = m.terms;
  if (plan.kind === "updown") {
    if (m.slug !== plan.slug) return `market ${m.slug} is not ${plan.slug}`;
    if (!t || t.marketType !== UP_DOWN) return "not an Up/Down market";
    if (t.horizon !== plan.series.horizon)
      return `horizon ${t.horizon} is not ${plan.series.horizon}`;
    if (!sameInstant(t.windowStart, plan.windowStartMs))
      return "window start doesn't match the slug";
    if (!sameInstant(t.windowEnd, plan.windowStartMs + plan.series.minutes * MIN))
      return "window end doesn't match the slug";
  } else {
    if (!m.slug.startsWith(ladderKey(c, plan.settleMs) + "-"))
      return `market ${m.slug} is not in the ${slugTime(plan.settleMs)} ladder`;
    if (!t || t.marketType !== ABOVE_BELOW) return "not an above/below market";
    if (t.horizon !== c.ladder.horizon) return `horizon ${t.horizon} is not ${c.ladder.horizon}`;
    if (!sameInstant(t.windowEnd, plan.settleMs)) return "settlement time doesn't match the slug";
    if (t.strike === null || !m.slug.endsWith(`-${t.strike}`))
      return "strike doesn't match the slug";
    if (Math.abs(t.strike / plan.reference - 1) > c.ladder.strikeBand + 1e-12)
      return `strike ${t.strike} is more than ${c.ladder.strikeBand * 100}% from BTC ${plan.reference}`;
  }
  if (t.symbol !== "btc") return `asset ${t.symbol} is not btc`;
  if (m.yesIsLong !== true) return "the market doesn't say Yes is the long side";
  if (!m.open) return `market is not open (${m.status})`;
  if (m.tick === null) return "the market gives no tick size";
  if (m.minQty === null) return "the market gives no minimum quantity";
  if (m.feeCoefficient === null) return "the market lists no fee coefficient";
  if (m.feeCoefficient > c.shared.maxFeeCoefficient + 1e-12)
    return `fee coefficient ${m.feeCoefficient} is above ${c.shared.maxFeeCoefficient}`;
  return null;
}

/** Whether there is still time to buy in this plan's window; null when there is. */
export function timeProblem(c: BotConfig, plan: Plan, nowMs: number): string | null {
  if (plan.kind === "updown") {
    const left = Math.floor((plan.windowStartMs + plan.series.minutes * MIN - nowMs) / 1000);
    if (nowMs < plan.windowStartMs) return "window hasn't started";
    if (left < c.updown.minSecondsLeft)
      return `${left} s left in the window; the least is ${c.updown.minSecondsLeft} s`;
    return null;
  }
  const left = secondsUntil(new Date(plan.settleMs).toISOString(), nowMs) ?? -1;
  if (left < c.ladder.minSecondsLeft || left > c.ladder.maxSecondsLeft)
    return `${left} s to settlement; the ladder buys only with ${c.ladder.minSecondsLeft}-${c.ladder.maxSecondsLeft} s left`;
  return null;
}

function order(
  c: BotConfig,
  slug: string,
  intent: OrderRequest["intent"],
  yesPrice: number,
  quantity: number,
): OrderRequest {
  return {
    marketSlug: slug,
    intent,
    yesPrice,
    quantity,
    tif: c.shared.tif,
    manual: c.shared.manual,
  };
}

/** Up/Down: buy YES (Up) at the limit when the best ask is at or below the trigger. */
export function decideUpDown(
  c: BotConfig,
  plan: Plan & { kind: "updown" },
  market: MarketInfo,
  quote: Quote,
  nowMs: number,
): Decision {
  const bad = marketProblem(c, plan, market) ?? timeProblem(c, plan, nowMs);
  if (bad) return wait(bad);
  if (quote.slug !== market.slug) return wait("quote is for another market");
  if (quote.bestAsk === null) return wait("no ask on the book");
  if (quote.bestAsk > c.updown.triggerAsk + 1e-9)
    return wait(`best ask ${fmt(quote.bestAsk)} is above ${fmt(c.updown.triggerAsk)}`);
  const o = order(c, market.slug, "BUY_LONG", c.updown.limitPrice, c.updown.quantity);
  return {
    action: "buy",
    reason: `${plan.series.name}: best ask ${fmt(quote.bestAsk)} is at or below ${fmt(c.updown.triggerAsk)}`,
    plan,
    market,
    quote,
    order: o,
    maxCostCents: maxBuyCostCents(o.quantity, pricePaid(o)),
  };
}

export type LadderCandidate = { market: MarketInfo; quote: Quote };
export type LadderPick = {
  market: MarketInfo;
  quote: Quote;
  side: "yes" | "no";
  /** Price of the side bought. */
  price: number;
};

/**
 * edart-api's pickFavourite: every strike within the band, YES at its ask or
 * NO at 1 - YES bid, priced minPrice-maxPrice, closest to targetPrice.
 * Ties go to the lower strike, then YES.
 */
export function pickLadder(
  c: BotConfig,
  plan: Plan & { kind: "ladder" },
  cands: LadderCandidate[],
): LadderPick | null {
  const ok: LadderPick[] = [];
  for (const { market, quote } of cands) {
    if (marketProblem(c, plan, market) || quote.slug !== market.slug) continue;
    const tick = market.tick!;
    if (quote.bestAsk !== null && isOnTick(quote.bestAsk, tick))
      ok.push({ market, quote, side: "yes", price: quote.bestAsk });
    if (quote.bestBid !== null && isOnTick(quote.bestBid, tick))
      ok.push({ market, quote, side: "no", price: (1e6 - toMicros(quote.bestBid)) / 1e6 });
  }
  const inBand = ok.filter(
    (x) => x.price >= c.ladder.minPrice - 1e-9 && x.price <= c.ladder.maxPrice + 1e-9,
  );
  const dist = (x: LadderPick) => Math.abs(toMicros(x.price) - toMicros(c.ladder.targetPrice));
  inBand.sort(
    (a, b) =>
      dist(a) - dist(b) ||
      (a.market.terms!.strike ?? 0) - (b.market.terms!.strike ?? 0) ||
      (a.side === "yes" ? -1 : 1) - (b.side === "yes" ? -1 : 1),
  );
  return inBand[0] ?? null;
}

/** The ladder: the pick, bought at the price seen (YES: BUY_LONG at the ask; NO: BUY_SHORT at YES price = bid). */
export function decideLadder(
  c: BotConfig,
  plan: Plan & { kind: "ladder" },
  cands: LadderCandidate[],
  nowMs: number,
): Decision {
  const late = timeProblem(c, plan, nowMs);
  if (late) return wait(late);
  const pick = pickLadder(c, plan, cands);
  if (!pick)
    return wait(
      `no strike within ${c.ladder.strikeBand * 100}% of ${plan.reference} has a side at ${fmt(c.ladder.minPrice)}-${fmt(c.ladder.maxPrice)} (${cands.length} checked)`,
    );
  const o =
    pick.side === "yes"
      ? order(c, pick.market.slug, "BUY_LONG", pick.price, c.ladder.quantity)
      : order(c, pick.market.slug, "BUY_SHORT", pick.quote.bestBid!, c.ladder.quantity);
  return {
    action: "buy",
    reason: `${c.ladder.name}: ${pick.side.toUpperCase()} on strike ${pick.market.terms!.strike} at ${fmt(pick.price)} (BTC ref ${plan.reference})`,
    plan,
    market: pick.market,
    quote: pick.quote,
    order: o,
    maxCostCents: maxBuyCostCents(o.quantity, pricePaid(o)),
  };
}
