// The one order function, with a fake order client: no network, no keys.
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { ExchangeError } from "@/exchange/types";
import { memoryAudit } from "./audit";
import { CONFIG } from "./config";
import { FatalStop, isLive, refusal, sendOrder, type Buy } from "./orders";
import { BotState, StateError } from "./state";
import { windowStartOf } from "./windows";
import { decideLadder, decideUpDown, updownPlan } from "./strategy";
import {
  FakeTrading,
  MIN,
  S15,
  SETTLE,
  T0,
  T_LADDER,
  ladderMarket,
  quote,
  updownMarket,
} from "@/test/fixtures";

const c = CONFIG;
const w15 = Date.UTC(2026, 11, 13, 1, 15);
let root: string;
let state: BotState;
let audit: ReturnType<typeof memoryAudit>;
let fake: FakeTrading;

const upBuy = (ask = 0.39, nowMs = T0): Buy => {
  const m = updownMarket(S15, windowStartOf(nowMs, 15));
  const d = decideUpDown(c, updownPlan(S15, nowMs), m, quote(m.slug, 0.37, ask), nowMs);
  if (d.action !== "buy") throw new Error(d.reason);
  return d;
};
const ladderBuy = (): Buy => {
  const market = ladderMarket(SETTLE, 47300);
  const d = decideLadder(
    c,
    { kind: "ladder", settleMs: SETTLE, reference: 47750 },
    [{ market, quote: quote(market.slug, 0.92, 0.93) }],
    T_LADDER,
  );
  if (d.action !== "buy") throw new Error(d.reason);
  return d;
};
const ctx = (over: Partial<Parameters<typeof sendOrder>[0]> = {}) => ({
  config: c,
  state,
  audit,
  trading: fake as FakeTrading | null,
  ordersThisRun: 0,
  nowMs: T0,
  ...over,
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "polym-orders-"));
  state = new BotState(root, "live");
  audit = memoryAudit();
  fake = new FakeTrading();
});

describe("live switch", () => {
  it("is live only when POLYMARKET_LIVE_TRADING is exactly 1", () => {
    expect(isLive({})).toBe(false);
    expect(isLive({ POLYMARKET_LIVE_TRADING: "true" })).toBe(false);
    expect(isLive({ POLYMARKET_LIVE_TRADING: "1" })).toBe(true);
  });
});

describe("dry run", () => {
  it("logs the order, saves the worst case, and touches no order client", async () => {
    const dry = new BotState(root, "dry");
    const out = await sendOrder(ctx({ state: dry, trading: null }), upBuy());
    expect(out).toEqual({ status: "dry-run", maxCostCents: 86 });
    expect(dry.spentCents()).toBe(86);
    expect(dry.records()[0]).toMatchObject({
      phase: "would-send",
      plan: "updown",
      yesPrice: 0.4,
      quantity: 2,
    });
    expect(audit.events.map((e) => e.event)).toContain("would-send");
    expect(fake.calls).toEqual([]);
  });
});

