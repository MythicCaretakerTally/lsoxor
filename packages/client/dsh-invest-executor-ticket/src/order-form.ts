// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type {
  ExecutorText, OrderForm, OrderFormEntry, OrderFormField, OrderFormPreview, OrderFormPreviewRequest,
} from 'dsh-invest-executor-api';

/** 每份委托单位对应的报价币金额。没有面值时等交易所预览，不能把张数当币数。 */
export function unitNotional(quantity: OrderForm['quantity'], price: number | undefined): number | undefined {
  if (quantity.unit !== 'contract') return price;
  if (quantity.contractSize === undefined || quantity.inverse === undefined) return undefined;
  if (quantity.inverse) return quantity.contractSize;
  return price === undefined ? undefined : quantity.contractSize * price;
}

export type OrderFormSide = 'buy' | 'sell';
export type OrderFormTimeInForce = 'GTC' | 'IOC' | 'FOK';

/** 票据认识的下单类型。 */
export type OrderType =
  | 'limit' | 'market' | 'stop-limit' | 'stop-market'
  | 'take-profit-limit' | 'take-profit-market' | 'trailing-stop' | 'notional'
  | 'bracket' | 'oco' | 'oto';

/** 表单里的未知类型不渲染按钮；这些是票据认识的下单类型。 */
export const ORDER_FORM_ORDER_TYPES: readonly OrderType[] = [
  'limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop', 'notional',
  'bracket', 'oco', 'oto',
];

const LIMIT_LIKE = new Set(['limit', 'stop-limit', 'take-profit-limit', 'bracket', 'oco', 'oto']);
const MARKET_LIKE = new Set(['market', 'stop-market', 'take-profit-market', 'trailing-stop', 'notional']);

export function isLimitLikeOrderType(type: string): boolean {
  return LIMIT_LIKE.has(type);
}

export function isMarketLikeOrderType(type: string): boolean {
  return MARKET_LIKE.has(type);
}

/** 只保留票据支持的下单类型；条目的原始顺序不变。 */
export function orderFormEntries(form: OrderForm): readonly OrderFormEntry[] {
  return form.entries.filter((entry) => ORDER_FORM_ORDER_TYPES.includes(entry.type as OrderType));
}

export function orderFormEntryOf(form: OrderForm, type: string): OrderFormEntry | undefined {
  return orderFormEntries(form).find((entry) => entry.type === type);
}

/** 表单草稿；数量与价格是字符串，与 `order.place` 的参数同名。 */
export interface OrderFormDraft {
  readonly instrument: string;
  readonly side: OrderFormSide;
  readonly type: string;
  readonly qty: string;
  readonly price: string;
  readonly triggerPrice: string;
  readonly trailingPercent: string;
  readonly timeInForce: OrderFormTimeInForce;
  readonly postOnly: boolean;
  readonly reduceOnly: boolean;
  readonly session: string;
  readonly leverage: string;
  readonly takeProfitPrice: string;
  readonly stopLossPrice: string;
  readonly stopLossLimitPrice: string;
}

/** 默认选中第一条可渲染的下单类型；时间效力取这一型允许的第一档，缺省 GTC。 */
export function createOrderFormDraft(form: OrderForm): OrderFormDraft {
  const entry = orderFormEntries(form)[0];
  return {
    instrument: '',
    side: 'buy',
    type: entry?.type ?? '',
    qty: '',
    price: '',
    triggerPrice: '',
    trailingPercent: '',
    timeInForce: entry?.timeInForces?.[0] ?? 'GTC',
    postOnly: false,
    reduceOnly: false,
    session: entry?.sessions?.[0]?.value ?? '',
    leverage: form.leverage === undefined ? '' : String(form.leverage.min),
    takeProfitPrice: '',
    stopLossPrice: '',
    stopLossLimitPrice: '',
  };
}

export type OrderFormErrorCode =
  | 'missing-instrument'
  | 'unsupported-type'
  | 'bad-qty'
  | 'order-lot-size'
  | 'order-too-small'
  | 'min-notional'
  | 'missing-price'
  | 'bad-price'
  | 'price-limit-exceeded'
  | 'missing-reference'
  | 'missing-trigger'
  | 'bad-trigger'
  | 'bad-trailing'
  | 'missing-take-profit'
  | 'bad-take-profit'
  | 'missing-stop-loss'
  | 'bad-stop-loss'
  | 'missing-oto-leg'
  | 'oto-one-leg-only'
  | 'unsupported-tif'
  | 'unsupported-session'
  | 'bad-leverage';

