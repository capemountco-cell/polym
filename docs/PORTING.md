# Porting record: edart-api → Polym

edart-api is a Lovable/TanStack Start backend that trades Kalshi's 15-minute
and hourly crypto markets. Polym is a fresh repository (no shared history)
that keeps what doesn't depend on Kalshi and puts Polymarket US behind one
exchange interface. Nothing from edart-api's Kalshi layer remains.

## Ported (unchanged or with renames only)

| edart-api                                                             | Polym                          | Change                                                                |
| --------------------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------- |
| `tsconfig.json`, `.prettierrc`, `.prettierignore`, `eslint.config.js` | same                           | React, Vite and DOM settings removed for a Node project               |
| `vitest.config.ts`                                                    | same                           | Node environment; Polymarket env vars blanked in tests                |
| `src/lib/viewtoken.ts` (+ test)                                       | `src/lib/viewtoken.ts`         | `canViewHistory` → `canView`; route-scan test dropped (no routes yet) |
| `src/lib/activity.ts`                                                 | `src/lib/activity.ts`          | `coin`/`ticker` → `market`                                            |
| `quant.ts` `phi`, `phiInv` (+ test)                                   | `src/lib/math.ts`              | none                                                                  |
| `apitrade.ts` `kellyCents` (+ test)                                   | `src/lib/math.ts` `kellyShare` | decimal prices, returns a share                                       |

## Rewritten for Polymarket US

| edart-api                                                                                           | Polym                                                                                                                         |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/kalshi.ts` (RSA/Ed25519 PEM signing, REST client, 429 retry, markets, order book, candles) | `src/exchange/types.ts` + `src/exchange/polymarket/*` via the `polymarket-us` SDK (it signs); order creation is never retried |
| `apitrade.ts` `place`, `orderBody`, `position(s)`, `positionFrom`                                   | `PolymarketTrading.create/preview/order/position`, `mapping.ts`                                                               |
| `kalshi.ts` `balanceCents`                                                                          | `PolymarketTrading.balance` (`currentBalance`, `buyingPower`)                                                                 |
| `kalshi.ts` `bookPrices`, `liveQuote`                                                               | `PolymarketMarketData.quote` (`/bbo`, YES best bid/ask)                                                                       |
| whole-cent prices everywhere                                                                        | `src/lib/price.ts`: decimal YES prices, per-market tick and minimum size                                                      |
| `quant.ts` `feePoints` (Kalshi fees)                                                                | `src/lib/fees.ts` (Polymarket US taker fee formula)                                                                           |
| `guards.ts` `withinSizeCap`, `sellWithinHeld`, breaker (+ tests)                                    | `src/lib/guards.ts`, same cases in YES/NO decimals; the breaker no longer tries Kalshi shard transfers                        |
| `rules.ts` range checking                                                                           | `src/lib/ranges.ts`: out-of-range values are errors, not silent defaults                                                      |
| `KALSHI_API_KEY_ID`, `KALSHI_PRIVATE_KEY`                                                           | `POLYMARKET_KEY_ID`, `POLYMARKET_SECRET_KEY`                                                                                  |
| no Node CI                                                                                          | `.github/workflows/test.yml` (typecheck, lint, tests; no secrets)                                                             |

## Dropped, and why

| edart-api                                                                                                                                                         | Reason                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kalshi strategies: `decide`/`choose` (apitrade), `hourly.ts`, `fade.ts`, `resting.ts`, `cuttimer.ts`, `thinking.ts`, `quant.ts` model, `rules.json`               | Built for Kalshi's 15-minute and hourly crypto markets (series tickers, Coinbase spot, 1-minute candles, cent thresholds). Whether Polymarket US lists such markets is unknown. |
| `kalshi.ts` shard transfers, `routes/api/kalshi/api-level.ts`                                                                                                     | Kalshi account features with no documented Polymarket US counterpart; both move money or change the account                                                                     |
| `dedupeKey` / client order IDs                                                                                                                                    | The SDK has no client order ID; bots persist their own state instead                                                                                                            |
| `ledger.ts`                                                                                                                                                       | Rebuilds history from Kalshi fills and settlements; Polymarket US uses `portfolio.activities` (to be rewritten when needed)                                                     |
| HTTP routes (`tick`, `sell`, `check`, `health`, `activity`, `history`, `trading/limits`, `agent/step`), `server.ts`, error pages, React/shadcn UI, Lovable config | Polym's bot is a local process, not a hosted API; `agent/step` is the Edart iPhone agent and its Kalshi playbook                                                                |
| `scripts/dryrun.ts`, `scripts/tune.ts`, `scripts/monitor/*`                                                                                                       | Replays and research on Kalshi data                                                                                                                                             |
| `ios/` (Monemetrics app and Supabase function)                                                                                                                    | Kalshi-specific feed; a Polymarket app is planned separately                                                                                                                    |
| `rules-log.md`, monitor notes                                                                                                                                     | Hold Kalshi account results; not carried over                                                                                                                                   |
