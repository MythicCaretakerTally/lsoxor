// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { MuxSubscriptionDelivery } from '../../../src/host/mux/session-subscriptions.ts';
import { renderSubscriptionText } from '../../../src/host/trading/injection-text.ts';

function frame(patch: Partial<MuxSubscriptionDelivery>): MuxSubscriptionDelivery {
  return { agentSessionId: 'agent-1', subscriptionId: 'sub_1', kind: 'bars', key: {}, payload: {}, ...patch };
}

describe('订阅帧正文', () => {
  it('K 线折成一行，收线帧标出已收线', () => {
    const text = renderSubscriptionText(frame({
      kind: 'bars',
      key: { venue: 'binance', family: 'perp', symbol: 'EWYUSDT', timeframe: '1m' },
      payload: { time: 1_796_699_340_000, open: 147, high: 147.02, low: 146.68, close: 146.78, volume: 919.25 },
      meta: { closed: true },
    }));
    const [subject, body] = text.split('\n');
    expect(subject).toBe('bars binance perp EWYUSDT 1m');
    expect(body).toContain('收 146.78');
    expect(body).toContain('开 147');
    expect(body).toContain('量 919.25');
    expect(body).toContain('已收线');
    expect(body).toContain(new Date(1_796_699_340_000).toISOString());
  });

  it('执行事件带身份、方向与量价费', () => {
    const text = renderSubscriptionText(frame({
      kind: 'dataset',
      key: { dataset: 'dsh-invest:session-execution-events', params: { sessionId: 'es_1' } },
      payload: {
        seq: 30, eventType: 'fill/fill', at: 1_796_699_340_000,
        instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'EWYUSDT' },
        clientOrderId: 'co_1', fillId: 'fl_1',
        side: 'buy', qty: 0.45, price: 127.97, notional: 57.5865, fee: 0.02,
      },
    }));
    const lines = text.split('\n');
    expect(lines[0]).toBe('dsh-invest:session-execution-events es_1');
    expect(lines[1]).toContain('EWYUSDT binance');
    expect(lines[1]).toContain('fill/fill');
    expect(lines[2]).toContain('买入');
    expect(lines[2]).toContain('数量 0.45');
    expect(lines[2]).toContain('价 127.97');
    expect(lines[2]).toContain('名义 57.5865');
    expect(lines[2]).toContain('费 0.02');
    expect(lines[3]).toContain('order co_1');
    expect(lines[3]).toContain('fill fl_1');
  });

  it('会话列表给条数与前几行', () => {
    const text = renderSubscriptionText(frame({
      kind: 'dataset',
      key: { dataset: 'dsh-invest:executor-sessions' },
      payload: [
        { executorSessionId: 'es_1', status: 'running' },
        { executorSessionId: 'es_2', status: 'stopped' },
        { executorSessionId: 'es_3', status: 'running' },
        { executorSessionId: 'es_4', status: 'running' },
      ],
    }));
    expect(text).toContain('es_1 running');
    expect(text).toContain('共 4 条');
    expect(text).not.toContain('es_4');
  });

  it('其它对象折成 key=value', () => {
    expect(renderSubscriptionText(frame({ kind: 'ticker', key: { venue: 'binance', symbol: 'BTCUSDT' }, payload: { last: 68_412.5, bid: 68_411 } })))
      .toBe('ticker binance BTCUSDT\nlast=68412.5 · bid=68411');
  });
});

describe('账户通道正文', () => {
  it('balance 按币种给权益/可用/占用，不再是一串账户对象', () => {
    const text = renderSubscriptionText(frame({
      kind: 'balance',
      key: { accountId: 'a1' },
      payload: { total: { CNY: 600_000 }, free: { CNY: 599_000 }, used: { CNY: 1_000 }, timestamp: 5 },
    }));
    expect(text.split('\n')[0]).toBe('balance a1');
    expect(text.split('\n')[1]).toBe('CNY 权益 600000 · 可用 599000 · 占用 1000');
  });

  it('订单/持仓/成交各一行', () => {
    const order = renderSubscriptionText(frame({
      kind: 'orders',
      key: {},
      payload: { clientOrderId: 'c1', symbol: '600022', side: 'buy', amount: 100, filled: 100, price: 12, status: 'filled', accountId: 'a1' },
    }));
    expect(order.split('\n')[1]).toBe('600022 · 买入 · 数量 100 · 成交 100 · 价 12 · filled · 账户 a1');

    const position = renderSubscriptionText(frame({
      kind: 'positions',
      key: {},
      payload: { symbol: '600022', side: 'long', contracts: 100, entryPrice: 12, markPrice: 12.2, unrealizedPnl: 20 },
    }));
    expect(position.split('\n')[1]).toBe('600022 · 做多 · 数量 100 · 成本 12 · 现价 12.2 · 盈亏 20');

    const trade = renderSubscriptionText(frame({
      kind: 'myTrades',
      key: {},
      payload: { id: 'f1', symbol: '600022', side: 'buy', price: 12, amount: 100, fee: 5 },
    }));
    expect(trade.split('\n')[1]).toBe('600022 · 买入 · 价 12 · 数量 100 · 费 5');
  });
});
