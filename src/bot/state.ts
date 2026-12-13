// The bot's state on disk, under state/<mode>/ (dry and live are separate, so
// dry runs never use up the live cap). The stop file state/STOP is shared.
//
// - spend.json: the running total of worst-case order costs. Raised BEFORE an
//   order goes out, never lowered. If it exists but can't be read, the bot stops.
// - last-order.json: when the last order went out, so restarts keep the pace.
// - orders.jsonl: every order's phases. A "sending" with no outcome means the
//   process died mid-order: the bot refuses to start until a person checks.

import {
  appendFileSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";

export class StateError extends Error {}

function writeAtomic(path: string, text: string): void {
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, "w");
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new StateError(
      `${path} exists but can't be read (${e instanceof Error ? e.message : "unknown"}); stopping`,
    );
  }
}

export type OrderRecord = {
  seq: number;
  at: string;
  phase: "would-send" | "sending" | "sent" | "failed";
  plan?: "updown" | "ladder";
  intent?: string;
  marketSlug: string;
  yesPrice: number;
  quantity: number;
  maxCostCents: number;
  id?: string;
  error?: string;
};

export class BotState {
  readonly dir: string;
  readonly stopFile: string;

  constructor(root: string, mode: "dry" | "live") {
    this.dir = join(root, mode);
    this.stopFile = join(root, "STOP");
    mkdirSync(this.dir, { recursive: true });
  }

  private get spendPath() {
    return join(this.dir, "spend.json");
  }
  private get lastOrderPath() {
    return join(this.dir, "last-order.json");
  }
  private get ordersPath() {
    return join(this.dir, "orders.jsonl");
  }

  stopped(): boolean {
    return existsSync(this.stopFile);
  }

  /** Creates the stop file with a reason. */
  stop(reason: string, nowMs: number): void {
    writeFileSync(this.stopFile, `${new Date(nowMs).toISOString()} ${reason}\n`, { flag: "a" });
  }

  /** The saved total in cents: 0 if none was ever saved; throws if one exists but can't be read. */
  spentCents(): number {
    if (!existsSync(this.spendPath)) return 0;
    const v = (readJson(this.spendPath) as { spentCents?: unknown }).spentCents;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0)
      throw new StateError(`${this.spendPath} has no valid spentCents; stopping`);
    return v;
  }

  /** Saves a new total. Refuses to lower it. */
  raiseSpent(totalCents: number, nowMs: number): void {
    const current = this.spentCents();
    if (!Number.isInteger(totalCents) || totalCents < current)
      throw new StateError(`refusing to lower the spend total from ${current} to ${totalCents}`);
    writeAtomic(
      this.spendPath,
      JSON.stringify({ spentCents: totalCents, updatedAt: new Date(nowMs).toISOString() }) + "\n",
    );
  }

  /** When the last order went out (ms), or null; throws if the file exists but can't be read. */
  lastOrderAt(): number | null {
    if (!existsSync(this.lastOrderPath)) return null;
    const v = (readJson(this.lastOrderPath) as { at?: unknown }).at;
    const ms = typeof v === "string" ? Date.parse(v) : NaN;
    if (!Number.isFinite(ms))
      throw new StateError(`${this.lastOrderPath} has no valid time; stopping`);
    return ms;
  }

  markOrderTime(nowMs: number): void {
    writeAtomic(this.lastOrderPath, JSON.stringify({ at: new Date(nowMs).toISOString() }) + "\n");
  }

  records(): OrderRecord[] {
    if (!existsSync(this.ordersPath)) return [];
    const out: OrderRecord[] = [];
    for (const line of readFileSync(this.ordersPath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as OrderRecord);
      } catch {
        throw new StateError(`${this.ordersPath} has an unreadable line; stopping`);
      }
    }
    return out;
  }

  nextSeq(): number {
    return this.records().reduce((m, r) => Math.max(m, r.seq), 0) + 1;
  }

  record(r: OrderRecord): void {
    appendFileSync(this.ordersPath, JSON.stringify(r) + "\n");
  }

  /** Orders that were being sent when the process stopped (no "sent" or "failed" after "sending"). */
  unfinished(): OrderRecord[] {
    const last = new Map<number, OrderRecord>();
    for (const r of this.records()) last.set(r.seq, r);
    return [...last.values()].filter((r) => r.phase === "sending");
  }
}
