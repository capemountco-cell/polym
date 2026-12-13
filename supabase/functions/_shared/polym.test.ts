import { describe, expect, it } from "vitest";
import { feeCents, pnl, sameHash, sha256Hex, slugTime, sortBatch } from "./polym";

describe("feed batch", () => {
  it("turns order events into rows, and drops bad items", () => {
    const b = sortBatch({
      events: [
        {
          at: "2026-12-13T01:20:00Z",
          mode: "live",
          event: "sending",
          fields: {
            seq: 3,
            plan: "updown",
            marketSlug: "cpc-btc-updown-15m-2026-12-13-0115z",
            intent: "BUY_LONG",
            yesPrice: 0.4,
            quantity: 2,
            maxCostCents: 86,
          },
        },
        {
          at: "2026-12-13T01:20:01Z",
          mode: "live",
          event: "sent",
          fields: {
            seq: 3,
            plan: "updown",
            marketSlug: "cpc-btc-updown-15m-2026-12-13-0115z",
            intent: "BUY_LONG",
            yesPrice: 0.4,
            quantity: 2,
            maxCostCents: 86,
            id: "o1",
          },
        },
        {
          at: "2026-12-13T01:20:02Z",
          mode: "live",
          event: "order-result",
          fields: { seq: 3, filled: 2, avgPrice: 0.39 },
        },
        {
          at: "2026-12-13T01:30:00Z",
          mode: "live",
          event: "balance",
          fields: { currentBalance: 9.1, buyingPower: 9.1 },
        },
        { at: "not a time", mode: "live", event: "sent", fields: {} },
        { at: "2026-12-13T01:20:00Z", mode: "paper", event: "check", fields: {} },
      ],
    });
    expect(b.events).toHaveLength(4);
    expect(b.orders.map((o) => [o.phase, o.order_id])).toEqual([
      ["sending", null],
      ["sent", "o1"],
    ]);
    expect(b.results).toEqual([{ mode: "live", seq: 3, filled: 2, avg_price: 0.39 }]);
    expect(b.balances).toEqual([
      { at: "2026-12-13T01:30:00Z", current_balance: 9.1, buying_power: 9.1 },
    ]);
  });
  it("ignores a body without events", () => {
    expect(sortBatch(null).events).toEqual([]);
    expect(sortBatch({ events: "x" }).events).toEqual([]);
  });
});

describe("profit", () => {
  const base = {
    intent: "BUY_LONG",
    yes_price: 0.4,
    quantity: 2,
    avg_price: null,
    filled: null,
  } as const;
  it("live YES fill that wins: 2 x $1 minus cost and fee", () => {
    const p = pnl({
      ...base,
      mode: "live",
      phase: "sent",
      filled: 2,
      avg_price: 0.39,
      settlement: 1,
    });
    expect(p).toMatchObject({
      side: "yes",
      contracts: 2,
      costCents: 78 + feeCents(2, 0.39),
      payoutCents: 200,
      won: true,
    });
    expect(p.pnlCents).toBe(200 - p.costCents);
  });
  it("NO (BUY_SHORT) pays when YES settles 0", () => {
    const p = pnl({
      ...base,
      mode: "live",
      intent: "BUY_SHORT",
      yes_price: 0.07,
      quantity: 1,
      phase: "sent",
      filled: 1,
      avg_price: 0.07,
      settlement: 0,
    });
    expect(p).toMatchObject({ side: "no", paid: 0.93, payoutCents: 100, won: true });
  });
  it("unfilled or failed orders count as zero; unsettled as unknown", () => {
    expect(pnl({ ...base, mode: "live", phase: "sent", filled: 0, settlement: 1 }).pnlCents).toBe(
      0,
    );
    expect(pnl({ ...base, mode: "live", phase: "failed", settlement: null }).pnlCents).toBe(0);
    expect(
      pnl({ ...base, mode: "live", phase: "sent", filled: 2, settlement: null }),
    ).toMatchObject({ pnlCents: null, won: null });
  });
  it("paper orders fill in full at the limit", () => {
    expect(pnl({ ...base, mode: "dry", phase: "would-send", settlement: 0 })).toMatchObject({
      contracts: 2,
      payoutCents: 0,
      won: false,
    });
  });
  it("API fee uses theta 0.0695 with banker's rounding", () => {
    expect(feeCents(2, 0.4)).toBe(3); // 3.336
    expect(feeCents(1, 0.95)).toBe(0); // 0.33
  });
});

describe("tokens and slugs", () => {
  it("hashes and compares", async () => {
    const h = await sha256Hex("abc");
    expect(h).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sameHash(h, h)).toBe(true);
    expect(sameHash(h, h.replace("a", "b"))).toBe(false);
  });
  it("formats slug times", () =>
    expect(slugTime(Date.UTC(2026, 11, 13, 1, 15))).toBe("2026-12-13-0115z"));
});