describe("live", () => {
  it("checks buying power, previews, saves the total, then creates once", async () => {
    const out = await sendOrder(ctx(), upBuy());
    expect(out).toMatchObject({ status: "sent", id: "o1", maxCostCents: 86 });
    expect(fake.calls.map((x) => x.method)).toEqual(["balance", "preview", "create", "order"]);
    expect(state.spentCents()).toBe(86);
    expect(state.records().map((r) => r.phase)).toEqual(["sending", "sent"]);
  });
  it("saves the spend total before the order goes out", async () => {
    let seen = -1;
    fake.create = async (o) => {
      seen = state.spentCents();
      fake.calls.push({ method: "create", order: o });
      return { id: "x" };
    };
    await sendOrder(ctx(), upBuy());
    expect(seen).toBe(86);
  });
  it("on a create error or timeout: stop file, FatalStop, never retried", async () => {
    fake.createError = new ExchangeError("timed out", "ambiguous", 408);
    await expect(sendOrder(ctx(), upBuy())).rejects.toBeInstanceOf(FatalStop);
    expect(fake.count("create")).toBe(1);
    expect(state.stopped()).toBe(true);
    expect(readFileSync(state.stopFile, "utf8")).toMatch(/timed out/);
    expect(state.spentCents()).toBe(86); // not lowered
    expect(state.records().map((r) => r.phase)).toEqual(["sending", "failed"]);
    await expect(sendOrder(ctx({ nowMs: T0 + 5 * MIN }), upBuy())).rejects.toBeInstanceOf(
      FatalStop,
    );
    expect(fake.count("create")).toBe(1);
  });
  it("skips (no create) when the preview fails", async () => {
    fake.previewError = new ExchangeError("bad", "rejected", 400);
    expect(await sendOrder(ctx(), upBuy())).toMatchObject({ status: "skipped" });
    expect(fake.count("create")).toBe(0);
    expect(state.spentCents()).toBe(0);
  });
  it("stops on an auth error before sending", async () => {
    fake.balanceError = new ExchangeError("401", "auth", 401);
    await expect(sendOrder(ctx(), upBuy())).rejects.toBeInstanceOf(FatalStop);
    expect(state.stopped()).toBe(true);
    expect(fake.count("create")).toBe(0);
  });
  it("skips when buying power is below the worst case", async () => {
    fake.buyingPower = 0.85;
    expect(await sendOrder(ctx(), upBuy())).toMatchObject({
      status: "skipped",
      reason: expect.stringMatching(/buying power/),
    });
    expect(fake.count("create")).toBe(0);
  });
  it("sends a ladder NO/YES pick at the ask seen", async () => {
    const out = await sendOrder(ctx({ nowMs: T_LADDER }), ladderBuy());
    expect(out).toMatchObject({ status: "sent", maxCostCents: 94 });
    expect(fake.calls.find((x) => x.method === "create")?.order).toMatchObject({
      intent: "BUY_LONG",
      yesPrice: 0.93,
      quantity: 1,
    });
    expect(state.records()[0]).toMatchObject({ plan: "ladder" });
  });
});

describe("limits before every order", () => {
  it("stop file blocks everything", async () => {
    writeFileSync(state.stopFile, "manual\n");
    await expect(sendOrder(ctx(), upBuy())).rejects.toBeInstanceOf(FatalStop);
    expect(fake.calls).toEqual([]);
  });
  it("$2.00 all-time cap, kept across restarts", async () => {
    await sendOrder(ctx(), upBuy());
    const later = new BotState(root, "live");
    const t2 = T0 + 16 * MIN;
    expect(await sendOrder(ctx({ state: later, nowMs: t2 }), upBuy(0.39, t2))).toMatchObject({
      status: "sent",
    });
    const t3 = T0 + 32 * MIN;
    const third = await sendOrder(
      ctx({ state: new BotState(root, "live"), nowMs: t3 }),
      upBuy(0.39, t3),
    );
    expect(third).toMatchObject({
      status: "skipped",
      reason: expect.stringMatching(/172c spent \+ 86c/),
    });
    expect(fake.count("create")).toBe(2);
  });
  it("refuses when the saved total plus the worst case passes $2.00", async () => {
    state.raiseSpent(150, T0);
    expect(await sendOrder(ctx(), upBuy())).toMatchObject({
      status: "skipped",
      reason: expect.stringMatching(/spend cap/),
    });
    expect(fake.count("create")).toBe(0);
  });
  it("stops if the spend file can't be read, and never lowers it", async () => {
    writeFileSync(join(state.dir, "spend.json"), "{not json");
    await expect(sendOrder(ctx(), upBuy())).rejects.toBeInstanceOf(StateError);
    expect(fake.count("create")).toBe(0);
    const s2 = new BotState(mkdtempSync(join(tmpdir(), "polym-s2-")), "live");
    s2.raiseSpent(86, T0);
    expect(() => s2.raiseSpent(10, T0)).toThrow(/lower/);
  });
  it("keeps 60 s between orders, from disk", async () => {
    state.markOrderTime(T0 - 30_000);
    expect(await sendOrder(ctx(), upBuy())).toMatchObject({
      status: "skipped",
      reason: expect.stringMatching(/last order/),
    });
  });
  it("one order per Up/Down window", async () => {
    await sendOrder(ctx(), upBuy());
    const again = await sendOrder(
      ctx({ nowMs: T0 + 2 * MIN, ordersThisRun: 1 }),
      upBuy(0.39, T0 + 2 * MIN),
    );
    expect(again).toMatchObject({
      status: "skipped",
      reason: expect.stringMatching(/already an order in this window/),
    });
    expect(fake.count("create")).toBe(1);
  });
  it("one ladder order per hour", async () => {
    await sendOrder(ctx({ nowMs: T_LADDER }), ladderBuy());
    const again = await sendOrder(ctx({ nowMs: T_LADDER + 61_000, ordersThisRun: 1 }), ladderBuy());
    expect(again).toMatchObject({ status: "skipped" });
  });
  it("5 orders per run", async () => {
    expect(await sendOrder(ctx({ ordersThisRun: 5 }), upBuy())).toMatchObject({
      status: "skipped",
      reason: expect.stringMatching(/5 orders this run/),
    });
  });
  it("no new Up/Down order with under 60 s left", () => {
    const b = upBuy();
    expect(refusal(c, b.plan, b.market, b.quote, b.order, 0, 0, w15 + 15 * MIN - 30_000)).toMatch(
      /s left/,
    );
  });
});

