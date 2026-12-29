import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import { WebsocketClient } from '@siebly/hyperliquid-api';
import { ValidationError, createCryptoMarketStore } from '../dist/index.js';

let sockets = [];
let originalSubscribe;
let originalClose;

beforeEach(() => {
  sockets = [];
  originalSubscribe = WebsocketClient.prototype.subscribe;
  originalClose = WebsocketClient.prototype.closeAll;
  WebsocketClient.prototype.subscribe = async function (subscription) {
    this.testSubscription = subscription;
    this.closeCount = 0;
    sockets.push(this);
  };
  WebsocketClient.prototype.closeAll = function () {
    this.closeCount += 1;
  };
});

afterEach(() => {
  WebsocketClient.prototype.subscribe = originalSubscribe;
  WebsocketClient.prototype.closeAll = originalClose;
});

const streams = [
  {
    name: 'allMids',
    subscribe: (store) => store.getState().subscribeHyperliquidMidsStream(),
    send(socket, price) {
      socket.emit('message', { channel: 'allMids', data: { mids: { BTC: String(price) } } });
    },
    read: (store) => store.getState().mids.BTC,
  },
  {
    name: 'l2Book',
    subscribe: (store) => store.getState().subscribeHyperliquidL2BookStream('BTC'),
    send(socket, price) {
      socket.emit('message', {
        channel: 'l2Book',
        data: {
          coin: 'BTC',
          levels: [[{ px: String(price), sz: '2' }], [{ px: String(price + 1), sz: '3' }]],
        },
      });
    },
    read: (store) => store.getState().liveOrderBooks.BTC?.bids[0]?.price,
  },
];

for (const stream of streams) {
  for (const teardown of ['destroy', 'reset']) {
    test(stream.name + ': late cleanup after ' + teardown + ' preserves a restarted stream', () => {
      const store = createCryptoMarketStore();
      const releaseA = stream.subscribe(store);
      const first = sockets[0];
      const lateListener = first.listeners('message')[0];

      store.getState()[teardown]();
      assert.equal(first.closeCount, 1);

      const releaseB = stream.subscribe(store);
      const second = sockets[1];
      releaseA();
      releaseA();
      assert.equal(second.closeCount, 0);

      stream.send(second, 95000);
      lateListener(
        stream.name === 'allMids'
          ? { channel: 'allMids', data: { mids: { BTC: '1' } } }
          : {
              channel: 'l2Book',
              data: { coin: 'BTC', levels: [[{ px: '1', sz: '2' }], [{ px: '2', sz: '3' }]] },
            },
      );
      assert.equal(stream.read(store), 95000);

      releaseB();
      releaseB();
      assert.equal(second.closeCount, 1);
      store.getState().destroy();
      assert.equal(second.closeCount, 1);
    });
  }

  test(stream.name + ': shared subscribers release independently and only once', () => {
    const store = createCryptoMarketStore();
    const releaseA = stream.subscribe(store);
    const releaseB = stream.subscribe(store);
    const releaseC = stream.subscribe(store);
    assert.equal(sockets.length, 1);

    releaseA();
    releaseA();
    releaseB();
    assert.equal(sockets[0].closeCount, 0);
    releaseC();
    assert.equal(sockets[0].closeCount, 1);

    const releaseD = stream.subscribe(store);
    releaseC();
    assert.equal(sockets.length, 2);
    assert.equal(sockets[1].closeCount, 0);
    releaseD();
    assert.equal(sockets[1].closeCount, 1);
  });
}

test('l2Book subscriptions normalise coins and validate before opening a socket', () => {
  const store = createCryptoMarketStore();
  const btc = store.getState().subscribeHyperliquidL2BookStream('btc-perp');
  const same = store.getState().subscribeHyperliquidL2BookStream('BTC');
  const eth = store.getState().subscribeHyperliquidL2BookStream('ETH');
  assert.equal(sockets.length, 2);
  assert.throws(() => store.getState().subscribeHyperliquidL2BookStream('!!!'), ValidationError);
  assert.equal(sockets.length, 2);

  btc();
  assert.equal(sockets[0].closeCount, 0);
  same();
  assert.equal(sockets[0].closeCount, 1);
  assert.equal(sockets[1].closeCount, 0);
  eth();
  assert.equal(sockets[1].closeCount, 1);

  store.getState().startHyperliquidMidsStream();
  const release = store.getState().subscribeHyperliquidMidsStream();
  release();
  const legacy = sockets[2];
  assert.equal(legacy.closeCount, 0);
  store.getState().stopHyperliquidMidsStream();
  assert.equal(legacy.closeCount, 1);
});
