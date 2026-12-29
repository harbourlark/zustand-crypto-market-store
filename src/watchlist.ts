import { fetchOrderBook, round } from './exchanges.js';
import {
  ALL_EXCHANGES,
  type ExchangeFailure,
  type ExchangeId,
  type ExchangeTicker,
} from './types.js';
import {
  ValidationError,
  dedupeExchanges,
  validateCoins,
  validateIntegerRange,
  validateTimeoutMs,
} from './validation.js';

export interface CrossExchangeWatchlistOptions {
  /** Exchanges to query. Defaults to all 10 active exchanges. */
  exchanges?: ReadonlyArray<ExchangeId>;
  /** Delay after a refresh finishes before the next refresh starts (1000 to 3600000 ms). Defaults to 10000. */
  intervalMs?: number;
  /** Timeout for each exchange request (100 to 60000 ms). Defaults to 8000. */
  timeoutMs?: number;
  /** Maximum simultaneous exchange requests within this watchlist (1 to 50). Defaults to 10. */
  concurrency?: number;
  /** Number of median price samples retained per asset (0 to 500). Defaults to 30. */
  historySize?: number;
  /** Pause scheduled refreshes while the browser tab is hidden. Defaults to true. */
  pauseWhenHidden?: boolean;
}

export interface WatchlistQuote extends ExchangeTicker {
  /** Time this venue last returned a valid quote. */
  readonly updatedAt: string;
  /** True when the latest refresh failed and this quote is retained from an earlier refresh. */
  readonly stale: boolean;
  /** Difference from the current median in basis points; null for stale quotes. */
  readonly deviationBps: number | null;
}

export interface WatchlistPricePoint {
  readonly time: string;
  readonly medianPrice: number;
}

export interface WatchlistEntry {
  readonly symbol: string;
  readonly status: 'live' | 'partial' | 'error';
  /** Median of fresh mid prices, or the last known median when every venue fails. */
  readonly medianPrice: number | null;
  /** Quotes in the order of the requested exchanges. */
  readonly quotes: ReadonlyArray<WatchlistQuote>;
  readonly errors: ReadonlyArray<ExchangeFailure>;
  readonly updatedAt: string;
  readonly lastSuccessAt: string | null;
  /** Change from the oldest retained history sample to the current median, in basis points. */
  readonly changeBps: number | null;
  readonly history: ReadonlyArray<WatchlistPricePoint>;
}

export interface CrossExchangeWatchlist {
  readonly id: string;
  readonly symbols: ReadonlyArray<string>;
  readonly exchanges: ReadonlyArray<ExchangeId>;
  readonly status: 'loading' | 'live' | 'partial' | 'error' | 'paused';
  readonly refreshing: boolean;
  /** Entries in the order of the requested symbols. Empty until the first refresh completes. */
  readonly entries: ReadonlyArray<WatchlistEntry>;
  readonly refreshCount: number;
  readonly consecutiveFailures: number;
  readonly nextRefreshAt: string | null;
}

interface ResolvedOptions {
  exchanges: ExchangeId[];
  intervalMs: number;
  timeoutMs: number;
  concurrency: number;
  historySize: number;
  pauseWhenHidden: boolean;
}

interface Controller {
  readonly key: string;
  readonly config: ResolvedOptions;
  subscribers: number;
  active: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  inflight: Promise<CrossExchangeWatchlist> | undefined;
  visibilityListener: (() => void) | undefined;
  data: CrossExchangeWatchlist;
}

export interface WatchlistManager {
  subscribe(id: string, symbols: ReadonlyArray<string>, options?: CrossExchangeWatchlistOptions): () => void;
  refresh(id: string): Promise<CrossExchangeWatchlist>;
  stopAll(): void;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const high = sorted[middle];
  const low = sorted[middle - 1];
  if (high === undefined) return null;
  if (sorted.length % 2 === 1) return high;
  return low === undefined ? high : (low + high) / 2;
}

/** Builds the key used by useCrossExchangeWatchlist from normalised symbols and options. */
export function crossExchangeWatchlistKey(
  symbols: ReadonlyArray<string>,
  options: CrossExchangeWatchlistOptions = {},
): string {
  const resolved = resolveOptions(symbols, options);
  return JSON.stringify([resolved.symbols, resolved.config]);
}

