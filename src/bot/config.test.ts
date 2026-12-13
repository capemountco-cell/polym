import { describe, expect, it } from "vitest";
import { CONFIG, configErrors } from "./config";
import { cheapestOrderCents } from "./run";
import { maxBuyCostCents } from "@/lib/fees";

describe("config: the confirmed tables", () => {
  it("is within its bounds", () => expect(configErrors(CONFIG)).toEqual([]));
  it("holds the confirmed values", () => {
    expect(CONFIG.shared).toMatchObject({
      maxOrdersPerRun: 5,
      spendCapCents: 200,
      checkEverySeconds: 30,
      minSecondsBetweenOrders: 60,
      maxTicksAboveAsk: 3,
      tif: "IMMEDIATE_OR_CANCEL",
      manual: "AUTOMATIC",
    });
    expect(CONFIG.updown).toMatchObject({
      triggerAsk: 0.4,
      limitPrice: 0.4,
      quantity: 2,
      minSecondsLeft: 60,
      maxOrdersPerWindow: 1,
    });
    expect(CONFIG.updown.series.map((s) => s.slugPrefix)).toEqual([
      "cpc-btc-updown-15m-",
      "cpc-btc-updown-1h-",
    ]);
    expect(CONFIG.ladder).toMatchObject({
      minPrice: 0.9,
      maxPrice: 0.95,
      minSecondsLeft: 840,
      maxSecondsLeft: 900,
      strikeBand: 0.02,
      quantity: 1,
      maxOrdersPerHour: 1,
    });
  });
  it("refuses values outside the table", () => {
    const more = { ...CONFIG, shared: { ...CONFIG.shared, spendCapCents: 201 } };
    expect(configErrors(more as never).join()).toMatch(/spendCapCents/);
    const bigger = { ...CONFIG, ladder: { ...CONFIG.ladder, quantity: 2 } };
    expect(configErrors(bigger as never).join()).toMatch(/quantity/);
    const pricier = { ...CONFIG, ladder: { ...CONFIG.ladder, maxPrice: 0.97 } };
    expect(configErrors(pricier as never).join()).toMatch(/maxPrice/);
  });
  it("worst cases: Up/Down 86c, ladder 96c at 0.95", () => {
    expect(maxBuyCostCents(2, 0.4)).toBe(86);
    expect(maxBuyCostCents(1, 0.95)).toBe(96);
    expect(cheapestOrderCents(CONFIG)).toBe(86);
  });
});
