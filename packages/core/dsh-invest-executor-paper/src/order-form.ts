// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type {
  OrderForm, OrderFormEntry, OrderFormField, PaperBar, PaperInstrument,
} from 'dsh-invest';
import type { CashPaperInstrumentRef, CashPaperRules } from './cash-paper.ts';

export interface CashOrderFormInput {
  readonly rules: CashPaperRules;
  readonly ref: CashPaperInstrumentRef;
  readonly instrument?: PaperInstrument;
  readonly bar?: PaperBar;
  readonly currency: string;
  /** 执行器的规范市场键；决定数量单位（股票 / ETF / 预测是份额，其余是币）。 */
  readonly marketType?: string;
}

function positive(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
}

function nonNegative(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * 从现金账户的规则与标的规格产出下单表单。
 *
 * 标的规格读不到时退回 rules 的默认口径：数量按 lotSize，涨跌停按板块默认值，
 * tick 缺席时界面不取整。
 */
export function cashOrderFormOf(input: CashOrderFormInput): OrderForm {
  const { rules, ref, instrument, bar, currency, marketType } = input;
  const quantityRule = rules.quantityRuleOf?.(ref);
  const minQty = nonNegative(instrument?.minQty) ?? nonNegative(quantityRule?.minQty) ?? rules.lotSize;
  const step = nonNegative(instrument?.stepSize) ?? nonNegative(quantityRule?.stepSize) ?? rules.lotSize;
  const tick = positive(instrument?.tickSize);
  const bandBps = rules.priceLimitBpsOf?.(ref, instrument?.name, instrument?.listedAt) ?? rules.priceLimitBps;
  const prevClose = positive(bar?.prevClose);
  const t1 = rules.t1Of?.(ref, instrument?.name) ?? rules.t1;
  const days = rules.settlementDays ?? (t1 ? 1 : 0);
  const entries: readonly OrderFormEntry[] = [
    { type: 'limit', fields: ['price'] satisfies readonly OrderFormField[] },
    { type: 'market', reference: 'last', fields: [] },
  ];
  return {
    currency,
    entries,
    quantity: {
      unit: marketType === 'stock' || marketType === 'etf' || marketType === 'prediction' ? 'share' : 'coin',
      minQty,
      step,
    },
    price: {
      ...(tick === undefined ? {} : { tick }),
      ...(bandBps === undefined || !(bandBps > 0) ? {} : { bandBps }),
      ...(prevClose === undefined ? {} : { prevClose }),
    },
    settlement: { days },
    feeds: ['book', 'ticker'],
  };
}
