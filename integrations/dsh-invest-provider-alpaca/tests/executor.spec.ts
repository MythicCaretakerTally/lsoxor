// free signals: https://194-242-56-10.sslip.io/m/gh
import { active, approved, stock } from './preflight.ts';
import { describe, expect, it, vi } from 'vitest';
import type {
  OrderIntent,
  ProviderCredentials,
  RestingOrder,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import {
  alpacaClientOrderIdOf,
  alpacaLegRestingOrdersOf,
  alpacaNotionalText,
  alpacaOrderBody,
  alpacaOrderStatusOf,
  createAlpacaExecutor,
  decimalText,
  type AlpacaFetch,
  type AlpacaSocket,
} from '../src/host/executor.ts';

const credentials: ProviderCredentials = {
  async read() { return { apiKey: 'test-key', apiSecret: 'test-secret' }; },
  async write() {},
  async remove() {},
};

const account = (mode: 'testnet' | 'live' = 'testnet'): TradingAccount => ({
  id: 'acc-1',
  label: 'Alpaca Paper',
  executorId: `${mode}:alpaca:stock`,
  mode,
  defaultRiskRuleId: 'rule-1',
  createdAt: 1,
  updatedAt: 2,
});

const intent = (overrides: Partial<OrderIntent> = {}): OrderIntent => ({
  clientOrderId: 'co-1',
  executorSessionId: 'sess-1',
  accountId: 'acc-1',
  instrument: { venue: 'alpaca', ticker: 'AAPL', market: 'stock' },
  side: 'buy',
  qty: 2,
  basis: 'test',
  type: 'limit',
  limitPrice: 190.25,
  ...overrides,
} as OrderIntent);

interface Reply {
  readonly status: number;
  readonly body?: unknown;
  readonly text?: string;
}

function fakeFetch(handler: (url: string, init: Record<string, unknown> | undefined) => Reply | Promise<Reply>) {
  const calls: Array<{ url: string; init: Record<string, unknown> | undefined }> = [];
  const fetchImpl: AlpacaFetch = async (url, init) => {
    calls.push({ url, init: init as Record<string, unknown> | undefined });
    const reply = await handler(url, init as Record<string, unknown> | undefined);
    return {
      status: reply.status,
      async text() {
        if (reply.text !== undefined) return reply.text;
        return reply.body === undefined ? '' : JSON.stringify(reply.body);
      },
    };
  };
  return { calls, fetch: fetchImpl };
}

type FullExecutor = TradingExecutor & Required<Pick<TradingExecutor,
  'cancel' | 'orderStatus' | 'openOrders' | 'snapshot' | 'probe' | 'reconcile' | 'orderForm' | 'previewOrder' | 'watch'>>;

function executorFor(fetchImpl: AlpacaFetch, extra: Partial<Parameters<typeof createAlpacaExecutor>[0]> = {}): FullExecutor {
  return createAlpacaExecutor({ credentials, fetch: fetchImpl, now: () => 1_700_000_000_000, ...extra }) as FullExecutor;
}

function headerOf(init: Record<string, unknown> | undefined): Record<string, string> {
  return (init?.['headers'] ?? {}) as Record<string, string>;
}

function bodyOf(init: Record<string, unknown> | undefined): Record<string, unknown> {
  return JSON.parse(String(init?.['body'] ?? '{}')) as Record<string, unknown>;
}

const alpacaOrder = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'order-1',
  client_order_id: 'co-1',
  symbol: 'AAPL',
  side: 'buy',
  type: 'limit',
  status: 'new',
  qty: '2',
  filled_qty: '0',
  filled_avg_price: null,
  limit_price: '190.25',
  time_in_force: 'day',
  created_at: '2026-12-22T10:00:00Z',
  ...overrides,
});

