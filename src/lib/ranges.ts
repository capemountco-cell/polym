// edart-api's rules.ts kept every tunable number inside an allowed range. Polym
// keeps the idea but is strict: a value out of range is an error, never a
// silent fallback, because the bot's limits are confirmed by a person.

export type Ranges<K extends string> = Record<K, readonly [number, number]>;

export const inRange = (v: unknown, [lo, hi]: readonly [number, number]): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

/** Every field of `values` named in `ranges` that is missing or out of range, as messages. Empty when all is well. */
export function rangeErrors<K extends string>(
  values: Record<K, unknown>,
  ranges: Ranges<K>,
): string[] {
  const out: string[] = [];
  for (const key of Object.keys(ranges) as K[]) {
    const [lo, hi] = ranges[key];
    if (!inRange(values[key], ranges[key]))
      out.push(`${key} must be a number from ${lo} to ${hi} (got ${String(values[key])})`);
  }
  return out;
}
