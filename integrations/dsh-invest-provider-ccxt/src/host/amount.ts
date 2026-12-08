// free signals: https://194-242-56-10.sslip.io/m/gh
import { executionError } from './execution-error.ts';
import { marketTypeOf, type CcxtExchangeLike, type CcxtMarket } from './venue.ts';

/** 数量始终按 SDK 原生单位。反向合约面值已经是报价币。 */
export function quoteAmount(market: string, size: number | undefined, qty: number, price: number): number {
  const multiplier = market === 'spot' ? 1 : size;
  if (multiplier === undefined || !Number.isFinite(multiplier) || multiplier <= 0) {
    throw executionError('rejected', 'contract-size-unavailable');
  }
  const value = qty * multiplier * (market.startsWith('inverse-') ? 1 : price);
  if (!Number.isFinite(value) || value < 0) throw executionError('rejected', 'ccxt-invalid-notional');
  return Number(value.toPrecision(15));
}

export async function marketOf(exchange: CcxtExchangeLike, market: string, symbol: string): Promise<CcxtMarket> {
  if (!exchange.markets?.[symbol]) await exchange.loadMarkets?.();
  const row = exchange.markets?.[symbol];
  if (!row || marketTypeOf(row) !== market) throw executionError('not-covered', 'ccxt-market-mismatch');
  return row;
}

export function limitIssue(row: CcxtMarket, qty: number, price: number, cost: number): string | undefined {
  if (row.active === false) return 'ccxt-market-inactive';
  for (const [value, limit] of [[qty, row.limits?.amount], [price, row.limits?.price], [cost, row.limits?.cost]] as const) {
    if (!Number.isFinite(value) || !(value > 0)) return 'order-too-small';
    if (limit?.min != null && value < limit.min) return 'order-too-small';
    if (limit?.max != null && value > limit.max) return 'order-too-large';
  }
  return undefined;
}