describe('Alpaca 数值与映射', () => {
  it('十进制字符串不漏指数、不留浮点尾数', () => {
    expect(decimalText(0.1 + 0.2)).toBe('0.3');
    expect(decimalText(0.000000001)).toBe('0.000000001');
    expect(decimalText(123.45)).toBe('123.45');
    expect(decimalText(1000)).toBe('1000');
  });

  it('长 clientOrderId 稳定折叠到 128 字符内，短 id 原样', () => {
    expect(alpacaClientOrderIdOf('co-1')).toBe('co-1');
    const id = 'x'.repeat(300);
    expect(alpacaClientOrderIdOf(id).length).toBeLessThanOrEqual(128);
    expect(alpacaClientOrderIdOf(id)).toBe(alpacaClientOrderIdOf(id));
  });

  it('状态映射覆盖完整生命周期，未知状态不猜成成交', () => {
    expect(alpacaOrderStatusOf('new')).toBe('open');
    expect(alpacaOrderStatusOf('accepted')).toBe('open');
    expect(alpacaOrderStatusOf('partially_filled')).toBe('partial');
    expect(alpacaOrderStatusOf('filled')).toBe('filled');
    expect(alpacaOrderStatusOf('canceled')).toBe('canceled');
    expect(alpacaOrderStatusOf('expired')).toBe('expired');
    expect(alpacaOrderStatusOf('rejected')).toBe('rejected');
    expect(alpacaOrderStatusOf('suspended')).toBe('unknown');
    expect(alpacaOrderStatusOf('replaced')).toBe('unknown');
    expect(alpacaOrderStatusOf('some_new_state')).toBe('unknown');
  });

  it('限价 / 市价 / 止限 / 止损的请求体', () => {
    expect(alpacaOrderBody(intent(), 'AAPL')).toEqual({
      symbol: 'AAPL', side: 'buy', type: 'limit', time_in_force: 'day',
      qty: '2', limit_price: '190.25', client_order_id: 'co-1',
    });
    expect(alpacaOrderBody(intent({ type: 'market', referencePrice: 189 }), 'AAPL')).toMatchObject({
      type: 'market', qty: '2',
    });
    const stopLimit = intent({ stopPrice: 188.5, stopKind: 'stop' });
    expect(alpacaOrderBody(stopLimit, 'AAPL')).toMatchObject({
      type: 'stop_limit', limit_price: '190.25', stop_price: '188.5',
    });
    const stop = intent({ type: 'market', referencePrice: 189, stopPrice: 180, stopKind: 'stop' } as Partial<OrderIntent>);
    expect(alpacaOrderBody(stop, 'AAPL')).toMatchObject({ type: 'stop', stop_price: '180' });
  });

  it('时间有效期映射与默认值', () => {
    expect(alpacaOrderBody(intent({ timeInForce: 'GTC' }), 'AAPL')['time_in_force']).toBe('gtc');
    expect(alpacaOrderBody(intent({ timeInForce: 'IOC' }), 'AAPL')['time_in_force']).toBe('ioc');
    expect(alpacaOrderBody(intent({ timeInForce: 'FOK' }), 'AAPL')['time_in_force']).toBe('fok');
  });

  it('盘前盘后 session: extended 只放行普通限价单', () => {
    expect(alpacaOrderBody(intent({ session: 'extended', timeInForce: 'GTC' }), 'AAPL')).toMatchObject({
      extended_hours: true, type: 'limit', time_in_force: 'gtc',
    });
    expect(alpacaOrderBody(intent({ session: 'extended' }), 'AAPL')).toMatchObject({
      extended_hours: true, time_in_force: 'day',
    });
    expect(alpacaOrderBody(intent(), 'AAPL')).not.toHaveProperty('extended_hours');
    expect(alpacaOrderBody(intent({ session: 'regular' }), 'AAPL')).not.toHaveProperty('extended_hours');
    expect(() => alpacaOrderBody(intent({ session: 'overnight' }), 'AAPL')).toThrowError(/session-unsupported/);
    expect(() => alpacaOrderBody(intent({ type: 'market', referencePrice: 189, session: 'extended' } as Partial<OrderIntent>), 'AAPL'))
      .toThrowError(/extended-hours-limit-only/);
    expect(() => alpacaOrderBody(intent({ session: 'extended', timeInForce: 'IOC' }), 'AAPL'))
      .toThrowError(/extended-hours-tif-unsupported/);
    expect(() => alpacaOrderBody(intent({ session: 'extended', stopPrice: 188.5 }), 'AAPL'))
      .toThrowError(/extended-hours-limit-only/);
  });

  it('追踪止损用 trail_percent；不支持的原生语义明确拒绝', () => {
    const trailing = intent({
      type: 'market', referencePrice: 189,
      trailingStop: { percent: 5 },
    } as Partial<OrderIntent>);
    expect(alpacaOrderBody(trailing, 'AAPL')).toMatchObject({
      type: 'trailing_stop', trail_percent: '5', time_in_force: 'day',
    });
    expect(() => alpacaOrderBody(intent({ postOnly: true }), 'AAPL')).toThrowError(/post-only/i);
    expect(() => alpacaOrderBody(intent({ reduceOnly: true }), 'AAPL')).toThrowError(/reduce-only/i);
    expect(() => alpacaOrderBody(intent({ stopPrice: 200, stopKind: 'take-profit' }), 'AAPL')).toThrowError(/take-profit/i);
  });

  it('金额单用 notional 代替 qty，只用 day，限价 / 止损同样可挂', () => {
    const market = alpacaOrderBody(intent({ type: 'market', referencePrice: 189, notional: 500.75 } as Partial<OrderIntent>), 'AAPL');
    expect(market).toEqual({
      symbol: 'AAPL', side: 'buy', type: 'market', time_in_force: 'day',
      notional: '500.75', client_order_id: 'co-1',
    });
    expect(market).not.toHaveProperty('qty');
    const limit = alpacaOrderBody(intent({ notional: 1000 } as Partial<OrderIntent>), 'AAPL');
    expect(limit).toMatchObject({ type: 'limit', limit_price: '190.25', notional: '1000.00', time_in_force: 'day' });
    expect(limit).not.toHaveProperty('qty');
    const stop = alpacaOrderBody(
      intent({ type: 'market', referencePrice: 189, stopPrice: 180, notional: 900 } as Partial<OrderIntent>),
      'AAPL',
    );
    expect(stop).toMatchObject({ type: 'stop', stop_price: '180', notional: '900.00' });
    const extended = alpacaOrderBody(intent({ session: 'extended', notional: 100 } as Partial<OrderIntent>), 'AAPL');
    expect(extended).toMatchObject({ extended_hours: true, notional: '100.00' });
    expect(() => alpacaOrderBody(intent({ timeInForce: 'GTC', notional: 100 } as Partial<OrderIntent>), 'AAPL'))
      .toThrowError(/notional-day-only/);
    expect(() => alpacaOrderBody(intent({ notional: 10.123 } as Partial<OrderIntent>), 'AAPL'))
      .toThrowError(/notional-precision/);
    expect(() => alpacaOrderBody(
      intent({ type: 'market', referencePrice: 189, notional: 100, trailingStop: { percent: 5 } } as Partial<OrderIntent>),
      'AAPL',
    )).toThrowError(/notional-trailing-stop/);
    expect(alpacaNotionalText(1234.5)).toBe('1234.50');
  });

  it('bracket / OTO / OCO 用 order_class 与腿价提交', () => {
    const bracket = alpacaOrderBody(intent({
      limitPrice: 100, orderClass: 'bracket', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
    } as Partial<OrderIntent>), 'AAPL');
    expect(bracket).toMatchObject({
      type: 'limit', limit_price: '100', time_in_force: 'day', qty: '2', order_class: 'bracket',
      take_profit: { limit_price: '110' }, stop_loss: { stop_price: '90' },
    });
    expect(bracket).not.toHaveProperty('stop_price');
    const withLimitStop = alpacaOrderBody(intent({
      limitPrice: 100, orderClass: 'bracket', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90, limitPrice: 89 },
    } as Partial<OrderIntent>), 'AAPL');
    expect(withLimitStop['stop_loss']).toEqual({ stop_price: '90', limit_price: '89' });

    const marketBracket = alpacaOrderBody(intent({
      type: 'market', referencePrice: 100, orderClass: 'bracket', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
    } as Partial<OrderIntent>), 'AAPL');
    expect(marketBracket).toMatchObject({ type: 'market', qty: '2', order_class: 'bracket' });
    expect(marketBracket).not.toHaveProperty('limit_price');

    const oto = alpacaOrderBody(intent({
      limitPrice: 100, orderClass: 'oto', takeProfit: { limitPrice: 110 },
    } as Partial<OrderIntent>), 'AAPL');
    expect(oto).toMatchObject({ order_class: 'oto', take_profit: { limit_price: '110' } });
    expect(oto).not.toHaveProperty('stop_loss');

    const oco = alpacaOrderBody(intent({
      side: 'sell', limitPrice: 110, orderClass: 'oco', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
    } as Partial<OrderIntent>), 'AAPL');
    expect(oco).toMatchObject({
      type: 'limit', limit_price: '110', order_class: 'oco',
      take_profit: { limit_price: '110' }, stop_loss: { stop_price: '90' },
    });
  });

  it('订单组校验：缺腿、两个腿、oco 价格不一致、时效力与 extended 都明确拒绝', () => {
    expect(() => alpacaOrderBody(intent({
      limitPrice: 100, orderClass: 'bracket', takeProfit: { limitPrice: 110 },
    } as Partial<OrderIntent>), 'AAPL')).toThrowError(/bracket-requires-take-profit-and-stop-loss/);
    expect(() => alpacaOrderBody(intent({
      limitPrice: 100, orderClass: 'oto', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
    } as Partial<OrderIntent>), 'AAPL')).toThrowError(/oto-requires-one-leg/);
    expect(() => alpacaOrderBody(intent({
      limitPrice: 100, orderClass: 'oco', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
    } as Partial<OrderIntent>), 'AAPL')).toThrowError(/oco-requires-limit/);
    expect(() => alpacaOrderBody(intent({
      limitPrice: 100, orderClass: 'bracket', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
      timeInForce: 'IOC',
    } as Partial<OrderIntent>), 'AAPL')).toThrowError(/order-class-day-or-gtc-only/);
    expect(() => alpacaOrderBody(intent({
      limitPrice: 100, session: 'extended', orderClass: 'bracket',
      takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
    } as Partial<OrderIntent>), 'AAPL')).toThrowError(/order-class-extended-hours-unsupported/);
    expect(() => alpacaOrderBody(intent({
      limitPrice: 100, notional: 100, orderClass: 'bracket',
      takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
    } as Partial<OrderIntent>), 'AAPL')).toThrowError(/order-class-notional-unsupported/);
    expect(() => alpacaOrderBody(intent({
      limitPrice: 100, takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
    } as Partial<OrderIntent>), 'AAPL')).toThrowError(/order-class-required/);
    expect(() => alpacaOrderBody(intent({
      limitPrice: 100, stopPrice: 95, orderClass: 'bracket',
      takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
    } as Partial<OrderIntent>), 'AAPL')).toThrowError(/order-class-stop-conflict/);
  });

  it('legs 响应折成附属挂单：各自 clientOrderId、止盈限价 / 止损触发价', () => {
    const raw = {
      legs: [
        {
          id: 'leg-tp', client_order_id: 'leg-tp-client', side: 'sell', order_type: 'limit',
          qty: '2', limit_price: '110', stop_price: null, filled_qty: '0', filled_avg_price: null,
          group_role: 'take_profit', created_at: '2026-12-22T10:00:00Z',
        },
        {
          id: 'leg-sl', client_order_id: 'leg-sl-client', side: 'sell', order_type: 'stop',
          qty: '2', limit_price: null, stop_price: '90', filled_qty: '0', filled_avg_price: null,
          group_role: 'stop_loss', created_at: '2026-12-22T10:00:00Z',
        },
      ],
    };
    const legs = alpacaLegRestingOrdersOf(raw, intent({ limitPrice: 100 }));
    expect(legs).toHaveLength(2);
    expect(legs[0]).toMatchObject({
      resting: true, clientOrderId: 'leg-tp-client', venueOrderId: 'leg-tp', side: 'sell',
      type: 'limit', entryType: 'take-profit-limit', qty: 2, price: 110, filledQty: 0,
    });
    expect(legs[1]).toMatchObject({
      resting: true, clientOrderId: 'leg-sl-client', venueOrderId: 'leg-sl', side: 'sell',
      type: 'market', entryType: 'stop-market', qty: 2, price: 90, triggerPrice: 90, filledQty: 0,
    });
    expect(legs[0]).not.toHaveProperty('triggerPrice');
  });
});

