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
| `src/bot/`                 | The bot: confirmed tables, rules, the one order function, state, loop           |
| `scripts/check.ts`         | Keyless check of what the bot would do now (imports no order code)              |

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

## The bot

Three strategies on Polymarket US BTC markets, under one set of caps. The
values are the tables the user confirmed (Dec 13 2026) and live in
`src/bot/config.ts`; changing any of them needs a new written yes.

| Strategy              | Market                                    | Rule                                                                                                                                                                                |
| --------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BTC Up or Down 15m    | `cpc-btc-updown-15m-<window start>`       | Buy 2 YES (Up) at 0.40, IOC, when the best ask is 0.40 or less. Once per window; not with under 60 s left.                                                                          |
| BTC Up or Down Hourly | `cpc-btc-updown-1h-<window start>`        | Same rule, hourly window.                                                                                                                                                           |
| BTC hourly ladder     | `cpc-btc-above-hr-<settle time>-<strike>` | At :45-:46 (14-15 min left), the strike within 2% of BTC whose YES ask or NO price is 0.90-0.95, closest to 0.925. 1 contract at the price seen (at most 0.95), IOC. Once per hour. |

Shared: **$2.00 all-time** worst-case spend (price plus the highest fee,
saved to disk before each order and never lowered), 5 orders per run, 60 s
between orders, a check every 30 s, `AUTOMATIC` order flag.

Before every order the one order function (`src/bot/orders.ts`) checks the
stop file, that the market is open and is the window in its slug, the tick,
minimum size and fee, the time left, every table value, the price against the
ask, the per-window, per-run, pace and spend limits. Live only, it then checks
buying power and asks the exchange for a preview; a failed preview skips the
order. An order that errors or times out creates `state/STOP` and ends the run.
**Nothing is ever retried.**

```sh
npm run check   # keyless: what the bot would do at current prices
npm run bot     # dry run: no keys, no orders; logs to logs/, state in state/dry/
```

Live, with your keys in the environment (from https://polymarket.us/developer):

```sh
export POLYMARKET_KEY_ID=...        # in your own shell, never in a file in this repo
export POLYMARKET_SECRET_KEY=...
POLYMARKET_LIVE_TRADING=1 npm run bot
```

- Stop at any time: Ctrl-C, or `touch state/STOP` (the bot will not start
  again until you delete it, after checking your open orders and activity).
- The live total is in `state/live/spend.json`. The dry run keeps its own in
  `state/dry/`; delete that folder to start a fresh dry run.
- If the bot stopped with an order "sending", its outcome is unknown: check
  the Polymarket US app before deleting `state/STOP`.

## The app feed (Supabase)

The iOS app reads the bot's results from two Supabase Edge Functions in the
`fillsign` project (source in `supabase/`):

- `polym-ingest`: the bot posts its own audit events (checks, orders, fills,
  live balance every 10 min). Header `x-polym-token`.
- `polym-app`: the app reads orders with profit (settlements from Polymarket US
  public data), balance history, run status and the live BTC books. Header
  `x-polym-view`.

Both tokens are stored only as SHA-256 hashes (`public.polym_auth`); the tables
have RLS on with no client policies. **No Polymarket key is ever sent to
Supabase or the phone.** To report, set before `npm run bot`:

```sh
export POLYM_FEED_URL=https://qxicmbqqyedtggaowvrr.supabase.co/functions/v1/polym-ingest
export POLYM_FEED_TOKEN=...   # from your .polym-tokens file
```

If the feed is down the bot carries on and only prints one warning.

## Notes

- Polymarket US is down for maintenance on Thursdays, 6–8am ET: open orders are
  canceled and every request returns 503.
- The public rate limit is 25 requests/second per IP.
- Fees: <https://docs.polymarket.us/fees.md>.
