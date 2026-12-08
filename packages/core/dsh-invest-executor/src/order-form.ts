// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器自带下单表单的 wire 契约。
 *
 * 执行器按「账户 + 标的」产出一份可序列化的表单，客户端只渲染；字段词表是封闭的，
 * 执行器只能选择出现哪些字段、顺序、默认值与标签，不能新增字段。
 *
 * @module dsh-invest-executor/order-form
 */

/** 双语文案；界面上按当前语言取一条。 */
export interface ExecutorText {
  readonly zh: string;
  readonly en: string;
}

export type OrderFormField =
  | 'price' | 'triggerPrice' | 'trailingPercent'
  | 'timeInForce' | 'postOnly' | 'reduceOnly' | 'leverage' | 'session'
  | 'takeProfitPrice' | 'stopLossPrice' | 'stopLossLimitPrice';

export type OrderFormFeed = 'book' | 'ticker' | 'markPrice' | 'fundingRate';

/** 交易时段选项。`value` 原样进 order.place 的 `session` 参数。 */
export interface OrderFormSessionOption {
  readonly value: string;
  readonly label: ExecutorText;
}

export interface OrderFormEntry {
  /** 与 OrderEntryType 同名的字符串；票据只渲染它认识的类型。 */
  readonly type: string;
  /** 覆盖默认词（「开多」「竞价限价」）；缺省按 type 查票据字典。 */
  readonly label?: ExecutorText;
  /** 这一型需要的额外字段；instrument / side / qty 固定在场，不必列。 */
  readonly fields: readonly OrderFormField[];
  /** 市价 / 条件单的参考价从哪来。 */
  readonly reference?: 'last' | 'book-mid';
  /** 这一型允许的生效方式；缺省只有 GTC。 */
  readonly timeInForces?: readonly ('GTC' | 'IOC' | 'FOK')[];
  /** 这一型可选的交易时段（`fields` 含 `session` 时才出现选择器）；第一项是默认。 */
  readonly sessions?: readonly OrderFormSessionOption[];
  /** 这一型的数量单位；缺省用 `OrderForm.quantity.unit`。`quote` 表示输入的是计价币金额。 */
  readonly quantityUnit?: 'share' | 'coin' | 'quote' | 'contract';
}

export interface OrderFormQuantity {
  /** 正向合约用每张基础资产数量，反向合约用每张报价币面值。 */
  readonly contractSize?: number;
  readonly inverse?: boolean;
  readonly unit: 'share' | 'coin' | 'quote' | 'contract';
  /** 最小量；0 = 规格未知，不做本地检查，交给预览与提交。 */
  readonly minQty: number;
  /** 递增；0 = 规格未知，不做本地检查。 */
  readonly step: number;
  /** 最小名义（计价币）；缺席 = 没有这条约束。 */
  readonly minNotional?: number;
  /** 小数位；整数品种省略。 */
  readonly precision?: number;
}

export interface OrderFormPrice {
  /** 最小变动；拿不到时省略，界面不取整，由执行器在提交时规整。 */
  readonly tick?: number;
  /** 涨跌停幅度（基点）。没有涨跌停时省略。 */
  readonly bandBps?: number;
  /** 昨收；给了才算得出涨跌停的绝对价。 */
  readonly prevClose?: number;
}

export interface OrderFormSettlement {
  readonly currency?: string;
  /** 0 = T+0、1 = T+1、2 = T+2。 */
  readonly days: number;
}

export interface OrderForm {
  /** 记账币：CNY / HKD / USDT … */
  readonly currency: string;
  /** 可用的下单类型，顺序即按钮顺序；第一个默认选中。 */
  readonly entries: readonly OrderFormEntry[];
  readonly quantity: OrderFormQuantity;
  readonly price: OrderFormPrice;
  readonly settlement?: OrderFormSettlement;
  /** 衍生品的杠杆范围；给 `leverage` 字段用。 */
  readonly leverage?: { readonly min: number; readonly max: number; readonly step: number };
  /** 票据要订阅的行情。 */
  readonly feeds?: readonly OrderFormFeed[];
  /** 执行器特有提示，最多两条。 */
  readonly hints?: readonly ExecutorText[];
}

