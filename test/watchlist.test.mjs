import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import {
  ALL_EXCHANGES,
  ValidationError,
  clearClientCache,
  createCryptoMarketStore,
  crossExchangeWatchlistKey,
  getPublicClient,
} from '../dist/index.js';

let fixture;
let stores;

const routes = {
  hyperliquid: ['getOrderBook', (b, a) => ({ levels: [[{ px: String(b), sz: '1' }], [{ px: String(a), sz: '1' }]] })],
  binance: ['getOrderBook', (b, a) => ({ bids: [[String(b), '1']], asks: [[String(a), '1']] })],
  bybit: ['getOrderbook', (b, a) => ({ result: { b: [[String(b), '1']], a: [[String(a), '1']] } })],
  okx: ['getOrderBook', (b, a) => [{ bids: [[String(b), '1']], asks: [[String(a), '1']] }]],
  bitget: ['getSpotOrderBookDepth', (b, a) => ({ data: { bids: [[String(b), '1']], asks: [[String(a), '1']] } })],
  kucoin: ['getOrderBookLevel100', (b, a) => ({ data: { bids: [[String(b), '1']], asks: [[String(a), '1']] } })],
  gateio: ['getSpotOrderBook', (b, a) => ({ bids: [[String(b), '1']], asks: [[String(a), '1']] })],
  coinbase: ['getPublicProductBook', (b, a) => ({ pricebook: { bids: [{ price: String(b), size: '1' }], asks: [{ price: String(a), size: '1' }] } })],
  kraken: ['getOrderBook', (b, a) => ({ result: { pair: { bids: [[String(b), '1']], asks: [[String(a), '1']] } } })],
  htx: ['getMarketDepth', (b, a) => ({ tick: { bids: [[String(b), '1']], asks: [[String(a), '1']] } })],
};

beforeEach(() => {
  stores = [];
  fixture = {
    calls: [],
    price: 100,
    failed: new Set(),
    handler: null,
    active: 0,
    peak: 0,
  };
  ALL_EXCHANGES.forEach((exchange, index) => {
    const [method, response] = routes[exchange];
    getPublicClient(exchange)[method] = async (request) => {
      fixture.calls.push({ exchange, request });
      fixture.active += 1;
      fixture.peak = Math.max(fixture.peak, fixture.active);
      try {
        await Promise.resolve();
        if (fixture.handler) await fixture.handler(exchange, request);
        if (fixture.failed.has(exchange)) throw new Error(exchange + ' unavailable');
        const mid = fixture.price + index;
        return response(mid * 0.999, mid * 1.001);
      } finally {
        fixture.active -= 1;
      }
    };
  });
});

afterEach(() => {
  for (const store of stores) store.getState().destroy();
  clearClientCache();
  delete globalThis.document;
});

function newStore() {
  const store = createCryptoMarketStore();
  stores.push(store);
  return store;
}

