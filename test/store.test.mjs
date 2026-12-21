import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_EXCHANGES,
  EXCHANGE_INFOS,
  ValidationError,
  candleKey,
  clearClientCache,
  computeOrderBookImbalance,
  createCryptoMarketStore,
  dedupeExchanges,
  getPublicClient,
  isCandleInterval,
  isExchangeId,
  isHyperliquidAddress,
  normalizeBase,
  orderBookKey,
  publicClientCacheSize,
  selectActiveStreamSummary,
  selectBestCrossExchangeVenue,
  selectLiveL2BookImbalance,
  selectOrderBookImbalance,
  selectTopHyperliquidFunding,
  validateCandleInterval,
  validateDepth,
  validateEvmAddress,
  validateLimit,
  validateSymbol,
  validateTimeoutMs,
} from '../dist/index.js';

test('EXCHANGE_INFOS covers all 10 active Siebly SDKs', () => {
  assert.equal(ALL_EXCHANGES.length, 10);
  assert.equal(EXCHANGE_INFOS.length, 10);
  const sdks = new Set(EXCHANGE_INFOS.map((e) => e.sdk));
  for (const sdk of [
    '@siebly/hyperliquid-api',
    'binance',
    'bybit-api',
    'okx-api',
    'bitget-api',
    'kucoin-api',
    'gateio-api',
    'coinbase-api',
    '@siebly/kraken-api',
    '@siebly/htx-api',
  ]) {
    assert.ok(sdks.has(sdk), `missing SDK ${sdk}`);
  }
});

test('normalizeBase and key builders normalise quote suffixes and case', () => {
  assert.equal(normalizeBase(' btc-usdt '), 'BTC');
  assert.equal(normalizeBase('eth_perp'), 'ETH');
  assert.equal(normalizeBase('SOL/USDC'), 'SOL');
  assert.equal(orderBookKey('hyperliquid', 'btc-perp'), 'hyperliquid:BTC');
  assert.equal(candleKey('eth-usdc', '15m'), 'ETH:15m');
});

test('validators accept valid inputs and throw ValidationError on invalid ones', () => {
  assert.equal(validateSymbol('btc-usdt'), 'BTC');
  assert.throws(() => validateSymbol('!!!'), ValidationError);
  assert.equal(isExchangeId('hyperliquid'), true);
  assert.equal(isExchangeId('unknown'), false);
  assert.deepEqual(dedupeExchanges(['hyperliquid', 'binance', 'hyperliquid', 'okx']), [
    'hyperliquid',
    'binance',
    'okx',
  ]);
  assert.throws(() => dedupeExchanges([]), ValidationError);
  assert.equal(validateDepth(20), 20);
  assert.throws(() => validateDepth(0), ValidationError);
  assert.throws(() => validateDepth(51), ValidationError);
  assert.equal(validateLimit(100), 100);
  assert.throws(() => validateLimit(501), ValidationError);
  assert.equal(isCandleInterval('1h'), true);
  assert.equal(validateCandleInterval('4h'), '4h');
  assert.throws(() => validateCandleInterval('7m'), ValidationError);
  assert.equal(validateTimeoutMs(5000), 5000);
  assert.throws(() => validateTimeoutMs(50), ValidationError);
  assert.equal(isHyperliquidAddress('0xdfc24b077bc1425ad1dea75bcb6f8158e10df303'), true);
  assert.equal(
    validateEvmAddress('0xDFC24B077BC1425AD1DEA75BCB6F8158E10DF303'),
    '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303',
  );
  assert.throws(() => validateEvmAddress('not-an-address'), ValidationError);
});

test('client cache lazily instantiates and clears across exchanges', () => {
  clearClientCache();
  assert.equal(publicClientCacheSize(), 0);
  const hl1 = getPublicClient('hyperliquid');
  const hl2 = getPublicClient('hyperliquid');
  assert.strictEqual(hl1, hl2);
  assert.equal(publicClientCacheSize(), 1);
  getPublicClient('binance');
  assert.equal(publicClientCacheSize(), 2);
  clearClientCache();
  assert.equal(publicClientCacheSize(), 0);
});

