// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { OrderIntent, RestingOrder, TradingAccount } from 'dsh-invest';
import { createLongbridgeExecutor, orderIdOf, orderStatusOf, primaryBalanceOf } from '../src/host/executor.ts';
import { MISSING_CREDENTIALS_MESSAGE } from '../src/host/rest.ts';
import { NOOP_THROTTLE } from '../src/host/throttle.ts';
import { fakeTransport, jsonBody, type Call } from './helpers.ts';

const NOW = Date.parse('2024-01-02T14:35:00Z');
const CREDENTIALS = { appKey: 'ap_key', appSecret: 'secret', accessToken: 'ap_token' };
const ACCOUNT: TradingAccount = {
  id: 'acct-1',
  label: '长桥实盘',
  executorId: 'longbridge',
  mode: 'live',
  defaultRiskRuleId: 'human-approval',
  createdAt: 0,
  updatedAt: 0,
};
const PAPER: TradingAccount = { ...ACCOUNT, id: 'acct-paper', mode: 'testnet', defaultRiskRuleId: 'full-access' };

const BIG_ORDER_ID = '683615454870679600';

type Routes = Record<string, (call: Call, url: URL) => { status: number; body: string }>;

function routes(overrides: Routes = {}): Routes {
  return {
    'POST /v1/trade/order': () => ({
      status: 200,
      body: JSON.stringify({ code: 0, message: 'success', data: { order_id: Number(BIG_ORDER_ID) } }),
    }),
    'GET /v1/trade/order': () => ({
      status: 200,
      body: JSON.stringify({
        code: 0,
        data: {
          order_id: BIG_ORDER_ID,
          symbol: '700.HK',
          status: 'FilledStatus',
          quantity: '100',
          executed_quantity: '100',
          price: '300',
          executed_price: '300',
          side: 'Buy',
          msg: '',
        },
      }),
    }),
    'GET /v1/asset/account': () => ({
      status: 200,
      body: JSON.stringify({
        code: 0,
        data: {
          list: [
            { currency: 'USD', total_cash: '50', net_assets: '80' },
            { currency: 'HKD', total_cash: '1000.5', net_assets: '2000' },
          ],
        },
      }),
    }),
    'GET /v1/asset/stock': () => ({
      status: 200,
      body: JSON.stringify({
        code: 0,
        data: {
          list: [
            { account_channel: 'hk', stock_info: [{ symbol: '700.HK', quantity: '100', cost_price: '300', currency: 'HKD' }] },
            { account_channel: 'us', stock_info: [] },
          ],
        },
      }),
    }),
    'POST /quote/quotes': () => ({
      status: 200,
      body: JSON.stringify({ code: 0, data: { secu_quote: [{ symbol: '700.HK', last_done: '350' }] } }),
    }),
    'GET /v1/trade/order/today': () => ({ status: 200, body: JSON.stringify({ code: 0, data: { orders: [] } }) }),
    'DELETE /v1/trade/order': () => ({ status: 200, body: JSON.stringify({ code: 0, data: {} }) }),
    ...overrides,
  };
}

function makeExecutor(
  overrides: Routes = {},
  options: {
    account?: TradingAccount;
    env?: Record<string, string | undefined>;
    /** `null` = 没有凭据存储（验证缺凭据路径）。 */
    credentials?: Record<string, string> | null;
  } = {},
) {
  const table = routes(overrides);
  const transport = fakeTransport((call) => {
    const url = new URL(call.url);
    const key = `${call.method} ${url.pathname}`;
    const handler = table[key];
    if (handler === undefined) throw new Error(`没有为 ${key} 配置响应`);
    return handler(call, url);
  });
  const values = options.credentials === undefined ? CREDENTIALS : options.credentials;
  const credentials = values === null
    ? undefined
    : {
      async read() { return values; },
      async write() {},
      async remove() {},
    };
  const executor = createLongbridgeExecutor({
    fetch: transport.fetch,
    env: options.env ?? {},
    now: () => NOW,
    baseUrl: 'https://openapi.test',
    throttle: NOOP_THROTTLE,
    ...(credentials === undefined ? {} : { credentials }),
  });
  return { executor, ...transport, account: options.account ?? ACCOUNT };
}

