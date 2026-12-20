# zustand-crypto-market-store

Zustand v5 store for crypto market data in strict TypeScript: a framework-agnostic vanilla store with `subscribeWithSelector`, typed React hooks, and live Hyperliquid WebSocket streams written straight into state. Covers Hyperliquid perpetuals and 10 exchanges, with no API keys needed for public data.

Built on the [Siebly](https://siebly.io) exchange SDKs. Docs: https://docs.siebly.com/ and https://docs.siebly.com/hyperliquid/ (more at [siebly.com](https://siebly.com)).

## Exchanges

| Venue | SDK |
| --- | --- |
| Hyperliquid | [@siebly/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | [binance](https://github.com/sieblyio/binance) |
| Bybit | [bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | [okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | [bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | [kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | [gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | [coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | [@siebly/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | [@siebly/htx-api](https://github.com/sieblyio/htx-api) |

The SDKs handle base URLs, signing and transport, so this package contains no hardcoded endpoints.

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

- `fetchCrossExchangeSpread(symbol)`: concurrent `Promise.allSettled` fan-out across all 10 Siebly SDKs, with per-exchange errors collected instead of failing the whole snapshot.
- `fetchOrderBook(exchange, symbol, depth?)`
- `fetchHyperliquidPerps(limit?)`
- `fetchHyperliquidCandles(coin, interval?, limit?)`
- `fetchHyperliquidAccount(address)`: strictly validates `0x` followed by 40 hex characters before any request.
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

## API key security

Everything here uses public market data, which requires no API keys. If you extend it to authenticated trading:

- Keep exchange API keys strictly server-side, behind an API route or BFF. Never put them in browser bundles or in Zustand persisted state.
- Enforce strict IP whitelists on every key.
- Grant only the minimum permissions needed for the required capabilities (read-only where possible, never withdrawals unless essential).
- On Hyperliquid, use dedicated API/agent wallets rather than your main wallet key.

## Scripts

- `npm run typecheck`: strict TypeScript with `noUncheckedIndexedAccess`
- `npm run build`: compile to `dist/`
- `npm run smoke`: 8 live mainnet checks against a real Zustand store with `subscribeWithSelector` listeners, including both WebSocket streams

## Licence

MIT
