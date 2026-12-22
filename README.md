# zustand-crypto-market-store

[![CI](https://github.com/harbourlark/zustand-crypto-market-store/actions/workflows/ci.yml/badge.svg)](https://github.com/harbourlark/zustand-crypto-market-store/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/zustand-crypto-market-store.svg)](https://www.npmjs.com/package/zustand-crypto-market-store)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6.svg)](tsconfig.json)
[![Zustand v5](https://img.shields.io/badge/Zustand-v5-443e38.svg)](https://github.com/pmndrs/zustand)

Zustand v5 store for crypto market data in strict TypeScript: a framework-agnostic vanilla store with `subscribeWithSelector`, typed React hooks, lazy per-exchange SDK client caching, strict input validation, and live Hyperliquid WebSocket streams written straight into state. Covers the Hyperliquid API and 10 crypto exchange APIs, with no API keys needed for public data.

Built on the [Siebly](https://siebly.io) TypeScript exchange SDKs. Full SDK docs live at [docs.siebly.com](https://docs.siebly.com/) and [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/), with the ecosystem overview at [siebly.com](https://siebly.com).

## Architecture

```
React components (zustand-crypto-market-store/react)  |  Node / Vue / Svelte (zustand/vanilla)
   |
   +--> useCryptoMarketStore(selector), use* hooks   (useShallow, re-render only on slice change)
   +--> store.subscribe(selector, listener)          (subscribeWithSelector)
   |
   v
createCryptoMarketStore()  actions: fetch*, start/stop*Stream (reference counted), destroy()
   |
   +--> Hyperliquid WebsocketClient (allMids, l2Book)  ->  set({ mids, liveOrderBooks })
   |
   v
Lazy Siebly SDK Client Cache (src/clients.ts) + ValidationError (src/validation.ts)
   |
   +--> Hyperliquid (@siebly/hyperliquid-api)   +--> Binance (binance)
   +--> Bybit (bybit-api)                       +--> OKX (okx-api)
   +--> Bitget (bitget-api)                     +--> KuCoin (kucoin-api)
   +--> Gate.io (gateio-api)                    +--> Coinbase (coinbase-api)
   +--> Kraken (@siebly/kraken-api)             +--> HTX (@siebly/htx-api)
```

The Siebly SDKs handle all base URLs, request signing, WebSocket heartbeats, and transport, so this package contains zero hardcoded exchange endpoints.

## Supported exchanges (all 10 active Siebly SDKs)

| Venue | npm package | GitHub repository | Example market |
| --- | --- | --- | --- |
| Hyperliquid | [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) | `BTC-PERP` |
| Binance | [`binance`](https://www.npmjs.com/package/binance) | [sieblyio/binance](https://github.com/sieblyio/binance) | `BTCUSDT` |
| Bybit | [`bybit-api`](https://www.npmjs.com/package/bybit-api) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) | `BTCUSDT` |
| OKX | [`okx-api`](https://www.npmjs.com/package/okx-api) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) | `BTC-USDT` |
| Bitget | [`bitget-api`](https://www.npmjs.com/package/bitget-api) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) | `BTCUSDT` |
| KuCoin | [`kucoin-api`](https://www.npmjs.com/package/kucoin-api) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) | `BTC-USDT` |
| Gate.io | [`gateio-api`](https://www.npmjs.com/package/gateio-api) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) | `BTC_USDT` |
| Coinbase | [`coinbase-api`](https://www.npmjs.com/package/coinbase-api) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) | `BTC-USD` |
| Kraken | [`@siebly/kraken-api`](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) | `XBTUSD` |
| HTX | [`@siebly/htx-api`](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) | `btcusdt` |

## Install

```bash
git clone https://github.com/harbourlark/zustand-crypto-market-store.git
cd zustand-crypto-market-store
npm ci
npm run smoke   # live mainnet checks, no keys
```

## Vanilla store (zustand/vanilla)

```ts
import { createCryptoMarketStore } from 'zustand-crypto-market-store';

const store = createCryptoMarketStore();

// Selector subscriptions only fire when the selected slice changes
const unsubscribe = store.subscribe(
  (s) => s.spreads.BTC,
  (spread) => console.log(spread?.crossExchangeSpreadBps),
);

await store.getState().fetchCrossExchangeSpread('BTC');
await store.getState().fetchOrderBook('hyperliquid', 'ETH', 5);
await store.getState().fetchHyperliquidPerps(10);
unsubscribe();

store.getState().startHyperliquidMidsStream();
store.getState().startHyperliquidL2BookStream('BTC');
// ...
store.getState().destroy(); // closes every WebSocket
```

### State

| Key | Contents |
| --- | --- |
| `exchanges` | All 10 active exchanges with their Siebly SDK names |
| `spreads` | `Record<string, CrossExchangeSpread>` keyed by base symbol (`BTC`) |
| `orderBooks` | `Record<string, NormalizedOrderBook>` keyed by `orderBookKey(exchange, symbol)` (`hyperliquid:ETH`) |
| `hyperliquidPerps` | `HyperliquidPerpSummary[]` sorted by open interest, with funding APR |
| `candles` | `Record<string, Candle[]>` keyed by `candleKey(coin, interval)` (`BTC:1h`) |
| `accounts` | `Record<string, HyperliquidAccountSummary>` keyed by lowercase address |
| `mids`, `midsStreamStatus` | Live Hyperliquid `allMids` prices and stream status |
| `liveOrderBooks` | `Record<string, LiveL2Book>` keyed by coin, with an `updateCount` |

### Actions

- `fetchCrossExchangeSpread(symbol, exchangesOrOptions?)`: concurrent `Promise.allSettled` fan-out across all 10 Siebly SDKs, with per-exchange errors collected instead of failing the whole snapshot. Pass an exchange array (deduplicated in order) or `{ exchanges, timeoutMs }` for per-venue timeout isolation. Pass an exchange array (deduplicated in order) or `{ exchanges, timeoutMs }` for per-venue timeout isolation.
- `fetchOrderBook(exchange, symbol, depth?)`
- `fetchHyperliquidPerps(limit?)`
- `fetchHyperliquidCandles(coin, interval?, limit?)`
- `fetchHyperliquidAccount(address)`: strictly validates `0x` followed by 40 hex characters before any request (try the public HLP vault `0xdfc24b077bc1425ad1dea75bcb6f8158e10df303`).
- `startHyperliquidMidsStream()` / `stopHyperliquidMidsStream()`: `@siebly/hyperliquid-api` `WebsocketClient` `allMids`.
- `startHyperliquidL2BookStream(coin)` / `stopHyperliquidL2BookStream(coin)`: `@siebly/hyperliquid-api` `WebsocketClient` `l2Book`.
- `destroy()`: closes all active WebSocket streams. The store can restart streams afterwards.

Stream starts and stops are reference counted, so several consumers can share one socket and it closes only when the last one stops.

## React hooks

```tsx
import { useCrossExchangeSpread, useHyperliquidL2BookStream } from 'zustand-crypto-market-store/react';

function BtcPanel() {
  const spread = useCrossExchangeSpread('BTC');
  const book = useHyperliquidL2BookStream('BTC');
  return (
    <p>
      Spread {spread?.crossExchangeSpreadBps ?? '...'} bps, HL bid {book?.bids[0]?.price ?? '...'}
    </p>
  );
}
```

Default-store hooks: `useCryptoMarketStore(selector)`, `useCrossExchangeSpread`, `useOrderBook`, `useHyperliquidPerps`, `useHyperliquidCandles`, `useHyperliquidAccount`, `useHyperliquidMid`, `useHyperliquidMids`, `useHyperliquidMidsStreamStatus`, `useHyperliquidL2Book`, `useHyperliquidMidsStream`, `useHyperliquidL2BookStream`.

For your own store, call `createCryptoMarketHooks(store)` to get the same hooks bound to it. The stream hooks start the WebSocket in `useEffect` and stop it on unmount. Object and array selections use `useShallow`.

`react` is an optional peer dependency, only needed for the `/react` entry point.

Pass options straight into the hook to load on mount and refetch when they change:

```tsx
const spread = useCrossExchangeSpread('BTC', { exchanges: ['hyperliquid', 'binance', 'okx'], timeoutMs: 8_000 });
```

## Validation and client caching

- **Lazy client caching**: `getPublicClient(exchange)` creates at most one public Siebly REST client per exchange and reuses it across every store action. `getHyperliquidClient()`, `publicClientCacheSize()` and `clearClientCache()` help with diagnostics and test teardown.
- **Strict input validation**: invalid symbols, unknown exchange IDs, out-of-range depths and limits, unsupported candle intervals, malformed `0x` addresses, and out-of-range `timeoutMs` values throw `ValidationError` (with a `field` property) before any exchange request.
- **Order-preserving deduplication**: `dedupeExchanges` and `validateCoins` drop duplicates while keeping caller order.
- **Per-venue timeout isolation**: `{ timeoutMs: 8_000 }` puts one slow exchange into `snapshot.errors` instead of delaying the whole cross-exchange snapshot.

## Security and API key hygiene

Everything here uses public market data, which requires no API keys. If you extend it to authenticated trading:

- Keep exchange API keys strictly server-side, behind an API route or BFF. Never put them in browser bundles or in Zustand persisted state.
- Enforce strict IP whitelists on every key.
- Grant only the minimum permissions needed for the required capabilities (read-only where possible, never withdrawals unless essential).
- On Hyperliquid, use a dedicated API wallet (agent wallet) approved from your main account rather than your main wallet private key. API wallets can trade but cannot withdraw.

See [SECURITY.md](SECURITY.md) for reporting details.

## Scripts

- `npm run typecheck`: strict TypeScript with `noUncheckedIndexedAccess`
- `npm run build`: compile to `dist/`
- `npm test`: build and run the `node:test` unit suite (validators, selectors, store lifecycle, and 10-SDK catalogue checks)
- `npm run smoke`: 11 live mainnet checks with zero API keys: 10/10 client cache reuse, 10/10 BTC spread, deduplication and `timeoutMs`, Hyperliquid book, perps, candles and HLP vault, `ValidationError` rejections, and both WebSocket streams synced into the store with `subscribeWithSelector` listeners, clean `destroy()` teardown and a natural event-loop exit

## Related projects

- [tanstack-crypto-query](https://github.com/harbourlark/tanstack-crypto-query): TanStack Query v5 key factories, `queryOptions` and live Hyperliquid cache sync on the same 10 Siebly SDKs.
- [Siebly SDK docs](https://docs.siebly.com/) and the [Hyperliquid TypeScript SDK guide](https://docs.siebly.com/hyperliquid/).
- [siebly.io](https://siebly.io) and [siebly.com](https://siebly.com): open-source TypeScript and JavaScript SDKs for crypto exchange APIs, maintained by a global, remote team.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md).

## Licence

MIT
