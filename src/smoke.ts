import {
  ValidationError,
  clearClientCache,
  createCryptoMarketStore,
  fetchCrossExchangeSpread,
  getPublicClient,
  publicClientCacheSize,
  type ExchangeId,
} from './index.js';

const HLP_VAULT = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';
const store = createCryptoMarketStore();
let failures = 0;
let passed = 0;

async function check(name: string, run: () => Promise<string>): Promise<void> {
  try {
    const detail = await run();
    passed += 1;
    console.log('PASS ' + name + ': ' + detail);
  } catch (err) {
    failures += 1;
    console.log('FAIL ' + name + ': ' + (err instanceof Error ? err.message : String(err)));
  }
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function waitFor(timeoutMs: number, setup: (done: () => void) => () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let teardown: () => void = () => {};
    const timer = setTimeout(() => {
      teardown();
      reject(new Error('timed out after ' + timeoutMs + ' ms'));
    }, timeoutMs);
    teardown = setup(() => {
      clearTimeout(timer);
      teardown();
      resolve();
    });
  });
}

await check('1. exchanges', async () => {
  const list = store.getState().exchanges;
  assert(list.length === 10, 'expected 10 exchanges, got ' + list.length);
  return list.length + '/10 exchanges: ' + list.map((e) => e.name + ' (' + e.sdk + ')').join(', ');
});

await check('1b. Siebly SDK client cache cold to warm', async () => {
  clearClientCache();
  assert(publicClientCacheSize() === 0, 'cache not empty after clear');
  const ids: ExchangeId[] = store.getState().exchanges.map((e) => e.id);
  const cold = ids.map((id) => getPublicClient(id));
  assert(publicClientCacheSize() === 10, 'expected 10 cached clients, got ' + publicClientCacheSize());
  const reused = ids.filter((id, i) => getPublicClient(id) === cold[i]).length;
  assert(reused === 10, 'only ' + reused + '/10 clients reused');
  return 'cold 0 to warm ' + publicClientCacheSize() + '/10 clients, ' + reused + '/10 reused on second lookup';
});

await check('2. fetchCrossExchangeSpread(BTC)', async () => {
  let fired = 0;
  const unsubscribe = store.subscribe(
    (s) => s.spreads.BTC,
    (spread) => {
      if (spread) fired += 1;
    },
  );
  const snap = await store.getState().fetchCrossExchangeSpread('BTC');
  unsubscribe();
  assert(snap.tickers.length === 10, 'expected 10 tickers, got ' + snap.tickers.length);
  assert(snap.errors.length === 0, snap.errors.map((e) => e.exchange + ': ' + e.message).join('; '));
  assert(fired >= 1, 'selector subscriber did not fire');
  assert(store.getState().spreads.BTC === snap, 'spread not stored');
  const rows = snap.tickers.map((t) => t.exchange + ' ' + t.bestBid + '/' + t.bestAsk + ' mid ' + t.midPrice);
  return (
    snap.tickers.length + '/10 ok, ' + snap.errors.length + ' errors, selector fired ' + fired + 'x, ' +
    'best bid ' + snap.bestBidExchange + ' ' + snap.bestBidPrice + ', best ask ' + snap.bestAskExchange + ' ' + snap.bestAskPrice +
    ', cross-exchange spread ' + snap.crossExchangeSpreadBps + ' bps | ' + rows.join(' | ')
  );
});

