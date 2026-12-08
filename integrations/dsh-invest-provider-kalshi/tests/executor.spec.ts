// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type {
  OrderFill,
  OrderIntent,
  ProviderCredentials,
  RestingOrder,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import {
  accountEventOf,
  createKalshiExecutor,
  openOrderRowOf,
  orderStatusOf,
  orderStatusViewOf,
  orderTermsOf,
  type KalshiExecutor,
  type KalshiFetch,
  type KalshiExecutorOptions,
} from '../src/host/executor.ts';
import type { KalshiSocket, KalshiSocketFactory } from '../src/host/websocket.ts';

const ed = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const NOW = Date.UTC(2026, 11, 22, 3, 0, 0);
const KEY_ID = 'key-1';
const TICKER = 'KXBTCD-26NOV2817-T58999.99';
const TICKER_2 = 'KXNBATOTAL-26NOV27NOPLAC-198';
const LIVE_ORIGIN = 'https://api.elections.kalshi.com';
const DEMO_ORIGIN = 'https://demo-api.kalshi.co';
const ORDER_WRITE_PATH = '/trade-api/v2/portfolio/events/orders';
const ORDERS_PATH = '/trade-api/v2/portfolio/orders';
const FILLS_PATH = '/trade-api/v2/portfolio/fills';
const ARCHIVE_PATH = '/trade-api/v2/historical/fills';
const SETTLEMENTS_PATH = '/trade-api/v2/portfolio/settlements';
const CUTOFF_PATH = '/trade-api/v2/historical/cutoff';
const BALANCE_PATH = '/trade-api/v2/portfolio/balance';
const POSITIONS_PATH = '/trade-api/v2/portfolio/positions';

type FullExecutor = KalshiExecutor & {
  orderForm: NonNullable<TradingExecutor['orderForm']>;
  orderStatus: NonNullable<TradingExecutor['orderStatus']>;
  openOrders: NonNullable<TradingExecutor['openOrders']>;
  snapshot: NonNullable<TradingExecutor['snapshot']>;
  cancel: NonNullable<TradingExecutor['cancel']>;
  probe: NonNullable<TradingExecutor['probe']>;
  watch: NonNullable<TradingExecutor['watch']>;
};

const LIVE_ACCOUNT: TradingAccount = {
  id: 'acct-live',
  label: 'Kalshi live',
  executorId: 'live:kalshi:prediction',
  mode: 'live',
  defaultRiskRuleId: 'full-access',
  createdAt: 0,
  updatedAt: 0,
};
const TESTNET_ACCOUNT: TradingAccount = {
  ...LIVE_ACCOUNT,
  id: 'acct-demo',
  label: 'Kalshi demo',
  executorId: 'testnet:kalshi:prediction',
  mode: 'testnet',
};

interface Reply {
  readonly status: number;
  readonly body: unknown;
}

interface Call {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

type Handler = (call: Call) => Reply | Promise<Reply>;

interface Route {
  readonly method: string;
  readonly path: string;
  readonly reply: Reply | ((call: Call) => Reply);
}

function router(routes: readonly Route[]): Handler {
  return (call) => {
    const path = new URL(call.url).pathname;
    const route = routes.find((one) => one.method === call.method && one.path === path);
    if (route === undefined) throw new Error(`unexpected request ${call.method} ${path}`);
    return typeof route.reply === 'function' ? route.reply(call) : route.reply;
  };
}

const market = {
  status: 'active', ticker: TICKER, fractional_trading_enabled: true, notional_value_dollars: '1.0000',
  price_ranges: [{ start: '0.0000', end: '1.0000', step: '0.0100' }],
};

function fakeTransport(handler: Handler, checks?: Handler) {
  const preflightCalls: Call[] = [];
  let placing = false;
  const allowed: Handler = (call) => {
    const path = new URL(call.url).pathname;
    if (path.endsWith('/api_keys')) return {
      status: 200, body: { api_keys: [{ api_key_id: call.headers['KALSHI-ACCESS-KEY'], scopes: ['read', 'write::trade'] }] },
    };
    if (path.endsWith('/markets/' + TICKER)) return { status: 200, body: { market } };
    if (path === BALANCE_PATH) return { status: 200, body: { balance: 10000, portfolio_value: 10000 } };
    if (path === POSITIONS_PATH) return { status: 200, body: { market_positions: [{ ticker: TICKER, position_fp: '-10.00' }] } };
    throw new Error('unexpected preflight');
  };
  const calls: Call[] = [];
  const fetch: KalshiFetch = async (url, init) => {
    const call: Call = {
      method: init.method,
      url,
      headers: init.headers,
      body: init.body === undefined ? undefined : JSON.parse(init.body) as unknown,
    };
    const pathname = new URL(call.url).pathname;
    if (pathname.endsWith('/api_keys')) placing = true;
    if (call.method !== 'GET') placing = false;
    if (placing && (pathname.endsWith('/api_keys') || pathname.includes('/markets/') || pathname === BALANCE_PATH || pathname === POSITIONS_PATH)) {
      preflightCalls.push(call);
      const result = await (checks ?? allowed)(call);
      return { status: result.status, text: async () => JSON.stringify(result.body) };
    }
    calls.push(call);
    let reply: Reply;
    try {
      reply = await handler(call);
    } catch (error) {
      throw error;
    }
    return {
      status: reply.status,
      text: async () => (typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body)),
    };
  };
  return { fetch, calls, preflightCalls };
}

function storeOf(values: Record<string, string>): ProviderCredentials {
  return {
    async read() { return values; },
    async write() { /* 测试不写 */ },
    async remove() { /* 测试不删 */ },
  };
}

function makeExecutor(
  handler: Handler,
  options: {
    readonly account?: TradingAccount;
    readonly checks?: Handler;
    readonly credentials?: Record<string, string> | null;
    readonly env?: Record<string, string | undefined>;
    readonly extra?: Partial<KalshiExecutorOptions>;
  } = {},
) {
  const transport = fakeTransport(handler, options.checks);
  const account = options.account ?? LIVE_ACCOUNT;
  const credentials = options.credentials === null
    ? undefined
    : storeOf(options.credentials ?? { keyId: KEY_ID, privateKey: ed.privateKey });
  const executor = createKalshiExecutor({
    fetch: transport.fetch,
    env: options.env ?? {},
    now: () => NOW,
    ...(credentials === undefined ? {} : { credentials }),
    ...options.extra,
  }) as FullExecutor;
  return { executor, calls: transport.calls, checks: transport.preflightCalls, account };
}

function limitIntent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'co-1',
    executorSessionId: 'session-1',
    accountId: LIVE_ACCOUNT.id,
    instrument: { venue: 'kalshi', ticker: TICKER, market: 'prediction' },
    side: 'buy',
    qty: 10,
    limitPrice: 0.42,
    type: 'limit',
    basis: 'test',
    ...overrides,
  } as OrderIntent;
}

async function errorOf(promise: Promise<unknown>): Promise<Error & { code?: string }> {
  try {
    await promise;
  } catch (error) {
    return error as Error & { code?: string };
  }
  throw new Error('expected promise to reject');
}

function verifyCall(call: Call, method: string, path: string): void {
  const text = `${String(NOW)}${method}${path}`;
  expect(call.headers['KALSHI-ACCESS-KEY']).toBe(KEY_ID);
  expect(call.headers['KALSHI-ACCESS-TIMESTAMP']).toBe(String(NOW));
  expect(verify(
    null,
    Buffer.from(text),
    ed.publicKey,
    Buffer.from(call.headers['KALSHI-ACCESS-SIGNATURE'] ?? '', 'base64'),
  )).toBe(true);
}

function orderRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    order_id: 'ord-1',
    user_id: 'user-1',
    client_order_id: 'co-1',
    ticker: TICKER,
    outcome_side: 'yes',
    book_side: 'bid',
    type: 'limit',
    status: 'resting',
    yes_price_dollars: '0.4200',
    no_price_dollars: '0.5800',
    fill_count_fp: '0.00',
    remaining_count_fp: '10.00',
    initial_count_fp: '10.00',
    taker_fees_dollars: '0.0000',
    maker_fees_dollars: '0.0000',
    taker_fill_cost_dollars: '0.0000',
    maker_fill_cost_dollars: '0.0000',
    ...overrides,
  };
}

function fillRow(overrides: Record<string, unknown> = {}) {
  return {
    fill_id: 'fill-1', order_id: 'ord-1', ticker: TICKER, book_side: 'bid',
    count_fp: '2.00', yes_price_dollars: '0.4100', fee_cost: '0.0300',
    created_time: new Date(NOW).toISOString(), is_taker: true, ...overrides,
  };
}

function restingOrder(overrides: Partial<RestingOrder> = {}): RestingOrder {
  return {
    resting: true,
    clientOrderId: 'co-1',
    accountId: LIVE_ACCOUNT.id,
    instrument: { venue: 'kalshi', ticker: TICKER, market: 'prediction' },
    side: 'buy',
    type: 'limit',
    entryType: 'limit',
    qty: 10,
    price: 0.42,
    timeInForce: 'GTC',
    filledQty: 0,
    filledNotional: 0,
    venueOrderId: 'ord-1',
    createdAt: NOW - 1_000,
    ...overrides,
  };
}

const createdBody = (overrides: Record<string, unknown> = {}) => ({
  order_id: 'ord-1',
  client_order_id: 'co-1',
  fill_count: '0.00',
  remaining_count: '10.00',
  ts_ms: NOW,
  ...overrides,
});

describe('Kalshi 下单映射', () => {
  it('买 YES 限价 → bid + YES 价 + good_till_canceled；部分成交返回 RestingOrder', async () => {
    const { executor, calls } = makeExecutor(router([{
      method: 'POST',
      path: ORDER_WRITE_PATH,
      reply: {
        status: 201,
        body: createdBody({
          fill_count: '2.00',
          remaining_count: '8.00',
          average_fill_price: '0.4100',
          average_fee_paid: '0.0100',
          ts_ms: NOW - 1_000,
        }),
      },
    }]));
    const result = await executor.place(limitIntent(), LIVE_ACCOUNT) as RestingOrder;
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.method).toBe('POST');
    expect(new URL(call.url).origin).toBe(LIVE_ORIGIN);
    expect(new URL(call.url).pathname).toBe(ORDER_WRITE_PATH);
    expect(call.body).toEqual({
      ticker: TICKER,
      client_order_id: 'co-1',
      side: 'bid',
      count: '10.00',
      price: '0.4200',
      time_in_force: 'good_till_canceled',
      self_trade_prevention_type: 'taker_at_cross',
    });
    verifyCall(call, 'POST', ORDER_WRITE_PATH);
    expect(result).toMatchObject({
      resting: true,
      clientOrderId: 'co-1',
      accountId: LIVE_ACCOUNT.id,
      instrument: { venue: 'kalshi', ticker: TICKER, market: 'prediction' },
      side: 'buy',
      type: 'limit',
      entryType: 'limit',
      qty: 10,
      price: 0.42,
      timeInForce: 'GTC',
      filledQty: 2,
      filledNotional: 0.82,
      filledPrice: 0.41,
      feeNotional: 0.02,
      venueOrderId: 'ord-1',
      createdAt: NOW - 1_000,
    });
  });

  it('卖 YES → ask；全成交返回 fill，费用 = fill_count × average_fee_paid', async () => {
    const { executor, calls } = makeExecutor(router([{
      method: 'POST',
      path: ORDER_WRITE_PATH,
      reply: {
        status: 201,
        body: createdBody({
          order_id: 'ord-2',
          fill_count: '3.00',
          remaining_count: '0.00',
          average_fill_price: '0.6100',
          average_fee_paid: '0.0200',
          ts_ms: NOW + 5,
        }),
      },
    }]));
    const intent = limitIntent({ side: 'sell', qty: 3, limitPrice: 0.6, timeInForce: 'FOK' });
    const fill = await executor.place(intent, LIVE_ACCOUNT) as OrderFill;
    const call = calls[0]!;
    expect(call.body).toMatchObject({ side: 'ask', count: '3.00', price: '0.6000', time_in_force: 'fill_or_kill' });
    expect(fill).toMatchObject({
      clientOrderId: 'co-1',
      venueOrderId: 'ord-2',
      accountId: LIVE_ACCOUNT.id,
      side: 'sell',
      qty: 3,
      price: 0.61,
      notional: 1.83,
      feeNotional: 0.06,
      at: NOW + 5,
    });
    expect((fill as unknown as { resting?: unknown }).resting).toBeUndefined();
  });

  it('市价单强制 immediate_or_cancel；fill 0 / remaining 0 是 rejected，不是成交', async () => {
    const { executor, calls } = makeExecutor(router([{
      method: 'POST',
      path: ORDER_WRITE_PATH,
      reply: { status: 201, body: createdBody({ fill_count: '0.00', remaining_count: '0.00' }) },
    }]));
    const intent = limitIntent({ type: 'market', referencePrice: 0.5, timeInForce: 'GTC' }) as OrderIntent;
    const error = await errorOf(executor.place(intent, LIVE_ACCOUNT));
    expect(error.code).toBe('rejected');
    expect(error.message).toContain('unfilled');
    expect(calls[0]!.body).toMatchObject({
      time_in_force: 'immediate_or_cancel',
      price: '0.5000',
      count: '10.00',
      side: 'bid',
    });
  });

  it('GTC/IOC/FOK 与 post_only / reduce_only 的约束', async () => {
    const restingReply: Reply = { status: 201, body: createdBody() };
    const handler = router([{ method: 'POST', path: ORDER_WRITE_PATH, reply: restingReply }]);
    const { executor, calls } = makeExecutor(handler);
    await executor.place(limitIntent({ postOnly: true }), LIVE_ACCOUNT);
    expect(calls[0]!.body).toMatchObject({ post_only: true });
    await expect(executor.place(limitIntent({ timeInForce: 'IOC', reduceOnly: true }), LIVE_ACCOUNT))
      .rejects.toMatchObject({ code: 'unknown' });
    expect(calls[1]!.body).toMatchObject({ reduce_only: true, time_in_force: 'immediate_or_cancel' });

    const postOnlyIoc = await errorOf(executor.place(limitIntent({ timeInForce: 'IOC', postOnly: true }), LIVE_ACCOUNT));
    expect(postOnlyIoc.code).toBe('rejected');
    const reduceOnlyGtc = await errorOf(executor.place(limitIntent({ reduceOnly: true }), LIVE_ACCOUNT));
    expect(reduceOnlyGtc.code).toBe('rejected');
    const marketPostOnly = await errorOf(executor.place(
      limitIntent({ type: 'market', referencePrice: 0.5, postOnly: true }) as OrderIntent,
      LIVE_ACCOUNT,
    ));
    expect(marketPostOnly.code).toBe('rejected');
    const conditional = await errorOf(executor.place(limitIntent({ stopPrice: 0.2 }), LIVE_ACCOUNT));
    expect(conditional.code).toBe('rejected');
    // 以上四个都应在发网络前被拒。
    expect(calls).toHaveLength(2);
  });

  it('数量/价格精度与范围在发单前校验', async () => {
    const { executor, calls } = makeExecutor(router([{ method: 'POST', path: ORDER_WRITE_PATH, reply: { status: 201, body: createdBody() } }]));
    expect((await errorOf(executor.place(limitIntent({ limitPrice: 1 }), LIVE_ACCOUNT))).code).toBe('rejected');
    expect((await errorOf(executor.place(limitIntent({ qty: 1.234 }), LIVE_ACCOUNT))).code).toBe('rejected');
    expect((await errorOf(executor.place(limitIntent({ instrument: { venue: 'kalshi', ticker: 'bad ticker', market: 'prediction' } }), LIVE_ACCOUNT))).code).toBe('not-covered');
    expect(calls).toHaveLength(0);
    // 合法的两位小数数量 / 四位小数价格原样成字符串。
    const terms = orderTermsOf(limitIntent({ qty: 2.5, limitPrice: 0.1234 }));
    expect(terms.count).toBe('2.50');
    expect(terms.price).toBe('0.1234');
  });
});