describe('Alpaca 执行器：下单', () => {
  it('限价单提交到 POST /v2/orders 并返回挂单，不把受理当成交', async () => {
    const fake = fakeFetch(() => ({ status: 200, body: alpacaOrder() }));
    const result = await executorFor(approved(fake.fetch)).place(intent(), account()) as RestingOrder;
    expect(fake.calls[0]!.url).toBe('https://paper-api.alpaca.markets/v2/orders');
    expect(fake.calls[0]!.init?.['method']).toBe('POST');
    expect(headerOf(fake.calls[0]!.init)['APCA-API-KEY-ID']).toBe('test-key');
    expect(headerOf(fake.calls[0]!.init)['APCA-API-SECRET-KEY']).toBe('test-secret');
    expect(bodyOf(fake.calls[0]!.init)).toMatchObject({
      symbol: 'AAPL', side: 'buy', type: 'limit', qty: '2', limit_price: '190.25', client_order_id: 'co-1',
    });
    expect(result.resting).toBe(true);
    expect(result.venueOrderId).toBe('order-1');
    expect(result.filledQty).toBe(0);
  });

  it('bracket 响应带出 legs 挂单（各自的 clientOrderId 与止盈/止损类型）', async () => {
    const bracketOrder = alpacaOrder({
      status: 'new', qty: '2', type: 'limit', limit_price: '100',
      order_class: 'bracket', group_id: 'g1', group_role: 'entry',
      legs: [{
        id: 'leg-tp', client_order_id: 'leg-tp-client', side: 'sell', order_type: 'limit',
        qty: '2', limit_price: '110', stop_price: null, filled_qty: '0', filled_avg_price: null,
        group_role: 'take_profit', created_at: '2026-12-22T10:00:00Z',
      }, {
        id: 'leg-sl', client_order_id: 'leg-sl-client', side: 'sell', order_type: 'stop',
        qty: '2', limit_price: null, stop_price: '90', filled_qty: '0', filled_avg_price: null,
        group_role: 'stop_loss', created_at: '2026-12-22T10:00:00Z',
      }],
    });
    const fake = fakeFetch(() => ({ status: 200, body: bracketOrder }));
    const result = await executorFor(approved(fake.fetch)).place(
      intent({ limitPrice: 100, orderClass: 'bracket', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 } } as Partial<OrderIntent>),
      account(),
    ) as RestingOrder;
    expect(bodyOf(fake.calls.at(-1)!.init)).toMatchObject({
      type: 'limit', limit_price: '100', order_class: 'bracket',
      take_profit: { limit_price: '110' }, stop_loss: { stop_price: '90' },
    });
    expect(result.legs?.map((leg) => [leg.clientOrderId, leg.entryType, leg.price, leg.triggerPrice])).toEqual([
      ['leg-tp-client', 'take-profit-limit', 110, undefined],
      ['leg-sl-client', 'stop-market', 90, 90],
    ]);
  });

  it('live 用 live origin，testnet 用 Paper origin', async () => {
    const fake = fakeFetch(() => ({ status: 200, body: alpacaOrder() }));
    const executor = executorFor(approved(fake.fetch));
    await executor.place(intent(), account('live'));
    await executor.place(intent(), account('testnet'));
    expect(fake.calls.map((call) => call.url)).toEqual([
      'https://api.alpaca.markets/v2/orders',
      'https://paper-api.alpaca.markets/v2/orders',
    ]);
  });

  it('成交响应换算成交价与成交额', async () => {
    const fake = fakeFetch(() => ({
      status: 200,
      body: alpacaOrder({ status: 'filled', filled_qty: '2', filled_avg_price: '190.1' }),
    }));
    const result = await executorFor(approved(fake.fetch)).place(intent(), account()) as Record<string, unknown>;
    expect(result['qty']).toBe(2);
    expect(result['price']).toBe(190.1);
    expect(result['notional']).toBeCloseTo(380.2, 10);
    expect(result['venueOrderId']).toBe('order-1');
  });

  it('部分成交作为挂单快照返回，带累计成交量与成交额', async () => {
    const fake = fakeFetch(() => ({
      status: 200,
      body: alpacaOrder({ status: 'partially_filled', filled_qty: '0.5', filled_avg_price: '190' }),
    }));
    const result = await executorFor(approved(fake.fetch)).place(intent(), account()) as RestingOrder;
    expect(result.resting).toBe(true);
    expect(result.filledQty).toBe(0.5);
    expect(result.filledNotional).toBe(95);
    expect(result.filledPrice).toBe(190);
  });

  it('明确拒单抛 rejected；401 抛 unauthorized；断线是未知不是拒单', async () => {
    const executor = (handler: () => Reply) => executorFor(approved(fakeFetch(handler).fetch));
    await expect(executor(() => ({ status: 422, body: { code: 40010001, message: 'insufficient buying power' } })).place(intent(), account()))
      .rejects.toMatchObject({ code: 'rejected' });
    await expect(executor(() => ({ status: 401, body: { message: 'unauthorized' } })).place(intent(), account()))
      .rejects.toMatchObject({ code: 'unauthorized' });
    const throwing = createAlpacaExecutor({
      credentials,
      fetch: async () => { throw new Error('network down'); },
    });
    await expect(throwing.place(intent(), account())).rejects.toMatchObject({ code: 'unknown' });
  });

  it('缺凭据时 unauthorized', async () => {
    const noCredentials = createAlpacaExecutor({ fetch: fakeFetch(() => ({ status: 200 })).fetch });
    await expect(noCredentials.place(intent(), account())).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('订单已取消且未成交时抛 rejected，不写成未知', async () => {
    const fake = fakeFetch(() => ({ status: 200, body: alpacaOrder({ status: 'canceled' }) }));
    await expect(executorFor(approved(fake.fetch)).place(intent(), account())).rejects.toMatchObject({ code: 'rejected' });
  });
});

describe('Alpaca 执行器：查询与撤单', () => {
  it('orderStatus 按 client_order_id 回查并映射累计成交', async () => {
    const fake = fakeFetch(() => ({
      status: 200,
      body: alpacaOrder({ status: 'partially_filled', filled_qty: '1', filled_avg_price: '190' }),
    }));
    const view = await executorFor(fake.fetch).orderStatus(account(), {
      resting: true, clientOrderId: 'co-1', accountId: 'acc-1',
      instrument: { venue: 'alpaca', ticker: 'AAPL', market: 'stock' },
      side: 'buy', type: 'limit', qty: 2, price: 190, filledQty: 0, createdAt: 1,
    });
    expect(fake.calls[0]!.url).toBe('https://paper-api.alpaca.markets/v2/orders:by_client_order_id?client_order_id=co-1');
    expect(view.status).toBe('partial');
    expect(view.filledQty).toBe(1);
    expect(view.filledNotional).toBe(190);
  });

  it('orderStatus 404 退回未知（交给对账），401 明确未授权', async () => {
    const notFound = executorFor(fakeFetch(() => ({ status: 404, body: { message: 'not found' } })).fetch);
    const view = await notFound.orderStatus(account(), {
      resting: true, clientOrderId: 'co-1', accountId: 'acc-1',
      instrument: { venue: 'alpaca', ticker: 'AAPL', market: 'stock' },
      side: 'buy', type: 'limit', qty: 2, price: 190, filledQty: 0, createdAt: 1,
    });
    expect(view.status).toBe('unknown');
    const unauthorized = executorFor(fakeFetch(() => ({ status: 401, body: { message: 'nope' } })).fetch);
    await expect(unauthorized.orderStatus(account(), {
      resting: true, clientOrderId: 'co-1', accountId: 'acc-1',
      instrument: { venue: 'alpaca', ticker: 'AAPL', market: 'stock' },
      side: 'buy', type: 'limit', qty: 2, price: 190, filledQty: 0, createdAt: 1,
    })).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('openOrders 过滤终态并映射触发价与订单类型', async () => {
    const fake = fakeFetch(() => ({
      status: 200,
      body: [
        alpacaOrder({ id: 'a', client_order_id: 'co-a', type: 'stop_limit', stop_price: '180', limit_price: '179' }),
        alpacaOrder({ id: 'b', client_order_id: 'co-b', status: 'filled', filled_qty: '2', filled_avg_price: '190' }),
        alpacaOrder({ id: 'c', client_order_id: 'co-c', status: 'partially_filled', filled_qty: '1', limit_price: '191' }),
      ],
    }));
    const rows = await executorFor(fake.fetch).openOrders(account()) as Array<Record<string, unknown>>;
    expect(rows.map((row) => row['clientOrderId'])).toEqual(['co-a', 'co-c']);
    expect(rows[0]).toMatchObject({
      type: 'limit', triggerPrice: 180, price: 179, qty: 2, filledQty: 0,
    });
    expect(rows[1]).toMatchObject({ status: 'partial', filledQty: 1 });
  });

  it('openOrders 按 until 翻页并在重复页中止', async () => {
    const page = Array.from({ length: 500 }, (_, index) => alpacaOrder({
      id: `o-${index}`, client_order_id: `co-${index}`, created_at: '2026-12-22T10:00:00Z',
    }));
    const fake = fakeFetch((url) => ({
      status: 200,
      body: url.includes('until=') ? [alpacaOrder({ id: 'tail', client_order_id: 'co-tail' })] : page,
    }));
    const rows = await executorFor(fake.fetch).openOrders(account());
    expect(rows).toHaveLength(501);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]!.url).toContain('until=2026-12-22T10%3A00%3A00Z');
  });

  it('撤单先按 client id 查 id 再 DELETE；已终结返回 false', async () => {
    const fake = fakeFetch((url, init) => {
      if (init?.['method'] === 'DELETE') return { status: 204 };
      return { status: 200, body: alpacaOrder() };
    });
    const ok = await executorFor(fake.fetch).cancel(account(), 'co-1');
    expect(ok).toBe(true);
    expect(fake.calls[1]!.url).toBe('https://paper-api.alpaca.markets/v2/orders/order-1');
    expect(fake.calls[1]!.init?.['method']).toBe('DELETE');

    const filled = fakeFetch(() => ({ status: 200, body: alpacaOrder({ status: 'filled', filled_qty: '2' }) }));
    expect(await executorFor(filled.fetch).cancel(account(), 'co-1')).toBe(false);

    const gone = fakeFetch(() => ({ status: 404, body: { message: 'not found' } }));
    expect(await executorFor(gone.fetch).cancel(account(), 'co-1')).toBe(false);
  });

  it('撤单收到 422 表示已无法撤，返回 false', async () => {
    const fake = fakeFetch((url, init) => {
      if (init?.['method'] === 'DELETE') return { status: 422, body: { message: 'order is not cancelable' } };
      return { status: 200, body: alpacaOrder() };
    });
    expect(await executorFor(fake.fetch).cancel(account(), 'co-1')).toBe(false);
  });
});

describe('Alpaca 执行器：账户与探针', () => {
  it('snapshot 映射现金、权益、购买力与多空持仓', async () => {
    const fake = fakeFetch((url) => {
      if (url.endsWith('/v2/account')) {
        return {
          status: 200,
          body: {
            ...active, cash: '1000', equity: '1500', effective_buying_power: '3000', buying_power: '4000',
            initial_margin: '250', maintenance_margin: '100', last_equity: '1400',
          },
        };
      }
      return {
        status: 200,
        body: [
          {
            symbol: 'AAPL', side: 'long', qty: '5', avg_entry_price: '100', current_price: '120',
            market_value: '600',
          },
          {
            symbol: 'TSLA', side: 'short', qty: '3', avg_entry_price: '210', current_price: '200',
            market_value: '-600',
          },
          { symbol: 'MSFT', side: 'long', qty: '0', avg_entry_price: '1', current_price: '1', market_value: '0' },
        ],
      };
    });
    const snapshot = await executorFor(fake.fetch).snapshot!(account());
    expect(snapshot.cash).toBe(1000);
    expect(snapshot.equity).toBe(1500);
    expect(snapshot.buyingPower).toBe(3000);
    expect(snapshot.availableCash).toBeUndefined();
    expect(snapshot.margin).toBe(250);
    expect(snapshot.maintenanceMargin).toBe(100);
    expect(snapshot.dayPnl).toBe(100);
    expect(snapshot.positions).toHaveLength(2);
    expect(snapshot.positions[0]).toEqual({
      instrument: { venue: 'alpaca', ticker: 'AAPL', market: 'stock' },
      qty: 5, avgPrice: 100, markPrice: 120, notional: 600,
    });
    expect(snapshot.positions[1]).toMatchObject({ qty: -3, avgPrice: 210, markPrice: 200, notional: 600 });
  });

  it('账户缺余额字段或持仓响应错误时抛错，不伪装空账户', async () => {
    const missing = executorFor(fakeFetch(() => ({ status: 200, body: { equity: '1' } })).fetch);
    await expect(missing.snapshot!(account())).rejects.toThrow();
    const badPositions = executorFor(fakeFetch((url) => ({
      status: 200,
      body: url.endsWith('/v2/account') ? { cash: '1', equity: '1' } : { not: 'array' },
    })).fetch);
    await expect(badPositions.snapshot!(account())).rejects.toThrow();
  });

  it('probe 区分 connected / read-only / unauthorized / unreachable', async () => {
    expect(await executorFor(fakeFetch(() => ({ status: 200, body: { status: 'ACTIVE', cash: '1' } })).fetch).probe!(account()))
      .toEqual({ state: 'connected' });
    expect(await executorFor(fakeFetch(() => ({ status: 200, body: { status: 'ACTIVE', trading_blocked: true } })).fetch).probe!(account()))
      .toMatchObject({ state: 'read-only' });
    expect(await executorFor(fakeFetch(() => ({ status: 401, body: { message: 'no' } })).fetch).probe!(account()))
      .toMatchObject({ state: 'unauthorized' });
    const down = createAlpacaExecutor({ credentials, fetch: async () => { throw new Error('down'); } });
    expect(await down.probe!(account())).toMatchObject({ state: 'unreachable' });
    expect(await createAlpacaExecutor({ fetch: fakeFetch(() => ({ status: 200 })).fetch }).probe!(account()))
      .toMatchObject({ state: 'unauthorized' });
  });

  it('reconcile 读账户成功返回 ok，失败返回具体原因', async () => {
    expect(await executorFor(fakeFetch(url => ({ status: 200, body: url.endsWith('/account')
      ? { ...active, equity: '1000', cash: '500' } : [] })).fetch).reconcile!(account())).toEqual({ ok: true });
    expect((await executorFor(fakeFetch(() => ({ status: 200, body: {} })).fetch).reconcile!(account())).ok).toBe(false);
    const failed = await executorFor(fakeFetch(() => ({ status: 500, body: {} })).fetch).reconcile!(account());
    expect(failed.ok).toBe(false);
    expect(failed.message).toContain('500');
  });

  it('orderForm 用资产规格给出步长与价位；不可交易标的拒绝', async () => {
    const fake = fakeFetch(() => ({
      status: 200,
      body: {
        ...stock,
        min_order_size: '0.001', min_trade_increment: '0.001', price_increment: '0.01',
      },
    }));
    const form = (await executorFor(fake.fetch).orderForm!({ account: account(), ticker: 'AAPL' }))!;
    expect(form.currency).toBe('USD');
    expect(form.quantity).toMatchObject({ unit: 'share', minQty: 0.001, step: 0.001, precision: 3 });
    expect(form.price).toEqual({ tick: 0.01 });
    expect(form.settlement).toEqual({ days: 1 });
    expect(form.entries.map((entry) => entry.type)).toContain('trailing-stop');
    const limitEntry = form.entries.find((entry) => entry.type === 'limit');
    expect(limitEntry?.fields).toContain('session');
    expect(limitEntry?.sessions?.map((option) => option.value)).toEqual(['regular', 'extended']);
    const notionalEntry = form.entries.find((entry) => entry.type === 'notional');
    expect(notionalEntry).toMatchObject({ quantityUnit: 'quote', reference: 'last', fields: [] });
    expect(form.entries.find((entry) => entry.type === 'bracket')?.fields).toEqual(['price', 'takeProfitPrice', 'stopLossPrice', 'stopLossLimitPrice']);
    expect(form.entries.find((entry) => entry.type === 'oco')?.fields).toEqual(['price', 'stopLossPrice', 'stopLossLimitPrice']);
    expect(form.entries.find((entry) => entry.type === 'oto')?.fields).toEqual(['price', 'takeProfitPrice', 'stopLossPrice', 'stopLossLimitPrice']);
    expect(executorFor(fake.fetch).orderEntryTypes).toEqual(expect.arrayContaining(['bracket', 'oco', 'oto']));
    const liveForm = (await executorFor(fake.fetch).orderForm!({ account: account('live'), ticker: 'AAPL' }))!;
    expect(liveForm.entries.some((entry) => entry.type === 'notional')).toBe(false);
    expect(liveForm.entries.map((entry) => entry.type)).toEqual(expect.arrayContaining(['bracket', 'oco', 'oto']));

    const untradable = executorFor(fakeFetch(() => ({ status: 200, body: { tradable: false } })).fetch);
    await expect(untradable.orderForm!({ account: account(), ticker: 'AAPL' })).rejects.toMatchObject({ code: 'not-covered' });
  });

  it('previewOrder 独立计算名义并报告不支持的能力', async () => {
    const executor = executorFor(fakeFetch(() => ({ status: 200 })).fetch);
    const preview = await executor.previewOrder!(intent({ qty: 1.25, limitPrice: 80.2 }), account());
    expect(preview!.qty).toBe(1.25);
    expect(preview!.price).toBe(80.2);
    expect(preview!.notional).toBeCloseTo(100.25, 10);
    const unsupported = await executor.previewOrder!(intent({ postOnly: true }), account());
    expect(unsupported!.issues?.some((issue) => /post-only/i.test(issue))).toBe(true);
    const extended = await executor.previewOrder!(intent({ session: 'extended' }), account());
    expect(extended!.issues).toBeUndefined();
    const extendedMarket = await executor.previewOrder!(intent({ type: 'market', referencePrice: 189, session: 'extended' }), account());
    expect(extendedMarket!.issues?.some((issue) => /extended hours/i.test(issue))).toBe(true);
    const byNotional = await executor.previewOrder!(
      intent({ type: 'market', referencePrice: 100, notional: 250, qty: 2.5 } as Partial<OrderIntent>),
      account(),
    );
    expect(byNotional).toMatchObject({ qty: 2.5, price: 100, notional: 250 });
    expect(byNotional!.issues).toBeUndefined();
    const badNotional = await executor.previewOrder!(
      intent({ type: 'market', referencePrice: 100, notional: 1.234 } as Partial<OrderIntent>),
      account(),
    );
    expect(badNotional!.issues?.some((issue) => /2 decimal/.test(issue))).toBe(true);
  });
});

describe('Alpaca 私有推送', () => {
  function fakeSocket(): AlpacaSocket & { sent: string[]; closed: boolean } {
    const socket = {
      sent: [] as string[],
      closed: false,
      onopen: null as ((event: unknown) => void) | null,
      onmessage: null as ((event: { readonly data: unknown }) => void) | null,
      onerror: null as ((event: unknown) => void) | null,
      onclose: null as ((event: unknown) => void) | null,
      send(data: string) { socket.sent.push(data); },
      close() { socket.closed = true; },
    };
    return socket;
  }

  it.each(['testnet', 'live'] as const)('本地 REST 回放不连远端私有流 %s', async mode => {
    const connectOf = vi.fn(fakeSocket);
    const variable = mode === 'testnet' ? 'DSH_INVEST_ALPACA_PAPER_BASE' : 'DSH_INVEST_ALPACA_LIVE_BASE';
    vi.stubEnv(variable, 'http://127.0.0.1:12345');
    try {
      const executor = createAlpacaExecutor({ credentials, mode, connectOf });
      const dispose = executor.watch!(account(mode), () => {});
      await new Promise(resolve => setTimeout(resolve, 0));
      dispose();
      expect(connectOf).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('连接后认证、订阅并转发订单事件；退订关闭连接', async () => {
    const socket = fakeSocket();
    const executor = executorFor(fakeFetch(() => ({ status: 200 })).fetch, {
      connectOf: async () => socket,
    });
    const events: Array<{ kind: string; at: number; clientOrderId?: string }> = [];
    const dispose = executor.watch!(account(), (event) => { events.push(event); });
    for (let index = 0; index < 10; index += 1) await Promise.resolve();
    socket.onopen?.({});
    expect(JSON.parse(socket.sent[0]!)).toEqual({
      action: 'auth', key: 'test-key', secret: 'test-secret',
    });
    socket.onmessage?.({ data: JSON.stringify({ stream: 'authorization', data: { status: 'authorized' } }) });
    expect(JSON.parse(socket.sent[1]!)).toEqual({ action: 'listen', data: { streams: ['trade_updates'] } });
    socket.onmessage?.({
      data: JSON.stringify({
        stream: 'trade_updates',
        data: {
          event: 'fill',
          timestamp: '2026-12-22T10:01:02Z',
          order: { client_order_id: 'co-9' },
        },
      }),
    });
    expect(events).toEqual([{ kind: 'order', at: Date.parse('2026-12-22T10:01:02Z'), clientOrderId: 'co-9' }]);
    dispose();
    expect(socket.closed).toBe(true);
  });

  it('无订阅确认时重连，断线恢复触发对账并忽略旧连接迟到推送', async () => {
    vi.useFakeTimers();
    const sockets: ReturnType<typeof fakeSocket>[] = [];
    const executor = createAlpacaExecutor({ credentials, timeoutMs: 100, connectOf: () => {
      const socket = fakeSocket();
      sockets.push(socket);
      return socket;
    } });
    const events = vi.fn();
    const dispose = executor.watch!(account(), events);
    const listening = { data: Buffer.from(JSON.stringify({ stream: 'listening', data: { streams: ['trade_updates'] } })) };
    try {
      await vi.advanceTimersByTimeAsync(1_100);
      expect(sockets[0]?.closed).toBe(true);
      sockets[1]!.onmessage?.(listening);
      sockets[1]!.onclose?.({});
      await vi.advanceTimersByTimeAsync(1_000);
      sockets[2]!.onmessage?.(listening);
      sockets[1]!.onmessage?.({ data: JSON.stringify({ stream: 'trade_updates', data: {} }) });
      expect(events.mock.calls).toEqual([[expect.objectContaining({ kind: 'order' })]]);
    } finally {
      dispose();
      vi.useRealTimers();
    }
  });

  it('断线后按退避重连，退订后不再重连', async () => {
    vi.useFakeTimers();
    try {
      const sockets: AlpacaSocket[] = [];
      const executor = executorFor(fakeFetch(() => ({ status: 200 })).fetch, {
        connectOf: async () => {
          const socket = { ...({} as AlpacaSocket) } as AlpacaSocket;
          socket.send = () => {};
          socket.close = () => {};
          socket.onopen = null;
          socket.onmessage = null;
          socket.onerror = null;
          socket.onclose = null;
          sockets.push(socket);
          return socket;
        },
      });
      const dispose = executor.watch!(account(), () => {});
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
      expect(sockets).toHaveLength(1);
      sockets[0]!.onclose?.({});
      await vi.advanceTimersByTimeAsync(1000);
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
      expect(sockets).toHaveLength(2);
      dispose();
      sockets[1]!.onclose?.({});
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sockets).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

it('环境和账户不匹配时不会出站', async () => {
  const fake = fakeFetch(() => ({ status: 200, body: alpacaOrder() }));
  const native = executorFor(fake.fetch, { mode: 'testnet' });
  await expect(native.place(intent(), account('live'))).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(native.place(intent({ accountId: 'other' }), account())).rejects.toMatchObject({ code: 'unauthorized' });
  expect(fake.calls).toHaveLength(0);
});

it('HTTP 错误、断线和读响应体失败均不回显私密内容', async () => {
  const marker = 'fixture-private';
  for (const fetch of [
    fakeFetch(() => ({ status: 422, body: { message: marker } })).fetch,
    async () => { throw Error(marker); },
    async () => ({ status: 200, text: async () => { throw Error(marker); } }),
  ]) {
    await expect(executorFor(fetch).place(intent(), account())).rejects.toThrow(/^alpaca-(?!.*fixture-private)/);
  }
});

describe('Alpaca 交易前校验', () => {
  it.each([
    { qty: 1.0000000001 }, { qty: 1e-10 }, { limitPrice: 1.001 }, { limitPrice: 0.00001 },
    { stopPrice: -1 }, { stopPrice: 1.234 }, { qty: 0.5, timeInForce: 'GTC' },
    { stopPrice: 100, timeInForce: 'FOK' }, { stopPrice: 100, timeInForce: 'IOC' },
  ] as Partial<OrderIntent>[])('预览和提交都拒绝非法精度或时效 %o', async input => {
    const fake = fakeFetch(() => ({ status: 200 }));
    const native = executorFor(fake.fetch);
    expect((await native.previewOrder(intent(input), account()))?.issues?.length).toBeGreaterThan(0);
    await expect(native.place(intent(input), account())).rejects.toThrow();
    expect(fake.calls).toHaveLength(0);
  });

  it.each([
    [{ trading_blocked: true }, {}, {}],
    [{ buying_power: '380.49' }, {}, {}],
    [{ currency: 'CAD' }, {}, {}],
    [{}, { fractionable: false }, { qty: 1.2 }],
    [{}, { min_trade_increment: '0.25' }, { qty: 1.2 }],
    [{}, { price_increment: '0.1' }, {}],
    [{}, { class: 'crypto' }, {}],
    [{}, {}, { side: 'sell', qty: 1.5 }],
    [{}, {}, { qty: 1, notional: 999 }],
  ] as [Record<string, unknown>, Record<string, unknown>, Partial<OrderIntent>][])('账户、标的或余额不符时只读，不下单 %o %o %o', async (a, asset, input) => {
    const fake = fakeFetch(url => ({
      status: 200, body: url.endsWith('/account') ? { ...active, ...a }
        : url.includes('/assets/') ? { ...stock, ...asset }
        : { symbol: 'AAPL', side: 'long', qty: '2', qty_available: '1' },
    }));
    await expect(executorFor(fake.fetch).place(intent(input), account())).rejects.toThrow();
    expect(fake.calls.every(c => c.init?.['method'] === 'GET')).toBe(true);
  });

  it('低于一美元时允许四位小数，股数乘报价不留浮点尾数', async () => {
    const native = executorFor(approved(fakeFetch(() => ({ status: 200, body: alpacaOrder() })).fetch));
    expect(alpacaOrderBody(intent({ limitPrice: 0.1234 }), 'AAPL')['limit_price']).toBe('0.1234');
    expect((await native.previewOrder(intent({ qty: 3, limitPrice: 0.1 }), account()))?.notional).toBe(0.3);
  });
});

it('持仓投影可卖、冻结、未实现盈亏，坏行或截断不能报告完整', async () => {
  const row = {
    symbol: 'AAPL', asset_class: 'us_equity', side: 'long', qty: '2.3', qty_available: '2.1',
    avg_entry_price: '50', current_price: '60', unrealized_pl: '23',
  };
  const snapshot = (rows: unknown[]) => executorFor(fakeFetch(url => ({
    status: 200, body: url.endsWith('/account') ? { ...active, equity: '1000', cash: '500' } : rows,
  })).fetch, { maxPositions: 2 }).snapshot(account());
  const data = await snapshot([row, { ...row, asset_class: 'crypto', unrealized_pl: '-5' }]);
  expect(data.positions).toHaveLength(1);
  expect(data.positions[0]).toMatchObject({ sellableQty: 2.1, frozenQty: 0.2, notional: 138 });
  expect(data.unrealizedPnl).toBe(18);
  await expect(snapshot([{}])).rejects.toThrow(/position-invalid/);
  await expect(snapshot([row, row, row])).rejects.toThrow(/truncated/);
});