/** 一张限价单。 */
function limitIntent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'co-1',
    executorSessionId: 'session-1',
    accountId: ACCOUNT.id,
    instrument: { venue: 'longbridge', ticker: '700.HK', market: 'stock' },
    side: 'buy',
    qty: 100,
    limitPrice: 300,
    type: 'limit',
    basis: 'test',
    ...overrides,
  } as OrderIntent;
}

describe('订单 id 与状态映射', () => {
  it('从原文提取 int64,不经过 JSON.parse', () => {
    expect(orderIdOf('{"code":0,"data":{"order_id":683615454870679600}}')).toBe(BIG_ORDER_ID);
    expect(orderIdOf('{"code":0,"data":{"order_id":"683615454870679600"}}')).toBe(BIG_ORDER_ID);
    expect(() => orderIdOf('{"code":0,"data":{}}')).toThrow(/没有 order_id/);
  });

  it('长桥的 *Status 字面量折成核心的七档', () => {
    expect(orderStatusOf('FilledStatus')).toBe('filled');
    expect(orderStatusOf('PartialFilledStatus')).toBe('partial');
    expect(orderStatusOf('PartialWithdrawal')).toBe('canceled');
    expect(orderStatusOf('NewStatus')).toBe('open');
    expect(orderStatusOf('WaitToNew')).toBe('open');
    expect(orderStatusOf('PendingCancelStatus')).toBe('open');
    expect(orderStatusOf('CanceledStatus')).toBe('canceled');
    expect(orderStatusOf('ExpiredStatus')).toBe('expired');
    expect(orderStatusOf('RejectedStatus')).toBe('rejected');
    expect(orderStatusOf('SomethingNew')).toBe('unknown');
    expect(orderStatusOf(undefined)).toBe('unknown');
  });
});

