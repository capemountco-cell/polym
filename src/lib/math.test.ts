import { describe, expect, it } from "vitest";
import { kellyShare, phi, phiInv } from "./math";

describe("normal distribution (ported from edart-api quant.test)", () => {
  it("is correct at known points", () => {
    expect(phi(0)).toBeCloseTo(0.5, 6);
    expect(phi(1.96)).toBeCloseTo(0.975, 3);
    expect(phiInv(0.975)).toBeCloseTo(1.96, 2);
  });
});

describe("Kelly share (ported from edart-api kellyCents test)", () => {
  it("sizes by the edge and is zero without one", () => {
    // edart-api: kellyCents(22, 14, 1519) === 141 cents.
    expect(Math.floor(kellyShare(0.22, 0.14) * 1519)).toBe(141);
    expect(kellyShare(0.62, 0.4)).toBeGreaterThan(0.3);
    expect(kellyShare(0.3, 0.3)).toBe(0);
    expect(kellyShare(0.9, 1)).toBe(0);
  });
});
