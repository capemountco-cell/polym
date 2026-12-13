import { describe, expect, it } from "vitest";
import {
  alignQtyDown,
  ceilCents,
  complement,
  formatPrice,
  inV1Range,
  isAlignedQty,
  isOnTick,
  tickDecimals,
} from "./price";

describe("prices", () => {
  it("checks ticks exactly, including half-cent ticks", () => {
    expect(isOnTick(0.4, 0.01)).toBe(true);
    expect(isOnTick(0.405, 0.01)).toBe(false);
    expect(isOnTick(0.405, 0.005)).toBe(true);
    expect(isOnTick(0.1 + 0.2, 0.01)).toBe(true); // 0.30000000000000004
    expect(isOnTick(0.4, 0)).toBe(false);
  });
  it("keeps v1 prices within 0.01-0.99", () => {
    expect(inV1Range(0.01)).toBe(true);
    expect(inV1Range(0.99)).toBe(true);
    expect(inV1Range(0.995)).toBe(false);
    expect(inV1Range(0)).toBe(false);
  });
  it("formats price.value with the tick's decimals", () => {
    expect(tickDecimals(0.01)).toBe(2);
    expect(tickDecimals(0.005)).toBe(3);
    expect(formatPrice(0.4, 0.01)).toBe("0.40");
    expect(formatPrice(0.405, 0.005)).toBe("0.405");
  });
  it("converts NO prices to YES prices exactly", () => {
    expect(complement(0.83)).toBe(0.17);
    expect(complement(0.17)).toBe(0.83);
  });
});

describe("quantities and money", () => {
  it("aligns quantities to the market minimum", () => {
    expect(isAlignedQty(2, 1)).toBe(true);
    expect(isAlignedQty(1.5, 1)).toBe(false);
    expect(isAlignedQty(0.07, 0.01)).toBe(true);
    expect(isAlignedQty(0, 0.01)).toBe(false);
    expect(alignQtyDown(1.999, 0.01)).toBe(1.99);
    expect(alignQtyDown(0.5, 1)).toBe(0);
  });
  it("rounds worst-case dollars up to whole cents", () => {
    expect(ceilCents(0.8)).toBe(80);
    expect(ceilCents(0.801)).toBe(81);
    expect(ceilCents(0.1 + 0.2)).toBe(30);
  });
});

describe("price strings", () => {
  it("are exact with at least two decimals", async () => {
    const { priceString } = await import("./price");
    expect(priceString(0.4)).toBe("0.40");
    expect(priceString(0.405)).toBe("0.405");
    expect(priceString(0.1 + 0.2)).toBe("0.30");
    expect(priceString(0.07)).toBe("0.07");
  });
});