/** 预览请求；与 `order.place` 的参数字段同名，数量与价格是字符串。 */
export interface OrderFormPreviewRequest {
  readonly accountId: string;
  readonly ticker: string;
  readonly side: 'buy' | 'sell';
  readonly type: string;
  readonly qty?: string;
  readonly price?: string;
  readonly referencePrice?: string;
  readonly leverage?: number;
  readonly reduceOnly?: boolean;
  readonly session?: string;
  /** 原生条件单组（bracket / oco / oto）的腿价格。 */
  readonly takeProfitPrice?: string;
  readonly stopLossPrice?: string;
  readonly stopLossLimitPrice?: string;
  /** 金额下单（`quantityUnit: 'quote'` 的条目）；币种取表单的 `currency`。 */
  readonly notional?: number;
}

/** 预览结果：规整后的数量 / 价格、名义、费用与拒单理由。 */
export interface OrderFormPreview {
  readonly ok: boolean;
  readonly qty?: number;
  readonly price?: number;
  readonly notional?: number;
  readonly fee?: number;
  readonly issues?: readonly string[];
}

const FIELDS: readonly string[] = ['price', 'triggerPrice', 'trailingPercent', 'timeInForce', 'postOnly', 'reduceOnly', 'leverage', 'session', 'takeProfitPrice', 'stopLossPrice', 'stopLossLimitPrice'];
const FEEDS: readonly string[] = ['book', 'ticker', 'markPrice', 'fundingRate'];
const TIME_IN_FORCES: readonly string[] = ['GTC', 'IOC', 'FOK'];

