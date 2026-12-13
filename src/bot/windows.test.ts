import { describe, expect, it } from "vitest";
import { inMaintenance, nextHour, secondsUntil, slugTime, windowStartOf } from "./windows";

describe("windows", () => {
  const t = Date.UTC(2026, 11, 13, 1, 19, 59);
  it("formats slug times in UTC", () => {
    expect(slugTime(Date.UTC(2026, 11, 13, 1, 15))).toBe("2026-12-13-0115z");
    expect(slugTime(Date.UTC(2027, 0, 2, 23, 0))).toBe("2027-01-02-2300z");
  });
  it("finds the window containing a time", () => {
    expect(slugTime(windowStartOf(t, 15))).toBe("2026-12-13-0115z");
    expect(slugTime(windowStartOf(t, 60))).toBe("2026-12-13-0100z");
    expect(slugTime(nextHour(t))).toBe("2026-12-13-0200z");
    expect(slugTime(nextHour(Date.UTC(2026, 11, 13, 2, 0)))).toBe("2026-12-13-0300z");
  });
  it("counts seconds to a time", () => {
    expect(secondsUntil("2026-12-13T01:30:00Z", t)).toBe(601);
    expect(secondsUntil(null, t)).toBeNull();
  });
  it("knows Thursday 6-8am New York maintenance, across daylight saving", () => {
    expect(inMaintenance(Date.UTC(2026, 11, 17, 11, 30))).toBe(true); // Thu 6:30 EST
    expect(inMaintenance(Date.UTC(2026, 11, 17, 13, 0))).toBe(false); // Thu 8:00 EST
    expect(inMaintenance(Date.UTC(2026, 6, 16, 10, 30))).toBe(true); // Thu 6:30 EDT
    expect(inMaintenance(Date.UTC(2026, 11, 16, 11, 30))).toBe(false); // Wednesday
  });
});
