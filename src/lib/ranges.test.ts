import { describe, expect, it } from "vitest";
import { inRange, rangeErrors } from "./ranges";

describe("ranges", () => {
  it("accepts finite numbers inside the range only", () => {
    expect(inRange(0.4, [0.01, 0.99])).toBe(true);
    expect(inRange(1, [0.01, 0.99])).toBe(false);
    expect(inRange(Number.NaN, [0, 1])).toBe(false);
    expect(inRange("0.5", [0, 1])).toBe(false);
  });
  it("names every bad field", () => {
    expect(rangeErrors({ a: 1, b: 5 }, { a: [0, 2], b: [0, 2] })).toEqual([
      "b must be a number from 0 to 2 (got 5)",
    ]);
    expect(rangeErrors({ a: 1 }, { a: [0, 2] })).toEqual([]);
  });
});
