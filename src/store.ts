import {
  WebsocketClient as HyperliquidWsClient,
  type CandleInterval,
  type DefaultLogger,
  type WebsocketMessageEvent,
} from '@siebly/hyperliquid-api';
import { subscribeWithSelector } from 'zustand/middleware';
import { createStore, type Mutate, type StoreApi } from 'zustand/vanilla';
import {
  EXCHANGE_INFOS,
  fetchCrossExchangeSpread as loadCrossExchangeSpread,
  fetchHyperliquidAccount as loadHyperliquidAccount,
  fetchHyperliquidCandles as loadHyperliquidCandles,
  fetchHyperliquidPerps as loadHyperliquidPerps,
  fetchOrderBook as loadOrderBook,
  finalizeBook,
  normalizeBase,
  type CrossExchangeSpreadOptions,
} from './exchanges.js';
import {
  createWatchlistManager,
  type CrossExchangeWatchlist,
  type CrossExchangeWatchlistOptions,
} from './watchlist.js';
import {
  isHyperliquidAddress,
  validateCandleInterval,
  validateDepth,
  validateEvmAddress,
  validateLimit,
  validateSymbol,
} from './validation.js';
import {
  type BookLevel,
  type Candle,
  type CrossExchangeSpread,
  type ExchangeId,
  type ExchangeInfo,
  type HyperliquidAccountSummary,
  type HyperliquidPerpSummary,
  type LiveL2Book,
  type NormalizedOrderBook,
  type StreamStatus,
} from './types.js';

export interface CryptoMarketState {
  readonly exchanges: ReadonlyArray<ExchangeInfo>;
  readonly spreads: Readonly<Record<string, CrossExchangeSpread>>;
  readonly orderBooks: Readonly<Record<string, NormalizedOrderBook>>;
  readonly hyperliquidPerps: ReadonlyArray<HyperliquidPerpSummary>;
  readonly candles: Readonly<Record<string, Candle[]>>;
  readonly accounts: Readonly<Record<string, HyperliquidAccountSummary>>;
  readonly mids: Readonly<Record<string, number>>;
  readonly midsStreamStatus: StreamStatus;
  readonly liveOrderBooks: Readonly<Record<string, LiveL2Book>>;
  readonly l2StreamStatuses: Readonly<Record<string, StreamStatus>>;
  readonly crossExchangeWatchlists: Readonly<Record<string, CrossExchangeWatchlist>>;
  readonly lastError: string | null;

  /** Starts or shares a polling cross-exchange watchlist. Returns an idempotent release function. */
  subscribeCrossExchangeWatchlist(
    id: string,
    symbols: ReadonlyArray<string>,
    options?: CrossExchangeWatchlistOptions,
  ): () => void;
  /** Refreshes an active watchlist, joining any refresh already in progress. */
  refreshCrossExchangeWatchlist(id: string): Promise<CrossExchangeWatchlist>;

  fetchCrossExchangeSpread(
    symbol: string,
    exchangesOrOptions?: ReadonlyArray<ExchangeId> | CrossExchangeSpreadOptions,
  ): Promise<CrossExchangeSpread>;
  fetchOrderBook(exchange: ExchangeId, symbol: string, depth?: number): Promise<NormalizedOrderBook>;
  fetchHyperliquidPerps(limit?: number): Promise<HyperliquidPerpSummary[]>;
  fetchHyperliquidCandles(coin: string, interval?: CandleInterval, limit?: number): Promise<Candle[]>;
  fetchHyperliquidAccount(address: string): Promise<HyperliquidAccountSummary>;
  /** Reference counted: each start must be matched by a stop. */
  startHyperliquidMidsStream(): void;
  stopHyperliquidMidsStream(): void;
  /** Reference counted per coin: each start must be matched by a stop. */
  startHyperliquidL2BookStream(coin: string): void;
  stopHyperliquidL2BookStream(coin: string): void;
  /** Acquires the shared allMids stream and returns an idempotent release tied to that socket. */
  subscribeHyperliquidMidsStream(): () => void;
  /** Acquires the shared l2Book stream for a coin and returns an idempotent release tied to that socket. */
  subscribeHyperliquidL2BookStream(coin: string): () => void;
  /** Clears the current lastError value. */
  clearError(): void;
  /** Closes all active streams, stops watchlists and resets cached market state to initial empty slices. */
  reset(): void;
  /** Closes every active WebSocket stream and stops watchlists. The store stays usable for REST actions and can restart streams. */
  destroy(): void;
}

export type CryptoMarketStore = Mutate<StoreApi<CryptoMarketState>, [['zustand/subscribeWithSelector', never]]>;

export interface CryptoMarketStoreOptions {
  /** Depth kept per side for live l2Book updates. Defaults to 10. */
  l2BookDepth?: number;
  logger?: DefaultLogger;
}