describe('下单', () => {
  it('限价单:body 是 LO + 价格,remark 带本地 id,返回成交', async () => {
    const { executor, calls, account } = makeExecutor();
    const result = await executor.place(limitIntent(), account) as Record<string, unknown>;

    const submit = calls.find((call) => call.method === 'POST' && call.url.endsWith('/v1/trade/order'))!;
    const body = jsonBody(submit);
    expect(body).toMatchObject({
      symbol: '700.HK',
      order_type: 'LO',
      side: 'Buy',
      submitted_quantity: '100',
      submitted_price: '300',
      time_in_force: 'Day',
      client_request_id: 'co-1',
      remark: 'dsh-invest:co-1',
    });
    expect(submit.headers['x-papertrading']).toBeUndefined();
    expect(result).toMatchObject({
      clientOrderId: 'co-1',
      venueOrderId: BIG_ORDER_ID,
      instrument: { venue: 'longbridge', ticker: '700.HK', market: 'stock' },
      side: 'buy',
      qty: 100,
      price: 300,
      notional: 30_000,
      at: NOW,
    });
  });

  it('未完全成交的限价单返回 RestingOrder,而不是伪装成成交', async () => {
    const { executor, account } = makeExecutor({
      'GET /v1/trade/order': () => ({
        status: 200,
        body: JSON.stringify({
          code: 0,
          data: { order_id: BIG_ORDER_ID, status: 'NewStatus', executed_quantity: '0', msg: '' },
        }),
      }),
    });
    const result = await executor.place(limitIntent(), account) as RestingOrder;
    expect(result.resting).toBe(true);
    expect(result.qty).toBe(100);
    expect(result.price).toBe(300);
    expect(result.filledQty).toBe(0);
    expect(result.venueOrderId).toBe(BIG_ORDER_ID);
    expect(result.createdAt).toBe(NOW);
  });

  it('已撤/过期但已有部分成交:仍返回挂单快照,不丢那笔真实成交', async () => {
    const { executor, account } = makeExecutor({
      'GET /v1/trade/order': () => ({
        status: 200,
        body: JSON.stringify({
          code: 0,
          data: { status: 'CanceledStatus', executed_quantity: '30', executed_price: '299', msg: 'canceled by user' },
        }),
      }),
    });
    const result = await executor.place(limitIntent(), account) as RestingOrder;
    expect(result.resting).toBe(true);
    expect(result.filledQty).toBe(30);
    expect(result.filledNotional).toBe(8_970);
  });

  it('被交易所拒绝时抛错,由订单门记成 rejected', async () => {
    const { executor, account } = makeExecutor({
      'GET /v1/trade/order': () => ({
        status: 200,
        body: JSON.stringify({ code: 0, data: { status: 'RejectedStatus', executed_quantity: '0', msg: 'no buying power' } }),
      }),
    });
    await expect(executor.place(limitIntent(), account)).rejects.toMatchObject({
      code: 'rejected',
      message: expect.stringContaining('longbridge-order-rejected: no buying power'),
    });
  });

  it('市价单:MO 且不带价格;成交后返回成交', async () => {    const { executor, calls, account } = makeExecutor();
    const intent = {
      ...limitIntent(),
      type: 'market',
      referencePrice: 300,
    } as unknown as OrderIntent;
    const result = await executor.place(intent, account) as Record<string, unknown>;
    const submit = calls.find((call) => call.method === 'POST' && call.url.endsWith('/v1/trade/order'))!;
    const body = jsonBody(submit);
    expect(body['order_type']).toBe('MO');
    expect(body).not.toHaveProperty('submitted_price');
    expect(result['qty']).toBe(100);
  });

  it('条件市价单走 MIT + trigger_price，并保留触发价', async () => {
    const { executor, calls, account } = makeExecutor({
      'GET /v1/trade/order': () => ({
        status: 200,
        body: JSON.stringify({ code: 0, data: { order_id: BIG_ORDER_ID, status: 'NewStatus', executed_quantity: '0', msg: '' } }),
      }),
    });
    const result = await executor.place({
      ...limitIntent(), type: 'market', referencePrice: 300, stopPrice: 290, stopKind: 'stop',
    } as unknown as OrderIntent, account) as RestingOrder;
    const body = jsonBody(calls.find((call) => call.method === 'POST' && call.url.endsWith('/v1/trade/order'))!);
    expect(body).toMatchObject({ order_type: 'MIT', trigger_price: '290' });
    expect(body).not.toHaveProperty('submitted_price');
    expect(result).toMatchObject({ resting: true, type: 'market', entryType: 'stop-market', triggerPrice: 290 });
  });

  it('追踪止损走 TSLPPCT + trailing_percent', async () => {
    const { executor, calls, account } = makeExecutor({
      'GET /v1/trade/order': () => ({
        status: 200,
        body: JSON.stringify({ code: 0, data: { order_id: BIG_ORDER_ID, status: 'NewStatus', executed_quantity: '0', msg: '' } }),
      }),
    });
    await executor.place({
      ...limitIntent(), type: 'market', referencePrice: 300, trailingStop: { percent: 1.5 }, timeInForce: 'GTC',
    } as unknown as OrderIntent, account);
    const body = jsonBody(calls.find((call) => call.method === 'POST' && call.url.endsWith('/v1/trade/order'))!);
    expect(body).toMatchObject({ order_type: 'TSLPPCT', trailing_percent: '1.5', time_in_force: 'GTC' });
  });

  it('模拟盘(testnet)带 x-papertrading,路径与实盘相同', async () => {
    const { executor, calls, account } = makeExecutor({}, { account: PAPER });
    await executor.place(limitIntent(), account);
    expect(calls.every((call) => call.headers['x-papertrading'] === 'true')).toBe(true);
  });

  it('凭据缺失时拒绝,并说清两套来源', async () => {
    const { executor, account } = makeExecutor({}, { credentials: null });
    await expect(executor.place(limitIntent(), account)).rejects.toMatchObject({
      code: 'unauthorized',
      message: MISSING_CREDENTIALS_MESSAGE,
    });
  });

  it('HTTP 401/404 折成 unauthorized / not-covered，而不是裸 longbridge-http-*', async () => {
    for (const [status, expected] of [[401, 'unauthorized'], [403, 'unauthorized'], [404, 'not-covered']] as const) {
      const { executor, account } = makeExecutor({
        'POST /v1/trade/order': () => ({ status, body: 'not-json' }),
      });
      await expect(executor.place(limitIntent(), account)).rejects.toMatchObject({
        code: expected,
        message: expect.stringContaining(`longbridge-http-${status}`),
      });
    }
  });

  it('标的写法不合法时在发请求前拒绝', async () => {
    const { executor, calls, account } = makeExecutor();
    await expect(executor.place(limitIntent({ instrument: { venue: 'longbridge', ticker: '700', market: 'stock' } }), account))
      .rejects.toThrow(/代码\.市场/);
    expect(calls).toHaveLength(0);
  });
});

