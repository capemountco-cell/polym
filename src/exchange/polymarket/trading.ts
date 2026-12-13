// The account and order half of the exchange, signed with the user's API key
// (the SDK signs each request with Ed25519). Order creation is sent ONCE: no
// retry here or in the SDK, because a resent create can place a second order.
// Cancel-all, close-position and modify are deliberately not implemented.

import { PolymarketUS } from "polymarket-us";
import type { Balance, OrderRequest, OrderState, Placed, Position, Trading } from "../types";
import type { Credentials } from "./credentials";
import { balanceFrom, errorFrom, orderParams, orderStateFrom, positionFrom } from "./mapping";

export class PolymarketTrading implements Trading {
  private readonly client: PolymarketUS;

  constructor(creds: Credentials, client?: PolymarketUS) {
    this.client =
      client ??
      new PolymarketUS({ keyId: creds.keyId, secretKey: creds.secretKey, timeout: 10_000 });
  }

  async balance(): Promise<Balance> {
    try {
      return balanceFrom(await this.client.account.balances());
    } catch (e) {
      throw errorFrom(e);
    }
  }

  async position(slug: string): Promise<Position> {
    try {
      return positionFrom(await this.client.portfolio.positions({ market: slug }), slug);
    } catch (e) {
      throw errorFrom(e);
    }
  }

  async preview(order: OrderRequest): Promise<OrderState> {
    try {
      return orderStateFrom(await this.client.orders.preview({ request: orderParams(order) }));
    } catch (e) {
      throw errorFrom(e);
    }
  }

  async create(order: OrderRequest): Promise<Placed> {
    let r: { id?: unknown };
    try {
      r = (await this.client.orders.create(orderParams(order))) as { id?: unknown };
    } catch (e) {
      throw errorFrom(e);
    }
    if (typeof r.id !== "string" || r.id === "")
      throw errorFrom(new Error("create answered without an order id"));
    return { id: r.id };
  }

  async order(id: string): Promise<OrderState> {
    try {
      return orderStateFrom(await this.client.orders.retrieve(id));
    } catch (e) {
      throw errorFrom(e);
    }
  }
}
