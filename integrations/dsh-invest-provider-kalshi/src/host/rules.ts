// free signals: https://194-242-56-10.sslip.io/m/gh
import { executionError } from './execution-error.ts';
import { parseTicker } from './ticker.ts';

// 价格用万分之一美元，数量用百分之一张。计算敞口后才转回 USD。
export function riskNotional(ticker: string, side: 'buy' | 'sell', qty: number, price: number): number {
  const cents = Math.round(qty * 100);
  const ticks = Math.round(price * 10_000);
  const units = cents * (side === 'buy' ? ticks : 10_000 - ticks);
  if (!parseTicker(ticker) || !Number.isSafeInteger(units) || cents <= 0 || ticks <= 0 || ticks >= 10_000 ||
    Math.abs(cents - qty * 100) > 1e-9 || Math.abs(ticks - price * 10_000) > 1e-9) {
    throw executionError('rejected', 'kalshi-invalid-contract-terms');
  }
  return units / 1_000_000;
}

function gridPrice(raw: unknown): number {
  if (typeof raw !== 'string' || !/^\d+(?:\.\d{1,6})?$/.test(raw)) return NaN;
  const value = Number(raw) * 10_000;
  return Math.abs(value - Math.round(value)) < 1e-9 ? Math.round(value) : NaN;
}

export function checkMarket(market: Record<string, unknown> | undefined, ticker: string, price: number, qty: number, now: number): void {
  if (!market || market['ticker'] !== ticker || market['status'] !== 'active') {
    throw executionError('rejected', 'kalshi-market-inactive');
  }
  if (market['notional_value_dollars'] !== undefined && gridPrice(market['notional_value_dollars']) !== 10_000) {
    throw executionError('not-covered', 'kalshi-contract-value-unsupported');
  }
  for (const field of ['open_time', 'close_time']) {
    if (market[field] === undefined) continue;
    const timestamp = Date.parse(String(market[field]));
    if (!Number.isFinite(timestamp) || (field === 'open_time' ? timestamp > now : timestamp <= now)) {
      throw executionError('rejected', 'kalshi-market-inactive');
    }
  }
  const ticks = Math.round(price * 10_000);
  const ranges = market['price_ranges'];
  if (!Array.isArray(ranges) || !ranges.some((item: unknown) => {
    const band = item as Record<string, unknown> | null;
    const start = gridPrice(band?.['start']);
    const end = gridPrice(band?.['end']);
    const step = gridPrice(band?.['step']);
    return step > 0 && start <= ticks && ticks <= end && (ticks - start) % step === 0;
  })) throw executionError('rejected', 'kalshi-price-off-grid');
  if (market['fractional_trading_enabled'] === false && !Number.isInteger(qty)) {
    throw executionError('rejected', 'kalshi-whole-contracts-only');
  }
}
