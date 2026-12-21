# Security Policy

## Scope

`zustand-crypto-market-store` only queries public exchange market data and read-only Hyperliquid clearinghouse state. It does not accept, store, or transmit exchange API keys or private keys.

## Best practices when extending to private endpoints

If you add authenticated actions using the underlying Siebly SDKs (https://docs.siebly.com/, Hyperliquid guide at https://docs.siebly.com/hyperliquid/):

1. Never expose exchange API keys, secrets, or wallet private keys in client-side React bundles, browser code, or persisted Zustand state.
2. Apply strict IP whitelists to every exchange API key.
3. Grant only the minimum permissions needed for the exact operations your application performs (never enable withdrawal permissions on trading or data keys).
4. On Hyperliquid, use a dedicated API wallet (agent wallet) rather than a primary wallet private key, and revoke it when no longer needed.

## Reporting a vulnerability

Please open a GitHub Security Advisory or contact the maintainer through the repository's Issues page without publishing exploit details or credentials.