describe("refusal: every table value", () => {
  const b = upBuy();
  const r = (
    o: Partial<Buy["order"]> = {},
    m: Partial<Buy["market"]> = {},
    q: Partial<Buy["quote"]> = {},
  ) =>
    refusal(c, b.plan, { ...b.market, ...m }, { ...b.quote, ...q }, { ...b.order, ...o }, 0, 0, T0);
  it("accepts the confirmed order", () => expect(r()).toBeNull());
  it("refuses anything else", () => {
    expect(r({ yesPrice: 0.41 })).toMatch(/confirmed 0.4/);
    expect(r({ quantity: 3 })).toMatch(/above 2/);
    expect(r({ intent: "BUY_SHORT" })).toMatch(/YES|ask|Up/);
    expect(r({ tif: "GOOD_TILL_CANCEL" })).toMatch(/immediate/);
    expect(r({ manual: "MANUAL" })).toMatch(/AUTOMATIC/);
    expect(r({ quantity: 1.005 })).toMatch(/multiple/);
    expect(r({}, { open: false, status: "MARKET_STATUS_CLOSED" })).toMatch(/not open/);
    expect(r({}, { tick: 0.03 })).toMatch(/tick/);
    expect(r({}, {}, { bestAsk: 0.41 })).toMatch(/trigger/);
    expect(r({}, {}, { bestAsk: null })).toMatch(/no ask/);
    expect(r({}, {}, { bestAsk: 0.35 })).toMatch(/ticks above/);
    expect(r({ marketSlug: "other" })).toMatch(/same market/);
  });
  it("ladder: refuses prices off the ask seen or outside 0.90-0.95", () => {
    const l = ladderBuy();
    const lr = (o: Partial<Buy["order"]>, q: Partial<Buy["quote"]> = {}) =>
      refusal(c, l.plan, l.market, { ...l.quote, ...q }, { ...l.order, ...o }, 0, 0, T_LADDER);
    expect(lr({})).toBeNull();
    expect(lr({ yesPrice: 0.92 })).toMatch(/not the ask seen/);
    expect(lr({ yesPrice: 0.96 }, { bestAsk: 0.96 })).toMatch(/outside/);
    expect(lr({ quantity: 2 })).toMatch(/above 1/);
    expect(refusal(c, l.plan, l.market, l.quote, l.order, 0, 0, T_LADDER - 2 * MIN)).toMatch(
      /840-900/,
    );
  });
});

describe("restarts", () => {
  it("an order left in 'sending' is reported as unfinished", () => {
    state.record({
      seq: 1,
      at: "x",
      phase: "sending",
      marketSlug: "m",
      yesPrice: 0.4,
      quantity: 2,
      maxCostCents: 86,
    });
    expect(state.unfinished()).toHaveLength(1);
    expect(existsSync(state.stopFile)).toBe(false);
  });
});