async function until(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for watchlist state');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const waitFor = (store, id, count = 1) =>
  until(() => (Object.hasOwn(store.getState().crossExchangeWatchlists, id)
    ? store.getState().crossExchangeWatchlists[id].refreshCount
    : 0) >= count);

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

test('watchlist fetches several assets across all 10 SDKs with bounded concurrency', async () => {
  const store = newStore();
  store.getState().subscribeCrossExchangeWatchlist('main', ['btc-usdt', 'ETH', 'BTC'], {
    concurrency: 4,
    historySize: 2,
  });
  await waitFor(store, 'main');

  let watchlist = store.getState().crossExchangeWatchlists.main;
  assert.equal(watchlist.status, 'live');
  assert.deepEqual(watchlist.symbols, ['BTC', 'ETH']);
  assert.deepEqual(watchlist.exchanges, ALL_EXCHANGES);
  assert.equal(fixture.calls.length, 20);
  assert.equal(fixture.peak, 4);
  assert.equal(watchlist.entries[0].medianPrice, 104.5);
  assert.deepEqual(watchlist.entries[0].quotes.map((q) => q.exchange), ALL_EXCHANGES);

  fixture.price = 200;
  await store.getState().refreshCrossExchangeWatchlist('main');
  fixture.price = 300;
  await store.getState().refreshCrossExchangeWatchlist('main');
  watchlist = store.getState().crossExchangeWatchlists.main;
  assert.equal(watchlist.refreshCount, 3);
  assert.deepEqual(watchlist.entries[0].history.map((p) => p.medianPrice), [204.5, 304.5]);
  assert.ok(watchlist.entries[0].changeBps > 0);
});

test('watchlist retains failed venue quotes as stale and recovers', async () => {
  const store = newStore();
  const options = { exchanges: ['binance', 'okx', 'coinbase'] };
  store.getState().subscribeCrossExchangeWatchlist('partial', ['BTC'], options);
  await waitFor(store, 'partial');
  const original = store.getState().crossExchangeWatchlists.partial.entries[0];

  fixture.failed.add('binance');
  fixture.price = 110;
  let result = await store.getState().refreshCrossExchangeWatchlist('partial');
  assert.equal(result.status, 'partial');
  let entry = result.entries[0];
  assert.equal(entry.status, 'partial');
  assert.equal(entry.quotes[0].stale, true);
  assert.equal(entry.quotes[0].midPrice, original.quotes[0].midPrice);
  assert.equal(entry.quotes[0].updatedAt, original.quotes[0].updatedAt);
  assert.equal(entry.quotes[0].deviationBps, null);
  assert.equal(entry.medianPrice, 115);
  assert.deepEqual(entry.errors, [{ exchange: 'binance', message: 'binance unavailable' }]);

  for (const exchange of options.exchanges) fixture.failed.add(exchange);
  result = await store.getState().refreshCrossExchangeWatchlist('partial');
  assert.equal(result.status, 'error');
  assert.equal(result.consecutiveFailures, 1);
  assert.equal(result.entries[0].medianPrice, 115);
  assert.equal(result.entries[0].history.length, 2);
  assert.ok(result.entries[0].quotes.every((q) => q.stale));
  assert.ok(Date.parse(result.nextRefreshAt) - Date.now() > 15_000);

  fixture.failed.clear();
  result = await store.getState().refreshCrossExchangeWatchlist('partial');
  assert.equal(result.status, 'live');
  assert.equal(result.consecutiveFailures, 0);
  assert.ok(result.entries[0].quotes.every((q) => !q.stale));
});

test('shared watchlists coalesce refreshes and poll until the last subscriber releases', async () => {
  const store = newStore();
  const gate = deferred();
  fixture.handler = () => gate.promise;
  const options = { exchanges: ['binance'], intervalMs: 1000 };
  const releaseA = store.getState().subscribeCrossExchangeWatchlist('shared', ['BTC'], options);
  const releaseB = store.getState().subscribeCrossExchangeWatchlist('shared', ['btc-usdt'], options);
  assert.throws(
    () => store.getState().subscribeCrossExchangeWatchlist('shared', ['ETH'], options),
    ValidationError,
  );

  const first = store.getState().refreshCrossExchangeWatchlist('shared');
  const second = store.getState().refreshCrossExchangeWatchlist('shared');
  gate.resolve();
  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.equal(firstResult, secondResult);
  assert.equal(fixture.calls.length, 1);

  fixture.price = 120;
  await waitFor(store, 'shared', 2);
  assert.equal(fixture.calls.length, 2);

  releaseA();
  releaseA();
  assert.ok(store.getState().crossExchangeWatchlists.shared);
  releaseB();
  assert.deepEqual(store.getState().crossExchangeWatchlists, {});
  await assert.rejects(() => store.getState().refreshCrossExchangeWatchlist('shared'), ValidationError);
});

test('slow venues time out without discarding successful quotes', async () => {
  const store = newStore();
  const gate = deferred();
  fixture.handler = (exchange) => (exchange === 'kraken' ? gate.promise : undefined);
  store.getState().subscribeCrossExchangeWatchlist('slow', ['BTC'], {
    exchanges: ['binance', 'kraken'],
    timeoutMs: 100,
    historySize: 0,
  });
  await waitFor(store, 'slow');
  const entry = store.getState().crossExchangeWatchlists.slow.entries[0];
  assert.equal(entry.status, 'partial');
  assert.deepEqual(entry.quotes.map((q) => q.exchange), ['binance']);
  assert.match(entry.errors[0].message, /kraken timed out/);
  assert.deepEqual(entry.history, []);
  gate.resolve();
});

for (const teardown of ['destroy', 'reset']) {
  test(teardown + ' discards in-flight watchlist results and allows a fresh watchlist', async () => {
    const store = newStore();
    const gate = deferred();
    fixture.handler = () => gate.promise;
    const oldRelease = store.getState().subscribeCrossExchangeWatchlist('main', ['BTC', 'ETH'], {
      concurrency: 2,
    });
    const oldRefresh = store.getState().refreshCrossExchangeWatchlist('main');
    await until(() => fixture.calls.length === 2);

    store.getState()[teardown]();
    assert.deepEqual(store.getState().crossExchangeWatchlists, {});

    fixture.handler = null;
    fixture.price = 250;
    store.getState().subscribeCrossExchangeWatchlist('main', ['SOL'], { exchanges: ['bybit'] });
    await waitFor(store, 'main');
    oldRelease();
    gate.resolve();
    await oldRefresh;

    assert.equal(fixture.calls.length, 3);
    const current = store.getState().crossExchangeWatchlists.main;
    assert.deepEqual(current.symbols, ['SOL']);
    assert.equal(current.entries[0].medianPrice, 252);
    assert.equal(current.refreshCount, 1);
  });
}

test('watchlists pause while the browser tab is hidden and refresh when visible', async () => {
  const target = new EventTarget();
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  };
  const store = newStore();
  const release = store.getState().subscribeCrossExchangeWatchlist('__proto__', ['BTC'], {
    exchanges: ['binance'],
    intervalMs: 1000,
  });
  await waitFor(store, '__proto__');

  document.visibilityState = 'hidden';
  target.dispatchEvent(new Event('visibilitychange'));
  let current = store.getState().crossExchangeWatchlists.__proto__;
  assert.equal(current.status, 'paused');
  assert.equal(current.nextRefreshAt, null);

  document.visibilityState = 'visible';
  fixture.price = 150;
  target.dispatchEvent(new Event('visibilitychange'));
  await waitFor(store, '__proto__', 2);
  current = store.getState().crossExchangeWatchlists.__proto__;
  assert.equal(current.status, 'live');
  assert.equal(current.entries[0].medianPrice, 151);

  release();
  document.visibilityState = 'hidden';
  target.dispatchEvent(new Event('visibilitychange'));
  document.visibilityState = 'visible';
  target.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(store.getState().crossExchangeWatchlists, {});
  assert.equal(fixture.calls.length, 2);
});

test('watchlist validation rejects invalid input before requesting market data', () => {
  const store = newStore();
  const subscribe = store.getState().subscribeCrossExchangeWatchlist;
  assert.throws(() => subscribe('', ['BTC']), ValidationError);
  assert.throws(() => subscribe('main', []), ValidationError);
  assert.throws(() => subscribe('main', Array.from({ length: 21 }, (_, i) => 'COIN' + i)), ValidationError);
  assert.throws(() => subscribe('main', ['BTC'], { intervalMs: 10 }), ValidationError);
  assert.throws(() => subscribe('main', ['BTC'], { concurrency: 0 }), ValidationError);
  assert.throws(() => subscribe('main', ['BTC'], { exchanges: ['unknown'] }), ValidationError);
  assert.equal(fixture.calls.length, 0);
  assert.deepEqual(store.getState().crossExchangeWatchlists, {});
  assert.equal(
    crossExchangeWatchlistKey(['btc-usdt', 'BTC']),
    crossExchangeWatchlistKey(['BTC'], { exchanges: ALL_EXCHANGES, intervalMs: 10000 }),
  );
});