export type OrderFormValidation =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: OrderFormErrorCode };

export interface OrderFormValidationContext {
  /** 市价单的参考价（最新价 / 买卖一中值）。 */
  readonly referencePrice?: number;
}

function decimalOf(text: string): number | null {
  if (!/^\d+(\.\d+)?$/.test(text.trim())) return null;
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function onStep(value: number, minQty: number, step: number): boolean {
  const base = minQty > 0 ? minQty : 0;
  const units = (value - base) / step;
  return Math.abs(units - Math.round(units)) < 1e-6 * Math.max(1, Math.abs(units));
}

/**
 * 客户端能确定的校验：必填、正数、数量步长 / 最小量 / 最小名义、涨跌停。
 *
 * 资金、可卖、停牌、闭市与交易所张数口径留给预览与提交。
 */
export function orderFormValidation(
  form: OrderForm,
  draft: OrderFormDraft,
  context: OrderFormValidationContext = {},
): OrderFormValidation {
  if (draft.instrument.trim() === '') return { ok: false, code: 'missing-instrument' };
  const entry = orderFormEntryOf(form, draft.type);
  if (entry === undefined) return { ok: false, code: 'unsupported-type' };
  const fields = new Set<OrderFormField>(entry.fields);
  const qty = decimalOf(draft.qty);
  if (qty === null) return { ok: false, code: 'bad-qty' };
  const unit = entry.quantityUnit ?? form.quantity.unit;
  const { minQty, step, minNotional } = form.quantity;
  if (unit !== 'quote') {
    if (minQty > 0 && qty < minQty - 1e-9) return { ok: false, code: 'order-too-small' };
    if (step > 0 && !onStep(qty, minQty, step)) return { ok: false, code: 'order-lot-size' };
  }

  let price: number | null = null;
  if (fields.has('price')) {
    price = decimalOf(draft.price);
    if (draft.price.trim() === '') return { ok: false, code: 'missing-price' };
    if (price === null) return { ok: false, code: 'bad-price' };
    const band = form.price.bandBps;
    const prev = form.price.prevClose;
    if (band !== undefined && prev !== undefined && prev > 0) {
      const upper = prev * (1 + band / 10_000);
      const lower = prev * (1 - band / 10_000);
      if (price > upper + 1e-9 || price < lower - 1e-9) return { ok: false, code: 'price-limit-exceeded' };
    }
  }
  if (fields.has('triggerPrice')) {
    if (draft.triggerPrice.trim() === '') return { ok: false, code: 'missing-trigger' };
    if (decimalOf(draft.triggerPrice) === null) return { ok: false, code: 'bad-trigger' };
  }
  if (fields.has('trailingPercent')) {
    const percent = decimalOf(draft.trailingPercent);
    if (percent === null || percent > 20) return { ok: false, code: 'bad-trailing' };
  }
  if (fields.has('takeProfitPrice')) {
    const raw = draft.takeProfitPrice.trim();
    if (raw === '') {
      if (entry.type !== 'oto') return { ok: false, code: 'missing-take-profit' };
    } else if (decimalOf(raw) === null) {
      return { ok: false, code: 'bad-take-profit' };
    }
  }
  if (fields.has('stopLossPrice')) {
    const raw = draft.stopLossPrice.trim();
    if (raw === '') {
      if (entry.type !== 'oto') return { ok: false, code: 'missing-stop-loss' };
    } else if (decimalOf(raw) === null) {
      return { ok: false, code: 'bad-stop-loss' };
    }
  }
  if (fields.has('stopLossLimitPrice') && draft.stopLossLimitPrice.trim() !== ''
    && decimalOf(draft.stopLossLimitPrice) === null) {
    return { ok: false, code: 'bad-stop-loss' };
  }
  if (entry.type === 'oto' && draft.takeProfitPrice.trim() === '' && draft.stopLossPrice.trim() === '') {
    return { ok: false, code: 'missing-oto-leg' };
  }
  if (entry.type === 'oto' && draft.takeProfitPrice.trim() !== '' && draft.stopLossPrice.trim() !== '') {
    return { ok: false, code: 'oto-one-leg-only' };
  }
  if (fields.has('timeInForce')) {
    const allowed = entry.timeInForces ?? ['GTC'];
    if (!allowed.includes(draft.timeInForce)) return { ok: false, code: 'unsupported-tif' };
  }
  if (fields.has('session')) {
    const allowed = entry.sessions ?? [];
    if (allowed.length === 0 || !allowed.some((option) => option.value === draft.session)) {
      return { ok: false, code: 'unsupported-session' };
    }
  }
  if (fields.has('leverage')) {
    const range = form.leverage;
    const leverage = decimalOf(draft.leverage);
    if (range === undefined || leverage === null) return { ok: false, code: 'bad-leverage' };
    if (leverage < range.min - 1e-9 || leverage > range.max + 1e-9) return { ok: false, code: 'bad-leverage' };
    if (range.step > 0 && !onStep(leverage, range.min, range.step)) return { ok: false, code: 'bad-leverage' };
  }
  if (isMarketLikeOrderType(draft.type) && !(context.referencePrice !== undefined && context.referencePrice > 0)) {
    return { ok: false, code: 'missing-reference' };
  }
  if (minNotional !== undefined) {
    if (unit === 'quote') {
      if (qty < minNotional - 1e-9) return { ok: false, code: 'order-too-small' };
    } else {
      const estimate = unitNotional({ ...form.quantity, unit }, price ?? context.referencePrice);
      if (estimate !== undefined && qty * estimate < minNotional - 1e-9) return { ok: false, code: 'min-notional' };
    }
  }
  return { ok: true };
}

/** `order.place` 的 intent：字段映射是封闭的，只发这一型声明过的字段。 */
export interface OrderFormCall {
  readonly actionName: 'order.place';
  readonly args: Readonly<Record<string, unknown>>;
}

export type OrderFormCallResult =
  | { readonly ok: true; readonly call: OrderFormCall }
  | { readonly ok: false; readonly code: OrderFormErrorCode };

export function orderFormCall(
  form: OrderForm,
  draft: OrderFormDraft,
  context: OrderFormValidationContext = {},
): OrderFormCallResult {
  const validation = orderFormValidation(form, draft, context);
  if (!validation.ok) return validation;
  const entry = orderFormEntryOf(form, draft.type);
  if (entry === undefined) return { ok: false, code: 'unsupported-type' };
  const fields = new Set<OrderFormField>(entry.fields);
  const args: Record<string, unknown> = {
    instrument: draft.instrument,
    side: draft.side,
    type: draft.type,
  };
  if ((entry.quantityUnit ?? form.quantity.unit) === 'quote') args['notional'] = draft.qty;
  else args['qty'] = draft.qty;
  if (fields.has('price')) args['price'] = draft.price;
  if (fields.has('triggerPrice')) args['stopPrice'] = draft.triggerPrice;
  if (fields.has('takeProfitPrice') && draft.takeProfitPrice.trim() !== '') args['takeProfitPrice'] = draft.takeProfitPrice;
  if (fields.has('stopLossPrice') && draft.stopLossPrice.trim() !== '') args['stopLossPrice'] = draft.stopLossPrice;
  if (fields.has('stopLossLimitPrice') && draft.stopLossLimitPrice.trim() !== '') args['stopLossLimitPrice'] = draft.stopLossLimitPrice;
  if (fields.has('trailingPercent')) args['trailingStop'] = { percent: Number(draft.trailingPercent) };
  if (fields.has('timeInForce')) args['timeInForce'] = draft.timeInForce;
  if (fields.has('postOnly') && draft.postOnly) args['postOnly'] = true;
  if (fields.has('reduceOnly') && draft.reduceOnly) args['reduceOnly'] = true;
  if (fields.has('session') && draft.session !== '') args['session'] = draft.session;
  if (fields.has('leverage')) args['leverage'] = Number(draft.leverage);
  const referencePrice = referencePriceOfEntry(entry, context.referencePrice);
  if (referencePrice !== undefined) args['referencePrice'] = String(referencePrice);
  return { ok: true, call: { actionName: 'order.place', args } };
}

function referencePriceOfEntry(entry: OrderFormEntry, referencePrice: number | undefined): number | undefined {
  if (!(referencePrice !== undefined && referencePrice > 0)) return undefined;
  if (entry.reference !== undefined || isMarketLikeOrderType(entry.type)) return referencePrice;
  return undefined;
}

/** 预览请求：只带服务端认识的非空字段；`accountId` 由绑定的会话账户补。 */
export function orderFormPreviewRequest(
  form: OrderForm,
  draft: OrderFormDraft,
  accountId: string,
  context: OrderFormValidationContext = {},
): OrderFormPreviewRequest | undefined {
  const validation = orderFormValidation(form, draft, context);
  if (!validation.ok) return undefined;
  const entry = orderFormEntryOf(form, draft.type);
  if (entry === undefined) return undefined;
  const fields = new Set<OrderFormField>(entry.fields);
  const referencePrice = referencePriceOfEntry(entry, context.referencePrice);
  const unit = entry.quantityUnit ?? form.quantity.unit;
  return {
    accountId,
    ticker: draft.instrument,
    side: draft.side,
    type: draft.type,
    qty: draft.qty,
    ...(unit === 'quote' ? { notional: Number(draft.qty) } : {}),
    ...(fields.has('price') ? { price: draft.price } : {}),
    ...(fields.has('takeProfitPrice') && draft.takeProfitPrice.trim() !== '' ? { takeProfitPrice: draft.takeProfitPrice } : {}),
    ...(fields.has('stopLossPrice') && draft.stopLossPrice.trim() !== '' ? { stopLossPrice: draft.stopLossPrice } : {}),
    ...(fields.has('stopLossLimitPrice') && draft.stopLossLimitPrice.trim() !== '' ? { stopLossLimitPrice: draft.stopLossLimitPrice } : {}),
    ...(referencePrice === undefined ? {} : { referencePrice: String(referencePrice) }),
    ...(fields.has('leverage') ? { leverage: Number(draft.leverage) } : {}),
    ...(fields.has('reduceOnly') ? { reduceOnly: draft.reduceOnly } : {}),
    ...(fields.has('session') && draft.session !== '' ? { session: draft.session } : {}),
  };
}

/** 表单给的参考价来源 → 用哪个价（最新价 / 买卖一中值）。 */
export function orderFormReferencePriceOf(
  entry: OrderFormEntry | undefined,
  prices: { readonly last?: number; readonly bookMid?: number },
): number | undefined {
  if (entry === undefined) return undefined;
  const last = prices.last !== undefined && Number.isFinite(prices.last) ? prices.last : undefined;
  const mid = prices.bookMid !== undefined && Number.isFinite(prices.bookMid) ? prices.bookMid : undefined;
  const source = entry.reference ?? (isMarketLikeOrderType(entry.type) ? 'last' : undefined);
  if (source === 'book-mid') return mid ?? last;
  if (source === 'last') return last ?? mid;
  return undefined;
}

/** 双语文案取当前语言；缺一项时回退另一项。 */
export function executorText(text: ExecutorText, locale: 'zh' | 'en'): string {
  return locale === 'en' ? (text.en !== '' ? text.en : text.zh) : (text.zh !== '' ? text.zh : text.en);
}

/** 预览 / 提交失败的问题归到哪一行。 */
export function orderFormIssueField(issue: string): 'qty' | 'price' | 'banner' {
  const code = issue.split(':')[0]!.trim();
  if (code === 'order-lot-size' || code === 'order-too-small' || code === 'qty-invalid'
    || code === 'qty-not-on-step' || code === 'insufficient-funds' || code === 't1-not-sellable') return 'qty';
  if (code === 'price-limit-exceeded' || code === 'price-cage-exceeded' || code === 'price-invalid'
    || code === 'price-out-of-range' || code === 'bad-price' || code === 'paper-limit-price-required') return 'price';
  return 'banner';
}

/** 预演结果里只要 `notional` / `fee` 这类摘要；没有预览时整个对象缺席。 */
export function orderFormPreviewSummary(preview: OrderFormPreview | null | undefined): {
  readonly notional?: number;
  readonly fee?: number;
} {
  if (preview === null || preview === undefined) return {};
  return {
    ...(preview.notional === undefined ? {} : { notional: preview.notional }),
    ...(preview.fee === undefined ? {} : { fee: preview.fee }),
  };
}
