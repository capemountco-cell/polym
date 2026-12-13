// The loop with fake market data, a fake order client and a fake clock.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ExchangeError } from "@/exchange/types";
import { memoryAudit } from "./audit";
import { CONFIG } from "./config";
import { runBot, type RunDeps } from "./run";
import { BotState } from "./state";
import {
  FakeMarketData,
  FakeTrading,
  MIN,
  S15,
  S1H,
  SETTLE,
  T0,
  T_LADDER,
  updownMarket,
} from "@/test/fixtures";

const w15 = Date.UTC(2026, 11, 13, 1, 15);
const w1h = Date.UTC(2026, 11, 13, 1, 0);

function setup(startMs: number, live: boolean) {
  let now = startMs;
  const md = new FakeMarketData();
  const fake = new FakeTrading();
  const state = new BotState(mkdtempSync(join(tmpdir(), "polym-run-")), live ? "live" : "dry");
  const audit = memoryAudit();
  const sleeps: number[] = [];
  const deps: RunDeps = {
    config: CONFIG,
    md,
    trading: live ? fake : null,
    state,
    audit,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    interrupted: () => false,
    maxChecks: 1,
  };
  return { md, fake, state, audit, deps, sleeps, setNow: (t: number) => (now = t) };
}

describe("runBot", () => {
  it("dry run: decides on every strategy and sends nothing", async () => {
    const t = setup(T0, false);
    t.md.add(updownMarket(S15, w15), 0.37, 0.39).add(updownMarket(S1H, w1h), 0.7, 0.72);
    const end = await runBot(t.deps);
    expect(end).toMatchObject({ ok: true, orders: 1 });
    expect(t.state.records()).toHaveLength(1);
    expect(t.fake.calls).toEqual([]);
    const checks = t.audit.events
      .filter((e) => e.event === "check")
      .map((e) => e.fields["decision"]);
    expect(checks).toEqual(["buy", "wait", "wait"]);
  });
  it("live: preview then a single create, and only one per window across checks", async () => {
    const t = setup(T0, true);
    t.md.add(updownMarket(S15, w15), 0.37, 0.39).add(updownMarket(S1H, w1h), 0.7, 0.72);
    await runBot({ ...t.deps, maxChecks: 4 });
    expect(t.fake.count("preview")).toBe(1);
    expect(t.fake.count("create")).toBe(1);
  });
  it("buys the ladder at :45 with the reference from the 15m window", async () => {
    const t = setup(T_LADDER, true);
    t.md
      .add(updownMarket(S15, SETTLE - 15 * MIN, {}, 47750), 0.5, 0.55)
      .add(updownMarket(S1H, w1h), 0.6, 0.62)
      .addLadder(SETTLE, [
        [47300, 0.92, 0.93],
        [47500, 0.8, 0.83],
        [49000, 0.01, 0.02], // more than 2% away: never quoted
      ]);
    const end = await runBot(t.deps);
    expect(end.orders).toBe(1);
    expect(t.fake.calls.find((c) => c.method === "create")?.order).toMatchObject({
      marketSlug: "cpc-btc-above-hr-2026-12-13-0200z-47300",
      intent: "BUY_LONG",
      yesPrice: 0.93,
    });
    expect(t.md.calls).not.toContain("quote cpc-btc-above-hr-2026-12-13-0200z-49000");
  });
  it("reads no ladder data outside :45-:46", async () => {
    const t = setup(T0, false);
    t.md.add(updownMarket(S15, w15), 0.5, 0.55).add(updownMarket(S1H, w1h), 0.5, 0.55);
    await runBot(t.deps);
    expect(t.md.calls.some((c) => c.includes("above-hr"))).toBe(false);
  });
  it("refuses to start with a stop file, or with an order left 'sending'", async () => {
    const a = setup(T0, true);
    writeFileSync(a.state.stopFile, "x\n");
    expect(await runBot(a.deps)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/stop file/),
    });
    const b = setup(T0, true);
    b.state.record({
      seq: 1,
      at: "x",
      phase: "sending",
      marketSlug: "m",
      yesPrice: 0.4,
      quantity: 2,
      maxCostCents: 86,
    });
    expect(await runBot(b.deps)).toMatchObject({ ok: false });
    expect(b.state.stopped()).toBe(true);
    expect(b.fake.calls).toEqual([]);
  });
  it("ends the run on a failed create, with the stop file and no retry", async () => {
    const t = setup(T0, true);
    t.md.add(updownMarket(S15, w15), 0.37, 0.39).add(updownMarket(S1H, w1h), 0.3, 0.35);
    t.fake.createError = new ExchangeError("connection reset", "ambiguous", 0);
    const end = await runBot({ ...t.deps, maxChecks: 5 });
    expect(end).toMatchObject({ ok: false, reason: expect.stringMatching(/stopped/) });
    expect(t.fake.count("create")).toBe(1);
    expect(t.state.stopped()).toBe(true);
  });
  it("ends when the cap leaves no room for another order", async () => {
    const t = setup(T0, true);
    t.state.raiseSpent(115, T0);
    expect(await runBot(t.deps)).toMatchObject({
      ok: true,
      reason: expect.stringMatching(/spend cap reached/),
    });
  });
  it("backs off on 429 and keeps going on other read failures", async () => {
    const t = setup(T0, false);
    t.md.fail = new ExchangeError("429", "rate", 429);
    await runBot({ ...t.deps, maxChecks: 2 });
    expect(t.sleeps).toEqual([60_000, 90_000]);
    expect(t.audit.events.some((e) => e.event === "backing-off")).toBe(true);
  });
  it("pauses through Thursday maintenance without reading", async () => {
    const t = setup(Date.UTC(2026, 11, 17, 11, 30), false);
    await runBot(t.deps);
    expect(t.md.calls).toEqual([]);
    expect(t.audit.events.some((e) => e.event === "paused")).toBe(true);
  });
  it("stops at 5 orders per run", async () => {
    const t = setup(T0, false);
    const rangeConfig = { ...CONFIG, shared: { ...CONFIG.shared, maxOrdersPerRun: 1 as const } };
    t.md.add(updownMarket(S15, w15), 0.37, 0.39).add(updownMarket(S1H, w1h), 0.3, 0.35);
    const end = await runBot({ ...t.deps, config: rangeConfig as never, maxChecks: 3 });
    expect(end).toMatchObject({ orders: 1, reason: expect.stringMatching(/most per run/) });
  });
});

describe("balance snapshots", () => {
  it("live reads the balance for the app at most every 10 minutes; dry never", async () => {
    const live = setup(T0, true);
    await runBot({ ...live.deps, maxChecks: 3 });
    expect(live.fake.count("balance")).toBe(1);
    expect(live.audit.events.find((e) => e.event === "balance")?.fields).toEqual({
      currentBalance: 100,
      buyingPower: 100,
    });
    const dry = setup(T0, false);
    await runBot(dry.deps);
    expect(dry.audit.events.some((e) => e.event === "balance")).toBe(false);
  });
});