function textOf(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function positive(value: unknown): value is number {
  return finiteNumber(value) && value > 0;
}

function nonNegative(value: unknown): value is number {
  return finiteNumber(value) && value >= 0;
}

function plainRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function executorTextOf(value: unknown): ExecutorText | undefined {
  const row = plainRecord(value);
  if (row === undefined || typeof row['zh'] !== 'string' || typeof row['en'] !== 'string') return undefined;
  return { zh: row['zh'], en: row['en'] };
}

function entryOf(value: unknown): OrderFormEntry | undefined {
  const row = plainRecord(value);
  if (row === undefined || !textOf(row['type'])) return undefined;
  const fields = row['fields'];
  if (!Array.isArray(fields) || fields.some((field) => typeof field !== 'string' || !FIELDS.includes(field))) return undefined;
  const reference = row['reference'];
  if (reference !== undefined && reference !== 'last' && reference !== 'book-mid') return undefined;
  const timeInForces = row['timeInForces'];
  if (timeInForces !== undefined) {
    if (!Array.isArray(timeInForces) || timeInForces.length === 0) return undefined;
    if (timeInForces.some((item) => typeof item !== 'string' || !TIME_IN_FORCES.includes(item))) return undefined;
  }
  const label = row['label'];
  const normalizedLabel = label === undefined ? undefined : executorTextOf(label);
  if (label !== undefined && normalizedLabel === undefined) return undefined;
  const sessionsRaw = row['sessions'];
  let sessions: OrderFormSessionOption[] | undefined;
  if (sessionsRaw !== undefined) {
    if (!Array.isArray(sessionsRaw) || sessionsRaw.length === 0) return undefined;
    sessions = [];
    const seen = new Set<string>();
    for (const item of sessionsRaw) {
      const option = plainRecord(item);
      const value = option === undefined ? undefined : option['value'];
      const optionLabel = option === undefined ? undefined : executorTextOf(option['label']);
      if (typeof value !== 'string' || value === '' || seen.has(value) || optionLabel === undefined) return undefined;
      seen.add(value);
      sessions.push({ value, label: optionLabel });
    }
  }
  if ((fields as readonly string[]).includes('session') && (sessions === undefined || sessions.length === 0)) return undefined;
  const quantityUnit = row['quantityUnit'];
  if (quantityUnit !== undefined && quantityUnit !== 'share' && quantityUnit !== 'coin' && quantityUnit !== 'quote' && quantityUnit !== 'contract') return undefined;
  return {
    type: row['type'],
    ...(normalizedLabel === undefined ? {} : { label: normalizedLabel }),
    fields: fields as readonly OrderFormField[],
    ...(reference === undefined ? {} : { reference: reference as 'last' | 'book-mid' }),
    ...(timeInForces === undefined ? {} : { timeInForces: timeInForces as readonly ('GTC' | 'IOC' | 'FOK')[] }),
    ...(sessions === undefined ? {} : { sessions }),
    ...(quantityUnit === undefined ? {} : { quantityUnit }),
  };
}

function quantityOf(value: unknown): OrderFormQuantity | undefined {
  const row = plainRecord(value);
  if (row === undefined) return undefined;
  const unit = row['unit'];
  if (unit !== 'share' && unit !== 'coin' && unit !== 'quote' && unit !== 'contract') return undefined;
  const contractSize = row['contractSize'];
  const inverse = row['inverse'];
  if (contractSize !== undefined && (unit !== 'contract' || !positive(contractSize))) return undefined;
  if (inverse !== undefined && (unit !== 'contract' || typeof inverse !== 'boolean')) return undefined;
  const minQty = row['minQty'];
  const step = row['step'];
  if (!nonNegative(minQty) || !nonNegative(step)) return undefined;
  const minNotional = row['minNotional'];
  if (minNotional !== undefined && !positive(minNotional)) return undefined;
  const precision = row['precision'];
  if (precision !== undefined && (!Number.isInteger(precision) || (precision as number) < 0)) return undefined;
  return {
    unit,
    ...(contractSize === undefined ? {} : { contractSize }),
    ...(inverse === undefined ? {} : { inverse }),
    minQty,
    step,
    ...(minNotional === undefined ? {} : { minNotional }),
    ...(precision === undefined ? {} : { precision: precision as number }),
  };
}

function priceOf(value: unknown): OrderFormPrice | undefined {
  const row = plainRecord(value);
  if (row === undefined) return undefined;
  const tick = row['tick'];
  const bandBps = row['bandBps'];
  const prevClose = row['prevClose'];
  if (tick !== undefined && !positive(tick)) return undefined;
  if (bandBps !== undefined && !positive(bandBps)) return undefined;
  if (prevClose !== undefined && !positive(prevClose)) return undefined;
  return {
    ...(tick === undefined ? {} : { tick }),
    ...(bandBps === undefined ? {} : { bandBps }),
    ...(prevClose === undefined ? {} : { prevClose }),
  };
}

function leverageOf(value: unknown): { readonly min: number; readonly max: number; readonly step: number } | undefined {
  const row = plainRecord(value);
  if (row === undefined) return undefined;
  const min = row['min'];
  const max = row['max'];
  const step = row['step'];
  if (!positive(min) || !positive(max) || !positive(step) || max < min) return undefined;
  return { min, max, step };
}

/**
 * 把 wire 上的未知值收紧成合法表单；任何一处不符都返回 undefined，绝不抛错。
 */
export function normalizeOrderForm(value: unknown): OrderForm | undefined {
  const row = plainRecord(value);
  if (row === undefined) return undefined;
  const currency = row['currency'];
  if (!textOf(currency)) return undefined;
  const entries = row['entries'];
  if (!Array.isArray(entries) || entries.length === 0) return undefined;
  const normalizedEntries: OrderFormEntry[] = [];
  for (const entry of entries) {
    const normalized = entryOf(entry);
    if (normalized === undefined) return undefined;
    normalizedEntries.push(normalized);
  }
  const quantity = quantityOf(row['quantity']);
  const price = priceOf(row['price']);
  if (quantity === undefined || price === undefined) return undefined;
  const settlementRaw = row['settlement'];
  let settlement: OrderFormSettlement | undefined;
  if (settlementRaw !== undefined) {
    const dayRow = plainRecord(settlementRaw);
    const days = dayRow?.['days'];
    if (dayRow === undefined || days !== 0 && days !== 1 && days !== 2) return undefined;
    const settle = dayRow['currency'];
    if (settle !== undefined && (typeof settle !== 'string' || settle.trim() === '')) return undefined;
    settlement = { days, ...(settle === undefined ? {} : { currency: settle }) };
  }
  const leverageRaw = row['leverage'];
  const leverage = leverageRaw === undefined ? undefined : leverageOf(leverageRaw);
  if (leverageRaw !== undefined && leverage === undefined) return undefined;
  const feedsRaw = row['feeds'];
  if (feedsRaw !== undefined) {
    if (!Array.isArray(feedsRaw) || feedsRaw.some((feed) => typeof feed !== 'string' || !FEEDS.includes(feed))) return undefined;
  }
  const hintsRaw = row['hints'];
  let hints: readonly ExecutorText[] | undefined;
  if (hintsRaw !== undefined) {
    if (!Array.isArray(hintsRaw) || hintsRaw.length > 2) return undefined;
    const texts: ExecutorText[] = [];
    for (const hint of hintsRaw) {
      const text = executorTextOf(hint);
      if (text === undefined) return undefined;
      texts.push(text);
    }
    hints = texts;
  }
  return {
    currency,
    entries: normalizedEntries,
    quantity,
    price,
    ...(settlement === undefined ? {} : { settlement }),
    ...(leverage === undefined ? {} : { leverage }),
    ...(feedsRaw === undefined ? {} : { feeds: feedsRaw as readonly OrderFormFeed[] }),
    ...(hints === undefined ? {} : { hints }),
  };
}
