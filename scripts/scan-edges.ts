// Keyless edge scanner: measures, never trades. Reads public market data and
// the public BTC price feed, then logs:
//   1. BTC Up/Down 15m and Hourly: model fair value vs the book, after fees.
//   2. The next BTC hourly ladder (one event read): model fair value per strike, and pairs
//      (YES on a lower strike + NO on a higher one) that cost under $1.
// Combos are not scanned: their prices need a signed-in API account.
// Imports no order code and no keys (a test enforces this).
//
//   npm run edges              # one scan
//   npm run edges -- --watch   # every 60 s, appended to logs/edges-<date>.jsonl

import { appendFileSync, mkdirSync } from "node:fs";
import { PolymarketMarketData } from "@/exchange/polymarket/marketdata";
import { CONFIG } from "@/bot/config";
import { nextHour, slugTime, windowStartOf } from "@/bot/windows";
import { btcMinutes } from "@/edges/assetprices";
import { fairAbove, lockedPairs, realizedVol, sideEdges, type Rung } from "@/edges/fair";

const BUFFER = 0.01; // model error margin: report only edges above 1c
const md = new PolymarketMarketData();

async function scan(): Promise<Record<string, unknown>> {
  const now = Date.now();
  const candles = await btcMinutes(now);
  const closes = candles.map((c) => c.close);
  const spot = closes.at(-1);
  const sigma = realizedVol(closes.slice(-61));
  const out: Record<string, unknown> = { at: new Date(now).toISOString(), spot, sigma };
  if (!spot || !sigma) return { ...out, problem: "no BTC price or volatility" };
  console.log(
    `\n${out["at"]}  BTC ${spot.toFixed(2)}  vol ${(sigma * 100).toFixed(0)}%/yr (last 60 min)`,
  );

  const updown = [];
  for (const s of CONFIG.updown.series) {
    const start = windowStartOf(now, s.minutes);
    const slug = s.slugPrefix + slugTime(start);
    try {
      const m = await md.market(slug);
      const q = await md.quote(slug);
      const k = m.terms?.priceToBeat ?? null;
      const left = (start + s.minutes * 60_000 - now) / 60_000;
      if (k === null) continue;
      const fair = fairAbove(spot, k, sigma, left);
      const edges = sideEdges(fair, q.bestBid, q.bestAsk);
      const best = edges.sort((a, b) => b.edge - a.edge)[0];
      updown.push({
        slug,
        priceToBeat: k,
        minutesLeft: +left.toFixed(1),
        fairUp: +fair.toFixed(3),
        bid: q.bestBid,
        ask: q.bestAsk,
        best,
      });
      console.log(
        `${s.name.padEnd(22)} to beat ${k.toFixed(2)}  ${left.toFixed(1)} min left  fair Up ${(fair * 100).toFixed(1)}%  book ${q.bestBid ?? "-"}/${q.bestAsk ?? "-"}` +
          (best && best.edge > BUFFER
            ? `  ** ${best.side === "yes" ? "Up" : "Down"} ${(best.edge * 100).toFixed(1)}c above fee **`
            : ""),
      );
    } catch (e) {
      console.log(`${s.name}: read failed (${e instanceof Error ? e.message : e})`);
    }
  }
  out["updown"] = updown;

  const settle = nextHour(now);
  try {
    const ev = await md.event(CONFIG.ladder.eventPrefix + slugTime(settle));
    const near = ev.markets.filter(
      (m) => m.open && m.terms?.strike && Math.abs(m.terms.strike / spot - 1) <= 0.015,
    );
    const rungs: Rung[] = [];
    const mispriced = [];
    const left = (settle - now) / 60_000;
    for (const m of near) {
      const q = m; // the event read carries each strike's book; one call, no burst
      const k = m.terms!.strike!;
      rungs.push({ strike: k, bid: q.bestBid, ask: q.bestAsk });
      const fair = fairAbove(spot, k, sigma, left);
      for (const e of sideEdges(fair, q.bestBid, q.bestAsk))
        if (e.edge > BUFFER) mispriced.push({ strike: k, ...e });
    }
    const pairs = lockedPairs(rungs, 0);
    out["ladder"] = {
      settles: slugTime(settle),
      minutesLeft: +left.toFixed(1),
      strikes: rungs.length,
      mispriced,
      lockedPairs: pairs.slice(0, 5),
    };
    console.log(
      `Ladder ${slugTime(settle)}: ${rungs.length} strikes within 1.5%, ${mispriced.length} beat the model by >1c, ${pairs.length} pair(s) under $1`,
    );
    for (const p of pairs.slice(0, 3))
      console.log(
        `  YES ${p.low} at ${p.yesAsk} + NO ${p.high} at ${p.noPrice.toFixed(2)} = ${(p.cost * 100).toFixed(1)}c for at least $1`,
      );
  } catch (e) {
    const problem = e instanceof Error ? e.message : String(e);
    out["ladder"] = { problem };
    console.log(`Ladder: read failed (${problem})`);
  }
  return out;
}

const watch = process.argv.includes("--watch");
mkdirSync("logs", { recursive: true });
do {
  try {
    const row = await scan();
    appendFileSync(
      `logs/edges-${String(row["at"]).slice(0, 10)}.jsonl`,
      JSON.stringify(row) + "\n",
    );
  } catch (e) {
    console.log(`scan failed: ${e instanceof Error ? e.message : e}`);
  }
  if (watch) await new Promise((r) => setTimeout(r, 60_000));
} while (watch);
console.log(
  "\nModel: digital option on BTC with volatility from the last hour, capped 3-97%. It is a yardstick, not a forecast; log a week before trusting any gap.",
);
