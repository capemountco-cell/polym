import { describe, expect, it } from "vitest";
import { fairAbove, feePer, lockedPairs, realizedVol, sideEdges } from "./fair";

describe("fair value", () => {
  it("matches the worked example: +0.10% lead, sigma 50%, 5 min left -> about 0.742", () => {
    expect(fairAbove(100_100, 100_000, 0.5, 5)).toBeCloseTo(0.742, 2);
    expect(fairAbove(100_100, 100_000, 0.5, 14)).toBeCloseTo(0.651, 2);
  });
  it("is 0.5 at the money and capped near certainty", () => {
    expect(fairAbove(100, 100, 0.5, 10)).toBeCloseTo(0.5, 6);
    expect(fairAbove(110, 100, 0.5, 1)).toBe(0.97);
    expect(fairAbove(90, 100, 0.5, 1)).toBe(0.03);
  });
  it("annualises 1-minute volatility", () => {
    const closes = Array.from({ length: 61 }, (_, i) => 100 * Math.exp((i % 2 ? 1 : -1) * 0.001));
    expect(realizedVol(closes)).toBeGreaterThan(1);
    expect(realizedVol([1, 2, 3])).toBeNull();
  });
});

describe("edges", () => {
  it("prices YES at the ask and NO at 1 - bid, after the fee", () => {
    const [yes, no] = sideEdges(0.742, 0.69, 0.71);
    expect(yes!.edge).toBeCloseTo(0.742 - 0.71 - feePer(0.71), 9);
    expect(no!.price).toBeCloseTo(0.31, 9);
    expect(no!.edge).toBeLessThan(0);
  });
  it("finds ladder pairs that pay at least $1 for less than $1", () => {
    const pairs = lockedPairs([
      { strike: 47000, bid: 0.9, ask: 0.6 }, // crossed on purpose: ask far below the next bid
      { strike: 47100, bid: 0.8, ask: 0.82 },
      { strike: 47200, bid: 0.5, ask: 0.52 },
    ]);
    expect(pairs[0]).toMatchObject({ low: 47000, high: 47100 });
    expect(pairs[0]!.gain).toBeGreaterThan(0.15);
    expect(
      lockedPairs([
        { strike: 1, bid: 0.5, ask: 0.52 },
        { strike: 2, bid: 0.4, ask: 0.42 },
      ]),
    ).toEqual([]);
  });
});
