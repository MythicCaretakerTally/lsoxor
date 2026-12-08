// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 订单生命周期：从 journal 的 `transactions` 记录折出一张单的状态。
 *
 * 订单状态**没有第二份持久化**：`intent` → `order-accepted` → 多条 `fill` →
 * `order-closed` 就是全部事实。重建逻辑因此必须是纯函数，重启、重放、测试三处
 * 走的是同一份代码。
 *
 * 不认识的记录、字段缺失的记录一律跳过 —— 它们可能来自更老的版本，而一张读不懂
 * 的单不该让整个 Executor Session 起不来。
 *
 * @module dsh-invest/host/trading/order-state
 */

import { ORDER_ENTRY_TYPES, TIME_IN_FORCES } from '../../shared/trading/index.ts';
import type {
  OrderEntryType,
  OrderFill,
  OrderIntent,
  OrderInstrumentRef,
  OrderTerminal,
  RestingOrder,
  TimeInForce,
  TrailingStop,
} from '../../shared/trading/index.ts';

/** 一张单在重建后的状态。 */
export type OrderStatus =
  | 'intent'
  | 'resting'
  | 'partial'
  | 'filled'
  | 'canceled'
  | 'expired'
  | 'rejected'
  | 'unknown'
  /** 人已确认「没成交」，允许用同一个 clientOrderId 重新下单。 */
  | 'resolved';

/** 重建结果。 */
export interface OrderRecord {
  readonly clientOrderId: string;
  readonly executorSessionId?: string;
  readonly accountId?: string;
  readonly instrument?: OrderInstrumentRef;
  readonly side?: 'buy' | 'sell';
  readonly qty: number;
  readonly intent?: OrderIntent;
  readonly status: OrderStatus;
  readonly filledQty: number;
  readonly filledNotional: number;
  readonly feeNotional: number;
  readonly fills: readonly OrderFill[];
  readonly resting?: RestingOrder;
  readonly venueOrderId?: string;
  /** 最后一条相关记录的 seq；用于判断「交易所的说法比本地新」。 */
  readonly lastSeq: number;
}

interface MutableRecord {
  clientOrderId: string;
  executorSessionId?: string;
  accountId?: string;
  instrument?: OrderInstrumentRef;
  side?: 'buy' | 'sell';
  qty: number;
  intent?: OrderIntent;
  status: OrderStatus;
  filledQty: number;
  filledNotional: number;
  feeNotional: number;
  fills: OrderFill[];
  resting?: RestingOrder;
  venueOrderId?: string;
  lastSeq: number;
}

const TERMINAL: readonly OrderTerminal[] = ['filled', 'canceled', 'expired', 'rejected'];

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}


