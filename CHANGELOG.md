# Changelog

## Unreleased

- Added shared cross-exchange watchlists across all 10 active Siebly SDKs, with bounded request concurrency, polling, hidden-tab pausing, stale quote tracking, median prices, price history and the `useCrossExchangeWatchlist` React hook.
- Added `subscribeHyperliquidMidsStream()` and `subscribeHyperliquidL2BookStream()`, which return idempotent release functions tied to the acquired socket. React stream hooks now use these so late cleanup after `destroy()` or `reset()` does not close a newer stream.
- Added runnable watchlist and shared WebSocket stream examples.
## 0.2.0 - 2026-12-21

- Added pure typed Zustand selectors in `src/selectors.ts`: `selectBestCrossExchangeVenue`, `selectTopHyperliquidFunding`, `selectOrderBookImbalance`, `selectLiveL2BookImbalance`, `selectActiveStreamSummary`, and `computeOrderBookImbalance`.
- Added per-coin `l2StreamStatuses` tracking plus `clearError()` and `reset()` store lifecycle actions in `src/store.ts`.
- Added `useHyperliquidL2BookStreamStatus`, `useHyperliquidTopFunding`, and `useLiveL2BookImbalance` React hooks in `src/react.ts`.
- Added a `node:test` unit test suite (`test/store.test.mjs`) wired into `npm test`, `prepublishOnly`, and GitHub Actions CI.

## 0.1.1 - 2026-12-21

- Added lazy per-exchange public Siebly SDK REST client cache (`src/clients.ts`: `getPublicClient`, `getHyperliquidClient`, `publicClientCacheSize`, `clearClientCache`) reused across all 10 exchanges.
- Added `ValidationError` and strict input validators plus order-preserving exchange/coin deduplication (`src/validation.ts`), wired through every fetcher and store action.
- Added `CrossExchangeSpreadOptions` with optional per-venue `timeoutMs` isolation on `fetchCrossExchangeSpread`, the store's spread action, and `useCrossExchangeSpread` (exchange array arguments still work).
- Tightened stream reference counting so `destroy()` tears down every socket and the event loop exits naturally.
- Updated `package.json` metadata, exports (`./package.json`), `prepublishOnly`, clean `files` list excluding `dist/smoke.*`, and expanded documentation (`README.md`, `SECURITY.md`, `CONTRIBUTING.md`).

## 0.1.0 - 2026-12-20

- Initial release with a Zustand v5 vanilla store, `subscribeWithSelector`, typed React hooks, and live Hyperliquid WebSocket streams across all 10 active Siebly SDKs.