describe('Kalshi 错误映射 / 未知结果', () => {
  it('HTTP 状态映射到封闭执行码；写单 5xx/网络失败是 unknown', async () => {
    const make = (status: number, body: unknown = {}) => makeExecutor(router([{ method: 'POST', path: ORDER_WRITE_PATH, reply: { status, body } }]));
    expect((await errorOf(make(401).executor.place(limitIntent(), LIVE_ACCOUNT))).code).toBe('unauthorized');
    expect((await errorOf(make(403).executor.place(limitIntent(), LIVE_ACCOUNT))).code).toBe('unauthorized');
    expect((await errorOf(make(404).executor.place(limitIntent(), LIVE_ACCOUNT))).code).toBe('not-covered');
    expect((await errorOf(make(409, { error: { code: 'fill_or_kill_insufficient_resting_volume' } }).executor.place(limitIntent(), LIVE_ACCOUNT))).code).toBe('rejected');
    expect((await errorOf(make(400, { error: { code: 'invalid_order' } }).executor.place(limitIntent(), LIVE_ACCOUNT))).code).toBe('rejected');
    const unknown = await errorOf(make(503).executor.place(limitIntent(), LIVE_ACCOUNT));
    expect(unknown.code).toBe('unknown');
    expect(unknown.message).toContain('outcome-unknown');
  });

  it('201 但缺少 fill_count / average_fill_price 时是 unknown，绝不伪造成交', async () => {
    const missing = makeExecutor(router([{
      method: 'POST',
      path: ORDER_WRITE_PATH,
      reply: { status: 201, body: { order_id: 'ord-1' } },
    }]));
    expect((await errorOf(missing.executor.place(limitIntent(), LIVE_ACCOUNT))).code).toBe('unknown');
    const noPrice = makeExecutor(router([{
      method: 'POST',
      path: ORDER_WRITE_PATH,
      reply: { status: 201, body: createdBody({ fill_count: '10.00', remaining_count: '0.00' }) },
    }]));
    expect((await errorOf(noPrice.executor.place(limitIntent(), LIVE_ACCOUNT))).code).toBe('unknown');
  });

  it('网络失败：写单折成 unknown；错误消息不含私钥', async () => {
    const { fetch } = fakeTransport(() => { throw new Error('fetch failed'); });
    const executor = createKalshiExecutor({
      fetch,
      credentials: storeOf({ keyId: KEY_ID, privateKey: ed.privateKey }),
      env: {},
      now: () => NOW,
    });
    const error = await errorOf(executor.place(limitIntent(), LIVE_ACCOUNT));
    expect(error.code).toBe('unknown');
    expect(error.message).toContain('fetch failed');
    expect(error.message).not.toContain('PRIVATE KEY');
    expect(error.message).not.toContain(ed.privateKey.split('\n')[1] ?? '___');
  });

  it('缺凭据 → unauthorized，不发请求；probe 也是 unauthorized', async () => {
    const { executor, calls } = makeExecutor(router([]), { credentials: null, env: {} });
    const error = await errorOf(executor.place(limitIntent(), LIVE_ACCOUNT));
    expect(error.code).toBe('unauthorized');
    expect(calls).toHaveLength(0);
    await expect(executor.probe(LIVE_ACCOUNT)).resolves.toMatchObject({ state: 'unauthorized' });
    expect(calls).toHaveLength(0);
  });

  it('环境变量兜底：live 用 KALSHI_*，testnet 用 KALSHI_DEMO_* 并走 demo origin', async () => {
    const live = makeExecutor(router([{
      method: 'POST',
      path: ORDER_WRITE_PATH,
      reply: { status: 201, body: createdBody() },
    }]), {
      credentials: null,
      env: { KALSHI_API_KEY_ID: 'env-key', KALSHI_PRIVATE_KEY: ed.privateKey },
    });
    await live.executor.place(limitIntent(), LIVE_ACCOUNT);
    expect(live.calls[0]!.headers['KALSHI-ACCESS-KEY']).toBe('env-key');
    expect(new URL(live.calls[0]!.url).origin).toBe(LIVE_ORIGIN);

    const demo = makeExecutor(router([{
      method: 'POST',
      path: ORDER_WRITE_PATH,
      reply: { status: 201, body: createdBody() },
    }]), {
      account: TESTNET_ACCOUNT,
      credentials: null,
      env: { KALSHI_DEMO_API_KEY_ID: 'demo-key', KALSHI_DEMO_PRIVATE_KEY: ed.privateKey },
    });
    await demo.executor.place(limitIntent({ accountId: TESTNET_ACCOUNT.id }), TESTNET_ACCOUNT);
    expect(demo.calls[0]!.headers['KALSHI-ACCESS-KEY']).toBe('demo-key');
    expect(new URL(demo.calls[0]!.url).origin).toBe(DEMO_ORIGIN);
  });

  it('凭据存储的记录优先于环境变量，并收到账户目标', async () => {
    const target: unknown[] = [];
    const credentials: ProviderCredentials = {
      async read(value) { target.push(value); return { keyId: 'store-key', privateKey: ed.privateKey }; },
      async write() { /* noop */ },
      async remove() { /* noop */ },
    };
    const transport = fakeTransport(router([{
      method: 'POST',
      path: ORDER_WRITE_PATH,
      reply: { status: 201, body: createdBody() },
    }]));
    const executor = createKalshiExecutor({
      fetch: transport.fetch,
      credentials,
      env: { KALSHI_API_KEY_ID: 'env-key', KALSHI_PRIVATE_KEY: ed.privateKey },
      now: () => NOW,
    });
    await executor.place(limitIntent(), LIVE_ACCOUNT);
    expect(target).toEqual([{ id: LIVE_ACCOUNT.id, mode: 'live' }]);
    expect(transport.calls[0]!.headers['KALSHI-ACCESS-KEY']).toBe('store-key');
  });
});

