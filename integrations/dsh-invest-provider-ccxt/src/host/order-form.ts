// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * CCXT 现货 / 永续执行器共用的下单表单。
 *
 * 数量与价格约束来自 ccxt 的 unified 市场规格（`PaperInstrument`）；读不到时
 * 当作未知规格，界面不取整、不做本地步长检查。
 *
 * @module dsh-invest-provider-ccxt/host/order-form
 */

import type { OrderForm, OrderFormEntry, OrderFormField, PaperInstrument } from 'dsh-invest';

const LIMIT_LIKE = new Set(['limit', 'stop-limit', 'take-profit-limit']);
const MARKET_LIKE = new Set(['market', 'stop-market', 'take-profit-market', 'trailing-stop']);
const KNOWN_TYPES = new Set([
  'limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop',
]);

export interface CcxtOrderFormInput {
  readonly marketType: string;
  readonly currency: string;
  readonly entryTypes: readonly string[];
  readonly timeInForces: readonly ('GTC' | 'IOC' | 'FOK')[];
  readonly postOnly: boolean;
  readonly reduceOnly: boolean;
  readonly derivative: boolean;
  readonly instrument?: PaperInstrument;
  readonly leverageMax?: number;
}

function positive(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
}

function fieldsFor(type: string, input: CcxtOrderFormInput): OrderFormField[] {
  const limitLike = LIMIT_LIKE.has(type);
  const tif: OrderFormField[] = limitLike && input.timeInForces.length > 1 ? ['timeInForce'] : [];
  const postOnly: OrderFormField[] = type === 'limit' && input.postOnly ? ['postOnly'] : [];
  const reduceOnly: OrderFormField[] = input.reduceOnly ? ['reduceOnly'] : [];
  const leverage: OrderFormField[] = input.derivative ? ['leverage'] : [];
  if (type === 'limit') return ['price', ...tif, ...postOnly, ...reduceOnly, ...leverage];
  if (type === 'stop-limit' || type === 'take-profit-limit') return ['price', 'triggerPrice', ...tif, ...reduceOnly, ...leverage];
  if (type === 'stop-market' || type === 'take-profit-market') return ['triggerPrice', ...reduceOnly, ...leverage];
  if (type === 'trailing-stop') return ['trailingPercent', ...reduceOnly, ...leverage];
  if (type === 'market') return [...reduceOnly, ...leverage];
  return [];
}

export function ccxtOrderFormOf(input: CcxtOrderFormInput): OrderForm {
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
  const tick = positive(input.instrument?.tickSize);
  const step = positive(input.instrument?.stepSize);
  const minQty = positive(input.instrument?.minQty) ?? 0;
  const minNotional = positive(input.instrument?.minNotional);
  return {
    currency: input.currency,
    entries,
    quantity: {
      unit: input.derivative ? 'contract' : 'coin',
      ...(input.derivative ? {
        inverse: input.marketType.startsWith('inverse-'),
        contractSize: positive(input.instrument?.contractSize),
      } : {}),
      minQty,
      step: step ?? 0,
      ...(minNotional === undefined ? {} : { minNotional }),
    },
    price: {
      ...(tick === undefined ? {} : { tick }),
    },
    settlement: { days: 0, ...(input.derivative ? { currency: input.marketType.split('-')[1]?.toUpperCase() } : {}) },
    ...(input.derivative
      ? { leverage: { min: 1, max: positive(input.leverageMax) ?? 125, step: 1 } }
      : {}),
    feeds: input.derivative
      ? ['book', 'ticker', 'markPrice', 'fundingRate']
      : ['book', 'ticker'],
  };
}
