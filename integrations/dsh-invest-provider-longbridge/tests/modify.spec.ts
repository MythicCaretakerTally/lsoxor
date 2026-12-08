// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { OrderModification, RestingOrder, TradingAccount } from 'dsh-invest';
import { createLongbridgeExecutor } from '../src/host/executor.ts';
import { NOOP_THROTTLE } from '../src/host/throttle.ts';
import { fakeTransport, jsonBody, type Call } from './helpers.ts';

const NOW = Date.parse('2024-01-02T14:35:00Z');
const ACCOUNT: TradingAccount = {
  id: 'acct-1', label: '长桥实盘', executorId: 'longbridge', mode: 'live',
  defaultRiskRuleId: 'human-approval', createdAt: 0, updatedAt: 0,
};

function makeExecutor(handler: (call: Call, url: URL) => { status: number; body: string }) {
  const transport = fakeTransport((call) => handler(call, new URL(call.url)));
  const executor = createLongbridgeExecutor({
    fetch: transport.fetch,
    env: {},
    now: () => NOW,
    baseUrl: 'https://openapi.test',
    throttle: NOOP_THROTTLE,
    credentials: {
      async read() { return { appKey: 'ap_key', appSecret: 'secret', accessToken: 'ap_token' }; },
      async write() {},
      async remove() {},
    },
  });
  return { executor, calls: transport.calls };
}

function order(overrides: Partial<RestingOrder> = {}): RestingOrder {
  return {
    resting: true,
    clientOrderId: 'co-1',
    accountId: ACCOUNT.id,
    instrument: { venue: 'longbridge', ticker: '700.HK', market: 'stock' },
    side: 'buy',
    type: 'limit',
    qty: 100,
    price: 300,
    filledQty: 0,
    venueOrderId: '42',
    createdAt: NOW,
    ...overrides,
  };
}

const TODAY_ROW = {
  order_id: '42', symbol: '700.HK', side: 'Buy', quantity: '100', executed_quantity: '0',
  price: '300', order_type: 'LO', status: 'NewStatus', remark: 'dsh-invest:co-1',
};

function successHandler(detail: Record<string, unknown> = TODAY_ROW): (call: Call, url: URL) => { status: number; body: string } {
  return (call, url) => {
    if (call.method === 'GET' && url.pathname === '/v1/trade/order/today') {
      return { status: 200, body: JSON.stringify({ code: 0, data: { orders: [TODAY_ROW] } }) };
    }
    if (call.method === 'PUT' && url.pathname === '/v1/trade/order') {
      return { status: 200, body: JSON.stringify({ code: 0, data: {} }) };
    }
    if (call.method === 'GET' && url.pathname === '/v1/trade/order') {
      return { status: 200, body: JSON.stringify({ code: 0, data: detail }) };
    }
    throw new Error(`unexpected ${call.method} ${url.pathname}`);
  };
}

describe('Longbridge 原生改单', () => {
  it('按 remark 找单，PUT /v1/trade/order 带总数量、价格与原 remark，再读回状态', async () => {
    const { executor, calls } = makeExecutor(successHandler({
      order_id: '42', status: 'PartialFilledStatus', executed_quantity: '40', executed_price: '299',
    }));
    const change: OrderModification = { qty: 150, price: 305 };
    const view = await executor.modify!(ACCOUNT, order(), change);

    const put = calls.find((call) => call.method === 'PUT')!;
    expect(new URL(put.url).pathname).toBe('/v1/trade/order');
    expect(jsonBody(put)).toMatchObject({
      order_id: '42',
      quantity: '150',
      price: '305',
      remark: 'dsh-invest:co-1',
    });
    expect(view).toMatchObject({ status: 'partial', filledQty: 40, filledNotional: 11_960, venueOrderId: '42' });
  });

  it('只改价时不带 quantity 之外的其他字段（数量沿用原单）', async () => {
    const detail = { ...TODAY_ROW, status: 'NewStatus', executed_quantity: '0' };
    const { executor, calls } = makeExecutor(successHandler(detail));
    await executor.modify!(ACCOUNT, order(), { price: 301 });
    const body = jsonBody(calls.find((call) => call.method === 'PUT')!);
    expect(body).toMatchObject({ order_id: '42', quantity: '100', price: '301' });
  });

  it('已终结的单拒绝改单，不发 PUT', async () => {
    const detail = { ...TODAY_ROW, status: 'FilledStatus', executed_quantity: '100' };
    const { executor, calls } = makeExecutor(successHandler(detail));
    await expect(executor.modify!(ACCOUNT, order(), { qty: 150 })).rejects.toMatchObject({
      code: 'rejected', message: 'longbridge-modify-order-not-open',
    });
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
  });

  it('不支持的能力明确拒绝：postOnly、改 timeInForce、数量小于已成交', async () => {
    const { executor, calls } = makeExecutor(successHandler());
    await expect(executor.modify!(ACCOUNT, order(), { postOnly: true })).rejects.toMatchObject({
      code: 'not-covered', message: 'longbridge-modify-post-only-unsupported',
    });
    await expect(executor.modify!(ACCOUNT, order(), { timeInForce: 'GTC' })).rejects.toMatchObject({
      code: 'not-covered', message: 'longbridge-modify-tif-unsupported',
    });
    await expect(executor.modify!(ACCOUNT, order({ filledQty: 80 }), { qty: 50 })).rejects.toMatchObject({
      code: 'rejected', message: 'longbridge-modify-quantity-below-filled',
    });
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
  });

  it('长桥返回业务错误时折成 rejected，而不是未知', async () => {
    const { executor } = makeExecutor((call, url) => {
      if (call.method === 'GET' && url.pathname === '/v1/trade/order/today') {
        return { status: 200, body: JSON.stringify({ code: 0, data: { orders: [TODAY_ROW] } }) };
      }
      if (call.method === 'PUT') {
        return { status: 200, body: JSON.stringify({ code: 400, message: 'order cannot be replaced' }) };
      }
      throw new Error(`unexpected ${call.method} ${url.pathname}`);
    });
    await expect(executor.modify!(ACCOUNT, order(), { price: 305 })).rejects.toMatchObject({
      code: 'rejected', message: expect.stringContaining('longbridge-modify-rejected'),
    });
  });

  it('openOrders 行带 venueOrderId 与订单类型，改单请求器能用', async () => {
    const { executor } = makeExecutor((call, url) => {
      if (call.method === 'GET' && url.pathname === '/v1/trade/order/today') {
        return { status: 200, body: JSON.stringify({ code: 0, data: { orders: [TODAY_ROW] } }) };
      }
      throw new Error(`unexpected ${call.method} ${url.pathname}`);
    });
    const rows = await executor.openOrders!(ACCOUNT) as Record<string, unknown>[];
    expect(rows[0]).toMatchObject({ clientOrderId: 'co-1', venueOrderId: '42', type: 'limit' });
  });
});
