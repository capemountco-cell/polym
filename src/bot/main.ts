// Entry point: npm run bot. Dry run unless POLYMARKET_LIVE_TRADING=1, which
// only the user sets. Live mode reads POLYMARKET_KEY_ID and
// POLYMARKET_SECRET_KEY from the environment and never prints them.

import { PolymarketMarketData } from "@/exchange/polymarket/marketdata";
import { credentialsFromEnv } from "@/exchange/polymarket/credentials";
import { PolymarketTrading } from "@/exchange/polymarket/trading";
import { fileAudit } from "./audit";
import { CONFIG } from "./config";
import { isLive, LIVE_ENV } from "./orders";
import { runBot } from "./run";
import { BotState } from "./state";

async function main(): Promise<number> {
  const live = isLive(process.env);
  const mode = live ? "live" : "dry";
  let trading: PolymarketTrading | null = null;
  if (live) {
    const creds = credentialsFromEnv(process.env);
    if (!creds) {
      console.error(`${LIVE_ENV}=1 but POLYMARKET_KEY_ID / POLYMARKET_SECRET_KEY are not set.`);
      return 2;
    }
    trading = new PolymarketTrading(creds);
  }
  console.log(
    live
      ? "LIVE: orders are real money. Ctrl-C to stop; create state/STOP to halt."
      : `Dry run: no keys used, no orders sent. Set ${LIVE_ENV}=1 to go live.`,
  );
  let interrupted = false;
  const stop = () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    console.log("Stopping after the current check (Ctrl-C again to quit now).");
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const end = await runBot({
    config: CONFIG,
    md: new PolymarketMarketData(),
    trading,
    state: new BotState("state", mode),
    audit: fileAudit("logs", mode),
    now: Date.now,
    sleep: (ms) =>
      new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        const poll = setInterval(() => {
          if (interrupted) {
            clearTimeout(t);
            clearInterval(poll);
            resolve();
          }
        }, 250);
        setTimeout(() => clearInterval(poll), ms + 10);
      }),
    interrupted: () => interrupted,
  });
  console.log(`Run ended: ${end.reason} (${end.orders} order${end.orders === 1 ? "" : "s"}).`);
  return end.ok ? 0 : 1;
}

process.exitCode = await main();
