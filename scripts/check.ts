// Keyless check: what the bot would do at current prices, right now. Reads
// public market data only. Imports no order code, no trading adapter and no
// credentials (a test enforces this), and ignores saved state and caps.
//
//   npm run check

import { PolymarketMarketData } from "@/exchange/polymarket/marketdata";
import { CONFIG } from "@/bot/config";
import { scanLadder, scanUpDown, type Scan } from "@/bot/scan";
import { slugTime } from "@/bot/windows";

const md = new PolymarketMarketData();
const now = Date.now();
console.log(`Keyless check at ${new Date(now).toISOString()} (no keys, no orders)\n`);

function show(s: Scan, note = "") {
  const d = s.decision;
  console.log(`${s.name}${note}`);
  if (s.plan?.kind === "updown") console.log(`  market   ${s.plan.slug}`);
  if (s.plan?.kind === "ladder")
    console.log(
      `  ladder   settles ${slugTime(s.plan.settleMs)}, BTC reference ${s.plan.reference}`,
    );
  if (d.action === "buy") {
    const o = d.order;
    console.log(`  WOULD BUY ${d.reason}`);
    console.log(
      `  order    ${o.intent} ${o.quantity} x ${o.marketSlug} at YES price ${o.yesPrice}, ${o.tif}, worst case ${d.maxCostCents}c`,
    );
    console.log(
      `  book     YES bid ${d.quote.bestBid ?? "none"} / ask ${d.quote.bestAsk ?? "none"}`,
    );
  } else {
    console.log(`  wait     ${d.reason}`);
  }
  console.log("");
}

for (const series of CONFIG.updown.series) {
  try {
    show(await scanUpDown(CONFIG, md, series, now));
  } catch (e) {
    console.log(`${series.name}\n  read failed: ${e instanceof Error ? e.message : e}\n`);
  }
}
try {
  const live = await scanLadder(CONFIG, md, now);
  if (live.plan === null && live.read === 0) {
    console.log(
      `${CONFIG.ladder.name}: ${live.decision.action === "wait" ? live.decision.reason : ""}`,
    );
    show(await scanLadder(CONFIG, md, now, true), " (priced now, as if 15 min were left)");
  } else show(live);
} catch (e) {
  console.log(`${CONFIG.ladder.name}\n  read failed: ${e instanceof Error ? e.message : e}`);
}
