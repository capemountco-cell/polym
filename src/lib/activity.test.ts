import { beforeEach, describe, expect, it } from "vitest";
import { clearActivity, recent, record } from "./activity";

const step = { market: "m", verdict: "wait", order: null, placed: null, problem: null };

describe("activity ring", () => {
  beforeEach(clearActivity);
  it("returns newest first and keeps at most 200", () => {
    for (let i = 0; i < 205; i++) record({ ...step, verdict: `v${i}` }, i * 1000);
    const r = recent(300);
    expect(r).toHaveLength(200);
    expect(r[0]!.verdict).toBe("v204");
    expect(r[0]!.at).toBe(new Date(204_000).toISOString());
  });
});
