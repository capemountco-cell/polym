import { describe, expect, it } from "vitest";
import { maxBuyCostCents, maxTakerFeeCents, takerFeeCents } from "./fees";

describe("fees (docs.polymarket.us/fees.md)", () => {
  it("matches the documented example: 100 contracts at 0.50, theta 0.0695 = $1.74", () => {
    expect(takerFeeCents(100, 0.5)).toBe(174); // 1.7375 -> 1.74
  });
  it("uses banker's rounding at exactly half a cent", () => {
    // 0.0695 * 10 * 0.5 * 0.5 = 0.17375 -> 17 cents (not a half); build an exact half instead:
    expect(takerFeeCents(1, 0.5, 0.1)).toBe(2); // 0.025 -> 0.02 (to even)
    expect(takerFeeCents(1, 0.5, 0.14)).toBe(4); // 0.035 -> 0.04 (to even)
  });
  it("can round small fees down to zero, as the docs say", () => {
    expect(takerFeeCents(1, 0.01)).toBe(0);
  });
  it("worst case: highest coefficient, rounded up", () => {
    // 0.11 * 2 * 0.4 * 0.6 = 0.0528 -> 6 cents
    expect(maxTakerFeeCents(2, 0.4)).toBe(6);
    expect(maxTakerFeeCents(2, 0.4)).toBeGreaterThanOrEqual(takerFeeCents(2, 0.4));
    // 2 contracts at 0.40: 80 cents + 6 cents
    expect(maxBuyCostCents(2, 0.4)).toBe(86);
  });
});
