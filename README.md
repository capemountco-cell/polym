# Polym

Trading tools for [Polymarket US](https://polymarket.us), the CFTC-regulated US
prediction market, built on the official
[`polymarket-us`](https://www.npmjs.com/package/polymarket-us) TypeScript SDK.
It reuses the exchange-independent parts of edart-api (a Kalshi bot); see
[docs/PORTING.md](docs/PORTING.md).

> **There is no sandbox. Every Polymarket US order is real money.** Code here runs
> dry unless you set `POLYMARKET_LIVE_TRADING=1` yourself.

## Layout

| Path                       | What it is                                                                      |
| -------------------------- | ------------------------------------------------------------------------------- |
| `src/exchange/types.ts`    | The one exchange interface: `MarketData` (public, keyless) and `Trading` (keys) |
| `src/exchange/polymarket/` | Its implementation with the `polymarket-us` SDK, and the response mapping       |
| `src/lib/price.ts`         | Exact tick, price and quantity maths (ticks can be 0.005, sizes 0.01)           |
| `src/lib/fees.ts`          | Taker fee from docs.polymarket.us/fees.md, and a worst-case fee for caps        |
| `src/lib/guards.ts`        | Size cap, sell-within-held and refusal breaker (from edart-api)                 |
| `src/lib/*`                | Other helpers ported from edart-api                                             |

Prices are always **YES prices in dollars** (0.01–0.99), as Polymarket US defines
them. Buying NO at q is a `BUY_SHORT` at YES price `1 − q`.

## Setup

Node 20 or newer:

```sh
npm ci
npm test          # unit tests, fake exchange clients, no network, no keys
npm run typecheck
npm run lint
```

Run TypeScript with `npx tsx`, not Bun: Bun loads `.env` on its own, which can
turn a "test" run into a live one.

## API keys

Only needed for live trading and account reads, never for tests or dry runs.

1. Create a key at <https://polymarket.us/developer> (KYC complete; sign in the
   same way you sign in to the app). The secret is shown once.
2. Export it in your own shell, or put it in a git-ignored `.env`:
   `POLYMARKET_KEY_ID` and `POLYMARKET_SECRET_KEY` (see `.env.example`).
3. Never commit, paste or log the keys. If one leaks, revoke it at the developer
   portal and make a new one.

| Variable                  | Purpose                                               |
| ------------------------- | ----------------------------------------------------- |
| `POLYMARKET_KEY_ID`       | API key ID (was `KALSHI_API_KEY_ID` in edart-api)     |
| `POLYMARKET_SECRET_KEY`   | Ed25519 secret, base64 (was `KALSHI_PRIVATE_KEY`)     |
| `POLYMARKET_LIVE_TRADING` | Set to `1` only by you, to let a bot send real orders |

## Notes

- Polymarket US is down for maintenance on Thursdays, 6–8am ET: open orders are
  canceled and every request returns 503.
- The public rate limit is 25 requests/second per IP.
- Fees: <https://docs.polymarket.us/fees.md>.
