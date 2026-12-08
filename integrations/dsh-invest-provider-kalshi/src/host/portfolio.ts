// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { API_ORIGIN_DEMO, API_ORIGIN_LIVE } from '../shared/descriptor.ts';
import { executionError } from './execution-error.ts';

// 同一镜像不能同时接收两套签名。保留本机隔离测试，其他覆盖值必须指回当前环境。
export function tradingOrigin(mode: 'testnet' | 'live', override?: string): string {
  const origin = mode === 'testnet' ? API_ORIGIN_DEMO : API_ORIGIN_LIVE;
  if (!override || override.replace(/\/+$/, '') === origin) return origin;
  if (/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+\/?$/.test(override)) return new URL(override).origin;
  throw executionError('unauthorized', 'kalshi-origin-environment-mismatch');
}

function dollars(row: Record<string, unknown>, key: string): number | undefined {
  const fixed = row[key + '_dollars'];
  if (fixed !== undefined) {
    if (typeof fixed !== 'string' || !/^-?\d+(?:\.\d{1,8})?$/.test(fixed)) return undefined;
    const parsed = Number(fixed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  const cents = row[key];
  return typeof cents === 'number' && Number.isSafeInteger(cents) ? cents / 100 : undefined;
}

export function balanceOfResponse(row: Record<string, unknown> | undefined) {
  if (!row) return undefined;
  const cash = dollars(row, 'balance');
  const equity = dollars(row, 'portfolio_value');
  return cash === undefined || equity === undefined ? undefined : { cash, equity };
}

export function checkAccountRow(row: Record<string, unknown> | undefined, requested: number): asserts row is Record<string, unknown> {
  const subaccount = row?.['subaccount_number'] ?? row?.['subaccount'] ?? row?.['subaccount_id'];
  if (!row || (subaccount !== undefined && subaccount !== requested)) {
    throw executionError('venue-error', 'kalshi-portfolio-row-invalid');
  }
}

export function checkTradeScope(payload: unknown, keyId: string, subaccount: number, now: number): void {
  const { api_keys: keys, api_key_region_expiration_ts: expiry } = (payload ?? {}) as {
    api_keys?: readonly { api_key_id?: string; scopes?: readonly string[]; subaccount?: number | null }[];
    api_key_region_expiration_ts?: number;
  };
  const key = Array.isArray(keys) ? keys.find((entry) => entry?.api_key_id === keyId) : undefined;
  const scopes: unknown = key?.scopes;
  if (!key || !Array.isArray(scopes) || !scopes.includes('read') ||
    (!scopes.includes('write') && !scopes.includes('write::trade')) ||
    (key.subaccount != null && key.subaccount !== subaccount) ||
    (expiry != null && (!Number.isFinite(expiry) || expiry * 1000 <= now))) {
    throw executionError('unauthorized', 'kalshi-trade-access-required');
  }
}

function requiredNumber(row: Record<string, unknown>, key: string): number {
  const value = row[key];
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d{1,6})?$/.test(value) || !Number.isFinite(Number(value))) {
    throw executionError('venue-error', 'kalshi-portfolio-amount-invalid');
  }
  return Number(value);
}

function requiredText(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== 'string' || !value.trim()) throw executionError('venue-error', 'kalshi-portfolio-field-invalid');
  return value;
}

function timestamp(row: Record<string, unknown>, key: string): number {
  const value = Date.parse(requiredText(row, key));
  if (!Number.isFinite(value)) throw executionError('venue-error', 'kalshi-portfolio-date-invalid');
  return value;
}

export function parseFill(row: Record<string, unknown>) {
  const qty = requiredNumber(row, 'count_fp');
  const price = requiredNumber(row, 'yes_price_dollars');
  const side = row['book_side'];
  const taker = row['is_taker'];
  if (qty <= 0 || price <= 0 || price >= 1 || (side !== 'bid' && side !== 'ask') || typeof taker !== 'boolean' ||
      Math.round(qty * 100) / 100 !== qty || Math.round(price * 10_000) / 10_000 !== price) {
    throw executionError('venue-error', 'kalshi-fill-invalid');
  }
  return {
    fillId: requiredText(row, 'fill_id'),
    venueOrderId: requiredText(row, 'order_id'),
    ticker: requiredText(row, 'ticker'),
    side: side === 'bid' ? 'buy' as const : 'sell' as const,
    qty, price, at: timestamp(row, 'created_time'),
    fee: requiredNumber(row, 'fee_cost'), taker,
  };
}

export function parseSettlement(row: Record<string, unknown>) {
  const result = row['market_result'];
  const payout = dollars(row, 'revenue');
  if (typeof result !== 'string' || !['yes', 'no', 'scalar', ''].includes(result) || payout === undefined) {
    throw executionError('venue-error', 'kalshi-settlement-invalid');
  }
  return {
    ticker: requiredText(row, 'ticker'), event: requiredText(row, 'event_ticker'),
    result: result || 'unknown', at: timestamp(row, 'settled_time'),
    yesQty: requiredNumber(row, 'yes_count_fp'), noQty: requiredNumber(row, 'no_count_fp'),
    // revenue_dollars 已扣结算舍入费，不再减 fee_cost。
    payout, fee: requiredNumber(row, 'fee_cost'),
    yesValue: dollars(row, 'value'),
  };
}