describe('Kalshi 查单 / 挂单 / 撤单', () => {
  it('orderStatus 按 client_order_id 翻页查找，映射 resting 部分成交与费用', async () => {
    const { executor, calls } = makeExecutor(router([{
      method: 'GET',
      path: ORDERS_PATH,
      reply: (call) => {
        const url = new URL(call.url);
        if (url.searchParams.get('cursor') === 'page-2') {
          return {
            status: 200,
            body: {
              orders: [orderRow({
                status: 'resting',
                fill_count_fp: '2.00',
                remaining_count_fp: '8.00',
                taker_fees_dollars: '0.0100',
                maker_fees_dollars: '0.0200',
              })],
              cursor: '',
            },
          };
        }
        return { status: 200, body: { orders: [], cursor: 'page-2' } };
      },
    }, {
      method: 'GET', path: FILLS_PATH, reply: { status: 200, body: { fills: [fillRow()], cursor: '' } },
    }]));
    const view = await executor.orderStatus(LIVE_ACCOUNT, restingOrder());
    expect(view).toMatchObject({
      status: 'partial',
      filledQty: 2,
      filledNotional: 0.82,
      feeNotional: 0.03,
      venueOrderId: 'ord-1',
    });
    expect(calls).toHaveLength(3);
    expect(new URL(calls[2]!.url).searchParams.get('order_id')).toBe('ord-1');
    verifyCall(calls[2]!, 'GET', FILLS_PATH);
    const first = new URL(calls[0]!.url);
    const second = new URL(calls[1]!.url);
    expect(first.pathname).toBe(ORDERS_PATH);
    expect(first.searchParams.get('ticker')).toBe(TICKER);
    expect(first.searchParams.get('limit')).toBe('200');
    expect(first.searchParams.get('cursor')).toBeNull();
    expect(second.searchParams.get('cursor')).toBe('page-2');
    // 签名原文不含 query string。
    verifyCall(calls[0]!, 'GET', ORDERS_PATH);
  });

  it('orderStatus 状态映射：executed → filled、canceled → canceled、未知 → unknown 并保留上次累计值', async () => {
    expect(orderStatusOf(orderRow({ status: 'executed', fill_count_fp: '10.00' }))).toBe('filled');
    expect(orderStatusOf(orderRow({ status: 'canceled', fill_count_fp: '3.00' }))).toBe('canceled');
    expect(orderStatusOf(orderRow({ status: 'resting', fill_count_fp: '0.00' }))).toBe('open');
    expect(orderStatusOf(orderRow({ status: 'resting', fill_count_fp: '1.00' }))).toBe('partial');
    expect(orderStatusOf(orderRow({ status: 'weird' }))).toBe('unknown');
    expect(orderStatusOf({})).toBe('unknown');

    const filled = orderStatusViewOf(orderRow({ status: 'executed', fill_count_fp: '10.00' }), { price: 0.42 });
    expect(filled).toMatchObject({ status: 'filled', filledQty: 10, filledNotional: 4.2, venueOrderId: 'ord-1' });
    const unknown = orderStatusViewOf(orderRow({ status: 'weird' }), {
      price: 0.42,
      filledQty: 2,
      filledNotional: 0.84,
      venueOrderId: 'ord-1',
    });
    expect(unknown).toMatchObject({ status: 'unknown', filledQty: 2, filledNotional: 0.84, venueOrderId: 'ord-1' });
    // 字段缺失不会把 executed 写成成交。
    expect(orderStatusViewOf({ status: 'executed' }, { price: 0.42, filledQty: 1 }).status).toBe('unknown');
  });

  it('orderStatus 查不到单 / 页数有界时返回 unknown，不写成 filled', async () => {
    const missing = makeExecutor(router([{
      method: 'GET',
      path: ORDERS_PATH,
      reply: { status: 200, body: { orders: [], cursor: '' } },
    }]));
    const view = await missing.executor.orderStatus(LIVE_ACCOUNT, restingOrder({ filledQty: 1, filledNotional: 0.4 }));
    expect(view).toMatchObject({ status: 'unknown', filledQty: 1, filledNotional: 0.4 });

    const paged = makeExecutor(router([{
      method: 'GET',
      path: ORDERS_PATH,
      reply: (call) => ({
        status: 200,
        body: {
          orders: [],
          cursor: new URL(call.url).searchParams.get('cursor') === 'again' ? 'again' : 'again',
        },
      }),
    }]), { extra: { maxOrderPages: 2 } });
    const bounded = await paged.executor.orderStatus(LIVE_ACCOUNT, restingOrder());
    expect(bounded.status).toBe('unknown');
    expect(paged.calls).toHaveLength(2);
  });

  it('openOrders 只返回 resting，含外部单（clientOrderId 退回 venue id）与方向映射', async () => {
    const { executor, calls } = makeExecutor(router([{
      method: 'GET',
      path: ORDERS_PATH,
      reply: {
        status: 200,
        body: {
          orders: [
            orderRow({
              order_id: 'ord-2',
              client_order_id: 'co-2',
              book_side: 'bid',
              outcome_side: 'yes',
              initial_count_fp: '10.00',
              fill_count_fp: '2.00',
              yes_price_dollars: '0.4200',
              type: 'limit',
              status: 'resting',
            }),
            orderRow({
              order_id: 'ord-3',
              client_order_id: '',
              ticker: TICKER_2,
              book_side: 'ask',
              outcome_side: 'no',
              initial_count_fp: '5.00',
              fill_count_fp: '0.00',
              yes_price_dollars: '0.7000',
              type: 'market',
              status: 'resting',
            }),
            orderRow({ order_id: 'ord-4', client_order_id: 'co-4', status: 'executed', fill_count_fp: '10.00' }),
          ],
          cursor: '',
        },
      },
    }]));
    const rows = await executor.openOrders(LIVE_ACCOUNT) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      clientOrderId: 'co-2',
      id: 'ord-2',
      orderId: 'ord-2',
      venueOrderId: 'ord-2',
      instrument: { venue: 'kalshi', ticker: TICKER, market: 'prediction' },
      side: 'buy',
      qty: 10,
      price: 0.42,
      filledQty: 2,
      status: 'partial',
      type: 'limit',
    });
    expect(rows[1]).toMatchObject({
      clientOrderId: 'ord-3',
      venueOrderId: 'ord-3',
      instrument: { venue: 'kalshi', ticker: TICKER_2, market: 'prediction' },
      side: 'sell',
      qty: 5,
      price: 0.7,
      filledQty: 0,
      status: 'open',
      type: 'market',
    });
    expect(new URL(calls[0]!.url).searchParams.get('status')).toBe('resting');
    // 非 resting 的行不进入挂单输出，即使上游没按 status 过滤。
    expect(openOrderRowOf(orderRow({ status: 'canceled' }))).toBeUndefined();
  });

  it('cancel 先按 client_order_id 找单，再 DELETE 带 market_ticker（自动路由分片）', async () => {
    const { executor, calls } = makeExecutor(router([
      {
        method: 'GET',
        path: ORDERS_PATH,
        reply: { status: 200, body: { orders: [orderRow()], cursor: '' } },
      },
      {
        method: 'DELETE',
        path: `${ORDER_WRITE_PATH}/ord-1`,
        reply: { status: 200, body: { order_id: 'ord-1', reduced_by: '10.00', ts_ms: NOW } },
      },
    ]));
    await expect(executor.cancel(LIVE_ACCOUNT, 'co-1')).resolves.toBe(true);
    expect(calls).toHaveLength(2);
    const del = calls[1]!;
    const url = new URL(del.url);
    expect(del.method).toBe('DELETE');
    expect(url.pathname).toBe(`${ORDER_WRITE_PATH}/ord-1`);
    expect(url.searchParams.get('market_ticker')).toBe(TICKER);
    // 签名覆盖带 /trade-api/v2 的 path，但不含 ?market_ticker。
    verifyCall(del, 'DELETE', `${ORDER_WRITE_PATH}/ord-1`);
  });

  it('cancel 找不到 / 已终结 / 404 都返回 false；不把撤单请求受理当成已撤', async () => {
    const missing = makeExecutor(router([{
      method: 'GET',
      path: ORDERS_PATH,
      reply: { status: 200, body: { orders: [], cursor: '' } },
    }]));
    await expect(missing.executor.cancel(LIVE_ACCOUNT, 'co-x')).resolves.toBe(false);
    expect(missing.calls).toHaveLength(1);

    const terminal = makeExecutor(router([{
      method: 'GET',
      path: ORDERS_PATH,
      reply: { status: 200, body: { orders: [orderRow({ status: 'canceled' })], cursor: '' } },
    }]));
    await expect(terminal.executor.cancel(LIVE_ACCOUNT, 'co-1')).resolves.toBe(false);
    expect(terminal.calls).toHaveLength(1);

    const gone = makeExecutor(router([
      { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow()], cursor: '' } } },
      { method: 'DELETE', path: `${ORDER_WRITE_PATH}/ord-1`, reply: { status: 404, body: { error: { code: 'not_found' } } } },
    ]));
    await expect(gone.executor.cancel(LIVE_ACCOUNT, 'co-1')).resolves.toBe(false);

    const rejected = makeExecutor(router([
      { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow()], cursor: '' } } },
      { method: 'DELETE', path: `${ORDER_WRITE_PATH}/ord-1`, reply: { status: 400, body: { error: { code: 'invalid_order' } } } },
    ]));
    expect((await errorOf(rejected.executor.cancel(LIVE_ACCOUNT, 'co-1'))).code).toBe('rejected');
  });

  it('外部单没有 client_order_id 时可用 venue id 撤单', async () => {
    const { executor, calls } = makeExecutor(router([
      {
        method: 'GET',
        path: ORDERS_PATH,
        reply: { status: 200, body: { orders: [orderRow({ order_id: 'ord-ext', client_order_id: '' })], cursor: '' } },
      },
      {
        method: 'DELETE',
        path: `${ORDER_WRITE_PATH}/ord-ext`,
        reply: { status: 200, body: { order_id: 'ord-ext', reduced_by: '10.00', ts_ms: NOW } },
      },
    ]));
    await expect(executor.cancel(LIVE_ACCOUNT, 'ord-ext')).resolves.toBe(true);
    expect(calls).toHaveLength(2);
  });
});