test('selectors compute best venue, funding rankings, imbalance, and stream summaries', () => {
  const store = createCryptoMarketStore();
  store.setState({
    spreads: {
      BTC: {
        symbol: 'BTC',
        tickers: [
          {
            exchange: 'hyperliquid',
            market: 'BTC-PERP',
            symbol: 'BTC',
            bestBid: 95010,
            bestAsk: 95015,
            midPrice: 95012.5,
            spreadBps: 0.526,
            latencyMs: 42,
          },
          {
            exchange: 'binance',
            market: 'BTCUSDT',
            symbol: 'BTC',
            bestBid: 95005,
            bestAsk: 95008,
            midPrice: 95006.5,
            spreadBps: 0.316,
            latencyMs: 38,
          },
        ],
        errors: [],
        bestBidExchange: 'hyperliquid',
        bestBidPrice: 95010,
        bestAskExchange: 'binance',
        bestAskPrice: 95008,
        crossExchangeSpreadBps: -0.21,
        fetchedAt: '2026-12-21T18:00:00.000Z',
      },
    },
    hyperliquidPerps: [
      {
        coin: 'BTC',
        markPrice: 95000,
        oraclePrice: 94990,
        fundingRateHourly: 0.00002,
        fundingAprPercent: 17.52,
        openInterestUsd: 500_000_000,
        dayVolumeUsd: 1_200_000_000,
      },
      {
        coin: 'SOL',
        markPrice: 190,
        oraclePrice: 190.1,
        fundingRateHourly: -0.00005,
        fundingAprPercent: -43.8,
        openInterestUsd: 200_000_000,
        dayVolumeUsd: 600_000_000,
      },
      {
        coin: 'TINY',
        markPrice: 1,
        oraclePrice: 1,
        fundingRateHourly: 0.0002,
        fundingAprPercent: 175.2,
        openInterestUsd: 100_000,
        dayVolumeUsd: 50_000,
      },
    ],
    orderBooks: {
      'hyperliquid:BTC': {
        exchange: 'hyperliquid',
        market: 'BTC-PERP',
        symbol: 'BTC',
        bids: [{ price: 95000, size: 3 }],
        asks: [{ price: 95010, size: 1 }],
        spreadBps: 1.05,
        topBidDepthUsd: 285000,
        topAskDepthUsd: 95010,
        latencyMs: 30,
        timestampMs: 1_766_340_000_000,
      },
    },
    liveOrderBooks: {
      ETH: {
        exchange: 'hyperliquid',
        market: 'ETH-PERP',
        symbol: 'ETH',
        bids: [{ price: 3200, size: 10 }],
        asks: [{ price: 3201, size: 30 }],
        spreadBps: 3.12,
        topBidDepthUsd: 32000,
        topAskDepthUsd: 96030,
        latencyMs: 12,
        timestampMs: 1_766_340_000_000,
        updateCount: 4,
        receivedAt: '2026-12-21T18:00:01.000Z',
      },
    },
    mids: { BTC: 95000, ETH: 3200 },
    midsStreamStatus: 'live',
  });

  const state = store.getState();

  const best = selectBestCrossExchangeVenue(state, 'btc-usdt');
  assert.ok(best);
  assert.equal(best.bestBidExchange, 'hyperliquid');
  assert.equal(best.bestAskExchange, 'binance');
  assert.equal(best.venueCount, 2);
  assert.equal(selectBestCrossExchangeVenue(state, 'DOGE'), null);

  const absTop = selectTopHyperliquidFunding(state, { minOpenInterestUsd: 1_000_000 });
  assert.deepEqual(absTop.map((p) => p.coin), ['SOL', 'BTC']);

  const posTop = selectTopHyperliquidFunding(state, { direction: 'positive', limit: 1 });
  assert.deepEqual(posTop.map((p) => p.coin), ['TINY']);

  const negTop = selectTopHyperliquidFunding(state, { direction: 'negative' });
  assert.deepEqual(negTop.map((p) => p.coin), ['SOL']);

  const bookImb = selectOrderBookImbalance(state, 'hyperliquid', 'BTC');
  assert.ok(bookImb && bookImb.imbalance > 0.49 && bookImb.imbalance < 0.51);

  const liveImb = selectLiveL2BookImbalance(state, 'eth-perp');
  assert.ok(liveImb && liveImb.imbalance < -0.49 && liveImb.imbalance > -0.51);

  const zeroImb = computeOrderBookImbalance({
    ...state.orderBooks['hyperliquid:BTC'],
    topBidDepthUsd: 0,
    topAskDepthUsd: 0,
  });
  assert.equal(zeroImb.imbalance, 0);

  const summary = selectActiveStreamSummary(state);
  assert.deepEqual(summary, {
    midsStatus: 'live',
    liveMidCount: 2,
    liveL2Coins: ['ETH'],
    hasError: false,
  });

  store.getState().destroy();
});

test('store clearError, reset, and subscribeWithSelector fire cleanly', async () => {
  const store = createCryptoMarketStore();
  const seenErrors = [];
  const unsubscribe = store.subscribe(
    (s) => s.lastError,
    (err) => seenErrors.push(err),
  );

  await assert.rejects(() => store.getState().fetchHyperliquidAccount('bad-address'), ValidationError);
  assert.ok(store.getState().lastError?.includes('Invalid Hyperliquid address'));

  store.getState().clearError();
  assert.equal(store.getState().lastError, null);
  assert.equal(seenErrors.length, 2);

  store.setState({ mids: { BTC: 95000 }, midsStreamStatus: 'live', lastError: 'transient' });
  store.getState().reset();
  assert.deepEqual(store.getState().mids, {});
  assert.equal(store.getState().midsStreamStatus, 'idle');
  assert.equal(store.getState().lastError, null);
  assert.deepEqual(store.getState().l2StreamStatuses, {});

  unsubscribe();
  store.getState().destroy();
});