function resolveOptions(
  rawSymbols: ReadonlyArray<string>,
  options: CrossExchangeWatchlistOptions,
): { symbols: string[]; config: ResolvedOptions } {
  if (!Array.isArray(rawSymbols) || rawSymbols.length === 0) {
    throw new ValidationError('symbols', 'symbols must contain between 1 and 20 assets');
  }
  const symbols = validateCoins(rawSymbols, 'symbols');
  if (symbols.length > 20) {
    throw new ValidationError('symbols', 'symbols must contain between 1 and 20 assets');
  }
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new ValidationError('options', 'watchlist options must be an object');
  }
  const pauseWhenHidden = options.pauseWhenHidden ?? true;
  if (typeof pauseWhenHidden !== 'boolean') {
    throw new ValidationError('pauseWhenHidden', 'pauseWhenHidden must be a boolean');
  }
  return {
    symbols,
    config: {
      exchanges: dedupeExchanges(options.exchanges ?? ALL_EXCHANGES),
      intervalMs: validateIntegerRange(options.intervalMs ?? 10_000, 'intervalMs', 1_000, 3_600_000),
      timeoutMs: validateTimeoutMs(options.timeoutMs ?? 8_000),
      concurrency: validateIntegerRange(options.concurrency ?? 10, 'concurrency', 1, 50),
      historySize: validateIntegerRange(options.historySize ?? 30, 'historySize', 0, 500),
      pauseWhenHidden,
    },
  };
}

function isHidden(controller: Controller): boolean {
  return (
    controller.config.pauseWhenHidden &&
    typeof document !== 'undefined' &&
    document.visibilityState === 'hidden'
  );
}

type QuoteResult =
  | { ok: true; ticker: ExchangeTicker }
  | { ok: false; error: ExchangeFailure };

