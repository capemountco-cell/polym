// Polymarket US trading fees, from https://docs.polymarket.us/fees.md (read
// Dec 13 2026):
//   taker fee = theta x C x p x (1 - p), rounded to the cent (banker's rounding)
//   API taker trades: theta = 0.0695; app tiers go up to 0.11.
//   A 70% API taker rebate is paid back DAILY, so it never lowers the fee
//   charged at the trade. Maker rebates need $10M+ volume.
// Replaces edart-api's Kalshi fee formula (quant.ts feePoints).
//
// For caps the bot uses maxTakerFee: the highest published coefficient,
// rounded UP, so the saved spend total can only overstate what was paid.

import { ceilCents, toMicros } from "./price";

/** The documented flat taker coefficient for API trades. */
export const API_TAKER_THETA = 0.0695;
/** The highest taker coefficient in the published schedule (app Tier 1). */
export const MAX_TAKER_THETA = 0.11;

/** Round half to even, to whole cents, from an exact amount in micro-dollars. */
function bankersCents(micros: number): number {
  const exact = micros / 10_000;
  const floor = Math.floor(exact + 1e-9);
  const frac = exact - floor;
  if (Math.abs(frac - 0.5) < 1e-9) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(exact);
}

/** The exchange's taker fee in cents for one fill: banker's rounding of theta*C*p*(1-p). */
export function takerFeeCents(contracts: number, price: number, theta = API_TAKER_THETA): number {
  const p = toMicros(price) / 1e6;
  return bankersCents(Math.round(theta * contracts * p * (1 - p) * 1e6));
}

/** A worst-case taker fee in cents: the highest coefficient, rounded up. */
export function maxTakerFeeCents(contracts: number, price: number): number {
  const p = toMicros(price) / 1e6;
  return ceilCents(MAX_TAKER_THETA * contracts * p * (1 - p));
}

/** The most a buy can cost in cents: contracts x price paid, plus the worst-case fee. */
export function maxBuyCostCents(contracts: number, pricePaid: number): number {
  return ceilCents(contracts * pricePaid) + maxTakerFeeCents(contracts, pricePaid);
}
