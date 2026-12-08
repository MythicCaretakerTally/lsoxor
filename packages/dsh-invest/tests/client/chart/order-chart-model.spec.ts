// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 下单 dock 迷你图的纯模型：symbol、周期、标注筛选与回本线。
 *
 * @module tests/client/chart/order-chart-model
 */

import { describe, expect, it } from 'vitest';
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import type { OrderChartSubject } from 'dsh-invest-executor-session-ui';
import {
  ORDER_CHART_TIMEFRAMES,
  orderChartAnnotations, orderChartDefaultTimeframe, orderChartProviderKey, orderChartRef, orderChartSymbol, orderChartTimeframes,
} from '../../../src/client/chart/order-chart-model.ts';

const REF = { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' } as const;
const ETH_REF = { venue: 'binance', market: 'spot', ticker: 'ETH/USDT' } as const;

const subject: OrderChartSubject = {
  executorId: 'paper:binance:spot', accountId: 'a1', instrument: 'BTC/USDT',
  pluginId: 'binance', venue: 'binance', marketType: 'spot',
};

function viewOf(patch: Partial<ExecutorSessionView> = {}): ExecutorSessionView {
  return {
    executorSessionId: 'es_1', asOfSeq: 1, status: 'running', title: 't',
    clock: { status: 'idle', scheduleKind: null, nextAt: null, lastTickAt: null, lastCause: null, coalescedCount: 0, barCount: 0 },
    executors: [], accounts: [], actions: [], inbox: [], orders: [], fills: [], positions: [],
    portfolio: { asOfSeq: 1, currency: 'USDT', equity: '0', unrealizedPnl: '0', exposure: '0', openOrders: 0, pendingApprovals: 0, byAccount: [] },
    approvals: [], reconcile: [],
    ...patch,
  } as unknown as ExecutorSessionView;
}

describe('orderChartRef', () => {
  it('结构字段优先；没有 ref 时用执行器的 venue 与市场', () => {
    expect(orderChartRef(subject)).toEqual({ venue: 'binance', market: 'spot', ticker: 'BTC/USDT' });
    expect(orderChartRef({
      ...subject,
      instrumentRef: { venue: 'BINANCE', market: 'spot', ticker: 'BTC/USDT' },
    })).toEqual({ venue: 'BINANCE', market: 'spot', ticker: 'BTC/USDT' });
    expect(orderChartProviderKey({
      ...subject,
      instrumentRef: { venue: 'BINANCE', market: 'spot', ticker: 'BTC/USDT' },
    })).toBe('BINANCE');
  });
});

describe('orderChartSymbol', () => {
  it('现货/永续只拼 venue + ticker；provider 大小写原样保留', () => {
    expect(orderChartSymbol(subject)).toBe('binance:BTC/USDT');
    expect(orderChartSymbol({ ...subject, instrument: 'ANT/USDT:USDT', marketType: 'linear-usdt' }))
      .toBe('binance:ANT/USDT:USDT');
    expect(orderChartSymbol({
      ...subject,
      instrumentRef: { venue: 'BINANCE', market: 'spot', ticker: 'BTC/USDT' },
    })).toBe('BINANCE:BTC/USDT');
  });

  it('不带 ref 的冒号串按 ticker 处理；市场键不认识时不写市场', () => {
    expect(orderChartSymbol({ ...subject, instrument: 'ANT/USDT:USDT', marketType: 'usdm' }))
      .toBe('binance:ANT/USDT:USDT');
    expect(orderChartProviderKey({ ...subject, instrument: 'ANT/USDT:USDT', marketType: 'usdm' })).toBe('binance');
  });

  it('没有 venue 或标的时 undefined', () => {
    expect(orderChartSymbol({ ...subject, instrument: '', venue: '' })).toBeUndefined();
    expect(orderChartSymbol({ ...subject, instrument: 'BTC/USDT', venue: '', pluginId: '' })).toBeUndefined();
  });
});

describe('周期档位', () => {
  it('只保留宿主声明的档位；空表 fail open', () => {
    expect(orderChartTimeframes(['15', '60', '1D'])).toEqual(['15', '60']);
    expect(orderChartTimeframes([])).toEqual(ORDER_CHART_TIMEFRAMES);
    expect(orderChartTimeframes(['1D'])).toEqual(['1D']);
  });

  it('默认 1h，其次日线', () => {
    expect(orderChartDefaultTimeframe(['15', '60', '240', 'D'])).toBe('60');
    expect(orderChartDefaultTimeframe(['15', '240', 'D'])).toBe('D');
  });
});

describe('orderChartAnnotations', () => {
  const openOrder = {
    clientOrderId: 'c1', executorId: subject.executorId, accountId: 'a1', mode: 'paper' as const,
    status: 'ack', qty: '0.5', price: '68000', instrument: REF, side: 'buy' as const, time: 2,
  };
  const filledOrder = { ...openOrder, clientOrderId: 'c2', status: 'filled', price: '67000', time: 1 };

  it('只保留当前执行器 + 当前标的的挂单/成交', () => {
    const annotations = orderChartAnnotations(viewOf({
      orders: [openOrder, filledOrder, { ...openOrder, clientOrderId: 'other', instrument: ETH_REF }],
      fills: [
        { fillId: 'f1', executorId: subject.executorId, accountId: 'a1', mode: 'paper', qty: '0.5', price: '68000', instrument: REF, side: 'buy', source: 'session', time: 3, fee: '1' },
        { fillId: 'f2', executorId: subject.executorId, accountId: 'a1', mode: 'paper', qty: '1', price: '1', instrument: ETH_REF, side: 'buy', source: 'session', time: 4 },
      ],
    }), subject);
    expect(annotations.lines.map((line) => line.id)).toEqual(['order:c1']);
    expect(annotations.fills.map((fill) => fill.id)).toEqual(['fill:f1']);
  });

  it('多头回本线加手续费，空头减手续费', () => {
    const long = orderChartAnnotations(viewOf({
      positions: [{ executorId: subject.executorId, accountId: 'a1', instrument: REF, mode: 'paper', qty: '2', avg: '100' }],
      fills: [{ fillId: 'f1', executorId: subject.executorId, accountId: 'a1', mode: 'paper', qty: '2', price: '100', instrument: REF, side: 'buy', source: 'session', time: 1, fee: '4' }],
    }), subject);
    expect(long.lines.find((line) => line.kind === 'entry')?.price).toBe(100);
    expect(long.lines.find((line) => line.kind === 'breakeven')?.price).toBe(102);

    const short = orderChartAnnotations(viewOf({
      positions: [{ executorId: subject.executorId, accountId: 'a1', instrument: REF, mode: 'paper', qty: '-2', avg: '100' }],
      fills: [{ fillId: 'f1', executorId: subject.executorId, accountId: 'a1', mode: 'paper', qty: '2', price: '100', instrument: REF, side: 'sell', source: 'session', time: 1, fee: '4' }],
    }), subject);
    expect(short.lines.find((line) => line.kind === 'breakeven')?.price).toBe(98);
  });

  it('没有持仓/没有价格/没有时间的不进图；签名随内容变化', () => {
    const empty = orderChartAnnotations(viewOf(), subject);
    expect(empty.signature).not.toBe('');
    const withOrder = orderChartAnnotations(viewOf({ orders: [openOrder] }), subject);
    expect(withOrder.signature).not.toBe(empty.signature);
    const noPrice = orderChartAnnotations(viewOf({ orders: [{ ...openOrder, price: '0' }] }), subject);
    expect(noPrice.lines).toEqual([]);
    const noTimeFill = orderChartAnnotations(viewOf({
      fills: [{ fillId: 'f', executorId: subject.executorId, accountId: 'a1', mode: 'paper', qty: '1', price: '100', instrument: REF, side: 'buy', source: 'session' }],
    }), subject);
    expect(noTimeFill.fills).toEqual([]);
  });

  it('挂单/成交超出上限时取最近的', () => {
    const orders = Array.from({ length: 60 }, (_, index) => ({ ...openOrder, clientOrderId: `c${index}`, time: index }));
    const fills = Array.from({ length: 120 }, (_, index) => ({
      fillId: `f${index}`, executorId: subject.executorId, accountId: 'a1', mode: 'paper' as const,
      qty: '1', price: '100', instrument: REF, side: 'buy' as const, source: 'session' as const, time: index,
    }));
    const annotations = orderChartAnnotations(viewOf({ orders, fills }), subject);
    expect(annotations.lines).toHaveLength(50);
    expect(annotations.fills).toHaveLength(100);
    expect(annotations.fills[0]!.id).toBe('fill:f119');
  });
});