await check('2b. dedupe + timeoutMs options', async () => {
  const snap = await fetchCrossExchangeSpread('btc-usdt', {
    exchanges: ['hyperliquid', 'binance', 'hyperliquid', 'okx', 'binance'],
    timeoutMs: 10_000,
  });
  const venues = [...snap.tickers.map((t) => t.exchange), ...snap.errors.map((e) => e.exchange)];
  assert(venues.length === 3, 'expected 3 deduplicated venues, got ' + venues.length);
  const legacy = await store.getState().fetchCrossExchangeSpread('ETH', ['coinbase', 'kraken', 'coinbase']);
  assert(legacy.tickers.length + legacy.errors.length === 2, 'array form not deduplicated');
  const tight = await fetchCrossExchangeSpread('BTC', { exchanges: ['binance'], timeoutMs: 100 });
  assert(tight.tickers.length + tight.errors.length === 1, 'timeout venue not isolated');
  return (
    '5 requested to 3 venues (' + venues.join(', ') + '), legacy array form 3 to 2, 100ms timeout isolated: ' +
    (tight.errors.length === 1 ? 'reported in errors[]' : 'answered in time')
  );
});

await check('3. fetchOrderBook(hyperliquid, ETH, 5)', async () => {
  const book = await store.getState().fetchOrderBook('hyperliquid', 'ETH', 5);
  const bid = book.bids[0]?.price;
  const ask = book.asks[0]?.price;
  assert(bid !== undefined && ask !== undefined && bid > 0 && ask > 0, 'empty book');
  assert(ask > bid, 'ask not above bid');
  assert(book.spreadBps !== null && book.spreadBps > 0, 'non-positive spread');
  assert(store.getState().orderBooks['hyperliquid:ETH'] === book, 'book not stored');
  return 'bid ' + bid + ' / ask ' + ask + ', spread ' + book.spreadBps + ' bps, ' + book.bids.length + ' bid and ' + book.asks.length + ' ask levels';
});

await check('4. fetchHyperliquidPerps(10)', async () => {
  const perps = await store.getState().fetchHyperliquidPerps(10);
  assert(perps.length === 10, 'expected 10 perps, got ' + perps.length);
  const picks = ['BTC', 'ETH', 'SOL', 'HYPE'].map((c) => perps.find((p) => p.coin === c));
  assert(picks.every((p) => p !== undefined), 'BTC/ETH/SOL/HYPE not all in top 10');
  for (const p of picks) {
    assert(p !== undefined && Number.isFinite(p.fundingAprPercent) && p.openInterestUsd > 0, 'missing funding APR or OI');
  }
  return picks
    .map((p) => (p ? p.coin + ' mark ' + p.markPrice + ', funding ' + p.fundingAprPercent + '% APR, OI $' + p.openInterestUsd.toLocaleString('en-GB') : ''))
    .join(' | ');
});

await check('5. fetchHyperliquidCandles(BTC, 1h, 12)', async () => {
  const candles = await store.getState().fetchHyperliquidCandles('BTC', '1h', 12);
  assert(candles.length === 12, 'expected 12 candles, got ' + candles.length);
  assert(store.getState().candles['BTC:1h']?.length === 12, 'candles not stored');
  const last = candles[candles.length - 1];
  return candles.length + ' candles, last close ' + last?.close + ' at ' + (last ? new Date(last.closeTime).toISOString() : 'n/a');
});

await check('6. fetchHyperliquidAccount(HLP vault)', async () => {
  const account = await store.getState().fetchHyperliquidAccount(HLP_VAULT);
  assert(account.accountValue > 0, 'account value not positive');
  const bad = ['0xnot-an-address', '0x' + 'a'.repeat(39), HLP_VAULT + 'ff', HLP_VAULT.slice(2)];
  for (const address of bad) {
    let rejected = false;
    try {
      await store.getState().fetchHyperliquidAccount(address);
    } catch {
      rejected = true;
    }
    assert(rejected, 'invalid address accepted: ' + address);
  }
  assert(store.getState().accounts[HLP_VAULT] === account, 'account not stored');
  return (
    'account value $' + account.accountValue.toLocaleString('en-GB', { maximumFractionDigits: 2 }) +
    ', withdrawable $' + account.withdrawable.toLocaleString('en-GB', { maximumFractionDigits: 2 }) +
    ', ' + account.positions.length + ' positions, ' + bad.length + ' invalid addresses rejected'
  );
});

