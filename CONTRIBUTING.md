# Contributing

Thank you for your interest in improving `zustand-crypto-market-store`.

## Development workflow

```bash
npm ci
npm run typecheck
npm run build
npm run smoke
```

## Guidelines

- Keep TypeScript strict (`tsc --noEmit` with zero errors) and avoid `any` or unsafe casts; reuse the Siebly SDK exported types.
- Always use the underlying Siebly SDKs for exchange requests; do not hardcode exchange REST or WebSocket URLs or raw `fetch` calls.
- Keep all 10 active exchanges (`hyperliquid`, `binance`, `bybit`, `okx`, `bitget`, `kucoin`, `gateio`, `coinbase`, `kraken`, `htx`) supported consistently.
- Keep WebSocket streams reference counted and make sure `destroy()` leaves no open sockets.
- Run `npm run smoke` against live mainnet endpoints before opening a pull request.
