// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话的 CSV 导出。
 *
 * 新会话不再写 `transaction.csv` / `position.csv` 文件；这两份表由 session 投影
 * （订单、成交、持仓、组合）现算。列顺序沿用旧文件，用户拿到的仍是同一张表。
 *
 * @module dsh-invest-executor-session-ui/session-export
 */

import type { ExecutorSessionView, FillView, OrderView, PositionView } from 'dsh-invest-executor-api';
import { instrumentTextOf } from './instrument-text.ts';

const TRANSACTION_HEADERS = [
  '日期', '委托时间', '品种', '标的', '交易类型', '下单类型', '成交数量', '成交价', '成交额',
  '委托数量', '委托价格', '平仓盈亏', '手续费', '退出原因', '状态', '最后更新时间', '委托编号',
  '账户编号', '交易所订单号', '只减仓', '退出计划', '成交时间',
] as const;

const POSITION_HEADERS = [
  '日期', '品种', '标的', '多空', '数量', '可用数量', '收盘价/结算价', '市值/价值',
  '盈亏/逐笔浮盈', '开仓均价', '持仓均价（期货）', '保证金', '当日盈亏', '今手数',
  '盈亏占比', '总资产', '仓位占比', '现金口径',
] as const;

function number(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(value: string | number | undefined): string {
  return value === undefined ? '' : String(value);
}

function cell(value: string): string {
  return /[",\n\r]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function encode(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  return [headers, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function orderTypeLabel(type: string | undefined): string {
  switch (type) {
    case 'market': return '市价单';
    case 'stop-limit': return '止损限价';
    case 'stop-market': return '止损市价';
    case 'take-profit-limit': return '止盈限价';
    case 'take-profit-market': return '止盈市价';
    case 'trailing-stop': return '追踪止损';
    case 'notional': return '金额市价';
    case 'bracket': return '括号单';
    case 'oco': return '二选一止盈止损';
    case 'oto': return '一触发一';
    default: return '限价单';
  }
}

function dateOf(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
}

function clockOf(at: number): string {
  const date = new Date(at);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function instrumentOf(order: OrderView | FillView | PositionView): string {
  return instrumentTextOf(order.instrument);
}

function fillsOfOrder(view: ExecutorSessionView, order: OrderView): readonly FillView[] {
  return view.fills.filter((fill) => fill.orderId !== undefined
    && (fill.orderId === order.venueOrderId || fill.orderId === order.clientOrderId));
}

function sideLabel(side: OrderView['side']): string {
  return side === 'buy' ? '买' : side === 'sell' ? '卖' : '-';
}

/**
 * 交易流水：一张委托一行，成交数量/均价来自成交流水；没有对应委托的成交单独补行。
 * @param view - 执行会话投影。
 * @returns CSV 文本。
 */
export function sessionTransactionsCsv(view: ExecutorSessionView): string {
  const orders = [...view.orders].sort((left, right) => (left.time ?? 0) - (right.time ?? 0));
  const rows: string[][] = [];
  const seenFills = new Set<string>();
  for (const order of orders) {
    const fills = fillsOfOrder(view, order);
    for (const fill of fills) seenFills.add(fill.fillId);
    const filledQty = fills.reduce((sum, fill) => sum + number(fill.qty), 0);
    const filledNotional = fills.reduce((sum, fill) => sum + number(fill.qty) * number(fill.price), 0);
    const filledAt = fills.map((fill) => fill.time).filter((time): time is number => typeof time === 'number').sort().at(-1);
    const at = order.time ?? filledAt ?? 0;
    rows.push([
      dateOf(at), clockOf(at), '执行会话', instrumentOf(order), sideLabel(order.side),
      orderTypeLabel(order.orderType),
      filledQty === 0 ? '0' : String(filledQty),
      filledQty === 0 ? '-' : String(filledNotional / filledQty),
      String(filledNotional), order.qty, order.price, '0',
      fills.reduce((sum, fill) => sum + number(fill.fee), 0) === 0 ? '-' : String(fills.reduce((sum, fill) => sum + number(fill.fee), 0)),
      '', order.status, filledAt === undefined ? clockOf(at) : clockOf(filledAt), order.clientOrderId,
      order.accountId, order.venueOrderId ?? '', order.reduceOnly === true ? '是' : '否', '',
      filledAt === undefined ? '-' : clockOf(filledAt),
    ]);
  }
  for (const fill of view.fills) {
    if (seenFills.has(fill.fillId)) continue;
    const at = fill.time ?? 0;
    rows.push([
      dateOf(at), clockOf(at), '执行会话', instrumentOf(fill), sideLabel(fill.side),
      '-', String(number(fill.qty)), fill.price, String(number(fill.qty) * number(fill.price)),
      '', '', '0', fill.fee ?? '-', '', 'filled', clockOf(at), fill.orderId ?? fill.fillId,
      fill.accountId, fill.orderId ?? '', '否', '', clockOf(at),
    ]);
  }
  return encode(TRANSACTION_HEADERS, rows);
}

/**
 * 持仓台账：当前持仓快照 + 一行 Cash。历史快照不重放，避免把旧采样伪装成当前事实。
 * @param view - 执行会话投影。
 * @returns CSV 文本。
 */
export function sessionPositionsCsv(view: ExecutorSessionView): string {
  const at = Date.now();
  const date = dateOf(at);
  const totalEquity = number(view.portfolio.equity);
  const rows: string[][] = [];
  for (const position of view.positions) {
    const qty = number(position.qty);
    const notional = number(position.notional ?? (number(position.mark) * qty));
    rows.push([
      date, '执行会话', instrumentOf(position), qty < 0 ? '空' : '多', String(Math.abs(qty)), String(Math.abs(qty)),
      position.mark ?? position.avg, String(Math.abs(notional)), position.unrealizedPnl ?? '', position.avg,
      position.avg, '', '', '', totalEquity === 0 ? '' : String((notional / totalEquity) * 100),
      String(totalEquity), totalEquity === 0 ? '' : String((Math.abs(notional) / totalEquity) * 100), '',
    ]);
  }
  const positionsValue = view.positions.reduce((sum, position) => sum + Math.abs(number(position.notional)), 0);
  const cash = totalEquity - positionsValue;
  rows.push([date, 'Cash', 'Cash', '', String(cash), String(cash), '1', String(cash), '', '', '', '', '', '', '', String(totalEquity), '', '']);
  return encode(POSITION_HEADERS, rows);
}

/** 浏览器下载；没有 DOM/Blob 的测试环境里静默返回 false。 */
export function downloadCsv(filename: string, content: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
  const blob = new Blob([`\ufeff${content}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  return true;
}
