import { useEffect } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { normalizeBase, type CrossExchangeSpreadOptions } from './exchanges.js';
import {
  candleKey,
  getDefaultCryptoMarketStore,
  orderBookKey,
  type CryptoMarketState,
  type CryptoMarketStore,
} from './store.js';
import type { CandleInterval } from '@siebly/hyperliquid-api';
import {
  selectLiveL2BookImbalance,
  selectTopHyperliquidFunding,
  type FundingSelectorOptions,
} from './selectors.js';
import type { ExchangeId } from './types.js';
import {
  crossExchangeWatchlistKey,
  type CrossExchangeWatchlist,
  type CrossExchangeWatchlistOptions,
} from './watchlist.js';

export { useShallow, useStore };

/**
 * Builds typed React hooks bound to one store. Components re-render only when the
 * selected slice changes; stream hooks start the WebSocket in useEffect and stop it on unmount.
 */
export function createCryptoMarketHooks(store: CryptoMarketStore) {
  function useCryptoMarketStore<T>(selector: (state: CryptoMarketState) => T): T {
    return useStore(store, selector);
  }

  /**
   * Selects the cached spread for a symbol. When options or an exchange list are given, the hook also
   * loads the snapshot on mount (with optional per-venue timeoutMs isolation) and refetches when they change.
   */
  function useCrossExchangeSpread(
    symbol: string,
    exchangesOrOptions?: ReadonlyArray<ExchangeId> | CrossExchangeSpreadOptions,
  ) {
    const key = normalizeBase(symbol);
    const optionsKey = exchangesOrOptions === undefined ? '' : JSON.stringify(exchangesOrOptions);
    useEffect(() => {
      if (exchangesOrOptions === undefined || !key) return;
      store
        .getState()
        .fetchCrossExchangeSpread(key, exchangesOrOptions)
        .catch((err: unknown) => {
          store.setState({ lastError: err instanceof Error ? err.message : String(err) });
        });
      // optionsKey captures exchangesOrOptions by value so inline objects do not refetch every render
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, optionsKey]);
    return useCryptoMarketStore((s) => s.spreads[key]);
  }

  function useOrderBook(exchange: ExchangeId, symbol: string) {
    const key = orderBookKey(exchange, symbol);
    return useCryptoMarketStore((s) => s.orderBooks[key]);
  }

  function useHyperliquidPerps() {
    return useCryptoMarketStore(useShallow((s) => s.hyperliquidPerps));
  }

  function useHyperliquidCandles(coin: string, interval: CandleInterval = '1h') {
    const key = candleKey(coin, interval);
    return useCryptoMarketStore((s) => s.candles[key]);
  }

  function useHyperliquidAccount(address: string) {
    const key = address.trim().toLowerCase();
    return useCryptoMarketStore((s) => s.accounts[key]);
  }

  function useHyperliquidMid(coin: string) {
    const base = normalizeBase(coin);
    return useCryptoMarketStore((s) => s.mids[base]);
  }

  function useHyperliquidMids() {
    return useCryptoMarketStore(useShallow((s) => s.mids));
  }

  function useHyperliquidMidsStreamStatus() {
    return useCryptoMarketStore((s) => s.midsStreamStatus);
  }

  function useHyperliquidL2Book(coin: string) {
    const base = normalizeBase(coin);
    return useCryptoMarketStore((s) => s.liveOrderBooks[base]);
  }

  function useHyperliquidL2BookStreamStatus(coin: string) {
    const base = normalizeBase(coin);
    return useCryptoMarketStore((s) => s.l2StreamStatuses[base] ?? 'idle');
  }

  function useHyperliquidTopFunding(options?: FundingSelectorOptions) {
    return useCryptoMarketStore(useShallow((s) => selectTopHyperliquidFunding(s, options)));
  }

  function useLiveL2BookImbalance(coin: string) {
    return useCryptoMarketStore(useShallow((s) => selectLiveL2BookImbalance(s, coin)));
  }

  /** Starts the shared allMids stream while any mounted component uses it, stops it when the last one unmounts. */
  function useHyperliquidMidsStream() {
    useEffect(() => {
      return store.getState().subscribeHyperliquidMidsStream();
    }, []);
    return useCryptoMarketStore(
      useShallow((s) => ({ mids: s.mids, status: s.midsStreamStatus })),
    );
  }

  /** Starts the l2Book stream for one coin while mounted and stops it on unmount or coin change. */
  function useHyperliquidL2BookStream(coin: string) {
    const base = normalizeBase(coin);
    useEffect(() => {
      if (!base) return;
      return store.getState().subscribeHyperliquidL2BookStream(base);
    }, [base]);
    return useCryptoMarketStore((s) => s.liveOrderBooks[base]);
  }

  /** Keeps a shared cross-exchange watchlist refreshed while mounted. */
  function useCrossExchangeWatchlist(
    symbols: ReadonlyArray<string>,
    options?: CrossExchangeWatchlistOptions,
  ): CrossExchangeWatchlist | undefined {
    const key = crossExchangeWatchlistKey(symbols, options);
    useEffect(() => {
      const [assets, config] = JSON.parse(key) as [string[], CrossExchangeWatchlistOptions];
      return store.getState().subscribeCrossExchangeWatchlist(key, assets, config);
    }, [key]);
    return useCryptoMarketStore((s) => s.crossExchangeWatchlists[key]);
  }

  return {
    store,
    useCryptoMarketStore,
    useCrossExchangeWatchlist,
    useCrossExchangeSpread,
    useOrderBook,
    useHyperliquidPerps,
    useHyperliquidCandles,
    useHyperliquidAccount,
    useHyperliquidMid,
    useHyperliquidMids,
    useHyperliquidMidsStreamStatus,
    useHyperliquidL2Book,
    useHyperliquidL2BookStreamStatus,
    useHyperliquidTopFunding,
    useLiveL2BookImbalance,
    useHyperliquidMidsStream,
    useHyperliquidL2BookStream,
  };
}

export type CryptoMarketHooks = ReturnType<typeof createCryptoMarketHooks>;

const defaultHooks = createCryptoMarketHooks(getDefaultCryptoMarketStore());

export const defaultCryptoMarketStore: CryptoMarketStore = defaultHooks.store;
export const useCryptoMarketStore = defaultHooks.useCryptoMarketStore;
export const useCrossExchangeSpread = defaultHooks.useCrossExchangeSpread;
export const useCrossExchangeWatchlist = defaultHooks.useCrossExchangeWatchlist;
export const useOrderBook = defaultHooks.useOrderBook;
export const useHyperliquidPerps = defaultHooks.useHyperliquidPerps;
export const useHyperliquidCandles = defaultHooks.useHyperliquidCandles;
export const useHyperliquidAccount = defaultHooks.useHyperliquidAccount;
export const useHyperliquidMid = defaultHooks.useHyperliquidMid;
export const useHyperliquidMids = defaultHooks.useHyperliquidMids;
export const useHyperliquidMidsStreamStatus = defaultHooks.useHyperliquidMidsStreamStatus;
export const useHyperliquidL2Book = defaultHooks.useHyperliquidL2Book;
export const useHyperliquidL2BookStreamStatus = defaultHooks.useHyperliquidL2BookStreamStatus;
export const useHyperliquidTopFunding = defaultHooks.useHyperliquidTopFunding;
export const useLiveL2BookImbalance = defaultHooks.useLiveL2BookImbalance;
export const useHyperliquidMidsStream = defaultHooks.useHyperliquidMidsStream;
export const useHyperliquidL2BookStream = defaultHooks.useHyperliquidL2BookStream;
