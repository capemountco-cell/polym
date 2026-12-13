// The SDK adapters against fake SDK clients: no network, no keys.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { APIError, PolymarketUS } from "polymarket-us";
import { credentialsFromEnv } from "./credentials";
import { PolymarketMarketData } from "./marketdata";
import { PolymarketTrading } from "./trading";
import type { OrderRequest } from "../types";

const order: OrderRequest = {
  marketSlug: "s",
  intent: "BUY_LONG",
  yesPrice: 0.4,
  quantity: 2,
  tif: "IMMEDIATE_OR_CANCEL",
  manual: "AUTOMATIC",
};
const fakeClient = (parts: Record<string, unknown>) => parts as unknown as PolymarketUS;

describe("market data", () => {
  it("refuses a client that carries keys", () => {
    expect(() => new PolymarketMarketData(fakeClient({ keyId: "k", secretKey: "s" }))).toThrow(
      /without keys/,
    );
  });
  it("unwraps market and bbo responses", async () => {
    const md = new PolymarketMarketData(
      fakeClient({
        markets: {
          retrieveBySlug: async () => ({
            market: {
              slug: "s",
              status: "MARKET_STATUS_OPEN",
              orderPriceMinTickSize: 0.01,
              minimumTradeQty: 1,
            },
          }),
          bbo: async () => ({
            marketData: { bestBid: { value: "0.38" }, bestAsk: { value: "0.40" } },
          }),
        },
      }),
    );
    expect((await md.market("s")).tick).toBe(0.01);
    expect((await md.quote("s")).bestAsk).toBe(0.4);
  });
  it("only imports the SDK and the mapping, never the trading adapter", () => {
    const src = readFileSync(join(__dirname, "marketdata.ts"), "utf8");
    expect(src).not.toMatch(/from "\.\/trading"/);
    expect(src).not.toMatch(/orders\./);
  });
});

describe("trading", () => {
  it("sends a create exactly once, even when it times out", async () => {
    const create = vi.fn(async () => {
      throw new APIError(408, "Request timeout");
    });
    const t = new PolymarketTrading(
      { keyId: "fake", secretKey: "fake" },
      fakeClient({ orders: { create } }),
    );
    await expect(t.create(order)).rejects.toMatchObject({ kind: "ambiguous" });
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("returns the order id and previews with the request wrapper", async () => {
    const preview = vi.fn(async () => ({
      order: { id: "", state: "ORDER_STATE_NEW", cumQuantity: 0, leavesQuantity: 2 },
    }));
    const t = new PolymarketTrading(
      { keyId: "fake", secretKey: "fake" },
      fakeClient({ orders: { create: async () => ({ id: "o1" }), preview } }),
    );
    expect(await t.create(order)).toEqual({ id: "o1" });
    await t.preview(order);
    expect(preview).toHaveBeenCalledWith({
      request: expect.objectContaining({
        intent: "ORDER_INTENT_BUY_LONG",
        price: { value: "0.40", currency: "USD" },
      }),
    });
  });
  it("treats a create without an id as ambiguous", async () => {
    const t = new PolymarketTrading(
      { keyId: "fake", secretKey: "fake" },
      fakeClient({ orders: { create: async () => ({}) } }),
    );
    await expect(t.create(order)).rejects.toMatchObject({ kind: "ambiguous" });
  });
  it("has no cancel-all, close-position or modify", () => {
    const src = readFileSync(join(__dirname, "trading.ts"), "utf8");
    expect(src).not.toMatch(/cancelAll|closePosition|\.modify\(/);
  });
});

describe("credentials", () => {
  it("come only from POLYMARKET_KEY_ID and POLYMARKET_SECRET_KEY", () => {
    expect(credentialsFromEnv({})).toBeNull();
    expect(credentialsFromEnv({ POLYMARKET_KEY_ID: "k" })).toBeNull();
    expect(credentialsFromEnv({ POLYMARKET_KEY_ID: " k ", POLYMARKET_SECRET_KEY: "s" })).toEqual({
      keyId: "k",
      secretKey: "s",
    });
  });
  it("are blank in every test run", () => {
    expect(credentialsFromEnv()).toBeNull();
  });
});