export const quietLogger: DefaultLogger = {
  trace: () => {},
  info: () => {},
  error: () => {},
};

export { isHyperliquidAddress };

export function orderBookKey(exchange: ExchangeId, symbol: string): string {
  return exchange + ':' + normalizeBase(symbol);
}

export function candleKey(coin: string, interval: CandleInterval = '1h'): string {
  return normalizeBase(coin) + ':' + interval;
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

export function createCryptoMarketStore(options: CryptoMarketStoreOptions = {}): CryptoMarketStore {
  const l2Depth = validateDepth(options.l2BookDepth ?? 10, 'l2BookDepth');
  const logger = options.logger ?? quietLogger;

  let midsClient: HyperliquidWsClient | null = null;
  let midsRefs = 0;
  const l2Clients = new Map<string, HyperliquidWsClient>();
  const l2Refs = new Map<string, number>();

  return createStore<CryptoMarketState>()(
    subscribeWithSelector((set, get) => {
      const watchlists = createWatchlistManager((crossExchangeWatchlists) => set({ crossExchangeWatchlists }));
      const openClient = (): HyperliquidWsClient => new HyperliquidWsClient({ connectionTimeout: 10_000 }, logger);

      const closeMids = (status: StreamStatus): void => {
        const client = midsClient;
        midsClient = null;
        if (client) {
          client.removeAllListeners();
          client.closeAll();
        }
        set({ midsStreamStatus: status });
      };

      const closeL2 = (coin: string, status: StreamStatus = 'stopped'): void => {
        const client = l2Clients.get(coin);
        if (client) {
          l2Clients.delete(coin);
          client.removeAllListeners();
          client.closeAll();
        }
        set((state) => ({ l2StreamStatuses: { ...state.l2StreamStatuses, [coin]: status } }));
      };

      return {
        exchanges: EXCHANGE_INFOS,
        spreads: {},
        orderBooks: {},
        hyperliquidPerps: [],
        candles: {},
        accounts: {},
        crossExchangeWatchlists: {},
        subscribeCrossExchangeWatchlist: (id, symbols, options) => watchlists.subscribe(id, symbols, options),
        refreshCrossExchangeWatchlist: (id) => watchlists.refresh(id),
        mids: {},
        midsStreamStatus: 'idle',
        liveOrderBooks: {},
        l2StreamStatuses: {},
        lastError: null,

        async fetchCrossExchangeSpread(symbol, exchangesOrOptions) {
          const spread = await loadCrossExchangeSpread(symbol, exchangesOrOptions);
          set((state) => ({ spreads: { ...state.spreads, [spread.symbol]: spread } }));
          return spread;
        },

        async fetchOrderBook(exchange, symbol, depth = 10) {
          validateDepth(depth);
          const book = await loadOrderBook(exchange, symbol, depth);
          set((state) => ({ orderBooks: { ...state.orderBooks, [orderBookKey(exchange, symbol)]: book } }));
          return book;
        },

        async fetchHyperliquidPerps(limit = 20) {
          const perps = await loadHyperliquidPerps({ limit, sort: 'openInterest' });
          set({ hyperliquidPerps: perps });
          return perps;
        },

        async fetchHyperliquidCandles(coin, interval = '1h', limit = 24) {
          validateCandleInterval(interval);
          validateLimit(limit);
          const candles = await loadHyperliquidCandles(coin, interval, limit);
          set((state) => ({ candles: { ...state.candles, [candleKey(coin, interval)]: candles } }));
          return candles;
        },

        async fetchHyperliquidAccount(address) {
          let validated: string;
          try {
            validated = validateEvmAddress(address);
          } catch (err) {
            set({ lastError: toError(err).message });
            throw err;
          }
          const account = await loadHyperliquidAccount(validated);
          set((state) => ({ accounts: { ...state.accounts, [account.address]: account }, lastError: null }));
          return account;
        },

        startHyperliquidMidsStream() {
          midsRefs += 1;
          if (midsClient) return;
          const ws = openClient();
          midsClient = ws;
          set({ midsStreamStatus: 'connecting' });

          ws.on('message', (event: WebsocketMessageEvent) => {
            if (midsClient !== ws || event.channel !== 'allMids') return;
            const mids: Record<string, number> = { ...get().mids };
            let changed = false;
            for (const [coin, raw] of Object.entries(event.data.mids)) {
              const parsed = Number(raw);
              if (Number.isFinite(parsed) && parsed > 0 && mids[coin] !== parsed) {
                mids[coin] = parsed;
                changed = true;
              }
            }
            if (changed || get().midsStreamStatus !== 'live') {
              set({ mids, midsStreamStatus: 'live' });
            }
          });
          ws.on('exception', (err: unknown) => {
            if (midsClient === ws) set({ midsStreamStatus: 'error', lastError: toError(err).message });
          });
          ws.subscribe({ type: 'allMids' }).catch((err: unknown) => {
            if (midsClient === ws) set({ midsStreamStatus: 'error', lastError: toError(err).message });
          });
        },

        stopHyperliquidMidsStream() {
          midsRefs = Math.max(0, midsRefs - 1);
          if (midsRefs > 0) return;
          closeMids('stopped');
        },

        startHyperliquidL2BookStream(coin) {
          const base = validateSymbol(coin, 'coin');
          l2Refs.set(base, (l2Refs.get(base) ?? 0) + 1);
          if (l2Clients.has(base)) return;
          const ws = openClient();
          l2Clients.set(base, ws);
          set((state) => ({ l2StreamStatuses: { ...state.l2StreamStatuses, [base]: 'connecting' } }));

          const toLevels = (rows: ReadonlyArray<{ px: string; sz: string }>): BookLevel[] =>
            rows
              .slice(0, l2Depth)
              .map((l) => ({ price: Number(l.px), size: Number(l.sz) }))
              .filter((l) => Number.isFinite(l.price) && Number.isFinite(l.size) && l.price > 0);

          ws.on('message', (event: WebsocketMessageEvent) => {
            if (l2Clients.get(base) !== ws || event.channel !== 'l2Book' || event.data.coin !== base) return;
            const [rawBids, rawAsks] = event.data.levels;
            const book = finalizeBook('hyperliquid', base + '-PERP', base, toLevels(rawBids), toLevels(rawAsks), performance.now());
            const previous = get().liveOrderBooks[base];
            const live: LiveL2Book = {
              ...book,
              updateCount: (previous?.updateCount ?? 0) + 1,
              receivedAt: new Date().toISOString(),
            };
            set((state) => ({
              liveOrderBooks: { ...state.liveOrderBooks, [base]: live },
              l2StreamStatuses: { ...state.l2StreamStatuses, [base]: 'live' },
            }));
          });
          ws.on('exception', (err: unknown) => {
            if (l2Clients.get(base) === ws) {
              set((state) => ({
                l2StreamStatuses: { ...state.l2StreamStatuses, [base]: 'error' },
                lastError: toError(err).message,
              }));
            }
          });
          ws.subscribe({ type: 'l2Book', coin: base }).catch((err: unknown) => {
            if (l2Clients.get(base) === ws) {
              set((state) => ({
                l2StreamStatuses: { ...state.l2StreamStatuses, [base]: 'error' },
                lastError: toError(err).message,
              }));
            }
          });
        },

        stopHyperliquidL2BookStream(coin) {
          const base = normalizeBase(coin);
          const refs = Math.max(0, (l2Refs.get(base) ?? 0) - 1);
          if (refs > 0) {
            l2Refs.set(base, refs);
            return;
          }
          l2Refs.delete(base);
          closeL2(base);
        },

        subscribeHyperliquidMidsStream() {
          get().startHyperliquidMidsStream();
          const acquired = midsClient;
          let released = false;
          return () => {
            if (released) return;
            released = true;
            if (acquired !== null && midsClient === acquired) {
              get().stopHyperliquidMidsStream();
            }
          };
        },

        subscribeHyperliquidL2BookStream(coin) {
          const base = validateSymbol(coin, 'coin');
          get().startHyperliquidL2BookStream(base);
          const acquired = l2Clients.get(base);
          let released = false;
          return () => {
            if (released) return;
            released = true;
            if (acquired !== undefined && l2Clients.get(base) === acquired) {
              get().stopHyperliquidL2BookStream(base);
            }
          };
        },

        clearError() {
          set({ lastError: null });
        },

        reset() {
          watchlists.stopAll();
          midsRefs = 0;
          l2Refs.clear();
          closeMids('idle');
          for (const coin of [...l2Clients.keys()]) closeL2(coin, 'idle');
          set({
            spreads: {},
            orderBooks: {},
            hyperliquidPerps: [],
            candles: {},
            accounts: {},
            crossExchangeWatchlists: {},
            mids: {},
            midsStreamStatus: 'idle',
            liveOrderBooks: {},
            l2StreamStatuses: {},
            lastError: null,
          });
        },

        destroy() {
          watchlists.stopAll();
          midsRefs = 0;
          l2Refs.clear();
          closeMids('stopped');
          for (const coin of [...l2Clients.keys()]) closeL2(coin, 'stopped');
        },
      };
    }),
  );
}

let defaultStore: CryptoMarketStore | undefined;

/** Lazily created shared store used by the default React hooks. */
export function getDefaultCryptoMarketStore(): CryptoMarketStore {
  defaultStore ??= createCryptoMarketStore();
  return defaultStore;
}
