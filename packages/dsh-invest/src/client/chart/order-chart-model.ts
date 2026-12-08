// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 下单 dock 迷你图的纯模型：标的拼接、周期选择、标注筛选。
 *
 * 这里不碰 Vela、不读网络；图怎么画在 `order-chart.ts`，这里只回答「画什么」。
 *
 * @module dsh-invest/client/chart/order-chart-model
 */

import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import type { OrderChartSubject } from 'dsh-invest-executor-session-ui';
import { marketOfKey, velaSymbolOf } from '../../shared/invest/identity.ts';

/** 迷你图提供的周期档位（Vela 写法）。 */
export const ORDER_CHART_TIMEFRAMES = ['15', '60', '240', 'D'] as const;

/** 挂单上限；超出取最近的。 */
export const ORDER_CHART_MAX_ORDERS = 50;
/** 成交上限；超出取最近的。 */
export const ORDER_CHART_MAX_FILLS = 100;

export type OrderChartLineKind = 'order' | 'entry' | 'breakeven';

/** 一条价格水平线：当前挂单 / 持仓均价 / 含手续费回本线。 */
export interface OrderChartLine {
  readonly id: string;
  readonly kind: OrderChartLineKind;
  readonly price: number;
  readonly side?: 'buy' | 'sell';
  /** 挂单数量（字符串保留原始精度）。 */
  readonly qty?: string;
}

/** 一笔历史成交，用来画箭头与时间轴标记。 */
export interface OrderChartFill {
  readonly id: string;
  readonly time: number;
  readonly price: number;
  readonly side: 'buy' | 'sell';
  readonly qty: string;
  readonly fee?: string;
}

/** 一张图当前要铺的标注。 */
export interface OrderChartAnnotations {
  readonly lines: readonly OrderChartLine[];
  readonly fills: readonly OrderChartFill[];
  /** 内容签名：没变就不重画。 */
  readonly signature: string;
}

/** 还没有可画的东西。 */
export function emptyOrderChartAnnotations(): OrderChartAnnotations {
  return { lines: [], fills: [], signature: '' };
}

/** 挂单是否仍占着价格轴。 */
export function isOpenOrderStatus(status: string): boolean {
  switch (status.trim().toLowerCase()) {
    case 'intent':
    case 'ack':
    case 'partial':
    case 'pending':
    case 'working':
    case 'open':
    case 'new':
      return true;
    default:
      return false;
  }
}

