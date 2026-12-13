import { describe, expect, it } from "vitest";
import { canView, safeEqual } from "./viewtoken";

const APP = "a".repeat(40);
const VIEW = "v".repeat(40);

describe("read-only viewer token", () => {
  it("accepts the app token and the viewer token", () => {
    expect(canView(APP, { appToken: APP, viewToken: VIEW })).toBe(true);
    expect(canView(VIEW, { appToken: APP, viewToken: VIEW })).toBe(true);
  });
  it("refuses wrong, empty, unset or short viewer tokens", () => {
    expect(canView("nope", { appToken: APP, viewToken: VIEW })).toBe(false);
    expect(canView("", { appToken: APP, viewToken: VIEW })).toBe(false);
    expect(canView("", { appToken: APP, viewToken: "" })).toBe(false);
    expect(canView("short", { appToken: APP, viewToken: "short" })).toBe(false);
    expect(canView(VIEW, { appToken: APP })).toBe(false);
  });
  it("compares whole strings", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abcabc")).toBe(false);
    expect(safeEqual("", "")).toBe(false);
  });
});