/** 读结构化标的；缺 venue/ticker 或形状不对时 undefined。 */
export function instrumentOfRaw(value: unknown): OrderInstrumentRef | undefined {
  const row = objectOf(value);
  const venue = textOf(row?.['venue']);
  const ticker = textOf(row?.['ticker']);
  const market = textOf(row?.['market']);
  return venue === undefined || ticker === undefined
    ? undefined
    : { venue, ticker, ...(market === undefined ? {} : { market }) };
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 把任意对象读成一笔成交；缺字段或数量/价格非正时返回 undefined。 */
export function orderFillOf(raw: unknown): OrderFill | undefined {
  const fill = objectOf(raw);
  if (fill === undefined) return undefined;
  const clientOrderId = textOf(fill['clientOrderId']);
  const accountId = textOf(fill['accountId']);
  const instrument = instrumentOfRaw(fill['instrument']);
  const side = fill['side'];
  const qty = numberOf(fill['qty']);
  const price = numberOf(fill['price']);
  const at = numberOf(fill['at']);
  if (clientOrderId === undefined || accountId === undefined || instrument === undefined) return undefined;
  if (side !== 'buy' && side !== 'sell') return undefined;
  if (qty === undefined || qty <= 0 || price === undefined || price <= 0 || at === undefined) return undefined;
  const notional = numberOf(fill['notional']) ?? qty * price;
  const fee = numberOf(fill['feeNotional']);
  return {
    clientOrderId,
    ...(textOf(fill['fillId']) === undefined ? {} : { fillId: textOf(fill['fillId']) as string }),
    ...(textOf(fill['venueOrderId']) === undefined ? {} : { venueOrderId: textOf(fill['venueOrderId']) as string }),
    accountId,
    instrument,
    side,
    qty,
    price,
    notional,
    ...(fee === undefined ? {} : { feeNotional: fee }),
    at,
  };
}

/** 把任意对象读成一张挂单；不是挂单形状时返回 undefined。 */
function orderEntryTypeOfRaw(value: unknown): OrderEntryType | undefined {
  return typeof value === 'string' && (ORDER_ENTRY_TYPES as readonly string[]).includes(value)
    ? value as OrderEntryType
    : undefined;
}

function timeInForceOf(value: unknown): TimeInForce | undefined {
  return typeof value === 'string' && (TIME_IN_FORCES as readonly string[]).includes(value)
    ? value as TimeInForce
    : undefined;
}

function trailingStopOf(value: unknown): TrailingStop | undefined {
  const record = objectOf(value);
  const percent = numberOf(record?.['percent']);
  if (record === undefined || percent === undefined || percent <= 0) return undefined;
  const activationPrice = numberOf(record['activationPrice']);
  return { percent, ...(activationPrice === undefined ? {} : { activationPrice }) };
}

export function restingOrderOf(raw: unknown): RestingOrder | undefined {
  const order = objectOf(raw);
  if (order === undefined || order['resting'] !== true) return undefined;
  const clientOrderId = textOf(order['clientOrderId']);
  const accountId = textOf(order['accountId']);
  const instrument = instrumentOfRaw(order['instrument']);
  const side = order['side'];
  const qty = numberOf(order['qty']);
  const price = numberOf(order['price']);
  const filledQty = numberOf(order['filledQty']) ?? 0;
  const filledNotional = numberOf(order['filledNotional']);
  const feeNotional = numberOf(order['feeNotional']);
  const createdAt = numberOf(order['createdAt']);
  if (clientOrderId === undefined || accountId === undefined || instrument === undefined) return undefined;
  if (side !== 'buy' && side !== 'sell') return undefined;
  if (qty === undefined || qty <= 0 || createdAt === undefined) return undefined;
  const triggerPrice = numberOf(order['triggerPrice']);
  const effectivePrice = price ?? triggerPrice;
  if (effectivePrice === undefined || effectivePrice <= 0) return undefined;
  const type = order['type'] === 'market' ? 'market' : 'limit';
  const entryType = orderEntryTypeOfRaw(order['entryType']);
  const timeInForce = timeInForceOf(order['timeInForce']);
  const postOnly = order['postOnly'] === true ? true : undefined;
  const trailing = trailingStopOf(order['trailingStop']);
  return {
    resting: true,
    clientOrderId,
    accountId,
    instrument,
    side,
    type,
    ...(entryType === undefined ? {} : { entryType }),
    qty,
    price: effectivePrice,
    ...(triggerPrice === undefined ? {} : { triggerPrice }),
    ...(timeInForce === undefined ? {} : { timeInForce }),
    ...(postOnly === undefined ? {} : { postOnly }),
    ...(trailing === undefined ? {} : { trailingStop: trailing }),
    filledQty,
    ...(filledNotional === undefined ? {} : { filledNotional }),
    ...(feeNotional === undefined ? {} : { feeNotional }),
    ...(textOf(order['venueOrderId']) === undefined ? {} : { venueOrderId: textOf(order['venueOrderId']) as string }),
    createdAt,
  };
}

function terminalOf(value: unknown): OrderTerminal | undefined {
  return typeof value === 'string' && (TERMINAL as readonly string[]).includes(value)
    ? value as OrderTerminal
    : undefined;
}

/** 记录里的 clientOrderId；不同记录类型把它放在不同位置。 */
function idOf(record: Record<string, unknown>): string | undefined {
  return textOf(record['clientOrderId'])
    ?? textOf(objectOf(record['intent'])?.['clientOrderId'])
    ?? textOf(objectOf(record['order'])?.['clientOrderId'])
    ?? textOf(objectOf(record['fill'])?.['clientOrderId']);
}

function blank(clientOrderId: string, seq: number): MutableRecord {
  return {
    clientOrderId,
    qty: 0,
    status: 'intent',
    filledQty: 0,
    filledNotional: 0,
    feeNotional: 0,
    fills: [],
    lastSeq: seq,
  };
}

/**
 * 把一段 `transactions` 记录折成订单表。
 *
 * 同一张单的记录必须按 seq 升序传入（`ExecutorSessionJournal.read` 已经保证）；乱序输入按
 * 出现顺序处理，不做重排，因为排序键在坏记录上可能不存在。
 * @param records - journal 的 transactions 记录。
 * @returns clientOrderId → 订单状态。
 */
export function reduceOrderState(records: readonly Record<string, unknown>[]): Map<string, OrderRecord> {
  const state = new Map<string, MutableRecord>();
  for (const record of records) {
    const clientOrderId = idOf(record);
    if (clientOrderId === undefined) continue;
    const seq = numberOf(record['seq']) ?? 0;
    const current = state.get(clientOrderId) ?? blank(clientOrderId, seq);
    const type = record['type'];
    if (type === 'intent') {
      const intent = objectOf(record['intent']);
      if (intent !== undefined) {
        current.intent = intent as unknown as OrderIntent;
        current.executorSessionId = textOf(intent['executorSessionId']) ?? current.executorSessionId;
        current.accountId = textOf(intent['accountId']) ?? current.accountId;
        current.instrument = instrumentOfRaw(intent['instrument']) ?? current.instrument;
        current.side = intent['side'] === 'buy' || intent['side'] === 'sell' ? intent['side'] : current.side;
        current.qty = numberOf(intent['qty']) ?? current.qty;
      }
    } else if (type === 'order-accepted') {
      const order = restingOrderOf(record['order']);
      if (order !== undefined) {
        current.resting = order;
        current.venueOrderId = order.venueOrderId ?? current.venueOrderId;
        current.qty = current.qty === 0 ? order.qty : current.qty;
        current.status = order.filledQty > 0 ? 'partial' : 'resting';
      }
    } else if (type === 'fill') {
      const fill = orderFillOf(record['fill']);
      if (fill !== undefined) {
        current.fills.push(fill);
        current.filledQty += fill.qty;
        current.filledNotional += fill.notional;
        current.feeNotional += fill.feeNotional ?? 0;
        current.venueOrderId = fill.venueOrderId ?? current.venueOrderId;
        current.accountId = current.accountId ?? fill.accountId;
        current.instrument = current.instrument ?? fill.instrument;
        current.side = current.side ?? fill.side;
        current.qty = current.qty === 0 ? fill.qty : current.qty;
        current.status = current.qty > 0 && current.filledQty >= current.qty ? 'filled' : 'partial';
      }
    } else if (type === 'order-closed') {
      const terminal = terminalOf(record['resolution']);
      if (terminal !== undefined) current.status = terminal;
    } else if (type === 'order-unknown') {
      current.status = 'unknown';
    } else if (type === 'order-resolved') {
      current.status = 'resolved';
    } else {
      continue;
    }
    current.lastSeq = seq;
    state.set(clientOrderId, current);
  }
  const result = new Map<string, OrderRecord>();
  for (const [clientOrderId, record] of state) result.set(clientOrderId, { ...record, fills: [...record.fills] });
  return result;
}

/**
 * 把一张单已经成交的部分聚合成一笔，用于重复调用时回答「上次的结果」。
 * @param record - 订单状态。
 * @returns 成交；一笔都没成交时 undefined。
 */
export function aggregateFill(record: OrderRecord): OrderFill | undefined {
  if (record.filledQty <= 0 || record.filledNotional <= 0 || record.accountId === undefined
    || record.instrument === undefined || record.side === undefined) return undefined;
  const last = record.fills[record.fills.length - 1];
  if (last === undefined) return undefined;
  return {
    clientOrderId: record.clientOrderId,
    ...(record.venueOrderId === undefined ? {} : { venueOrderId: record.venueOrderId }),
    accountId: record.accountId,
    instrument: record.instrument,
    side: record.side,
    qty: record.filledQty,
    price: record.filledNotional / record.filledQty,
    notional: record.filledNotional,
    ...(record.feeNotional > 0 ? { feeNotional: record.feeNotional } : {}),
    at: last.at,
  };
}

/** 这张单是否还会变。 */
export function isOrderOpen(record: OrderRecord): boolean {
  return record.status === 'intent' || record.status === 'resting' || record.status === 'partial';
}
