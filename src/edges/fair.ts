// Fair-value and no-arbitrage maths for the keyless edge scanner. Pure.
//
// Up/Down and "above K" pay $1 if BTC ends at or above a level: a digital
// option. With spot S, level K, volatility sigma (annual) and t years left,
// P(above) = Phi(ln(S/K) / (sigma sqrt t)) (the -sigma^2 t / 2 drift term
// changes a 15-minute fair value by well under 0.1c and is dropped). Fat
// tails make values near 0 or 1 too confident, so they are capped.
//
// A ladder has a no-arbitrage rule: for strikes K1 < K2, YES on K1 plus NO on
// K2 always pays at least $1 (one of them wins whatever BTC does). If the two
// cost less than $1 after fees, that is a locked gain.

import { phi } from "@/lib/math";

export const MIN_PER_YEAR = 525_600;

/** Annualised volatility from 1-minute closes (log returns, sample std). Null with fewer than 10 returns. */
export function realizedVol(closes: number[]): number | null {
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const a = closes[i - 1]!;
    const b = closes[i]!;
    if (a > 0 && b > 0) r.push(Math.log(b / a));
  }
  if (r.length < 10) return null;
  const mean = r.reduce((s, x) => s + x, 0) / r.length;
  const v = r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt(v) * Math.sqrt(MIN_PER_YEAR);
}

/** P(price at the end >= level), capped to [cap, 1 - cap]. */
export function fairAbove(
  spot: number,
  level: number,
  sigma: number,
  minutesLeft: number,
  cap = 0.03,
): number {
  if (!(spot > 0 && level > 0 && sigma > 0)) return NaN;
  if (minutesLeft <= 0) return spot >= level ? 1 - cap : cap;
  const z = Math.log(spot / level) / (sigma * Math.sqrt(minutesLeft / MIN_PER_YEAR));
  return Math.min(1 - cap, Math.max(cap, phi(z)));
}

/** API taker fee per contract in dollars at price p (theta 0.0695), unrounded. */
export const feePer = (p: number, theta = 0.0695) => theta * p * (1 - p);

export type SideEdge = { side: "yes" | "no"; price: number; fair: number; edge: number };

/**
 * Expected value per contract of buying each side at the book, after the fee:
 * YES at the ask, NO at 1 - bid. Positive means the book is cheaper than the model.
 */
export function sideEdges(fairYes: number, bid: number | null, ask: number | null): SideEdge[] {
  const out: SideEdge[] = [];
  if (ask !== null && ask > 0 && ask < 1)
    out.push({ side: "yes", price: ask, fair: fairYes, edge: fairYes - ask - feePer(ask) });
  if (bid !== null && bid > 0 && bid < 1) {
    const no = 1 - bid;
    out.push({ side: "no", price: no, fair: 1 - fairYes, edge: 1 - fairYes - no - feePer(no) });
  }
  return out;
}

export type Rung = { strike: number; bid: number | null; ask: number | null };
export type LockedPair = {
  low: number;
  high: number;
  yesAsk: number;
  noPrice: number;
  cost: number;
  gain: number;
};

/** Ladder pairs where YES(K1 at ask) + NO(K2 at 1 - bid) costs under $1 after fees. */
export function lockedPairs(rungs: Rung[], minGain = 0): LockedPair[] {
  const r = [...rungs].sort((a, b) => a.strike - b.strike);
  const out: LockedPair[] = [];
  for (let i = 0; i < r.length; i++) {
    const lo = r[i]!;
    if (lo.ask === null) continue;
    for (let j = i + 1; j < r.length; j++) {
      const hi = r[j]!;
      if (hi.bid === null) continue;
      const no = 1 - hi.bid;
      const cost = lo.ask + no + feePer(lo.ask) + feePer(no);
      const gain = 1 - cost;
      if (gain > minGain)
        out.push({ low: lo.strike, high: hi.strike, yesAsk: lo.ask, noPrice: no, cost, gain });
    }
  }
  return out.sort((a, b) => b.gain - a.gain);
}
