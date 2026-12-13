// Supabase Edge Function "polym-ingest": the Polym bot posts its own audit
// events here (checks, orders, fills, balance snapshots). Auth: header
// x-polym-token, checked against the SHA-256 in public.polym_auth (kind
// 'ingest'). No Polymarket keys are ever sent or stored.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { sameHash, sha256Hex, sortBatch } from "../_shared/polym.ts";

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
    .eq("kind", "ingest")
    .maybeSingle();
  return !!data && sameHash(await sha256Hex(token), data.token_hash);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return out({ error: "POST only" }, 405);
  if (!(await allowed(req.headers.get("x-polym-token"))))
    return out({ error: "unauthorized" }, 401);
  const text = await req.text();
  if (text.length > 1_000_000) return out({ error: "too large" }, 413);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return out({ error: "bad json" }, 400);
  }
  const b = sortBatch(raw);
  const problems: string[] = [];
  if (b.events.length) {
    const { error } = await db.from("polym_events").insert(b.events);
    if (error) problems.push(`events: ${error.message}`);
  }
  // Order phases arrive in order (would-send / sending -> sent | failed); later phases win.
  for (const o of b.orders) {
    const { error } = await db.from("polym_orders").upsert(o, { onConflict: "mode,seq" });
    if (error) problems.push(`order ${o.seq}: ${error.message}`);
  }
  for (const r of b.results) {
    const { error } = await db
      .from("polym_orders")
      .update({ filled: r.filled, avg_price: r.avg_price })
      .eq("mode", r.mode)
      .eq("seq", r.seq);
    if (error) problems.push(`result ${r.seq}: ${error.message}`);
  }
  if (b.balances.length) {
    const { error } = await db.from("polym_balance").upsert(b.balances, { onConflict: "at" });
    if (error) problems.push(`balance: ${error.message}`);
  }
  return out(
    { ok: problems.length === 0, stored: b.events.length, problems },
    problems.length ? 500 : 200,
  );
});
