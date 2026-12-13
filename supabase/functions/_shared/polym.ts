// Pure helpers shared by the polym-ingest and polym-app edge functions (and
// tested with vitest in the Polym repo). No Deno or network imports here.

export type Mode = "dry" | "live";
export type IncomingEvent = {
  at: string;
  mode: Mode;
  event: string;
  fields: Record<string, unknown>;
};

export type OrderRow = {
  mode: Mode;
  seq: number;
  at: string;
  plan: string | null;
  market_slug: string;
  intent: string | null;
  yes_price: number;
  quantity: number;
  max_cost_cents: number;
  phase: string;
  order_id: string | null;
};
export type OrderResult = { mode: Mode; seq: number; filled: number; avg_price: number | null };
export type BalanceRow = { at: string; current_balance: number; buying_power: number };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.length > 0 && v.length <= 300 ? v : null;
const PHASE: Record<string, string> = {
  "would-send": "would-send",
  sending: "sending",
  sent: "sent",
  "order-failed": "failed",
};

/** Validates a batch from the bot and sorts it into table rows. Bad items are dropped, never guessed. */
export function sortBatch(raw: unknown): {
  events: IncomingEvent[];
  orders: OrderRow[];
  results: OrderResult[];
  balances: BalanceRow[];
} {
  const list = Array.isArray((raw as { events?: unknown })?.events)
    ? ((raw as { events: unknown[] }).events.slice(0, 500) as unknown[])
    : [];
  const events: IncomingEvent[] = [];
  const orders: OrderRow[] = [];
  const results: OrderResult[] = [];
  const balances: BalanceRow[] = [];
  for (const item of list) {
    const e = item as Partial<IncomingEvent>;
    const at = str(e?.at);
    if (!at || !Number.isFinite(Date.parse(at))) continue;
    if (e.mode !== "dry" && e.mode !== "live") continue;
    const event = str(e.event);
    if (!event || event.length > 40) continue;
    const f = e.fields && typeof e.fields === "object" ? (e.fields as Record<string, unknown>) : {};
    if (JSON.stringify(f).length > 4000) continue;
    events.push({ at, mode: e.mode, event, fields: f });

    const seq = num(f["seq"]);
    if (PHASE[event] && seq !== null && Number.isInteger(seq)) {
      const slug = str(f["marketSlug"]);
      const yes = num(f["yesPrice"]);
      const qty = num(f["quantity"]);
      const cost = num(f["maxCostCents"]);
      if (slug && yes !== null && qty !== null && cost !== null)
        orders.push({
          mode: e.mode,
          seq,
          at,
          plan: str(f["plan"]),
          market_slug: slug,
          intent: str(f["intent"]),
          yes_price: yes,
          quantity: qty,
          max_cost_cents: Math.round(cost),
          phase: PHASE[event]!,
          order_id: str(f["id"]),
        });
    }
    if (event === "order-result" && seq !== null) {
      results.push({
        mode: e.mode,
        seq,
        filled: num(f["filled"]) ?? 0,
        avg_price: num(f["avgPrice"]),
      });
    }
    if (event === "balance" && e.mode === "live") {
      const b = num(f["currentBalance"]);
      const p = num(f["buyingPower"]);
      if (b !== null && p !== null) balances.push({ at, current_balance: b, buying_power: p });
    }
  }
  return { events, orders, results, balances };
}

/** The API taker fee in cents (theta 0.0695, banker's rounding), as on docs.polymarket.us/fees. */
export function feeCents(contracts: number, price: number): number {
  const exact = 0.0695 * contracts * price * (1 - price) * 100;
  const floor = Math.floor(exact + 1e-9);
  return Math.abs(exact - floor - 0.5) < 1e-9
    ? floor % 2 === 0
      ? floor
      : floor + 1
    : Math.round(exact);
}

export type PnlInput = {
  mode: Mode;
  intent: string | null;
  yes_price: number;
  quantity: number;
  phase: string;
  filled: number | null;
  avg_price: number | null;
  settlement: number | null;
};
export type Pnl = {
  side: "yes" | "no";
  contracts: number;
  /** Price paid per contract for the side bought. */
  paid: number;
  costCents: number;
  /** null until the market settles. */
  payoutCents: number | null;
  pnlCents: number | null;
  won: boolean | null;
};

/**
 * Profit of one order. Live: what filled, at the average fill price. Dry run
 * (paper): as if it had filled in full at its limit. Failed or unfilled: zero.
 * Settlement is in YES terms (1 = YES won).
 */
export function pnl(o: PnlInput): Pnl {
  const side = o.intent === "BUY_SHORT" ? "no" : "yes";
  const contracts =
    o.mode === "dry"
      ? o.phase === "would-send"
        ? o.quantity
        : 0
      : o.phase === "sent"
        ? (o.filled ?? 0)
        : 0;
  const yes = o.mode === "live" && o.avg_price !== null ? o.avg_price : o.yes_price;
  const paid = side === "yes" ? yes : Math.round((1 - yes) * 1e6) / 1e6;
  const costCents =
    contracts > 0 ? Math.round(contracts * paid * 100) + feeCents(contracts, paid) : 0;
  if (o.settlement === null || contracts === 0)
    return {
      side,
      contracts,
      paid,
      costCents,
      payoutCents: contracts === 0 ? 0 : null,
      pnlCents: contracts === 0 ? 0 : null,
      won: null,
    };
  const value = side === "yes" ? o.settlement : 1 - o.settlement;
  const payoutCents = Math.round(contracts * value * 100);
  return {
    side,
    contracts,
    paid,
    costCents,
    payoutCents,
    pnlCents: payoutCents - costCents,
    won: value >= 0.5,
  };
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison of two hex digests. */
export function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** UTC slug time, e.g. 2026-12-13-0115z. */
export function slugTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}z`;
}
