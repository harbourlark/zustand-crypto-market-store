import { createCryptoMarketStore } from '../src/index.js';

const store = createCryptoMarketStore();
const releaseFirst = store.getState().subscribeHyperliquidMidsStream();
const releaseSecond = store.getState().subscribeHyperliquidMidsStream();
const releaseBook = store.getState().subscribeHyperliquidL2BookStream('BTC');

try {
  await new Promise<void>((resolve, reject) => {
    const check = (): void => {
      const state = store.getState();
      if (state.mids.BTC !== undefined && state.liveOrderBooks.BTC !== undefined) {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      }
    };
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error('Timed out waiting for Hyperliquid WebSocket data'));
    }, 15_000);
    const unsubscribe = store.subscribe(check);
    check();
  });

  releaseFirst();
  console.log('First consumer released; the second still shares the price stream.');
  console.log({
    btcMid: store.getState().mids.BTC,
    bestBid: store.getState().liveOrderBooks.BTC?.bids[0],
    bestAsk: store.getState().liveOrderBooks.BTC?.asks[0],
  });
} finally {
  releaseFirst();
  releaseSecond();
  releaseBook();
  store.getState().destroy();
}