function finite(value: string | number | undefined): number | undefined {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function positive(value: string | number | undefined): number | undefined {
  const parsed = finite(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

/** 交易面标的的结构化拆法。 */
export interface OrderChartRef {
  /** Vela 的 provider 段；已带前缀时保留原大小写。 */
  readonly venue: string;
  /** 源侧 ticker；可含结算段（`BTC/USDT:USDT`）。 */
  readonly ticker: string;
  /** 规范市场键。 */
  readonly market?: string;
}

/**
 * 交易面标的 → 结构化身份。
 *
 * 票据/持仓带结构时直接用；没有结构的调用方只给裸 ticker 与执行器的
 * `venue` / `marketType`。这里不再从 `venue:ticker` 串里拆前缀或市场段。
 * @param subject - 当前执行器/账户/标的。
 * @returns 结构化身份；没有 venue 或标的时 undefined。
 */
export function orderChartRef(subject: Pick<OrderChartSubject, 'instrument' | 'instrumentRef' | 'pluginId' | 'venue' | 'marketType'>): OrderChartRef | undefined {
  const ref = subject.instrumentRef;
  if (ref !== undefined) {
    const venue = ref.venue.trim();
    const ticker = ref.ticker.trim();
    if (venue === '' || ticker === '') return undefined;
    const market = ref.market?.trim();
    return {
      venue,
      ticker,
      ...(market === undefined || market === '' ? {} : { market }),
    };
  }
  const instrument = subject.instrument.trim();
  if (instrument === '') return undefined;
  const venue = (subject.venue || subject.pluginId).trim();
  if (venue === '') return undefined;
  const market = subject.marketType?.trim().toLowerCase();
  return {
    venue,
    ticker: instrument,
    ...(market === undefined || market === '' || marketOfKey(market) === undefined ? {} : { market }),
  };
}

/**
 * 交易面标的 → Vela 的 `venue:ticker`（市场轴另走 `OrderChartRef`）。
 * @param subject - 当前执行器/账户/标的。
 * @returns 图表 symbol；没有 venue 或标的时 undefined。
 */
export function orderChartSymbol(subject: Pick<OrderChartSubject, 'instrument' | 'instrumentRef' | 'pluginId' | 'venue' | 'marketType'>): string | undefined {
  const ref = orderChartRef(subject);
  if (ref === undefined) return undefined;
  return velaSymbolOf(ref);
}

/**
 * symbol 的 provider 段（Vela 的 key / `/data/:venue` 的 venue）。
 * @param subject - 当前标的。
 * @returns provider 段；没有 symbol 时 undefined。
 */
export function orderChartProviderKey(subject: Pick<OrderChartSubject, 'instrument' | 'instrumentRef' | 'pluginId' | 'venue' | 'marketType'>): string | undefined {
  return orderChartRef(subject)?.venue;
}

/**
 * 可用周期档位：只保留宿主声明的档位；声明为空/读不到时 fail open。
 * @param supported - venue 声明的 Vela 周期（`venueTimeframesOf`）。
 * @returns 图上的周期芯片。
 */
export function orderChartTimeframes(supported: readonly string[] | undefined): readonly string[] {
  if (supported === undefined || supported.length === 0) return ORDER_CHART_TIMEFRAMES;
  const known = new Set(supported);
  const filtered = ORDER_CHART_TIMEFRAMES.filter((timeframe) => known.has(timeframe));
  // 常用档位一个都不支持时，用宿主自己声明的档位，而不是落回它不支持的四档。
  return filtered.length > 0 ? filtered : supported.slice(0, ORDER_CHART_TIMEFRAMES.length);
}

/**
 * 默认周期：优先 1h，其次日线，最后第一个可用档位。
 * @param supported - 可用档位。
 * @returns Vela 周期。
 */
export function orderChartDefaultTimeframe(supported: readonly string[] | undefined): string {
  const chips = orderChartTimeframes(supported);
  if (chips.includes('60')) return '60';
  if (chips.includes('D')) return 'D';
  return chips[0] ?? '60';
}

function byTimeDesc(left: { time?: number }, right: { time?: number }): number {
  return (right.time ?? 0) - (left.time ?? 0);
}

/**
 * 从会话视图里筛出当前执行器 + 当前标的的标注。
 *
 * 只读：不读请求、不写状态；相同内容返回相同 signature。
 * @param view - 会话视图。
 * @param subject - 当前执行器/标的。
 * @returns 要铺的线、成交箭头与签名。
 */
export function orderChartAnnotations(view: ExecutorSessionView, subject: OrderChartSubject): OrderChartAnnotations {
  if (subject.instrument === '') return emptyOrderChartAnnotations();
  const subjectRef = subject.instrumentRef;
  const matches = (entry: { readonly executorId: string; readonly instrument?: { readonly venue: string; readonly market?: string; readonly ticker: string } }): boolean => {
    if (entry.executorId !== subject.executorId || entry.instrument === undefined) return false;
    return subjectRef === undefined
      ? entry.instrument.ticker === subject.instrument
      : entry.instrument.venue === subjectRef.venue
        && entry.instrument.market === subjectRef.market
        && entry.instrument.ticker === subjectRef.ticker;
  };

  const orders = view.orders
    .filter((order) => matches(order) && isOpenOrderStatus(order.status))
    .filter((order) => positive(order.price) !== undefined)
    .sort(byTimeDesc)
    .slice(0, ORDER_CHART_MAX_ORDERS);
  const lines: OrderChartLine[] = orders.map((order) => ({
    id: `order:${order.clientOrderId}`,
    kind: 'order',
    price: positive(order.price)!,
    ...(order.side === undefined ? {} : { side: order.side }),
    qty: order.qty,
  }));

  const fills = view.fills
    .filter((fill) => matches(fill) && finite(fill.time) !== undefined && positive(fill.price) !== undefined && fill.side !== undefined)
    .sort(byTimeDesc)
    .slice(0, ORDER_CHART_MAX_FILLS)
    .map((fill) => ({
      id: `fill:${fill.fillId}`,
      time: fill.time!,
      price: positive(fill.price)!,
      side: fill.side!,
      qty: fill.qty,
      ...(fill.fee === undefined ? {} : { fee: fill.fee }),
    }));

  const position = view.positions.find((entry) => matches(entry));
  const avg = position === undefined ? undefined : positive(position.avg);
  const qty = position === undefined ? undefined : finite(position.qty);
  if (position !== undefined && avg !== undefined && qty !== undefined && qty !== 0) {
    const side: 'buy' | 'sell' = qty > 0 ? 'buy' : 'sell';
    lines.push({ id: `entry:${position.executorId}:${position.instrument.venue}:${position.instrument.market ?? ''}:${position.instrument.ticker}`, kind: 'entry', price: avg, side });
    const feeTotal = view.fills
      .filter((fill) => matches(fill))
      .reduce((sum, fill) => sum + (finite(fill.fee) ?? 0), 0);
    if (feeTotal > 0) {
      const perUnit = feeTotal / Math.abs(qty);
      const breakeven = qty > 0 ? avg + perUnit : avg - perUnit;
      if (Number.isFinite(breakeven) && Math.abs(breakeven - avg) > 1e-9) {
        lines.push({ id: `breakeven:${position.executorId}:${position.instrument.venue}:${position.instrument.market ?? ''}:${position.instrument.ticker}`, kind: 'breakeven', price: breakeven, side });
      }
    }
  }

  const signature = JSON.stringify({
    instrument: subject.instrument,
    lines: lines.map((line) => [line.id, line.kind, line.price, line.side ?? '', line.qty ?? '']),
    fills: fills.map((fill) => [fill.id, fill.time, fill.price, fill.side, fill.qty, fill.fee ?? '']),
  });
  return { lines, fills, signature };
}
