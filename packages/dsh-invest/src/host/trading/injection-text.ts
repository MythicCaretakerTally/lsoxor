// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 一帧订阅载荷 → 给 agent 读的正文。
 *
 * 有自带正文的（`delivery.text`，触发器与审批裁决就是这样）直接用；其余按通道折成
 * 「主题 + 紧凑载荷」：K 线一行、执行事件一行、会话列表几行，其它对象折成 key=value。
 * 目标是 agent 扫一眼就知道这帧说的是什么，不用去解析 JSON。
 *
 * @module dsh-invest/host/trading/injection-text
 */

import {
  SESSION_EXECUTION_EVENTS_DATASET_ID,
  SESSION_LIST_DATASET_ID,
} from '../../shared/invest/session.ts';
import type { MuxSubscriptionDelivery } from '../mux/session-subscriptions.ts';

function plain(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 数字不留浮点尾巴：147.02000 → 147.02。 */
function numberText(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return numberText(value);
  return undefined;
}

function isoOf(ms: unknown): string | undefined {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString();
}

/** 标题：这帧属于谁。 */
function subjectOf(delivery: MuxSubscriptionDelivery): string {
  const key = plain(delivery.key) ?? {};
  const dataset = textOf(key['dataset']);
  if (dataset !== undefined) {
    const params = plain(key['params']) ?? {};
    const sessionId = textOf(params['sessionId']);
    return sessionId === undefined ? dataset : `${dataset} ${sessionId}`;
  }
  return [
    delivery.kind,
    textOf(key['accountId']),
    textOf(key['venue']),
    textOf(key['family']),
    textOf(key['symbol']) ?? textOf(key['ticker']),
    textOf(key['timeframe']),
  ].filter((part): part is string => part !== undefined).join(' ');
}

/** 一行 K 线；`closed` 来自帧的 meta。 */
function barText(payload: Record<string, unknown>, closed: boolean): string | undefined {
  const close = textOf(payload['close']);
  if (close === undefined) return undefined;
  const volume = textOf(payload['volume']);
  return [
    `收 ${close}`,
    textOf(payload['open']) === undefined ? undefined : `开 ${String(textOf(payload['open']))}`,
    textOf(payload['high']) === undefined ? undefined : `高 ${String(textOf(payload['high']))}`,
    textOf(payload['low']) === undefined ? undefined : `低 ${String(textOf(payload['low']))}`,
    volume === undefined ? undefined : `量 ${volume}`,
    isoOf(payload['time']) ?? isoOf(payload['eventTime']),
    closed ? '已收线' : undefined,
  ].filter((part): part is string => part !== undefined).join(' · ');
}

/** 一行执行事件提示：只带身份与状态，量价费在读快照时拿。 */
function executionHintText(payload: Record<string, unknown>): string {
  const instrument = plain(payload['instrument']);
  const subject = instrument === undefined
    ? undefined
    : [textOf(instrument['ticker']), textOf(instrument['venue'])].filter((one): one is string => one !== undefined).join(' ');
  const side = payload['side'] === 'buy' ? '买入' : payload['side'] === 'sell' ? '卖出' : undefined;
  const order = textOf(payload['clientOrderId']) ?? textOf(payload['orderId']);
  const size = [
    side,
    textOf(payload['qty']) === undefined ? undefined : `数量 ${String(textOf(payload['qty']))}`,
    textOf(payload['price']) === undefined ? undefined : `价 ${String(textOf(payload['price']))}`,
    textOf(payload['notional']) === undefined ? undefined : `名义 ${String(textOf(payload['notional']))}`,
    textOf(payload['fee']) === undefined ? undefined : `费 ${String(textOf(payload['fee']))}`,
    textOf(payload['filledQty']) === undefined ? undefined : `已成交 ${String(textOf(payload['filledQty']))}`,
    textOf(payload['orderType']) === undefined ? undefined : `类型 ${String(textOf(payload['orderType']))}`,
    payload['reduceOnly'] === true ? '只减仓' : undefined,
  ].filter((one): one is string => one !== undefined).join(' · ');
  const head = [subject, textOf(payload['eventType']), textOf(payload['status'])]
    .filter((one): one is string => one !== undefined).join(' · ');
  const tail = [
    order === undefined ? undefined : `order ${order}`,
    textOf(payload['fillId']) === undefined ? undefined : `fill ${String(textOf(payload['fillId']))}`,
    isoOf(payload['at']),
  ].filter((one): one is string => one !== undefined).join(' · ');
  return [head, size, tail].filter((one) => one !== '').join('\n');
}

/** 余额帧：按币种一行，权益/可用/占用。 */
function balanceText(payload: Record<string, unknown>): string | undefined {
  const total = plain(payload['total']);
  if (total === undefined) return undefined;
  const free = plain(payload['free']) ?? {};
  const used = plain(payload['used']) ?? {};
  const lines = Object.entries(total).flatMap(([currency, value]) => {
    const equity = textOf(value);
    if (equity === undefined) return [];
    return [
      `${currency} 权益 ${equity}`
      + (textOf(free[currency]) === undefined ? '' : ` · 可用 ${String(textOf(free[currency]))}`)
      + (textOf(used[currency]) === undefined ? '' : ` · 占用 ${String(textOf(used[currency]))}`),
    ];
  });
  return lines.length === 0 ? undefined : lines.join(' | ');
}

/** 一条订单/持仓/成交：只放标的一行读得完的字段。 */
function accountRowText(kind: string, payload: Record<string, unknown>): string | undefined {
  const symbol = textOf(payload['symbol']);
  if (symbol === undefined) return undefined;
  const side = payload['side'] === 'buy' ? '买入'
    : payload['side'] === 'sell' ? '卖出'
      : payload['side'] === 'long' ? '做多'
        : payload['side'] === 'short' ? '做空' : undefined;
  const owner = textOf(payload['accountId']);
  if (kind === 'orders') {
    return [
      symbol, side,
      textOf(payload['amount']) === undefined ? undefined : `数量 ${String(textOf(payload['amount']))}`,
      textOf(payload['filled']) === undefined ? undefined : `成交 ${String(textOf(payload['filled']))}`,
      textOf(payload['price']) === undefined ? undefined : `价 ${String(textOf(payload['price']))}`,
      textOf(payload['status']),
      owner === undefined ? undefined : `账户 ${owner}`,
    ].filter((one): one is string => one !== undefined).join(' · ');
  }
  if (kind === 'positions') {
    return [
      symbol, side,
      textOf(payload['contracts']) === undefined ? undefined : `数量 ${String(textOf(payload['contracts']))}`,
      textOf(payload['entryPrice']) === undefined ? undefined : `成本 ${String(textOf(payload['entryPrice']))}`,
      textOf(payload['markPrice']) === undefined ? undefined : `现价 ${String(textOf(payload['markPrice']))}`,
      textOf(payload['unrealizedPnl']) === undefined ? undefined : `盈亏 ${String(textOf(payload['unrealizedPnl']))}`,
      owner === undefined ? undefined : `账户 ${owner}`,
    ].filter((one): one is string => one !== undefined).join(' · ');
  }
  if (kind === 'myTrades') {
    if (textOf(payload['price']) === undefined || textOf(payload['amount']) === undefined) return undefined;
    return [
      symbol, side,
      `价 ${String(textOf(payload['price']))}`,
      `数量 ${String(textOf(payload['amount']))}`,
      textOf(payload['fee']) === undefined ? undefined : `费 ${String(textOf(payload['fee']))}`,
      owner === undefined ? undefined : `账户 ${owner}`,
    ].filter((one): one is string => one !== undefined).join(' · ');
  }
  return undefined;
}

/** 对象 → key=value；超过 8 组就截断，避免一条注入里塞一张表。 */
function recordText(payload: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(payload)) {
    const one = textOf(value);
    if (one === undefined) continue;
    parts.push(`${key}=${one}`);
    if (parts.length >= 8) {
      parts.push('…');
      break;
    }
  }
  return parts.join(' · ');
}

