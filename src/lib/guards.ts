// Guard rails ported from edart-api's guards.ts, checked before every order so
// a bug can't run until someone notices it:
// - a size cap per market (no double buys, whatever causes them),
// - a sale never sells more than is held on that side (no flips),
// - a breaker that stops ordering after the exchange refuses many in a row.
// Kalshi's whole-cent prices are now Polymarket decimals, and sales are
// trimmed to the market's minimum quantity.

import { isBuy, outcomeOf, pricePaid, type OrderRequest, type Position } from "@/exchange/types";
import { alignQtyDown } from "./price";

/** Most held in one market, as a multiple of the normal bet. */
export const SIZE_CAP = 1.3;

/**
 * Whether a buy keeps the market within the size cap: what is held on that
 * side now (re-read from the exchange) plus the order's cost, at most
 * SIZE_CAP normal bets. A first buy (nothing held on that side) passes: it is
 * sized and capped elsewhere. Pure.
 */
export function withinSizeCap(fresh: Position, order: OrderRequest, betDollars: number): boolean {
  if (!isBuy(order.intent) || betDollars <= 0) return true;
  const heldCost = fresh.side === outcomeOf(order.intent) ? fresh.cost : 0;
  if (heldCost <= 0) return true;
  return heldCost + order.quantity * pricePaid(order) <= SIZE_CAP * betDollars + 0.01;
}

/**
 * A sale trimmed to what is held on that side now (re-read from the
 * exchange), or null when nothing is: selling more than is held would open
 * the other side. Pure.
 */
export function sellWithinHeld(
  order: OrderRequest,
  fresh: Position,
  minQty: number,
): OrderRequest | null {
  if (isBuy(order.intent)) return order;
  if (fresh.side !== outcomeOf(order.intent)) return null;
  const quantity = alignQtyDown(Math.min(order.quantity, fresh.contracts), minQty);
  return quantity > 0 ? { ...order, quantity } : null;
}

// --- Refusal breaker ---------------------------------------------------------

/** Refusals in a row before ordering stops for BREAKER_PAUSE_MS. */
export const BREAKER_TRIP = 20;
export const BREAKER_PAUSE_MS = 5 * 60_000;

export type Breaker = { refusals: number; last: string | null; trippedAt: number | null };

/** Counts an order the exchange refused (its error text), or clears the count when one goes through. */
export function noteOrder(b: Breaker, result: { placed: boolean; error: string | null }): void {
  if (result.placed) {
    b.refusals = 0;
    b.last = null;
    b.trippedAt = null;
  } else if (result.error) {
    b.refusals++;
    b.last = result.error;
  }
}

/** A reason to stop ordering, or null. After the pause it lets ordering try again. */
export function breakerBlock(b: Breaker, nowMs: number): string | null {
  if (b.trippedAt !== null && nowMs - b.trippedAt >= BREAKER_PAUSE_MS) {
    b.trippedAt = null;
    b.refusals = 0;
  }
  if (b.refusals < BREAKER_TRIP) return null;
  if (b.trippedAt === null) b.trippedAt = nowMs;
  return `breaker: the exchange refused ${b.refusals} orders in a row (last: ${b.last ?? "unknown"}); no new orders for 5 minutes`;
}