describe('查单', () => {
  it('PartialFilledStatus + executed 字段折成累计成交量/成交额', async () => {
    const { executor, account } = makeExecutor({
      'GET /v1/trade/order': () => ({
        status: 200,
        body: JSON.stringify({
          code: 0,
          data: { status: 'PartialFilledStatus', executed_quantity: '40', executed_price: '299' },
        }),
      }),
    });
    const order: RestingOrder = {
      resting: true,
      clientOrderId: 'co-1',
      accountId: account.id,
      instrument: { venue: 'longbridge', ticker: '700.HK', market: 'stock' },
      side: 'buy',
      type: 'limit',
      qty: 100,
      price: 300,
      filledQty: 0,
      venueOrderId: BIG_ORDER_ID,
      createdAt: NOW,
    };
    const status = await executor.orderStatus!(account, order);
    expect(status).toEqual({
      status: 'partial',
      filledQty: 40,
      filledNotional: 11_960,
      venueOrderId: BIG_ORDER_ID,
    });
  });
});

describe('账户快照', () => {
  it('主币种只在有余额的币种里选:HKD 行存在不会把美元账户报成 0', () => {
    expect(primaryBalanceOf([
      { currency: 'HKD', total_cash: '0', net_assets: '0' },
      { currency: 'USD', total_cash: '1200', net_assets: '1500' },
    ])).toEqual({ cash: 1200, equity: 1500, currency: 'USD' });
    expect(primaryBalanceOf([
      { currency: 'USD', total_cash: '10', net_assets: '12' },
      { currency: 'HKD', total_cash: '500', net_assets: '600' },
    ])).toEqual({ cash: 500, equity: 600, currency: 'HKD' });
    expect(() => primaryBalanceOf([])).toThrow('longbridge-balance-incomplete');
  });

  it('可用资金 / 购买力 / 冻结资金取自主币种的账户行', async () => {
    const { executor, account } = makeExecutor({
      'GET /v1/asset/account': () => ({
        status: 200,
        body: JSON.stringify({
          code: 0,
          data: {
            list: [
              {
                currency: 'HKD', total_cash: '1000.5', net_assets: '2000', buy_power: '3000',
                cash_infos: [
                  { currency: 'USD', available_cash: '12', frozen_cash: '1' },
                  { currency: 'HKD', available_cash: '900', frozen_cash: '100.5' },
                ],
              },
              { currency: 'USD', total_cash: '0', net_assets: '0' },
            ],
          },
        }),
      }),
    });
    const snapshot = await executor.snapshot!(account);
    expect(snapshot).toMatchObject({
      cash: 1000.5, equity: 2000, availableCash: 900, buyingPower: 3000, frozenCash: 100.5,
    });
  });

  it('现金取主币种(HKD),持仓用 last_done 作标记价', async () => {
    const { executor, account } = makeExecutor();
    const snapshot = await executor.snapshot!(account);
    expect(snapshot.cash).toBe(1000.5);
    expect(snapshot.equity).toBe(2000);
    expect(snapshot.positions).toEqual([{
      instrument: { venue: 'longbridge', ticker: '700.HK', market: 'stock' },
      qty: 100,
      avgPrice: 300,
      markPrice: 350,
      notional: 35_000,
    }]);
  });

  it('行情权限不可用时退回成本价,快照仍然成功', async () => {
    const { executor, account } = makeExecutor({
      'POST /quote/quotes': () => ({
        status: 200,
        body: JSON.stringify({ code: 401, message: 'quote permission required' }),
      }),
    });
    const snapshot = await executor.snapshot!(account);
    expect(snapshot.positions[0]).toMatchObject({ markPrice: 300, notional: 30_000 });
  });
});

