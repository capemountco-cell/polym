// Supabase Edge Function "polym-app": the read-only feed for the Polym iOS app.
// Auth: header x-polym-view, checked against the SHA-256 in public.polym_auth
// (kind 'view'). Returns the bot's orders with profit (settlements read from
// Polymarket US public market data and cached), balance history, run status
// and the live BTC books. It never trades and holds no Polymarket keys.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { pnl, sameHash, sha256Hex, slugTime } from "../_shared/polym.ts";

const GATEWAY = "https://gateway.polymarket.us";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const out = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

async function allowed(token: string | null): Promise<boolean> {
  if (!token || token.length < 20 || token.length > 200) return false;
  const { data } = await db
    .from("polym_auth")
    .select("token_hash")
    .eq("kind", "view")
    .maybeSingle();
  return !!data && sameHash(await sha256Hex(token), data.token_hash);
}

async function gateway(path: string): Promise<Record<string, unknown> | null> {
  try {
    const r = await fetch(GATEWAY + path, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    return (await r.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}
const amount = (v: unknown): number | null => {
  const n = Number((v as { value?: unknown } | null)?.value);
  return Number.isFinite(n) ? n : null;
};

async function book(slug: string) {
  const r = await gateway(`/v1/markets/${slug}/bbo`);
  const d = (r?.["marketData"] ?? {}) as Record<string, unknown>;
  return { slug, bestBid: amount(d["bestBid"]), bestAsk: amount(d["bestAsk"]) };
}

Deno.serve(async (req) => {
  if (req.method !== "GET") return out({ error: "GET only" }, 405);
  if (!(await allowed(req.headers.get("x-polym-view")))) return out({ error: "unauthorized" }, 401);
  const now = Date.now();
  const since = new Date(now - 30 * 86400e3).toISOString();

  const [{ data: orders }, { data: balance }, { data: runs }, { data: checks }] = await Promise.all(
    [
      db
        .from("polym_orders")
        .select("*")
        .gte("at", since)
        .order("at", { ascending: false })
        .limit(500),
      db
        .from("polym_balance")
        .select("at,current_balance,buying_power")
        .gte("at", since)
        .order("at")
        .limit(5000),
      db
        .from("polym_events")
        .select("at,mode,event,fields")
        .in("event", ["run-start", "run-end"])
        .order("at", { ascending: false })
        .limit(2),
      db
        .from("polym_events")
        .select("at,mode,fields")
        .eq("event", "check")
        .order("at", { ascending: false })
        .limit(30),
    ],
  );

  // Settle up to 15 finished orders per request from public settlement data, and cache the result.
  const open = (orders ?? [])
    .filter((o) => o.settlement === null && Date.parse(o.at) < now - 60_000)
    .slice(0, 15);
  await Promise.all(
    open.map(async (o) => {
      const s = await gateway(`/v1/markets/${o.market_slug}/settlement`);
      const v = Number(s?.["settlement"]);
      if (s && Number.isFinite(v) && v >= 0 && v <= 1) {
        o.settlement = v;
        o.settled_at = new Date(now).toISOString();
        await db
          .from("polym_orders")
          .update({ settlement: v, settled_at: o.settled_at })
          .eq("mode", o.mode)
          .eq("seq", o.seq);
      }
    }),
  );

  const w15 = Math.floor(now / 900e3) * 900e3;
  const w1h = Math.floor(now / 3600e3) * 3600e3;
  const [b15, b1h] = await Promise.all([
    book(`cpc-btc-updown-15m-${slugTime(w15)}`),
    book(`cpc-btc-updown-1h-${slugTime(w1h)}`),
  ]);
  const lastCheck = (name: string) =>
    (checks ?? []).find((c) => (c.fields as Record<string, unknown>)["strategy"] === name) ?? null;

  return out({
    now: new Date(now).toISOString(),
    run: runs ?? [],
    balance: (balance ?? []).map((b) => ({
      at: b.at,
      balance: Number(b.current_balance),
      buyingPower: Number(b.buying_power),
    })),
    orders: (orders ?? []).map((o) => {
      const p = pnl({
        mode: o.mode,
        intent: o.intent,
        yes_price: Number(o.yes_price),
        quantity: Number(o.quantity),
        phase: o.phase,
        filled: o.filled === null ? null : Number(o.filled),
        avg_price: o.avg_price === null ? null : Number(o.avg_price),
        settlement: o.settlement === null ? null : Number(o.settlement),
      });
      return {
        mode: o.mode,
        seq: o.seq,
        at: o.at,
        plan: o.plan,
        market: o.market_slug,
        phase: o.phase,
        side: p.side,
        contracts: p.contracts,
        paid: p.paid,
        costCents: p.costCents,
        payoutCents: p.payoutCents,
        pnlCents: p.pnlCents,
        won: p.won,
        settled: o.settlement !== null,
      };
    }),
    markets: [
      {
        name: "BTC Up or Down 15m",
        windowStart: new Date(w15).toISOString(),
        windowEnd: new Date(w15 + 900e3).toISOString(),
        ...b15,
        lastCheck: lastCheck("BTC Up or Down 15m"),
      },
      {
        name: "BTC Up or Down Hourly",
        windowStart: new Date(w1h).toISOString(),
        windowEnd: new Date(w1h + 3600e3).toISOString(),
        ...b1h,
        lastCheck: lastCheck("BTC Up or Down Hourly"),
      },
      {
        name: "BTC hourly ladder",
        windowStart: new Date(w1h + 45 * 60e3).toISOString(),
        windowEnd: new Date(w1h + 3600e3).toISOString(),
        slug: `btc-above-hr-${slugTime(w1h + 3600e3)}`,
        bestBid: null,
        bestAsk: null,
        lastCheck: lastCheck("BTC hourly ladder"),
      },
    ],
  });
});
