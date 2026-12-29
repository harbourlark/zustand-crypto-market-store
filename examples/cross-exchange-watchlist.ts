import { createCryptoMarketStore, type CrossExchangeWatchlist } from '../src/index.js';

// Usage: npm run example:watchlist -- BTC ETH SOL
// Add --once to print the first snapshot and exit.
const args = process.argv.slice(2);
const once = args.includes('--once');
const requested = args.filter((arg) => arg !== '--once');
const symbols = requested.length > 0 ? requested : ['BTC', 'ETH', 'SOL'];

const store = createCryptoMarketStore();
let rendered = 0;
let finishing = false;

function print(watchlist: CrossExchangeWatchlist): void {
  console.log('\nRefresh ' + watchlist.refreshCount + ' (' + watchlist.status + ')');
  console.table(
    watchlist.entries.map((entry) => ({
      asset: entry.symbol,
      medianPrice: entry.medianPrice,
      changeBps: entry.changeBps,
      freshVenues: entry.quotes.filter((quote) => !quote.stale).length,
      staleVenues: entry.quotes.filter((quote) => quote.stale).length,
      failedVenues: entry.errors.map((error) => error.exchange).join(', ') || 'none',
    })),
  );
  const first = watchlist.entries[0];
  if (first && watchlist.refreshCount === 1) {
    console.table(
      first.quotes.map((quote) => ({
        exchange: quote.exchange,
        market: quote.market,
        bid: quote.bestBid,
        ask: quote.bestAsk,
        mid: Number(quote.midPrice.toPrecision(10)),
        deviationBps: quote.deviationBps,
      })),
    );
  }
}

let unsubscribe = (): void => {};

function finish(code = 0): void {
  if (finishing) return;
  finishing = true;
  unsubscribe();
  store.getState().destroy();
  process.exitCode = code;
  process.removeListener('SIGINT', onInterrupt);
  process.removeListener('SIGTERM', onInterrupt);
}

function onInterrupt(): void {
  finish();
}

process.on('SIGINT', onInterrupt);
process.on('SIGTERM', onInterrupt);

try {
  unsubscribe = store.subscribe(
    (state) => state.crossExchangeWatchlists.example,
    (watchlist) => {
      if (!watchlist || watchlist.refreshCount === rendered) return;
      rendered = watchlist.refreshCount;
      print(watchlist);
      if (once) {
        // Finish after the store has published this update.
        queueMicrotask(() => finish(watchlist.status === 'error' ? 1 : 0));
      }
    },
  );
  store.getState().subscribeCrossExchangeWatchlist('example', symbols, {
    intervalMs: 15_000,
    timeoutMs: 8_000,
    concurrency: 10,
    historySize: 30,
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  finish(1);
}