describe('Kalshi 账户快照 / 探针', () => {
  const balanceReply: Reply = {
    status: 200,
    body: {
      balance: 12345,
      balance_dollars: '123.4500',
      portfolio_value: 20050,
      portfolio_value_dollars: '200.5000',
      updated_ts: NOW,
    },
  };

  function snapshotRouter(extra: readonly Route[] = []): Handler {
    return router([
      { method: 'GET', path: BALANCE_PATH, reply: balanceReply },
      {
        method: 'GET',
        path: POSITIONS_PATH,
        reply: {
          status: 200,
          body: {
            market_positions: [
              { ticker: TICKER, position_fp: '10.00', market_exposure_dollars: '4.2000' },
              { ticker: TICKER_2, position_fp: '-5.00', market_exposure_dollars: '2.0000' },
              { ticker: 'KXZERO-1', position_fp: '0.00', market_exposure_dollars: '0.0000' },
            ],
            event_positions: [],
            cursor: '',
          },
        },
      },
      { method: 'GET', path: `/trade-api/v2/markets/${TICKER}`, reply: { status: 200, body: { market: { last_price_dollars: '0.5000' } } } },
      {
        method: 'GET',
        path: `/trade-api/v2/markets/${TICKER_2}`,
        reply: { status: 200, body: { market: { last_price_dollars: '0.0000', yes_bid_dollars: '0.3000', yes_ask_dollars: '0.4000' } } },
      },
      ...extra,
    ]);
  }

  it('余额取 balance_dollars，权益取 portfolio_value_dollars；正负持仓保留带符号 YES 数量', async () => {
    const { executor, calls } = makeExecutor(snapshotRouter());
    const snapshot = await executor.snapshot(LIVE_ACCOUNT);
    expect(snapshot.cash).toBe(123.45);
    expect(snapshot.equity).toBe(200.5);
    expect(snapshot.positions).toEqual([
      {
        instrument: { venue: 'kalshi', ticker: TICKER, market: 'prediction' },
        qty: 10,
        avgPrice: 0.42,
        markPrice: 0.5,
        notional: 5,
      },
      {
        instrument: { venue: 'kalshi', ticker: TICKER_2, market: 'prediction' },
        qty: -5,
        avgPrice: 0.6,
        markPrice: 0.35,
        notional: 3.25,
      },
    ]);
    const positionsCall = calls.find((call) => new URL(call.url).pathname === POSITIONS_PATH)!;
    expect(new URL(positionsCall.url).searchParams.get('count_filter')).toBe('position');
    // 零仓不查行情。
    expect(calls.some((call) => call.url.includes('KXZERO'))).toBe(false);
  });

  it('余额缺字段 / 持仓读失败 → 抛错，绝不返回空账户', async () => {
    const noBalance = makeExecutor(router([{ method: 'GET', path: BALANCE_PATH, reply: { status: 200, body: { balances: 'nope' } } }]));
    const balanceError = await errorOf(noBalance.executor.snapshot(LIVE_ACCOUNT));
    expect(balanceError.code).toBe('venue-error');
    expect(balanceError.message).toContain('balance');

    const brokenPositions = makeExecutor(router([
      { method: 'GET', path: BALANCE_PATH, reply: balanceReply },
      { method: 'GET', path: POSITIONS_PATH, reply: { status: 500, body: { error: { code: 'internal_server_error' } } } },
    ]));
    const positionError = await errorOf(brokenPositions.executor.snapshot(LIVE_ACCOUNT));
    expect(positionError.code).toBe('venue-error');
  });

  it('行情不可读时 markPrice 退回 avgPrice', async () => {
    const { executor } = makeExecutor(router([
      { method: 'GET', path: BALANCE_PATH, reply: balanceReply },
      {
        method: 'GET',
        path: POSITIONS_PATH,
        reply: {
          status: 200,
          body: {
            market_positions: [{ ticker: TICKER, position_fp: '4.00', market_exposure_dollars: '1.6000' }],
            event_positions: [],
            cursor: '',
          },
        },
      },
      { method: 'GET', path: `/trade-api/v2/markets/${TICKER}`, reply: { status: 404, body: { error: { code: 'not_found' } } } },
    ]));
    const snapshot = await executor.snapshot(LIVE_ACCOUNT);
    expect(snapshot.positions[0]).toMatchObject({ qty: 4, avgPrice: 0.4, markPrice: 0.4, notional: 1.6 });
  });

  it('probe：2xx connected、401 unauthorized、5xx/网络 unreachable', async () => {
    const ok = makeExecutor(router([{ method: 'GET', path: BALANCE_PATH, reply: balanceReply }]));
    await expect(ok.executor.probe(LIVE_ACCOUNT)).resolves.toEqual({ state: 'connected' });
    verifyCall(ok.calls[0]!, 'GET', BALANCE_PATH);

    const unauthorized = makeExecutor(router([{ method: 'GET', path: BALANCE_PATH, reply: { status: 401, body: {} } }]));
    await expect(unauthorized.executor.probe(LIVE_ACCOUNT)).resolves.toMatchObject({ state: 'unauthorized' });

    const down = makeExecutor(router([{ method: 'GET', path: BALANCE_PATH, reply: { status: 503, body: {} } }]));
    await expect(down.executor.probe(LIVE_ACCOUNT)).resolves.toMatchObject({ state: 'unreachable' });

    const offline = createKalshiExecutor({
      fetch: async () => { throw new Error('fetch failed'); },
      credentials: storeOf({ keyId: KEY_ID, privateKey: ed.privateKey }),
      env: {},
      now: () => NOW,
    }) as FullExecutor;
    await expect(offline.probe(LIVE_ACCOUNT)).resolves.toMatchObject({ state: 'unreachable' });
  });
});

class FakeSocket implements KalshiSocket {
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onclose: ((event?: unknown) => void) | null = null;
  readonly sent: string[] = [];
  closed = false;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }
}

async function flushMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
}