function rowText(row: unknown): string {
  const record = plain(row);
  if (record === undefined) return textOf(row) ?? JSON.stringify(row);
  const id = textOf(record['executorSessionId']) ?? textOf(record['id']);
  const status = textOf(record['status']);
  if (id !== undefined) return status === undefined ? id : `${id} ${status}`;
  return recordText(record);
}

/** 列表：给条数与前几行。 */
function arrayText(rows: readonly unknown[]): string {
  const shown = rows.slice(0, 3).map(rowText).join(' · ');
  return rows.length <= 3 ? shown : `${shown} … 共 ${String(rows.length)} 条`;
}

function bodyOf(delivery: MuxSubscriptionDelivery): string {
  const dataset = plain(delivery.key)?.['dataset'];
  if (dataset === SESSION_EXECUTION_EVENTS_DATASET_ID) {
    const hint = plain(delivery.payload);
    if (hint !== undefined) return executionHintText(hint);
  }
  const record = plain(delivery.payload);
  if (record !== undefined) {
    if (delivery.kind === 'balance') {
      const line = balanceText(record);
      if (line !== undefined) return line;
    }
    if (delivery.kind === 'orders' || delivery.kind === 'positions' || delivery.kind === 'myTrades') {
      const line = accountRowText(delivery.kind, record);
      if (line !== undefined) return line;
    }
    if (delivery.kind === 'bars') {
      const line = barText(record, delivery.meta?.closed === true);
      if (line !== undefined) return line;
    }
    return recordText(record);
  }
  if (Array.isArray(delivery.payload)) {
    return dataset === SESSION_LIST_DATASET_ID || delivery.payload.some((row) => plain(row) !== undefined)
      ? arrayText(delivery.payload)
      : delivery.payload.map((one) => textOf(one) ?? JSON.stringify(one)).join(' · ');
  }
  return textOf(delivery.payload) ?? JSON.stringify(delivery.payload);
}

/**
 * 折成给 agent 的两行：标题 + 正文。
 * @param delivery - 一条投递（kind/key/payload/meta 都在）。
 * @returns 16 KiB 以内的正文；上限由投递面统一截断。
 */
export function renderSubscriptionText(delivery: MuxSubscriptionDelivery): string {
  const body = bodyOf(delivery);
  const subject = subjectOf(delivery);
  return body === '' ? subject : `${subject}\n${body}`;
}