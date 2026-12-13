// Time windows and slugs of the BTC series. Slugs carry a UTC time as
// YYYY-MM-DD-HHMMz: the window START for Up/Down markets, the SETTLEMENT time
// for the hourly ladder. Pure; no I/O.

const MIN = 60_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** 2026-12-13T01:15:00Z -> "2026-12-13-0115z". */
export function slugTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}z`;
}

/** The start of the window of `minutes` that contains `ms`. */
export const windowStartOf = (ms: number, minutes: number): number =>
  Math.floor(ms / (minutes * MIN)) * minutes * MIN;

/** The next whole hour after `ms` (the ladder that settles next). */
export const nextHour = (ms: number): number => windowStartOf(ms, 60) + 60 * MIN;

/** Whole seconds from `nowMs` to an ISO time; null if it can't be read. */
export function secondsUntil(iso: string | null, nowMs: number): number | null {
  const t = iso === null ? NaN : Date.parse(iso);
  return Number.isFinite(t) ? Math.floor((t - nowMs) / 1000) : null;
}

/** Two ISO times name the same instant. */
export function sameInstant(iso: string | null, ms: number): boolean {
  return iso !== null && Date.parse(iso) === ms;
}

/**
 * Thursday 6-8am New York time: Polymarket US maintenance (every request
 * answers 503, books reopen empty). The bot pauses through it.
 */
export function inMaintenance(ms: number): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const weekday = parts.find((p) => p.type === "weekday")?.value;
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  return weekday === "Thu" && hour >= 6 && hour < 8;
}