describe('Kalshi 账户推送 watch', () => {
  it.each([LIVE_ACCOUNT, TESTNET_ACCOUNT])('本机 HTTP 夹具不连接远程账户流 $mode', async (account) => {
    const connect = vi.fn(async () => new FakeSocket());
    const { executor } = makeExecutor(router([]), { extra: { origin: 'http://127.0.0.1:12345', connect } });
    const stop = executor.watch(account, () => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    stop();
    expect(connect).not.toHaveBeenCalled();
  });

  it('握手签名用 /trade-api/ws/v2；订阅 user_orders/fill/market_positions；消息折成粗事件', async () => {
    const sockets: FakeSocket[] = [];
    const urls: string[] = [];
    const headers: Record<string, string>[] = [];
    const factory: KalshiSocketFactory = async (url, head) => {
      urls.push(url);
      headers.push({ ...head });
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    };
    const transport = fakeTransport(router([]));
    const executor = createKalshiExecutor({
      fetch: transport.fetch,
      credentials: storeOf({ keyId: KEY_ID, privateKey: ed.privateKey }),
      env: {},
      now: () => NOW,
      connect: factory,
    }) as FullExecutor;
    const events: Array<{ kind: string; at: number; clientOrderId?: string }> = [];
    const unsubscribe = executor.watch(LIVE_ACCOUNT, (event) => { events.push(event); });
    await flushMicrotasks();
    expect(sockets).toHaveLength(1);
    expect(urls[0]).toBe('wss://api.elections.kalshi.com/trade-api/ws/v2');
    const text = `${String(NOW)}GET/trade-api/ws/v2`;
    expect(headers[0]!['KALSHI-ACCESS-KEY']).toBe(KEY_ID);
    expect(verify(null, Buffer.from(text), ed.publicKey, Buffer.from(headers[0]!['KALSHI-ACCESS-SIGNATURE'] ?? '', 'base64'))).toBe(true);

    sockets[0]!.onopen?.();
    expect(sockets[0]!.sent).toHaveLength(1);
    expect(JSON.parse(sockets[0]!.sent[0]!)).toEqual({
      id: 1,
      cmd: 'subscribe',
      params: { channels: ['user_orders', 'fill', 'market_positions'] },
    });
    expect(transport.calls).toHaveLength(0);

    sockets[0]!.onmessage?.({ data: JSON.stringify({ type: 'user_order', msg: { client_order_id: 'co-9', ts_ms: 111 } }) });
    sockets[0]!.onmessage?.({ data: JSON.stringify({ type: 'fill', msg: { client_order_id: 'co-10', ts_ms: 222 } }) });
    sockets[0]!.onmessage?.({ data: JSON.stringify({ type: 'market_position', msg: { ts_ms: 333 } }) });
    sockets[0]!.onmessage?.({ data: JSON.stringify({ type: 'subscribed', msg: {} }) });
    sockets[0]!.onmessage?.({ data: 'not json' });
    expect(events).toEqual([
      { kind: 'order', at: 111, clientOrderId: 'co-9' },
      { kind: 'order', at: 222, clientOrderId: 'co-10' },
      { kind: 'account', at: 333 },
    ]);

    unsubscribe();
    expect(sockets[0]!.closed).toBe(true);
  });

  it('testnet 连 demo ws；缺凭据时不建连接', async () => {
    const sockets: FakeSocket[] = [];
    const urls: string[] = [];
    const factory: KalshiSocketFactory = async (url) => {
      urls.push(url);
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    };
    const transport = fakeTransport(router([]));
    const executor = createKalshiExecutor({
      fetch: transport.fetch,
      credentials: storeOf({ keyId: KEY_ID, privateKey: ed.privateKey }),
      env: {},
      now: () => NOW,
      connect: factory,
    }) as FullExecutor;
    const unsubscribe = executor.watch(TESTNET_ACCOUNT, () => {});
    await flushMicrotasks();
    expect(urls).toEqual(['wss://demo-api.kalshi.co/trade-api/ws/v2']);
    unsubscribe();

    const noCreds = createKalshiExecutor({
      fetch: transport.fetch,
      env: {},
      now: () => NOW,
      connect: factory,
    }) as FullExecutor;
    const before = sockets.length;
    const stop = noCreds.watch(LIVE_ACCOUNT, () => {});
    await flushMicrotasks();
    expect(sockets).toHaveLength(before);
    stop();
  });

  it('断线按指数退避重连，退订后不再重连', async () => {
    vi.useFakeTimers();
    try {
      const sockets: FakeSocket[] = [];
      const factory: KalshiSocketFactory = async () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      };
      const transport = fakeTransport(router([]));
      const executor = createKalshiExecutor({
        fetch: transport.fetch,
        credentials: storeOf({ keyId: KEY_ID, privateKey: ed.privateKey }),
        env: {},
        now: () => NOW,
        connect: factory,
      }) as FullExecutor;
      const unsubscribe = executor.watch(LIVE_ACCOUNT, () => {});
      await vi.advanceTimersByTimeAsync(0);
      expect(sockets).toHaveLength(1);
      sockets[0]!.onclose?.({});
      await vi.advanceTimersByTimeAsync(999);
      expect(sockets).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(sockets).toHaveLength(2);
      // 第二次断线退避 2s。
      sockets[1]!.onclose?.({});
      await vi.advanceTimersByTimeAsync(1_999);
      expect(sockets).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(sockets).toHaveLength(3);
      unsubscribe();
      expect(sockets[2]!.closed).toBe(true);
      sockets[2]!.onclose?.({});
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sockets).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('accountEventOf 只认订单/仓位事件，控制帧忽略', () => {
    expect(accountEventOf({ type: 'user_order', msg: { client_order_id: 'co-1', ts_ms: 5 } }, NOW))
      .toEqual({ kind: 'order', at: 5, clientOrderId: 'co-1' });
    expect(accountEventOf({ type: 'fill', msg: { ts_ms: 6 } }, NOW)).toEqual({ kind: 'order', at: 6 });
    expect(accountEventOf({ type: 'market_position', msg: { ts_ms: 7 } }, NOW)).toEqual({ kind: 'account', at: 7 });
    expect(accountEventOf({ type: 'subscribed' }, NOW)).toBeUndefined();
    expect(accountEventOf({ type: 'error', msg: { code: 9 } }, NOW)).toBeUndefined();
    expect(accountEventOf('nope', NOW)).toBeUndefined();
  });
});

describe('Kalshi 原生改单', () => {
  it('POST /portfolio/events/orders/{id}/amend：带 ticker/side/price/count 并映射增量成交', async () => {
    const { executor, calls } = makeExecutor(router([
      { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow()], cursor: '' } } },
      {
        method: 'POST',
        path: `${ORDER_WRITE_PATH}/ord-1/amend`,
        reply: {
          status: 200,
          body: {
            order_id: 'ord-1', client_order_id: 'co-1',
            fill_count: '2.00', remaining_count: '8.00',
            average_fill_price: '0.4300', average_fee_paid: '0.0100', ts_ms: NOW,
          },
        },
      },
    ]));
    const view = await executor.modify!(LIVE_ACCOUNT, restingOrder(), { qty: 10, price: 0.43 });
    const amend = calls.find((call) => call.method === 'POST')!;
    expect(new URL(amend.url).pathname).toBe(`${ORDER_WRITE_PATH}/ord-1/amend`);
    expect(amend.body).toEqual({ ticker: TICKER, side: 'bid', price: '0.4300', count: '10.00' });
    verifyCall(amend, 'POST', `${ORDER_WRITE_PATH}/ord-1/amend`);
    expect(view).toMatchObject({ status: 'partial', filledQty: 2, filledNotional: 0.86, venueOrderId: 'ord-1' });
    expect(view.incrementalPrice).toBe(0.43);
  });

  it('部分成交后的改单保留既有的已成交量', async () => {
    const { executor } = makeExecutor(router([
      { method: 'GET', path: FILLS_PATH, reply: { status: 200, body: { fills: [fillRow()], cursor: '' } } },
      {
        method: 'GET', path: ORDERS_PATH,
        reply: { status: 200, body: { orders: [orderRow({ fill_count_fp: '2.00', remaining_count_fp: '8.00' })], cursor: '' } },
      },
      {
        method: 'POST', path: `${ORDER_WRITE_PATH}/ord-1/amend`,
        reply: { status: 200, body: { order_id: 'ord-1', fill_count: '0.00', remaining_count: '6.00', ts_ms: NOW } },
      },
    ]));
    const view = await executor.modify!(LIVE_ACCOUNT, restingOrder({ filledQty: 2 }), { qty: 8, price: 0.4 });
    expect(view).toMatchObject({ status: 'partial', filledQty: 2 });
    expect(view).toMatchObject({ filledNotional: 0.82, feeNotional: 0.03 });
  });

  it('改单的不支持语义与非法参数明确拒绝，不发出 amend 请求', async () => {
    const { executor, calls } = makeExecutor(router([
      { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow()], cursor: '' } } },
    ]));
    await expect(executor.modify!(LIVE_ACCOUNT, restingOrder(), { postOnly: true })).rejects.toMatchObject({ code: 'not-covered' });
    await expect(executor.modify!(LIVE_ACCOUNT, restingOrder(), { timeInForce: 'GTC' })).rejects.toMatchObject({ code: 'not-covered' });
    await expect(executor.modify!(LIVE_ACCOUNT, restingOrder(), { triggerPrice: 0.5 })).rejects.toMatchObject({ code: 'not-covered' });
    await expect(executor.modify!(LIVE_ACCOUNT, restingOrder(), { price: 1.1 })).rejects.toMatchObject({ code: 'rejected' });
    await expect(executor.modify!(LIVE_ACCOUNT, restingOrder({ filledQty: 5 }), { qty: 2 })).rejects.toMatchObject({ code: 'rejected' });
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
  });

  it('找不到挂单或订单已终结时拒绝改单', async () => {
    const gone = makeExecutor(router([{ method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [], cursor: '' } } }]));
    await expect(gone.executor.modify!(LIVE_ACCOUNT, restingOrder(), { price: 0.43 }))
      .rejects.toMatchObject({ code: 'rejected' });
    const closed = makeExecutor(router([
      { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow({ status: 'canceled' })], cursor: '' } } },
    ]));
    await expect(closed.executor.modify!(LIVE_ACCOUNT, restingOrder(), { price: 0.43 }))
      .rejects.toMatchObject({ code: 'rejected' });
  });

  it('卖 YES 的改单用 ask（不是把价格反算成 NO 价）', async () => {
    const { executor, calls } = makeExecutor(router([
      { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow({ outcome_side: 'no', book_side: 'ask', side: 'no', action: 'sell' })], cursor: '' } } },
      { method: 'POST', path: `${ORDER_WRITE_PATH}/ord-1/amend`, reply: { status: 200, body: { order_id: 'ord-1', fill_count: '0.00', remaining_count: '10.00', ts_ms: NOW } } },
    ]));
    await executor.modify!(LIVE_ACCOUNT, restingOrder({ side: 'sell' }), { price: 0.44 });
    expect(calls.find((call) => call.method === 'POST')!.body).toMatchObject({ side: 'ask', price: '0.4400' });
  });
});

