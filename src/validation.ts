import type { CandleInterval } from '@siebly/hyperliquid-api';
import { ALL_EXCHANGES, VALID_CANDLE_INTERVALS, type ExchangeId } from './types.js';

const EXCHANGE_SET = new Set<string>(ALL_EXCHANGES);
const INTERVAL_SET = new Set<string>(VALID_CANDLE_INTERVALS);
const SYMBOL_PATTERN = /^[A-Z0-9]{1,20}$/;
const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

export class ValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

export function normalizeBase(symbol: string): string {
  return symbol
    .trim()
    .toUpperCase()
    .replace(/[-/_]?(USDT|USDC|USD|PERP)$/, '');
}

export function isExchangeId(value: string): value is ExchangeId {
  return EXCHANGE_SET.has(value);
}

export function isCandleInterval(value: string): value is CandleInterval {
  return INTERVAL_SET.has(value);
}

export function isHyperliquidAddress(value: string): boolean {
  return ADDRESS_PATTERN.test(value.trim());
}

export function validateSymbol(raw: string, field = 'symbol'): string {
  if (typeof raw !== 'string') {
    throw new ValidationError(field, `${field} must be a non-empty string`);
  }
  const base = normalizeBase(raw);
  if (!SYMBOL_PATTERN.test(base)) {
    throw new ValidationError(field, `Invalid ${field}: "${raw}". Expected a base asset such as BTC, ETH or SOL.`);
  }
  return base;
}

export function validateExchangeId(raw: string, field = 'exchange'): ExchangeId {
  if (typeof raw !== 'string' || !isExchangeId(raw)) {
    throw new ValidationError(
      field,
      `Unknown ${field}: "${String(raw)}". Supported exchanges: ${ALL_EXCHANGES.join(', ')}.`,
    );
  }
  return raw;
}

/** Validates and deduplicates an exchange list while preserving caller order. */
export function dedupeExchanges(exchanges: ReadonlyArray<ExchangeId>, field = 'exchanges'): ExchangeId[] {
  if (!Array.isArray(exchanges) || exchanges.length === 0) {
    throw new ValidationError(field, `${field} must contain at least one supported exchange`);
  }
  const seen = new Set<ExchangeId>();
  const result: ExchangeId[] = [];
  for (const item of exchanges) {
    const id = validateExchangeId(item, field);
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function validateIntegerRange(value: number, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new ValidationError(field, `${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function validateDepth(depth: number, field = 'depth'): number {
  return validateIntegerRange(depth, field, 1, 50);
}

export function validateLimit(limit: number, field = 'limit'): number {
  return validateIntegerRange(limit, field, 1, 500);
}

export function validateCandleInterval(interval: string, field = 'interval'): CandleInterval {
  if (typeof interval !== 'string' || !isCandleInterval(interval)) {
    throw new ValidationError(
      field,
      `Invalid ${field}: "${String(interval)}". Supported intervals: ${VALID_CANDLE_INTERVALS.join(', ')}.`,
    );
  }
  return interval;
}

export function validateEvmAddress(address: string, field = 'address'): string {
  if (typeof address !== 'string') {
    throw new ValidationError(field, `Invalid Hyperliquid ${field}`);
  }
  const trimmed = address.trim();
  if (!ADDRESS_PATTERN.test(trimmed)) {
    throw new ValidationError(field, `Invalid Hyperliquid ${field}: "${address}". Expected a 0x-prefixed 40-hex EVM address.`);
  }
  return trimmed.toLowerCase();
}

export function validateTimeoutMs(timeoutMs: number, field = 'timeoutMs'): number {
  return validateIntegerRange(timeoutMs, field, 100, 60_000);
}

/** Validates and deduplicates coin filters while preserving order. */
export function validateCoins(coins: ReadonlyArray<string>, field = 'coins'): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of coins) {
    const coin = validateSymbol(raw, field);
    if (!seen.has(coin)) {
      seen.add(coin);
      result.push(coin);
    }
  }
  return result;
}
