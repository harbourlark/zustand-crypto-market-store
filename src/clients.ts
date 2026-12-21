import { RestClient as HyperliquidClient } from '@siebly/hyperliquid-api';
import { MainClient as BinanceClient } from 'binance';
import { RestClientV5 as BybitClient } from 'bybit-api';
import { RestClient as OkxClient } from 'okx-api';
import { RestClientV2 as BitgetClient } from 'bitget-api';
import { SpotClient as KucoinSpotClient } from 'kucoin-api';
import { RestClient as GateClient } from 'gateio-api';
import { CBAdvancedTradeClient } from 'coinbase-api';
import { SpotClient as KrakenSpotClient } from '@siebly/kraken-api';
import { SpotClient as HtxSpotClient } from '@siebly/htx-api';
import type { ExchangeId } from './types.js';

export interface PublicClientMap {
  hyperliquid: HyperliquidClient;
  binance: BinanceClient;
  bybit: BybitClient;
  okx: OkxClient;
  bitget: BitgetClient;
  kucoin: KucoinSpotClient;
  gateio: GateClient;
  coinbase: CBAdvancedTradeClient;
  kraken: KrakenSpotClient;
  htx: HtxSpotClient;
}

const clientCache = new Map<ExchangeId, PublicClientMap[ExchangeId]>();

function createPublicClient<E extends ExchangeId>(exchange: E): PublicClientMap[E] {
  switch (exchange) {
    case 'hyperliquid':
      return new HyperliquidClient() as PublicClientMap[E];
    case 'binance':
      return new BinanceClient() as PublicClientMap[E];
    case 'bybit':
      return new BybitClient() as PublicClientMap[E];
    case 'okx':
      return new OkxClient() as PublicClientMap[E];
    case 'bitget':
      return new BitgetClient() as PublicClientMap[E];
    case 'kucoin':
      return new KucoinSpotClient() as PublicClientMap[E];
    case 'gateio':
      return new GateClient() as PublicClientMap[E];
    case 'coinbase':
      return new CBAdvancedTradeClient() as PublicClientMap[E];
    case 'kraken':
      return new KrakenSpotClient() as PublicClientMap[E];
    case 'htx':
      return new HtxSpotClient() as PublicClientMap[E];
  }
}

/** Lazily returns a cached public REST client for the given exchange (no API keys required). */
export function getPublicClient<E extends ExchangeId>(exchange: E): PublicClientMap[E] {
  const existing = clientCache.get(exchange);
  if (existing !== undefined) {
    return existing as PublicClientMap[E];
  }
  const created = createPublicClient(exchange);
  clientCache.set(exchange, created);
  return created;
}

/** Convenience accessor for the cached public Hyperliquid REST client. */
export function getHyperliquidClient(): HyperliquidClient {
  return getPublicClient('hyperliquid');
}

/** Returns the number of currently instantiated public exchange REST clients in cache. */
export function publicClientCacheSize(): number {
  return clientCache.size;
}

/** Clears the cached public exchange REST clients (useful for tests or teardown). */
export function clearClientCache(): void {
  clientCache.clear();
}