describe('Kalshi 环境、账户与不确定结果', () => {
  it('拒绝跨环境和跨账户调用，Demo 不能使用生产镜像', async () => {
    const live = makeExecutor(router([]), { extra: { mode: 'live' } });
    await expect(live.executor.probe(TESTNET_ACCOUNT)).resolves.toMatchObject({ state: 'unauthorized' });
    await expect(live.executor.place(limitIntent({ accountId: 'other' }), LIVE_ACCOUNT)).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(live.executor.orderStatus(LIVE_ACCOUNT, restingOrder({ accountId: 'other' }))).rejects.toMatchObject({ code: 'unauthorized' });
    const demo = makeExecutor(router([]), { extra: { mode: 'testnet', origin: LIVE_ORIGIN } });
    await expect(demo.executor.probe(TESTNET_ACCOUNT)).resolves.toMatchObject({ state: 'unauthorized' });
    expect([...live.calls, ...demo.calls]).toHaveLength(0);
  });

  it('指定子账户读写，不接收其他子账户的挂单', async () => {
    const { executor, calls } = makeExecutor(router([
      { method: 'POST', path: ORDER_WRITE_PATH, reply: { status: 201, body: createdBody() } },
      { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow({ subaccount_number: 3 })] } } },
    ]), { credentials: { keyId: KEY_ID, privateKey: ed.privateKey, subaccount: '2' } });
    await executor.place(limitIntent(), LIVE_ACCOUNT);
    expect(calls[0]!.body).toMatchObject({ subaccount: 2 });
    await expect(executor.openOrders(LIVE_ACCOUNT)).rejects.toMatchObject({ code: 'venue-error' });
    expect(new URL(calls[1]!.url).searchParams.get('subaccount')).toBe('2');
  });

  it('分页截断、坏行和别的场内号不能构成完整快照', async () => {
    const { executor } = makeExecutor(router([
      { method: 'GET', path: BALANCE_PATH, reply: { status: 200, body: { balance: 1111, portfolio_value: 1200 } } },
      { method: 'GET', path: POSITIONS_PATH, reply: { status: 200, body: { market_positions: [], cursor: 'loop' } } },
      { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow({ order_id: 'other' })], cursor: 'loop' } } },
    ]));
    await expect(executor.snapshot(LIVE_ACCOUNT)).rejects.toMatchObject({ code: 'venue-error' });
    await expect(executor.openOrders(LIVE_ACCOUNT)).rejects.toMatchObject({ code: 'venue-error' });
    await expect(executor.orderStatus(LIVE_ACCOUNT, restingOrder())).resolves.toMatchObject({ status: 'unknown' });
  });

  it.each(['order_already_exists', 'order_in_progress'])('409 %s 不能重发或泄露上游原文', async (code) => {
    const { executor, calls } = makeExecutor(() => ({ status: 409, body: { error: { code, message: 'sensitive-data' } } }));
    const error = await errorOf(executor.place(limitIntent(), LIVE_ACCOUNT));
    expect(error.code).toBe('unknown');
    expect(error.message).not.toContain('sensitive-data');
    expect(calls).toHaveLength(1);
  });

  it.each([{}, { order_id: 'ord-1', reduced_by: '1.00' }, { order_id: 'other', reduced_by: '10.00' }])(
    '无效撤单回执和撤单成交竞态都留给对账', async (body) => {
      const { executor } = makeExecutor(router([
        { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow()] } } },
        { method: 'DELETE', path: ORDER_WRITE_PATH + '/ord-1', reply: { status: 200, body } },
      ]));
      await expect(executor.cancel(LIVE_ACCOUNT, 'co-1')).rejects.toMatchObject({ code: 'unknown' });
    });
});

