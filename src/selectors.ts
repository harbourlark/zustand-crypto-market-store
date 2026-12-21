import type { CryptoMarketState } from './store.js';
import { orderBookKey } from './store.js';
import type {
  ExchangeId,
  HyperliquidPerpSummary,
  NormalizedOrderBook,
  StreamStatus,
} from './types.js';
import { normalizeBase } from './validation.js';

export interface BestVenueSummary {
  readonly symbol: string;
  readonly bestBidExchange: ExchangeId | null;
  readonly bestBidPrice: number | null;
  readonly bestAskExchange: ExchangeId | null;
  readonly bestAskPrice: number | null;
  readonly crossExchangeSpreadBps: number | null;
  readonly venueCount: number;
  readonly errorCount: number;
}

export interface FundingSelectorOptions {
  /** Maximum rows to return. Defaults to 10. */
  readonly limit?: number;
  /** Filter and sort by positive, negative, or absolute funding APR. Defaults to 'abs'. */
  readonly direction?: 'positive' | 'negative' | 'abs';
  /** Minimum open interest in USD to filter out thin markets. Defaults to 0. */
  readonly minOpenInterestUsd?: number;
}

export interface OrderBookImbalance {
  readonly exchange: ExchangeId;
  readonly symbol: string;
  readonly topBidDepthUsd: number;
  readonly topAskDepthUsd: number;
  /** Normalized depth imbalance in [-1, 1], where +1 is all bid depth and -1 is all ask depth. */
  readonly imbalance: number;
  readonly spreadBps: number | null;
}

export interface ActiveStreamSummary {
  readonly midsStatus: StreamStatus;
  readonly liveMidCount: number;
  readonly liveL2Coins: ReadonlyArray<string>;
  readonly hasError: boolean;
}

/** Computes normalized top-of-book USD depth imbalance in [-1, 1]. */
export function computeOrderBookImbalance(book: NormalizedOrderBook): OrderBookImbalance {
  const total = book.topBidDepthUsd + book.topAskDepthUsd;
  const imbalance = total > 0 ? (book.topBidDepthUsd - book.topAskDepthUsd) / total : 0;
  return {
    exchange: book.exchange,
    symbol: book.symbol,
    topBidDepthUsd: book.topBidDepthUsd,
    topAskDepthUsd: book.topAskDepthUsd,
    imbalance,
    spreadBps: book.spreadBps,
  };
}

/** Selects a compact best bid/ask summary across exchanges for a cached symbol spread. */
export function selectBestCrossExchangeVenue(
  state: Pick<CryptoMarketState, 'spreads'>,
  symbol: string,
): BestVenueSummary | null {
  const key = normalizeBase(symbol);
  const spread = state.spreads[key];
  if (!spread) return null;
  return {
    symbol: spread.symbol,
    bestBidExchange: spread.bestBidExchange,
    bestBidPrice: spread.bestBidPrice,
    bestAskExchange: spread.bestAskExchange,
    bestAskPrice: spread.bestAskPrice,
    crossExchangeSpreadBps: spread.crossExchangeSpreadBps,
    venueCount: spread.tickers.length,
    errorCount: spread.errors.length,
  };
}

/** Filters and ranks cached Hyperliquid perpetual markets by funding APR. */
export function selectTopHyperliquidFunding(
  state: Pick<CryptoMarketState, 'hyperliquidPerps'>,
  options: FundingSelectorOptions = {},
): ReadonlyArray<HyperliquidPerpSummary> {
  const limit = Math.max(0, options.limit ?? 10);
  const direction = options.direction ?? 'abs';
  const minOi = options.minOpenInterestUsd ?? 0;

  const filtered = state.hyperliquidPerps.filter((p) => {
    if (p.openInterestUsd < minOi) return false;
    if (direction === 'positive') return p.fundingAprPercent > 0;
    if (direction === 'negative') return p.fundingAprPercent < 0;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (direction === 'positive') return b.fundingAprPercent - a.fundingAprPercent;
    if (direction === 'negative') return a.fundingAprPercent - b.fundingAprPercent;
    return Math.abs(b.fundingAprPercent) - Math.abs(a.fundingAprPercent);
  });

  return sorted.slice(0, limit);
}

/** Selects normalized depth imbalance for a cached REST order book. */
export function selectOrderBookImbalance(
  state: Pick<CryptoMarketState, 'orderBooks'>,
  exchange: ExchangeId,
  symbol: string,
): OrderBookImbalance | null {
  const book = state.orderBooks[orderBookKey(exchange, symbol)];
  return book ? computeOrderBookImbalance(book) : null;
}

/** Selects normalized depth imbalance for a live Hyperliquid WebSocket L2 book. */
export function selectLiveL2BookImbalance(
  state: Pick<CryptoMarketState, 'liveOrderBooks'>,
  coin: string,
): OrderBookImbalance | null {
  const book = state.liveOrderBooks[normalizeBase(coin)];
  return book ? computeOrderBookImbalance(book) : null;
}

/** Summarises active Hyperliquid WebSocket stream statuses and cached live counts. */
export function selectActiveStreamSummary(
  state: Pick<CryptoMarketState, 'mids' | 'midsStreamStatus' | 'liveOrderBooks' | 'lastError'>,
): ActiveStreamSummary {
  return {
    midsStatus: state.midsStreamStatus,
    liveMidCount: Object.keys(state.mids).length,
    liveL2Coins: Object.keys(state.liveOrderBooks).sort(),
    hasError: state.lastError !== null,
  };
}
