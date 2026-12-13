// Public BTC prices from GET gateway.polymarket.us/v1/asset-prices/history
// (no authentication): the same index the BTC markets settle on.

export type Candle = { t: number; close: number };

export function candlesFrom(raw: unknown, asset = "btc"): Candle[] {
  const series = (raw as { series?: unknown[] })?.series;
  if (!Array.isArray(series)) return [];
  const s = series.find((x) => (x as { asset?: { symbol?: string } })?.asset?.symbol === asset) as
    { candles?: { timestamp?: unknown; close?: unknown }[] } | undefined;
  return (s?.candles ?? [])
    .map((c) => ({ t: Number(c.timestamp), close: Number(c.close) }))
    .filter((c) => Number.isFinite(c.t) && Number.isFinite(c.close) && c.close > 0);
}

/** The last hour of 1-minute BTC candles. */
export async function btcMinutes(nowMs: number, fetcher: typeof fetch = fetch): Promise<Candle[]> {
  const to = Math.floor(nowMs / 1000);
  const url = `https://gateway.polymarket.us/v1/asset-prices/history?assets=crypto:btc&from=${to - 3600}&to=${to}&bucket=ASSET_PRICE_BUCKET_1M`;
  const r = await fetcher(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`asset prices answered ${r.status}`);
  return candlesFrom(await r.json());
}
