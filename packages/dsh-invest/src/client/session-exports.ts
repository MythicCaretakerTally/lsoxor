// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话的两份人读台账导出。
 *
 * 数据只来自 `ExecutorSessionView`：订单/成交是历史投影，持仓与账户权益是当前
 * 投影。这里不读 session 目录，也不重算资金曲线；导出的是页面此刻能证明的事实。
 *
 * @module dsh-invest/client/session-exports
 */

import type { ExecutorSessionView, InstrumentRef } from 'dsh-invest-executor-api';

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

function instrumentTextOf(instrument: InstrumentRef | undefined): string {
  if (instrument === undefined) return '';
  return instrument.market === undefined
    ? `${instrument.venue}:${instrument.ticker}`
    : `${instrument.venue}:${instrument.market}:${instrument.ticker}`;
}

function cell(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return '';
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function row(values: readonly (string | number | undefined | null)[]): string {
  return values.map(cell).join(',');
}

function dateOf(at: number | undefined): string {
  if (at === undefined || !Number.isFinite(at)) return '';
  const date = new Date(at);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function dayOf(at: number | undefined): string {
  const stamp = dateOf(at);
  return stamp === '' ? '' : stamp.slice(0, 10);
}

function kindOf(view: ExecutorSessionView, executorId: string): string {
  const executor = view.executors.find((entry) => entry.executorId === executorId);
  return executor === undefined ? '' : `${executor.venue}/${executor.kind}`;
}

function numberText(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** transaction.csv：一单一行的订单/成交台账。 */
export function transactionCsv(view: ExecutorSessionView): string {
  const lines = [row(TRANSACTION_HEADERS)];
  const orders = [...view.orders].sort((left, right) => (left.time ?? 0) - (right.time ?? 0));
  const usedFills = new Set<string>();
  for (const order of orders) {
    const fill = view.fills.find((entry) => entry.orderId === order.clientOrderId || entry.fillId === order.clientOrderId);
    if (fill !== undefined) usedFills.add(fill.fillId);
    const filledQty = fill?.qty ?? order.filledQty;
    const filledNotional = numberText(filledQty) !== undefined && numberText(fill?.price) !== undefined
      ? (numberText(filledQty) as number) * (numberText(fill?.price) as number)
      : undefined;
    lines.push(row([
      dayOf(order.time),
      dateOf(order.time),
      kindOf(view, order.executorId),
      instrumentTextOf(order.instrument ?? fill?.instrument),
      order.side === 'buy' ? '买入' : order.side === 'sell' ? '卖出' : '',
      order.orderType === 'market' ? '市价' : order.orderType === 'limit' ? '限价' : '',
      filledQty,
      fill?.price,
      filledNotional,
      order.qty,
      order.price,
      '',
      fill?.fee,
      '',
      order.status,
      dateOf(fill?.time ?? order.time),
      order.clientOrderId,
      order.accountId,
      order.venueOrderId,
      order.reduceOnly === true ? '是' : order.reduceOnly === false ? '否' : '',
      '',
      dateOf(fill?.time),
    ]));
  }
  for (const fill of view.fills) {
    if (usedFills.has(fill.fillId)) continue;
    lines.push(row([
      dayOf(fill.time), dateOf(fill.time), kindOf(view, fill.executorId), instrumentTextOf(fill.instrument),
      fill.side === 'buy' ? '买入' : fill.side === 'sell' ? '卖出' : '',
      '', fill.qty, fill.price,
      numberText(fill.qty) !== undefined && numberText(fill.price) !== undefined ? (numberText(fill.qty) as number) * (numberText(fill.price) as number) : '',
      '', '', '', fill.fee, '', 'filled', dateOf(fill.time), fill.fillId, fill.accountId, '', '', '', dateOf(fill.time),
    ]));
  }
  return `${lines.join('\n')}\n`;
}

/** position.csv：当前持仓 + 每个账户一行 Cash；总资产来自 portfolio。 */
export function positionCsv(view: ExecutorSessionView): string {
  const lines = [row(POSITION_HEADERS)];
  const at = Date.now();
  for (const position of view.positions) {
    const qty = numberText(position.qty) ?? 0;
    const notional = numberText(position.notional) ?? (numberText(position.mark) !== undefined ? qty * (numberText(position.mark) as number) : undefined);
    const pnl = numberText(position.unrealizedPnl);
    const slice = view.portfolio.byAccount.find((entry) => entry.accountId === position.accountId);
    const equity = numberText(slice?.equity ?? undefined);
    lines.push(row([
      dayOf(at), kindOf(view, position.executorId), instrumentTextOf(position.instrument),
      qty < 0 ? '空' : qty > 0 ? '多' : '平', position.qty, position.qty,
      position.mark, notional, pnl, position.avg, position.avg, '', '', '',
      pnl !== undefined && notional !== undefined && notional !== 0 ? `${((pnl / Math.abs(notional)) * 100).toFixed(2)}%` : '',
      slice?.equity, notional !== undefined && equity !== undefined && equity !== 0 ? `${((Math.abs(notional) / equity) * 100).toFixed(2)}%` : '',
      slice?.currency ?? '',
    ]));
  }
  for (const slice of view.portfolio.byAccount) {
    lines.push(row([
      dayOf(at), `${kindOf(view, slice.executorId)}/Cash`, 'Cash', '现金', '', '', '', slice.equity,
      '', '', '', '', '', '', '', slice.equity, '', slice.currency ?? '',
    ]));
  }
  return `${lines.join('\n')}\n`;
}

/** 触发浏览器下载；文件名由调用方给，避免覆盖工作区里的真实台账。 */
export function downloadCsv(name: string, text: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}
