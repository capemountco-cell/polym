// Ported from edart-api guards.test.ts: the same cases, in Polymarket terms
// (70 cents -> 0.70, UP/DOWN -> YES/NO).
import { describe, expect, it } from "vitest";
import type { OrderRequest, Position } from "@/exchange/types";
import {
  BREAKER_PAUSE_MS,
  breakerBlock,
  noteOrder,
  sellWithinHeld,
  withinSizeCap,
  type Breaker,
} from "./guards";

const order = (o: Partial<OrderRequest>): OrderRequest => ({
  marketSlug: "m",
  intent: "BUY_LONG",
  yesPrice: 0.7,
  quantity: 0.7,
  tif: "IMMEDIATE_OR_CANCEL",
  manual: "AUTOMATIC",
  ...o,
});
const pos = (side: Position["side"], contracts: number, price: number): Position => ({
  side,
  contracts,
  cost: contracts * price,
});
const flat = pos("none", 0, 0);
const buy = order({});
const sell = order({ intent: "SELL_LONG", quantity: 1.5, yesPrice: 0.77 });

describe("size cap", () => {
  it("lets a first buy through and refuses a second full one in the same market", () => {
    expect(withinSizeCap(flat, buy, 0.5)).toBe(true);
    expect(withinSizeCap(pos("yes", 0.7, 0.7), buy, 0.5)).toBe(false); // a double buy
    expect(withinSizeCap(pos("yes", 0.2, 0.7), order({ quantity: 0.5 }), 0.5)).toBe(true); // a top-up to one bet
    expect(withinSizeCap(flat, order({ quantity: 3.38, yesPrice: 0.68 }), 0.9)).toBe(true);
    // Held on the OTHER side counts as nothing held on this side.
    expect(withinSizeCap(pos("no", 1, 0.3), order({ quantity: 3.38, yesPrice: 0.68 }), 0.9)).toBe(
      true,
    );
    expect(withinSizeCap(pos("yes", 3, 0.68), order({ quantity: 3.38, yesPrice: 0.68 }), 0.9)).toBe(
      false,
    );
  });
  it("prices a NO buy at 1 - yesPrice", () => {
    // Buy NO at 0.30 (yesPrice 0.70): 2 x 0.30 = 0.60 on top of 0.30 held -> 0.90 <= 1.3 x 0.70
    expect(
      withinSizeCap(
        pos("no", 1, 0.3),
        order({ intent: "BUY_SHORT", yesPrice: 0.7, quantity: 2 }),
        0.7,
      ),
    ).toBe(true);
  });
});

describe("sales within what is held", () => {
  it("trims a sale to the contracts held and refuses one with nothing on that side", () => {
    expect(sellWithinHeld(sell, pos("yes", 1, 0.7), 0.01)).toMatchObject({ quantity: 1 });
    expect(sellWithinHeld(sell, flat, 0.01)).toBeNull();
    expect(sellWithinHeld(sell, pos("no", 1.5, 0.3), 0.01)).toBeNull();
  });
  it("trims to the market minimum and refuses less than one minimum", () => {
    expect(sellWithinHeld(sell, pos("yes", 1.5, 0.7), 1)).toMatchObject({ quantity: 1 });
    expect(sellWithinHeld(sell, pos("yes", 0.5, 0.7), 1)).toBeNull();
  });
});

describe("refusal breaker", () => {
  it("stops after 20 refusals and tries again after the pause", () => {
    const b: Breaker = { refusals: 0, last: null, trippedAt: null };
    for (let i = 0; i < 19; i++)
      noteOrder(b, { placed: false, error: "400: insufficient buying power" });
    expect(breakerBlock(b, 0)).toBeNull();
    noteOrder(b, { placed: false, error: "400: insufficient buying power" });
    expect(breakerBlock(b, 1000)).toContain("refused 20 orders");
    expect(breakerBlock(b, 1000 + BREAKER_PAUSE_MS)).toBeNull();
    noteOrder(b, { placed: true, error: null });
    expect(b.refusals).toBe(0);
  });
});
