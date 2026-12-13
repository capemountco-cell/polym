// Price and quantity arithmetic for Polymarket US, exact to a millionth of a
// dollar (ticks can be 0.005 and quantities 0.01 of a contract). Replaces
// edart-api's whole-cent handling.

const SCALE = 1_000_000;

export const toMicros = (x: number | string): number => Math.round(Number(x) * SCALE);
const fromMicros = (m: number): number => m / SCALE;

/** Orders v1 accepts YES prices from 0.01 to 0.99 inclusive. */
export const V1_MIN_PRICE = 0.01;
export const V1_MAX_PRICE = 0.99;

export function inV1Range(price: number): boolean {
  const m = toMicros(price);
  return Number.isFinite(price) && m >= toMicros(V1_MIN_PRICE) && m <= toMicros(V1_MAX_PRICE);
}

/** Whether `price` is a whole number of ticks. Off-tick prices are rejected by the exchange, never rounded. */
export function isOnTick(price: number, tick: number): boolean {
  const t = toMicros(tick);
  return Number.isFinite(price) && t > 0 && toMicros(price) % t === 0;
}

/** Decimals a tick needs, at least 2 (0.01 -> 2, 0.005 -> 3). */
export function tickDecimals(tick: number): number {
  const s = fromMicros(toMicros(tick)).toString();
  const dot = s.indexOf(".");
  return Math.max(2, dot < 0 ? 0 : s.length - dot - 1);
}

/** The decimal string for price.value, e.g. "0.40". */
export function formatPrice(price: number, tick: number): string {
  return fromMicros(toMicros(price)).toFixed(tickDecimals(tick));
}

/** The NO price for a YES price and back: 1 - p, exactly. */
export const complement = (price: number): number => fromMicros(SCALE - toMicros(price));

/** Whether a quantity is a positive whole multiple of the market's minimum. */
export function isAlignedQty(qty: number, minQty: number): boolean {
  const m = toMicros(minQty);
  const q = toMicros(qty);
  return Number.isFinite(qty) && m > 0 && q >= m && q % m === 0;
}

/** A quantity cut down to a multiple of the minimum (0 when below it). */
export function alignQtyDown(qty: number, minQty: number): number {
  const m = toMicros(minQty);
  if (!(m > 0) || !Number.isFinite(qty)) return 0;
  return fromMicros(Math.floor(toMicros(qty) / m) * m);
}

/** Whole cents from dollars, rounding up (for worst-case costs). */
export const ceilCents = (dollars: number): number => Math.ceil(toMicros(dollars) / 10_000 - 1e-9);

/** A price as the exchange's decimal string: exact, at least 2 decimals ("0.40", "0.405"). */
export function priceString(price: number): string {
  const s = fromMicros(toMicros(price)).toFixed(6).replace(/0+$/, "");
  const [whole, frac = ""] = s.split(".");
  return `${whole}.${frac.padEnd(2, "0")}`;
}
