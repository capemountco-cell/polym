import { describe, expect, it } from "vitest";
import { CONFIG } from "./config";
import {
  decideLadder,
  decideUpDown,
  ladderReference,
  marketProblem,
  pickLadder,
  updownPlan,
  type Plan,
} from "./strategy";
import {
  MIN,
  S15,
  S1H,
  SETTLE,
  T0,
  T_LADDER,
  ladderMarket,
  quote,
  updownMarket,
} from "@/test/fixtures";

const c = CONFIG;
const w15 = Date.UTC(2026, 11, 13, 1, 15);
const w1h = Date.UTC(2026, 11, 13, 1, 0);
const ladderPlan: Plan & { kind: "ladder" } = {
  kind: "ladder",
  settleMs: SETTLE,
  reference: 47750,
};

describe("Up/Down rule", () => {
  const plan = updownPlan(S15, T0);
  const m = updownMarket(S15, w15);
  it("names the window running now", () => {
    expect(plan.slug).toBe("cpc-btc-updown-15m-2026-12-13-0115z");
    expect(updownPlan(S1H, T0).slug).toBe("cpc-btc-updown-1h-2026-12-13-0100z");
  });
  it("buys 2 YES at 0.40 IOC when the ask is 0.40 or less", () => {
    const d = decideUpDown(c, plan, m, quote(m.slug, 0.37, 0.39), T0);
    expect(d.action).toBe("buy");
    if (d.action !== "buy") return;
    expect(d.order).toEqual({
      marketSlug: m.slug,
      intent: "BUY_LONG",
      yesPrice: 0.4,
      quantity: 2,
      tif: "IMMEDIATE_OR_CANCEL",
      manual: "AUTOMATIC",
    });
    expect(d.maxCostCents).toBe(86);
  });
  it("waits when the ask is above 0.40 or missing, and ignores the last trade", () => {
    expect(decideUpDown(c, plan, m, quote(m.slug, 0.4, 0.41), T0).action).toBe("wait");
    const q = { ...quote(m.slug, 0.3, null), lastTrade: 0.2 };
    expect(decideUpDown(c, plan, m, q, T0)).toMatchObject({
      action: "wait",
      reason: "no ask on the book",
    });
  });
  it("waits in the last 60 s of a window", () => {
    const late = w15 + 15 * MIN - 59_000;
    expect(decideUpDown(c, updownPlan(S15, late), m, quote(m.slug, 0.3, 0.35), late)).toMatchObject(
      {
        action: "wait",
        reason: expect.stringMatching(/s left in the window/),
      },
    );
  });
  it("refuses markets that are not the window in the slug", () => {
    const wrongTimes = updownMarket(S15, w15 - 15 * MIN, { slug: m.slug });
    expect(marketProblem(c, plan, wrongTimes)).toMatch(/window start/);
    expect(marketProblem(c, plan, { ...m, open: false, status: "MARKET_STATUS_HALTED" })).toMatch(
      /not open/,
    );
    expect(marketProblem(c, plan, { ...m, tick: null })).toMatch(/tick/);
    expect(marketProblem(c, plan, { ...m, minQty: null })).toMatch(/minimum/);
    expect(marketProblem(c, plan, { ...m, feeCoefficient: 0.2 })).toMatch(/fee coefficient/);
    expect(marketProblem(c, plan, { ...m, feeCoefficient: null })).toMatch(/fee/);
    expect(marketProblem(c, plan, { ...m, yesIsLong: null })).toMatch(/long side/);
    expect(marketProblem(c, plan, { ...m, terms: { ...m.terms!, symbol: "eth" } })).toMatch(/btc/);
    expect(marketProblem(c, plan, updownMarket(S1H, w1h))).toMatch(/is not/);
  });
});

describe("ladder rule (edart-api's pickFavourite)", () => {
  const cand = (k: number, bid: number | null, ask: number | null) => {
    const market = ladderMarket(SETTLE, k);
    return { market, quote: quote(market.slug, bid, ask) };
  };
  it("takes YES at its ask or NO at 1 - bid, priced 0.90-0.95, closest to 0.925", () => {
    const pick = pickLadder(c, ladderPlan, [
      cand(47000, 0.96, 0.97), // YES 0.97 too dear; NO 0.04
      cand(47200, 0.9, 0.91), // YES 0.91 (0.015 off)
      cand(47300, 0.92, 0.93), // YES 0.93 (0.005 off)  <- pick
      cand(48200, 0.06, 0.08), // NO 0.94 (0.015 off)
    ]);
    expect(pick).toMatchObject({ side: "yes", price: 0.93 });
    expect(pick?.market.terms?.strike).toBe(47300);
  });
  it("buys NO as BUY_SHORT at YES price = bid, paying 1 - bid", () => {
    const d = decideLadder(c, ladderPlan, [cand(48200, 0.07, 0.09)], T_LADDER);
    expect(d.action).toBe("buy");
    if (d.action !== "buy") return;
    expect(d.order).toMatchObject({ intent: "BUY_SHORT", yesPrice: 0.07, quantity: 1 });
    expect(d.maxCostCents).toBe(94);
  });
  it("skips strikes more than 2% from the reference", () => {
    expect(
      pickLadder(c, ladderPlan, [cand(46700, 0.92, 0.93), cand(48800, 0.07, 0.08)]),
    ).toBeNull();
  });
  it("only buys with 14-15 minutes left", () => {
    const cs = [cand(47300, 0.92, 0.93)];
    expect(decideLadder(c, ladderPlan, cs, SETTLE - 901_000).action).toBe("wait");
    expect(decideLadder(c, ladderPlan, cs, SETTLE - 900_000).action).toBe("buy");
    expect(decideLadder(c, ladderPlan, cs, SETTLE - 840_000).action).toBe("buy");
    expect(decideLadder(c, ladderPlan, cs, SETTLE - 839_000).action).toBe("wait");
  });
  it("waits when nothing is priced 0.90-0.95", () => {
    expect(decideLadder(c, ladderPlan, [cand(47300, 0.5, 0.52)], T_LADDER).action).toBe("wait");
  });
  it("refuses a strike whose slug and terms disagree, or another hour", () => {
    const m = ladderMarket(SETTLE, 47300);
    expect(marketProblem(c, ladderPlan, { ...m, terms: { ...m.terms!, strike: 47400 } })).toMatch(
      /strike/,
    );
    expect(marketProblem(c, ladderPlan, ladderMarket(SETTLE + 60 * MIN, 47300))).toMatch(/ladder/);
  });
  it("reads the BTC reference from the 15m window starting at :45", () => {
    const ref = updownMarket(S15, SETTLE - 15 * MIN, {}, 47810.5);
    expect(ladderReference(c, SETTLE, ref)).toEqual({ reference: 47810.5 });
    expect(
      ladderReference(c, SETTLE, updownMarket(S15, SETTLE - 15 * MIN, {}, null)),
    ).toMatchObject({
      reason: expect.stringMatching(/not set/),
    });
    expect(ladderReference(c, SETTLE, updownMarket(S15, SETTLE - 30 * MIN))).toMatchObject({
      reason: expect.stringMatching(/wrong window/),
    });
  });
});