describe('Kalshi 交易前校验与方向风险', () => {
  function guarded(overrides: { market?: Record<string, unknown>; scopes?: readonly string[]; cash?: number; held?: number } = {}) {
    return makeExecutor(router([{ method: 'POST', path: ORDER_WRITE_PATH, reply: { status: 201, body: createdBody() } }]), {
      checks: router([
        { method: 'GET', path: '/trade-api/v2/api_keys', reply: { status: 200, body: {
          api_keys: [{ api_key_id: KEY_ID, scopes: overrides.scopes ?? ['read', 'write'] }],
        } } },
        { method: 'GET', path: '/trade-api/v2/markets/' + TICKER, reply: { status: 200, body: { market: { ...market, ...overrides.market } } } },
        { method: 'GET', path: BALANCE_PATH, reply: { status: 200, body: { balance: overrides.cash ?? 1000, portfolio_value: 1000 } } },
        { method: 'GET', path: POSITIONS_PATH, reply: { status: 200, body: {
          market_positions: [{ ticker: TICKER, position_fp: String(overrides.held ?? 0) }],
        } } },
      ]),
    });
  }

  it.each([
    ['buy', 10, 0.2, 2], ['sell', 10, 0.2, 8], ['sell', 3.25, 0.5001, 1.624675],
    ['buy', 0.01, 0.0001, 0.000001], ['sell', 0.01, 0.9999, 0.000001],
  ] as const)('%s %d × YES %d 最坏开仓损失 %d', async (side, qty, limitPrice, expected) => {
    const { executor, calls, checks } = guarded();
    expect(executor.riskNotional!(TICKER, side, qty, limitPrice, LIVE_ACCOUNT)).toBe(expected);
    await expect(executor.previewOrder!(limitIntent({ side, qty, limitPrice }), LIVE_ACCOUNT)).resolves.toMatchObject({ notional: expected, issues: [] });
    expect([...calls, ...checks]).toHaveLength(0);
  });

  it.each([
    [{ scopes: ['read'] }, {}, 'unauthorized'],
    [{ scopes: ['read', 'write::transfer'] }, {}, 'unauthorized'],
    [{ market: { status: 'inactive' } }, {}, 'rejected'],
    [{ market: { close_time: new Date(NOW - 1).toISOString() } }, {}, 'rejected'],
    [{ market: { price_ranges: [] } }, {}, 'rejected'],
    [{ market: { fractional_trading_enabled: false } }, { qty: 0.5 }, 'rejected'],
    [{}, { limitPrice: 0.4101 }, 'rejected'],
    [{ cash: 500 }, { side: 'sell', limitPrice: 0.2 }, 'rejected'],
    [{ held: 1 }, { side: 'sell', timeInForce: 'IOC', reduceOnly: true }, 'rejected'],
  ] as const)('只读密钥、停市、错档、余额或仓位不足均拒单 %#', async (config, change, code) => {
    const { executor, calls } = guarded(config);
    await expect(executor.place(limitIntent(change), LIVE_ACCOUNT)).rejects.toMatchObject({ code });
    expect(calls).toHaveLength(0);
  });

  it('签名读取权限、价格网格和余额，允许平仓部分释放风险', async () => {
    const { executor, checks, calls } = guarded({ cash: 400, held: 5 });
    await executor.place(limitIntent({ side: 'sell', limitPrice: 0.2 }), LIVE_ACCOUNT);
    expect(checks.map((call) => new URL(call.url).pathname)).toEqual([
      '/trade-api/v2/api_keys', '/trade-api/v2/markets/' + TICKER, BALANCE_PATH, POSITIONS_PATH,
    ]);
    for (const call of checks) verifyCall(call, 'GET', new URL(call.url).pathname);
    expect(calls.map((call) => call.method)).toEqual(['POST']);
  });
});

describe('Kalshi 成交与结算对账', () => {
  it('按子账户合并历史分界两侧、分页去重，保留标量结算的精确净兑付', async () => {
    const cutoff = new Date(NOW - 10).toISOString();
    const earlier = fillRow({ fill_id: 'prior', created_time: new Date(NOW - 15).toISOString(), is_taker: false });
    const latest = fillRow({ book_side: 'ask', subaccount_number: 2 });
    const settlement = {
      ticker: TICKER, event_ticker: 'KXBTCD-26NOV2817', market_result: 'scalar',
      revenue: 111, revenue_dollars: '1.1140', value_dollars: '0.5570',
      yes_count_fp: '2.00', no_count_fp: '0.00', fee_cost: '0.0100',
      settled_time: new Date(NOW).toISOString(),
    };
    const { executor, calls } = makeExecutor(router([
      { method: 'GET', path: CUTOFF_PATH, reply: { status: 200, body: { trades_created_ts: cutoff } } },
      { method: 'GET', path: ARCHIVE_PATH, reply: { status: 200, body: { fills: [earlier], cursor: '' } } },
      { method: 'GET', path: FILLS_PATH, reply: ({ url }) => new URL(url).searchParams.has('cursor')
        ? { status: 200, body: { fills: [latest, earlier], cursor: '' } }
        : { status: 200, body: { fills: [latest], cursor: 'next' } } },
      { method: 'GET', path: SETTLEMENTS_PATH, reply: { status: 200, body: { settlements: [settlement], cursor: '' } } },
    ]), { credentials: { keyId: KEY_ID, privateKey: ed.privateKey, subaccount: '2' } });
    const result = await executor.portfolioHistory(LIVE_ACCOUNT, { from: NOW - 20, to: NOW, ticker: TICKER });
    expect(result.fills).toMatchObject([{ fillId: 'prior', taker: false }, { fillId: 'fill-1', side: 'sell' }]);
    expect(result.settlements).toMatchObject([{ result: 'scalar', yesValue: 0.557, payout: 1.114, fee: 0.01 }]);
    expect(calls).toHaveLength(5);
    for (const call of calls) {
      const { pathname, searchParams } = new URL(call.url);
      verifyCall(call, 'GET', pathname);
      if (pathname === CUTOFF_PATH) continue;
      expect(searchParams.get('subaccount')).toBe('2');
      expect(searchParams.get('ticker')).toBe(TICKER);
      expect(searchParams.get('min_ts')).toBe(String(NOW / 1000 - 1));
    }
  });

  it.each([
    { fills: [fillRow({ subaccount_number: 7 })], cursor: '' },
    { fills: [fillRow(), fillRow({ count_fp: '1.00' })], cursor: '' },
    { fills: [fillRow({ fee_cost: null })], cursor: '' },
    { fills: [fillRow()], cursor: 'stuck' },
    { fills: [fillRow()], cursor: 123 },
  ])('拒绝跨账户、冲突或不完整的逐笔', async (body) => {
    const { executor } = makeExecutor(router([
      { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow({ fill_count_fp: '2.00' })] } } },
      { method: 'GET', path: FILLS_PATH, reply: { status: 200, body } },
    ]));
    await expect(executor.orderStatus(LIVE_ACCOUNT, restingOrder())).rejects.toMatchObject({ code: 'venue-error' });
  });

  it('成交读侧落后时保留已知累计值并阻断改单', async () => {
    const { executor, calls } = makeExecutor(router([
      { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow({ fill_count_fp: '3.00' })] } } },
      { method: 'GET', path: FILLS_PATH, reply: { status: 200, body: { fills: [fillRow()], cursor: '' } } },
    ]));
    const order = restingOrder({ filledQty: 1, filledNotional: 0.4 });
    expect(await executor.orderStatus(LIVE_ACCOUNT, order)).toMatchObject({ status: 'unknown', filledQty: 1, filledNotional: 0.4 });
    await expect(executor.modify!(LIVE_ACCOUNT, order, { price: 0.45 })).rejects.toMatchObject({ code: 'unknown' });
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
  });

  it('仅改价格时允许省略未变化的数量，子账户在 query 中传递', async () => {
    const { executor, calls } = makeExecutor(router([
      { method: 'GET', path: ORDERS_PATH, reply: { status: 200, body: { orders: [orderRow()] } } },
      { method: 'POST', path: ORDER_WRITE_PATH + '/ord-1/amend', reply: { status: 200, body: { order_id: 'ord-1', ts_ms: NOW } } },
    ]), { credentials: { keyId: KEY_ID, privateKey: ed.privateKey, subaccount: '2' } });
    expect(await executor.modify!(LIVE_ACCOUNT, restingOrder(), { price: 0.46 })).toMatchObject({ status: 'open', filledQty: 0 });
    const amend = calls.find((call) => call.method === 'POST')!;
    expect(new URL(amend.url).searchParams.get('subaccount')).toBe('2');
    expect(amend.body).not.toHaveProperty('subaccount');
  });
});
