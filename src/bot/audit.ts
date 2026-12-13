// The audit log: one JSON line per event in logs/bot-<mode>-<date>.jsonl, and a
// short line on the console. Only fields the bot builds itself go in, so keys
// and signing headers can't end up here.

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export type Audit = (event: string, fields?: Record<string, unknown>) => void;

export function fileAudit(
  dir: string,
  mode: "dry" | "live",
  now: () => number = Date.now,
  echo = true,
): Audit {
  mkdirSync(dir, { recursive: true });
  return (event, fields = {}) => {
    const at = new Date(now()).toISOString();
    appendFileSync(
      join(dir, `bot-${mode}-${at.slice(0, 10)}.jsonl`),
      JSON.stringify({ at, mode, event, ...fields }) + "\n",
    );
    if (echo)
      console.log(
        `${at} [${mode}] ${event}${fields["reason"] ? `: ${String(fields["reason"])}` : ""}`,
      );
  };
}

/** For tests: keeps events in memory. */
export function memoryAudit(): Audit & {
  events: { event: string; fields: Record<string, unknown> }[];
} {
  const events: { event: string; fields: Record<string, unknown> }[] = [];
  const audit = ((event: string, fields: Record<string, unknown> = {}) => {
    events.push({ event, fields });
  }) as Audit & { events: typeof events };
  audit.events = events;
  return audit;
}
