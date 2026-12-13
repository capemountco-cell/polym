// Reads the public market data each strategy needs and applies its rule.
// Imports no order code (only market data, the rules, config and windows), so
// the keyless check script uses it too.

import type { MarketData, MarketInfo } from "@/exchange/types";
import type { BotConfig, UpDownSeries } from "./config";
import {
  decideLadder,
  decideUpDown,
  ladderKey,
  ladderReference,
  referenceSlug,
  timeProblem,
  updownPlan,
  type Decision,
  type LadderCandidate,
  type Plan,
} from "./strategy";
import { nextHour, slugTime } from "./windows";

export type Scan = { name: string; plan: Plan | null; decision: Decision; read: number };

export async function scanUpDown(
  c: BotConfig,
  md: MarketData,
  series: UpDownSeries,
  nowMs: number,
): Promise<Scan> {
  const plan = updownPlan(series, nowMs);
  const market = await md.market(plan.slug);
  const quote = await md.quote(plan.slug);
  return {
    name: series.name,
    plan,
    decision: decideUpDown(c, plan, market, quote, nowMs),
    read: 2,
  };
}

/**
 * The ladder settling next. Outside its 14-15 min window it reads nothing,
 * unless `anyTime` (the check script), which prices the pick as if it were time.
 */
export async function scanLadder(
  c: BotConfig,
  md: MarketData,
  nowMs: number,
  anyTime = false,
): Promise<Scan> {
  const name = c.ladder.name;
  const settleMs = nextHour(nowMs);
  const early = timeProblem(c, { kind: "ladder", settleMs, reference: 1 }, nowMs);
  if (early && !anyTime)
    return { name, plan: null, decision: { action: "wait", reason: early }, read: 0 };

  // The reference window starts 15 min before settlement. The check script,
  // before that window has a start price, uses the current 15m window's.
  let ref: MarketInfo | null = null;
  let reason = "";
  try {
    ref = await md.market(referenceSlug(c, settleMs));
  } catch (e) {
    if (!anyTime) throw e;
  }
  let reference: number | null = null;
  if (ref) {
    const r = ladderReference(c, settleMs, ref);
    if ("reference" in r) reference = r.reference;
    else reason = r.reason;
  }
  if (reference === null && anyTime) {
    const cur = await md.market(
      c.ladder.referencePrefix + slugTime(Math.floor(nowMs / 900_000) * 900_000),
    );
    reference = cur.terms?.priceToBeat ?? null;
    reason ||= "no current BTC start price";
  }
  if (reference === null)
    return {
      name,
      plan: null,
      decision: { action: "wait", reason: reason || "no BTC reference" },
      read: 1,
    };

  const plan: Plan & { kind: "ladder" } = { kind: "ladder", settleMs, reference };
  const event = await md.event(c.ladder.eventPrefix + slugTime(settleMs));
  const key = ladderKey(c, settleMs) + "-";
  const near = event.markets.filter((m) => {
    const k = m.terms?.strike ?? Number(m.slug.slice(key.length));
    return m.slug.startsWith(key) && m.open && Math.abs(k / reference - 1) <= c.ladder.strikeBand;
  });
  const cands: LadderCandidate[] = [];
  for (const market of near) cands.push({ market, quote: await md.quote(market.slug) });
  const decision = decideLadder(
    c,
    plan,
    cands,
    anyTime ? settleMs - c.ladder.maxSecondsLeft * 1000 : nowMs,
  );
  return { name, plan, decision, read: 2 + near.length };
}