describe('挂单与撤单', () => {
  const today = [
    {
      order_id: '1',
      symbol: '700.HK',
      status: 'NewStatus',
      side: 'Buy',
      quantity: '100',
      price: '300',
      executed_quantity: '0',
      remark: 'dsh-invest:co-1',
    },
    {
      order_id: '2',
      symbol: 'AAPL.US',
      status: 'FilledStatus',
      side: 'Sell',
      quantity: '10',
      price: '190',
      executed_quantity: '10',
      remark: 'dsh-invest:co-2',
    },
  ];

  it('只回未终结的单,clientOrderId 从 remark 反查', async () => {
    const { executor, account } = makeExecutor({
      'GET /v1/trade/order/today': () => ({
        status: 200,
        body: JSON.stringify({ code: 0, data: { orders: today } }),
      }),
    });
    const rows = await executor.openOrders!(account) as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      clientOrderId: 'co-1',
      id: '1',
      instrument: { venue: 'longbridge', ticker: '700.HK', market: 'stock' },
      side: 'buy',
      qty: 100,
      price: 300,
      filledQty: 0,
      orderId: '1',
    });
  });

  it('撤单按 remark 找回 order_id,再 DELETE 并确认撤销', async () => {
    const { executor, calls, account } = makeExecutor({
      'GET /v1/trade/order': () => ({ status: 200, body: JSON.stringify({ code: 0, data: { order_id: '1', status: 'CanceledStatus' } }) }),
      'GET /v1/trade/order/today': () => ({
        status: 200,
        body: JSON.stringify({ code: 0, data: { orders: today } }),
      }),
    });
    expect(await executor.cancel!(account, 'co-1')).toBe(true);
    const remove = calls.find((call) => call.method === 'DELETE')!;
    expect(new URL(remove.url).searchParams.get('order_id')).toBe('1');
  });

  it('撤单已受理但未终结时不报告成功', async () => {
    const { executor, account } = makeExecutor({
      'GET /v1/trade/order/today': () => ({ status: 200, body: JSON.stringify({ code: 0, data: { orders: today } }) }),
      'GET /v1/trade/order': () => ({ status: 200, body: JSON.stringify({ code: 0, data: { order_id: '1', status: 'PendingCancelStatus' } }) }),
    });
    expect(await executor.cancel!(account, 'co-1')).toBe(false);
  });

  it('找不到本地 id 对应的单时返回 false,不盲删', async () => {
    const { executor, calls, account } = makeExecutor({
      'GET /v1/trade/order/today': () => ({
        status: 200,
        body: JSON.stringify({ code: 0, data: { orders: today } }),
      }),
    });
    expect(await executor.cancel!(account, 'co-unknown')).toBe(false);
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
  });
});

describe('对账与探测', () => {
  it('能读账户即 connected;权限错误单独归类', async () => {
    const ok = makeExecutor();
    expect(await ok.executor.probe!(ok.account)).toEqual({ state: 'connected' });

    const denied = makeExecutor({
      'GET /v1/asset/account': () => ({
        status: 401,
        body: JSON.stringify({ code: 401, message: 'unauthorized token' }),
      }),
    });
    const result = await denied.executor.probe!(denied.account);
    expect(result.state).toBe('unauthorized');
  });

  it('reconcile 读不到账户时 ok=false,不抛', async () => {
    const { executor, account } = makeExecutor({
      'GET /v1/asset/account': () => ({ status: 500, body: 'boom' }),
    });
    const result = await executor.reconcile!(account);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('longbridge-http-500');
  });
});

describe('下单表单', () => {
  it('港股表单：限价 / 市价、T+0、HKD、整手与最小价差来自行情', async () => {
    const { executor } = makeExecutor({
      'POST /quote/quotes': () => ({
        status: 200,
        body: JSON.stringify({ code: 0, data: { secu_quote: [{ symbol: '700.HK', last_done: '350', lot_size: '100', price_spread: '0.1' }] } }),
      }),
    });
    const form = await executor.orderForm!({ account: ACCOUNT, ticker: '700.HK' });
    expect(form?.entries.map((entry) => entry.type)).toEqual(['limit', 'market']);
    expect(form?.settlement?.days).toBe(0);
    expect(form?.currency).toBe('HKD');
    expect(form?.quantity).toMatchObject({ unit: 'share', minQty: 100, step: 100 });
    expect(form?.price.tick).toBe(0.1);
  });

  it('行情里没有规格时按未知处理；不认识的标的抛 not-covered', async () => {
    const { executor } = makeExecutor();
    const form = await executor.orderForm!({ account: ACCOUNT, ticker: 'AAPL.US' });
    expect(form?.quantity).toMatchObject({ minQty: 0, step: 0 });
    expect(form?.price.tick).toBeUndefined();
    expect(form?.currency).toBe('USD');
    await expect(executor.orderForm!({ account: ACCOUNT, ticker: 'not-a-symbol' })).rejects.toMatchObject({ code: 'not-covered' });
  });
});

