// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { OrderIntent } from 'dsh-invest';
import { executionError } from './execution-error.ts';

type Row = Record<string, unknown>;

export function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value.trim())) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

// 允许二进制浮点运算的末位噪声，不能把不合规的委托直接舍入到最近一档。
export function decimalText(value: number, digits = 9): string {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) {
    throw executionError('rejected', 'alpaca-decimal-invalid');
  }
  const fixed = value.toFixed(digits);
  if (Math.abs(Number(fixed) - value) > Math.abs(value) * Number.EPSILON) {
    throw executionError('rejected', 'alpaca-decimal-precision');
  }
  return fixed.replace(/\.?0+$/, '') || '0';
}

export function priceText(value: number): string {
  if (value <= 0) throw executionError('rejected', 'alpaca-price-invalid');
  return decimalText(value, value < 1 ? 4 : 2);
}

function scaled(value: number): bigint {
  const [whole, fraction = ''] = decimalText(value).split('.');
  return BigInt(whole + fraction.padEnd(9, '0'));
}

export function product(qty: number, price: number): number {
  // 成交均价可以比报价档位更精细，按返回精度相乘，最后一次转换成核心的 number。
  const parts = (value: number) => {
    const [mantissa = '', exponent = '0'] = String(value).split('e');
    const [whole = '', fraction = ''] = mantissa.split('.');
    return { value: BigInt(whole + fraction), exponent: Number(exponent) - fraction.length };
  };
  const a = parts(qty);
  const b = parts(price);
  const amount = Number(`${a.value * b.value}e${a.exponent + b.exponent}`);
  if (!(amount > 0) || amount > Number.MAX_SAFE_INTEGER) throw executionError('rejected', 'alpaca-amount-invalid');
  return amount;
}

export function checkIncrement(value: number, increment: unknown): void {
  if (increment == null) return;
  const step = numberOf(increment);
  if (step === undefined || step <= 0 || scaled(value) % scaled(step) !== 0n) {
    throw executionError('rejected', 'alpaca-increment-invalid');
  }
}

export function requireTradable(asset: Row | undefined, symbol: string): asserts asset is Row {
  if (!asset || asset['tradable'] !== true || asset['status'] !== 'active'
    || asset['class'] !== 'us_equity' || asset['symbol'] !== symbol) {
    throw executionError('not-covered', 'alpaca-instrument-not-tradable');
  }
}

export function requireAccount(account: Row | undefined): asserts account is Row {
  if (!account || account['status'] !== 'ACTIVE' || account['currency'] !== 'USD'
    || typeof account['id'] !== 'string' || !account['id']
    || account['account_blocked'] !== false || account['trading_blocked'] !== false
    || account['trade_suspended_by_user'] !== false) {
    throw executionError('unauthorized', 'alpaca-account-not-tradable');
  }
}

export function checkOrder(
  intent: OrderIntent, asset: Row, account: Row, position?: Row,
): void {
  const price = intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
  const amount = intent.notional ?? product(intent.qty, price);
  const fractional = intent.notional !== undefined || !Number.isInteger(intent.qty);
  if (fractional && asset['fractionable'] !== true) throw executionError('rejected', 'alpaca-not-fractionable');
  if (fractional && intent.side === 'buy' && amount < 1) throw executionError('rejected', 'alpaca-min-notional');
  if (intent.notional === undefined) {
    checkIncrement(intent.qty, asset['min_trade_increment']);
    if (intent.qty < (numberOf(asset['min_order_size']) ?? 0)) throw executionError('rejected', 'alpaca-min-qty');
  } else if (Math.abs(intent.qty * price - amount) > Math.max(1e-8, price * 1e-9)) {
    throw executionError('rejected', 'alpaca-notional-qty-mismatch');
  }
  if (intent.type === 'limit') checkIncrement(intent.limitPrice, asset['price_increment']);
  if (intent.stopPrice !== undefined) checkIncrement(intent.stopPrice, asset['price_increment']);
  if (intent.takeProfit !== undefined) checkIncrement(intent.takeProfit.limitPrice, asset['price_increment']);
  if (intent.stopLoss !== undefined) {
    checkIncrement(intent.stopLoss.stopPrice, asset['price_increment']);
    if (intent.stopLoss.limitPrice !== undefined) checkIncrement(intent.stopLoss.limitPrice, asset['price_increment']);
  }
  const power = numberOf(account['effective_buying_power']) ?? numberOf(account['buying_power']);
  if (intent.side === 'sell') {
    const held = position?.['side'] === 'long' ? numberOf(position['qty']) : 0;
    const available = held === 0 ? 0 : numberOf(position?.['qty_available']);
    if (held === undefined || available === undefined || available < 0 || available > held) {
      throw executionError('rejected', 'alpaca-available-qty-unknown');
    }
    if (intent.qty <= available) return;
    // 禁止卖出已被挂单占用的份额，反手需先平仓。
    if (held > 0 || fractional || account['shorting_enabled'] !== true || asset['shortable'] !== true
      || asset['easy_to_borrow'] !== true) throw executionError('rejected', 'alpaca-short-not-permitted');
  }
  if (power === undefined || power < amount) throw executionError('rejected', 'alpaca-buying-power-insufficient');
}