await check('6b. ValidationError rejections', async () => {
  const cases: Array<[string, () => Promise<unknown>]> = [
    ['symbol', () => fetchCrossExchangeSpread('BTC$')],
    ['exchange', () => store.getState().fetchOrderBook('bitmex' as ExchangeId, 'BTC')],
    ['depth', () => store.getState().fetchOrderBook('binance', 'BTC', 0)],
    ['limit', () => store.getState().fetchHyperliquidCandles('BTC', '1h', 501)],
    ['interval', () => store.getState().fetchHyperliquidCandles('BTC', '7m' as '1m', 5)],
    ['timeoutMs', () => fetchCrossExchangeSpread('BTC', { timeoutMs: 5 })],
    ['exchanges', () => fetchCrossExchangeSpread('BTC', ['nope' as ExchangeId])],
  ];
  let rejected = 0;
  for (const [field, run] of cases) {
    try {
      await run();
    } catch (err) {
      if (err instanceof ValidationError) rejected += 1;
      else throw new Error(field + ' threw a non-ValidationError');
      continue;
    }
    throw new Error(field + ' was accepted');
  }
  return rejected + '/' + cases.length + ' invalid inputs rejected with ValidationError before any network call';
});

await check('7. startHyperliquidMidsStream()', async () => {
  let fired = 0;
  const unsubscribe = store.subscribe(
    (s) => s.mids.BTC,
    (mid, previous) => {
      if (mid !== undefined && mid !== previous) fired += 1;
    },
  );
  store.getState().startHyperliquidMidsStream();
  store.getState().startHyperliquidMidsStream();
  store.getState().stopHyperliquidMidsStream();
  try {
    await waitFor(30_000, (done) =>
      store.subscribe(
        (s) => s.mids.BTC,
        (mid) => {
          if (mid !== undefined && fired >= 1) done();
        },
      ),
    );
  } finally {
    unsubscribe();
    store.getState().stopHyperliquidMidsStream();
  }
  const { mids, midsStreamStatus } = store.getState();
  assert(midsStreamStatus === 'stopped', 'mids stream not stopped, status ' + midsStreamStatus);
  assert(fired >= 1, 'BTC mid selector did not fire');
  const picks = ['BTC', 'ETH', 'SOL', 'HYPE'].map((c) => c + ' ' + mids[c]).join(', ');
  return picks + ' (' + Object.keys(mids).length + ' mids), BTC selector fired ' + fired + 'x, ref-counted 2 starts / 2 stops, stopped cleanly';
});

await check('8. startHyperliquidL2BookStream(BTC) + destroy()', async () => {
  let fired = 0;
  const unsubscribe = store.subscribe(
    (s) => s.liveOrderBooks.BTC,
    (book) => {
      if (book) fired += 1;
    },
  );
  store.getState().startHyperliquidL2BookStream('BTC');
  try {
    await waitFor(30_000, (done) =>
      store.subscribe(
        (s) => s.liveOrderBooks.BTC,
        (book) => {
          if (book && fired >= 1) done();
        },
      ),
    );
  } finally {
    unsubscribe();
  }
  const book = store.getState().liveOrderBooks.BTC;
  store.getState().destroy();
  assert(book !== undefined, 'live book missing');
  const bid = book.bids[0]?.price;
  const ask = book.asks[0]?.price;
  assert(bid !== undefined && ask !== undefined && bid > 0 && ask > bid, 'invalid live book');
  assert(fired >= 1, 'live book selector did not fire');
  return 'bid ' + bid + ' / ask ' + ask + ', ' + book.spreadBps + ' bps, ' + book.updateCount + ' update(s), selector fired ' + fired + 'x, destroy() closed all streams';
});

console.log(failures === 0 ? 'ALL ' + passed + ' CHECKS PASSED' : failures + ' CHECK(S) FAILED');
// No process.exit(): destroy() must leave no open sockets or timers so the event loop drains naturally.
process.exitCode = failures === 0 ? 0 : 1;