describe('预演与不支持语义', () => {
  it('previewOrder 只计算不下单，给出名义价值', async () => {
    const { executor, calls } = makeExecutor();
    const preview = await executor.previewOrder!(limitIntent({ qty: 2, limitPrice: 300 }), ACCOUNT);
    expect(preview).toMatchObject({ qty: 2, price: 300, notional: 600 });
    expect(preview?.issues).toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  it('previewOrder 如实报告 post-only / IOC / reduce-only 不支持', async () => {
    const { executor } = makeExecutor();
    const preview = await executor.previewOrder!(limitIntent({
      postOnly: true, reduceOnly: true, timeInForce: 'IOC',
    } as Partial<OrderIntent>), ACCOUNT);
    expect(preview?.issues?.length).toBeGreaterThanOrEqual(3);
    expect(preview?.issues?.join(' ')).toContain('post-only');
    expect(preview?.issues?.join(' ')).toContain('reduce-only');
  });

  it('place 不把 post-only / reduce-only / IOC 静默降级，且不发请求', async () => {
    const { executor, calls } = makeExecutor();
    for (const overrides of [
      { postOnly: true },
      { reduceOnly: true },
      { timeInForce: 'IOC' as const },
      { timeInForce: 'FOK' as const },
    ]) {
      await expect(executor.place(limitIntent(overrides as Partial<OrderIntent>), ACCOUNT))
        .rejects.toMatchObject({ code: 'not-covered' });
    }
    expect(calls).toHaveLength(0);
  });
});

describe('交易环境与异常对账', () => {
  it('模拟盘拒绝 OAuth、美区与行情环境凭据', async () => {
    for (const credentials of [
      null,
      { ...CREDENTIALS, accessToken: 'Bearer synthetic' },
      { ...CREDENTIALS, accessToken: 'us_synthetic' },
    ]) {
      const { executor, calls } = makeExecutor({}, {
        credentials, env: { LONGBRIDGE_APP_KEY: 'a', LONGBRIDGE_APP_SECRET: 'b', LONGBRIDGE_ACCESS_TOKEN: 'c' },
      });
      await expect(executor.place(limitIntent({ accountId: PAPER.id }), PAPER)).rejects.toMatchObject({ code: 'unauthorized' });
      expect(calls).toHaveLength(0);
    }
  });

  it('不借用其他币种的可用或冻结现金', () => {
    expect(primaryBalanceOf([{ currency: 'HKD', total_cash: '1',
      cash_infos: [{ currency: 'USD', available_cash: '500', frozen_cash: '2' }] }]))
      .toEqual({ currency: 'HKD', cash: 1 });
  });

  it.each(['/v1/asset/account', '/v1/asset/stock'])('缺少 %s 明细时快照失败', async (path) => {
    const { executor } = makeExecutor({ [`GET ${path}`]: () => ({ status: 200, body: '{"code":0,"data":{}}' }) });
    await expect(executor.snapshot!(ACCOUNT)).rejects.toMatchObject({ code: 'venue-error' });
  });

  it('提交断线后只读回查，完整保留交易所 int64 订单号', async () => {
    const id = '683615454870679601';
    const { executor, calls } = makeExecutor({
      'POST /v1/trade/order': () => { throw new Error('private transport detail'); },
      'GET /v1/trade/order/today': () => ({
        status: 200, body: `{"code":0,"data":{"orders":[{"order_id":${id},"symbol":"700.HK","side":"Buy","quantity":"100","price":"300","order_type":"LO","remark":"dsh-invest:co-1"}]}}`,
      }),
      'GET /v1/trade/order': () => ({ status: 200, body: JSON.stringify({ code: 0, data: {
        order_id: id, status: 'FilledStatus', executed_quantity: '100', executed_price: '299',
      } }) }),
    });
    await expect(executor.place(limitIntent(), ACCOUNT)).resolves.toMatchObject({ venueOrderId: id, notional: 29900 });
    expect(calls.map((call) => call.method)).toEqual(['POST', 'GET', 'GET']);
    expect(new URL(calls[2]!.url).searchParams.get('order_id')).toBe(id);
  });

  it.each([500, 200])('HTTP %d 且无法确定订单号时保留未知结果，不重发也不回显响应', async (status) => {
    const { executor, calls } = makeExecutor({
      'POST /v1/trade/order': () => ({ status, body: 'private transport detail' }),
    });
    await expect(executor.place(limitIntent(), ACCOUNT)).rejects.toMatchObject({
      code: 'unknown', message: 'longbridge-order-unknown: network response unconfirmed',
    });
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
  });
});
