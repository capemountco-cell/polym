// The bot loop. Every check: stop file, run and spend limits, Thursday
// maintenance, then each strategy's scan and, on a "buy", the one order
// function. Market-data failures skip the check (429: back off, doubling up
// to 5 min). Any order error, a corrupt state file or an auth error ends the run.

import { ExchangeError, type MarketData, type Trading } from "@/exchange/types";
import { maxBuyCostCents } from "@/lib/fees";
import type { Audit } from "./audit";
import { configErrors, type BotConfig } from "./config";
import { FatalStop, sendOrder } from "./orders";
import { scanLadder, scanUpDown, type Scan } from "./scan";
import { StateError, type BotState } from "./state";
import { inMaintenance } from "./windows";

export type RunDeps = {
  config: BotConfig;
  md: MarketData;
  /** Present only in live mode. */
  trading: Trading | null;
  state: BotState;
  audit: Audit;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** True once Ctrl-C (or a test) asks the loop to end. */
  interrupted: () => boolean;
  /** For tests: end after this many checks. */
  maxChecks?: number;
};

export type RunEnd = { ok: boolean; reason: string; orders: number };

const MAX_BACKOFF_MS = 5 * 60_000;
/** Live only: how often the account balance is read for the app (an account read, never an order). */
export const BALANCE_EVERY_MS = 10 * 60_000;

/** The least any confirmed order can cost: below this much room under the cap, nothing more can go out. */
export function cheapestOrderCents(c: BotConfig): number {
  return Math.min(
    maxBuyCostCents(c.updown.quantity, c.updown.limitPrice),
    maxBuyCostCents(c.ladder.quantity, c.ladder.minPrice),
  );
}

export async function runBot(d: RunDeps): Promise<RunEnd> {
  const { config: c, state, audit } = d;
  let orders = 0;
  const end = (ok: boolean, reason: string): RunEnd => {
    audit("run-end", { reason, orders });
    return { ok, reason, orders };
  };

  const bad = configErrors(c);
  if (bad.length) return end(false, `config outside the confirmed table: ${bad.join("; ")}`);

  try {
    if (state.stopped())
      return end(
        false,
        `stop file ${state.stopFile} is present; a person must check and delete it`,
      );
    const unfinished = state.unfinished();
    if (unfinished.length) {
      state.stop(
        `order ${unfinished.map((r) => r.seq).join(",")} was being sent when the bot stopped; check open orders`,
        d.now(),
      );
      return end(false, "an earlier order's outcome is unknown; stop file created");
    }
  } catch (e) {
    return end(false, e instanceof Error ? e.message : "state unreadable");
  }

  audit("run-start", {
    live: d.trading !== null,
    spentCents: state.spentCents(),
    capCents: c.shared.spendCapCents,
  });
  let backoff = 0;
  let balanceAt = -Infinity;
  for (let check = 0; d.maxChecks === undefined || check < d.maxChecks; check++) {
    if (d.interrupted()) return end(true, "interrupted");
    try {
      if (state.stopped()) return end(false, "stop file present");
      if (orders >= c.shared.maxOrdersPerRun)
        return end(true, `${orders} orders this run (the most per run)`);
      const room = c.shared.spendCapCents - state.spentCents();
      if (room < cheapestOrderCents(c))
        return end(
          true,
          `spend cap reached: ${c.shared.spendCapCents - room}c of ${c.shared.spendCapCents}c used`,
        );
    } catch (e) {
      return end(false, e instanceof Error ? e.message : "state unreadable");
    }

    if (d.trading && d.now() - balanceAt >= BALANCE_EVERY_MS) {
      balanceAt = d.now();
      try {
        const b = await d.trading.balance();
        audit("balance", { currentBalance: b.currentBalance, buyingPower: b.buyingPower });
      } catch (e) {
        audit("balance-unavailable", { reason: e instanceof Error ? e.message : "unknown" });
      }
    }

    let rateLimited = false;
    if (inMaintenance(d.now())) {
      audit("paused", { reason: "Thursday 6-8am ET maintenance" });
    } else {
      const scans: (() => Promise<Scan>)[] = [
        ...c.updown.series.map((s) => () => scanUpDown(c, d.md, s, d.now())),
        () => scanLadder(c, d.md, d.now()),
      ];
      for (const scan of scans) {
        if (d.interrupted()) break;
        let s: Scan;
        try {
          s = await scan();
        } catch (e) {
          if (e instanceof ExchangeError && e.kind === "rate") rateLimited = true;
          audit("read-failed", { reason: e instanceof Error ? e.message : "unknown" });
          if (rateLimited) break;
          continue;
        }
        audit("check", {
          strategy: s.name,
          decision: s.decision.action,
          reason: s.decision.reason,
        });
        if (s.decision.action !== "buy") continue;
        try {
          const out = await sendOrder(
            { config: c, state, audit, trading: d.trading, ordersThisRun: orders, nowMs: d.now() },
            s.decision,
          );
          if (out.status !== "skipped") orders++;
        } catch (e) {
          if (e instanceof FatalStop || e instanceof StateError)
            return end(false, `stopped: ${e.message}`);
          throw e;
        }
      }
    }

    backoff = rateLimited ? Math.min(Math.max(backoff * 2, 30_000), MAX_BACKOFF_MS) : 0;
    if (rateLimited)
      audit("backing-off", { reason: `rate limited; waiting ${backoff / 1000} s more` });
    await d.sleep(c.shared.checkEverySeconds * 1000 + backoff);
  }
  return end(true, "check limit reached");
}