async function loadQuote(exchange: ExchangeId, symbol: string, timeoutMs: number): Promise<QuoteResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const book = await Promise.race([
      fetchOrderBook(exchange, symbol, 1),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(exchange + ' timed out after ' + timeoutMs + 'ms')), timeoutMs);
      }),
    ]);
    const bestBid = book.bids[0]?.price;
    const bestAsk = book.asks[0]?.price;
    if (
      bestBid === undefined ||
      bestAsk === undefined ||
      !Number.isFinite(bestBid) ||
      !Number.isFinite(bestAsk) ||
      bestBid <= 0 ||
      bestAsk <= 0
    ) {
      throw new Error('Empty top-of-book levels');
    }
    const midPrice = (bestBid + bestAsk) / 2;
    return {
      ok: true,
      ticker: {
        exchange,
        market: book.market,
        symbol,
        bestBid,
        bestAsk,
        midPrice,
        spreadBps: round(((bestAsk - bestBid) / midPrice) * 10_000, 3),
        latencyMs: book.latencyMs,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: { exchange, message: err instanceof Error ? err.message : String(err) },
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function buildEntry(
  symbol: string,
  results: ReadonlyArray<QuoteResult>,
  previous: WatchlistEntry | undefined,
  historySize: number,
  now: string,
): WatchlistEntry {
  const errors: ExchangeFailure[] = [];
  const quotes: WatchlistQuote[] = [];
  const freshPrices: number[] = [];

  for (const result of results) {
    if (result.ok) {
      freshPrices.push(result.ticker.midPrice);
      quotes.push({ ...result.ticker, updatedAt: now, stale: false, deviationBps: null });
    } else {
      errors.push(result.error);
      const old = previous?.quotes.find((q) => q.exchange === result.error.exchange);
      if (old) quotes.push({ ...old, stale: true, deviationBps: null });
    }
  }

  const freshMedian = median(freshPrices);
  const medianPrice = freshMedian ?? previous?.medianPrice ?? null;
  const history = [...(previous?.history ?? [])];
  if (freshMedian !== null && historySize > 0) {
    history.push({ time: now, medianPrice: freshMedian });
    if (history.length > historySize) history.splice(0, history.length - historySize);
  }
  const first = history[0];
  return {
    symbol,
    status: errors.length === 0 ? 'live' : freshMedian !== null ? 'partial' : 'error',
    medianPrice,
    quotes: quotes.map((quote) => ({
      ...quote,
      deviationBps:
        !quote.stale && freshMedian !== null
          ? round(((quote.midPrice - freshMedian) / freshMedian) * 10_000, 3)
          : null,
    })),
    errors,
    updatedAt: now,
    lastSuccessAt: freshMedian !== null ? now : (previous?.lastSuccessAt ?? null),
    changeBps:
      freshMedian !== null && first
        ? round(((freshMedian - first.medianPrice) / first.medianPrice) * 10_000, 3)
        : null,
    history,
  };
}

export function createWatchlistManager(
  publish: (watchlists: Readonly<Record<string, CrossExchangeWatchlist>>) => void,
): WatchlistManager {
  const controllers = new Map<string, Controller>();

  const sync = (): void => {
    const record: Record<string, CrossExchangeWatchlist> = {};
    for (const [id, controller] of controllers) {
      Object.defineProperty(record, id, {
        value: controller.data,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    publish(record);
  };

  const update = (controller: Controller, patch: Partial<CrossExchangeWatchlist>): void => {
    if (!controller.active) return;
    controller.data = { ...controller.data, ...patch };
    sync();
  };

  const clearTimer = (controller: Controller): void => {
    if (controller.timer !== undefined) clearTimeout(controller.timer);
    controller.timer = undefined;
  };

  const stop = (controller: Controller): void => {
    controller.active = false;
    clearTimer(controller);
    if (controller.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', controller.visibilityListener);
    }
    controllers.delete(controller.data.id);
  };

  const run = (controller: Controller): Promise<CrossExchangeWatchlist> => {
    if (controller.inflight) return controller.inflight;
    clearTimer(controller);

    const task = Promise.resolve().then(async () => {
      try {
        if (!controller.active) return controller.data;
        update(controller, { refreshing: true, nextRefreshAt: null });
        const { config } = controller;
        const { symbols } = controller.data;
        const jobs = symbols.flatMap((symbol, symbolIndex) =>
          config.exchanges.map((exchange, exchangeIndex) => ({ symbol, symbolIndex, exchange, exchangeIndex })),
        );
        const results: QuoteResult[][] = symbols.map(() => []);
        let next = 0;
        const worker = async (): Promise<void> => {
          while (controller.active && next < jobs.length) {
            const job = jobs[next++];
            if (!job) break;
            const result = await loadQuote(job.exchange, job.symbol, config.timeoutMs);
            const row = results[job.symbolIndex];
            if (row) row[job.exchangeIndex] = result;
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(config.concurrency, jobs.length) }, () => worker()),
        );
        if (!controller.active) return controller.data;

        const now = new Date().toISOString();
        const entries = symbols.map((symbol, index) =>
          buildEntry(symbol, results[index] ?? [], controller.data.entries[index], config.historySize, now),
        );
        const failed = entries.every((entry) => entry.status === 'error');
        const consecutiveFailures = failed ? controller.data.consecutiveFailures + 1 : 0;
        const status: CrossExchangeWatchlist['status'] = failed
          ? 'error'
          : entries.some((entry) => entry.status !== 'live')
            ? 'partial'
            : 'live';

        let nextRefreshAt: string | null = null;
        const paused = isHidden(controller);
        if (!paused) {
          const delay =
            consecutiveFailures > 0
              ? Math.max(
                  config.intervalMs,
                  Math.min(60_000, config.intervalMs * 2 ** Math.min(consecutiveFailures, 16)),
                )
              : config.intervalMs;
          nextRefreshAt = new Date(Date.now() + delay).toISOString();
          controller.timer = setTimeout(() => {
            controller.timer = undefined;
            if (controller.active) void run(controller);
          }, delay);
        }
        controller.inflight = undefined;
        update(controller, {
          entries,
          status: paused ? 'paused' : status,
          refreshing: false,
          refreshCount: controller.data.refreshCount + 1,
          consecutiveFailures,
          nextRefreshAt,
        });
        return controller.data;
      } catch (err) {
        controller.inflight = undefined;
        throw err;
      }
    });
    controller.inflight = task;
    return task;
  };

  return {
    subscribe(id, rawSymbols, options = {}) {
      if (typeof id !== 'string' || id.trim().length === 0 || id.length > 2_000) {
        throw new ValidationError('id', 'watchlist id must be a non-empty string of at most 2000 characters');
      }
      const { symbols, config } = resolveOptions(rawSymbols, options);
      const key = JSON.stringify([symbols, config]);
      let controller = controllers.get(id);
      if (controller && controller.key !== key) {
        throw new ValidationError('id', 'Active watchlist "' + id + '" already uses different symbols or options');
      }
      const created = controller === undefined;
      if (!controller) {
        controller = {
          key,
          config,
          subscribers: 0,
          active: true,
          timer: undefined,
          inflight: undefined,
          visibilityListener: undefined,
          data: {
            id,
            symbols,
            exchanges: config.exchanges,
            status: 'loading',
            refreshing: false,
            entries: [],
            refreshCount: 0,
            consecutiveFailures: 0,
            nextRefreshAt: null,
          },
        };
        controllers.set(id, controller);
      }
      const current = controller;
      current.subscribers += 1;

      if (created) {
        if (config.pauseWhenHidden && typeof document !== 'undefined') {
          current.visibilityListener = () => {
            if (!current.active) return;
            if (isHidden(current)) {
              clearTimer(current);
              update(current, { status: 'paused', nextRefreshAt: null });
            } else if (current.data.status === 'paused') {
              void run(current);
            }
          };
          document.addEventListener('visibilitychange', current.visibilityListener);
        }
        sync();
        if (current.active) void run(current);
      }

      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (!current.active) return;
        current.subscribers -= 1;
        if (current.subscribers === 0) {
          stop(current);
          sync();
        }
      };
    },

    async refresh(id) {
      const controller = controllers.get(id);
      if (!controller) {
        throw new ValidationError('id', 'No active watchlist with id "' + id + '"');
      }
      return run(controller);
    },

    stopAll() {
      for (const controller of controllers.values()) stop(controller);
      sync();
    },
  };
}
