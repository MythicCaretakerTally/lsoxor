// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 六个执行器共用的下单表单构造。
 *
 * 过滤器来自各自 market 的 exchangeInfo；拿不到时按「规格未知」处理，让提交与
 * 交易所兜底，而不是编一套默认精度。
 *
 * @module dsh-invest-provider-binance/host/order-form
 */

import type { OrderForm, OrderFormEntry, OrderFormField, OrderIntent, OrderPreview } from 'dsh-invest';
import { formatStep, type SymbolFilters } from './binance-rest.ts';

import { executionError } from './execution-error.ts';

export function coinmNotional(contracts: number, size: number | undefined): number {
  if (size === undefined || !Number.isFinite(size) || size <= 0) {
    throw executionError('venue-error', 'binance-coinm-contract-size-unavailable');
  }
  const amount = Math.abs(contracts) * size;
  if (!Number.isFinite(amount)) throw executionError('rejected', 'binance-coinm-amount-invalid');
  return amount;
}

const LIMIT_LIKE = new Set(['limit', 'stop-limit', 'take-profit-limit']);
const MARKET_LIKE = new Set(['market', 'stop-market', 'take-profit-market', 'trailing-stop']);
const KNOWN_TYPES = new Set([
  'limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop',
]);

export interface BinanceOrderFormInput {
  readonly marketType: string;
  readonly settleCurrency: string;
  readonly filters: SymbolFilters;
  readonly entryTypes: readonly string[];
  readonly timeInForces: readonly ('GTC' | 'IOC' | 'FOK')[];
  readonly postOnly: boolean;
  readonly reduceOnly: boolean;
  readonly leverageMax?: number;
}

function numberText(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function fieldsFor(type: string, input: BinanceOrderFormInput): OrderFormField[] {
  const tif: OrderFormField[] = type !== 'limit' && type !== 'stop-limit' && type !== 'take-profit-limit'
    ? []
    : input.timeInForces.length > 1 ? ['timeInForce'] : [];
  const postOnly: OrderFormField[] = type === 'limit' && input.postOnly ? ['postOnly'] : [];
  const reduceOnly: OrderFormField[] = input.reduceOnly ? ['reduceOnly'] : [];
  const leverage: OrderFormField[] = input.leverageMax === undefined ? [] : ['leverage'];
  switch (type) {
    case 'limit':
      return ['price', ...tif, ...postOnly, ...reduceOnly, ...leverage];
    case 'market':
      return [...reduceOnly, ...leverage];
    case 'stop-limit':
    case 'take-profit-limit':
      return ['price', 'triggerPrice', ...tif, ...reduceOnly, ...leverage];
    case 'stop-market':
    case 'take-profit-market':
      return ['triggerPrice', ...reduceOnly, ...leverage];
    case 'trailing-stop':
      return ['trailingPercent', ...reduceOnly, ...leverage];
    default:
      return [];
  }
}

export interface BinancePreviewInput {
  readonly intent: OrderIntent;
  readonly filters: SymbolFilters;
  readonly perp: boolean;
  /** COIN-M：数量是张数，名义价值要用合约面值而不是 张数 × 价格。 */
  readonly contracts?: boolean;
}

/**
 * 只算不下：用与 `place` 同一套步长/最小值规则给出规整后的量价与拒单理由。
 *
 * issues 用票务认识的码（`qty-invalid` / `price-invalid` / `order-too-small`），
 * 这样票据能把理由挂到对应的输入框下。
 */
export function binancePreviewOf(input: BinancePreviewInput): OrderPreview {
  const { intent, filters } = input;
  const issues: string[] = [];
  const limitLike = intent.type === 'limit';
  const referencePrice = limitLike ? intent.limitPrice : intent.referencePrice;
  if (!Number.isFinite(intent.qty) || intent.qty <= 0) issues.push('qty-invalid');
  if (!Number.isFinite(referencePrice) || referencePrice <= 0) issues.push('price-invalid');
  const stepSize = input.perp && intent.type === 'market'
    ? filters.marketStepSize ?? filters.stepSize
    : filters.stepSize;
  const minQty = input.perp && intent.type === 'market'
    ? filters.marketMinQty ?? filters.minQty
    : filters.minQty;
  const qty = Number(formatStep(Number.isFinite(intent.qty) ? intent.qty : 0, stepSize));
  const price = Number(formatStep(Number.isFinite(referencePrice) ? referencePrice : 0, filters.tickSize));
  if (input.contracts && (!Number.isSafeInteger(intent.qty) || qty !== intent.qty)) issues.push('qty-invalid');
  if (input.contracts && limitLike && price !== intent.limitPrice) issues.push('price-invalid');
  if (qty <= 0) issues.push('order-too-small');
  if (minQty !== undefined && qty < minQty) issues.push('order-too-small');
  const rawNotional = input.contracts === true
    ? coinmNotional(qty, filters.contractSize)
    : qty * price;
  // 1.23456 × 100 在 IEEE-754 里是 123.45600000000002；名义价值保留 15 位有效数字即可去掉这种噪声。
  const notional = Number.isFinite(rawNotional) ? Number(rawNotional.toPrecision(15)) : rawNotional;
  if (filters.minNotional !== undefined && notional < filters.minNotional) issues.push('order-too-small');
  return {
    qty,
    price,
    notional,
    ...(filters.minNotional === undefined ? {} : { minNotional: filters.minNotional }),
    ...(minQty === undefined ? {} : { minQty }),
    ...(stepSize === undefined || !(Number(stepSize) > 0) ? {} : { stepSize: Number(stepSize) }),
    ...(issues.length === 0 ? {} : { issues }),
  };
}

/**
 * 用 market 过滤器与执行器的下单类型表造表单。
 */
export function binanceOrderFormOf(input: BinanceOrderFormInput): OrderForm {
  const entries: OrderFormEntry[] = [];
  for (const type of input.entryTypes) {
    if (!KNOWN_TYPES.has(type)) continue;
    entries.push({
      type,
      fields: fieldsFor(type, input),
      ...(MARKET_LIKE.has(type) ? { reference: 'last' as const } : {}),
      ...(LIMIT_LIKE.has(type) && input.timeInForces.length > 1 ? { timeInForces: input.timeInForces } : {}),
    });
  }
  const tickSize = numberText(input.filters.tickSize);
  const stepSize = numberText(input.filters.stepSize) ?? numberText(input.filters.marketStepSize);
  const minQty = input.filters.minQty ?? input.filters.marketMinQty ?? 0;
  const perp = input.marketType !== 'spot';
  const inverse = input.marketType.startsWith('inverse-');
  return {
    currency: inverse ? 'USD' : input.settleCurrency,
    ...(inverse ? { settlement: { days: 0, currency: input.settleCurrency } } : {}),
    entries,
    quantity: {
      unit: inverse ? 'contract' : 'coin',
      ...(inverse ? { inverse: true, ...(input.filters.contractSize === undefined ? {} : { contractSize: input.filters.contractSize }) } : {}),
      minQty,
      step: stepSize ?? 0,
      ...(input.filters.minNotional === undefined ? {} : { minNotional: input.filters.minNotional }),
    },
    price: {
      ...(tickSize === undefined ? {} : { tick: tickSize }),
    },
    ...(perp && input.leverageMax !== undefined ? {
      leverage: { min: 1, max: input.leverageMax, step: 1 },
    } : {}),
    feeds: perp ? ['book', 'ticker', 'markPrice', 'fundingRate'] : ['book', 'ticker'],
  };
}
