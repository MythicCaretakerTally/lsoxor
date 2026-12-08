import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { OrderFill, OrderIntent, RestingOrder } from 'dsh-invest';
import {
  API_SECRET,
  CLOB_BASE,
  CONDITION,
  DATA_API_BASE,
  FIXED_NOW,
  FIXED_SALT,
  GAMMA_BASE,
  TEST_ADDRESS,
  book,
  credentialsOf,
  defaultCredentials,
  gammaMarketV1,
  gammaMarketV2,
  liveAccount,
  mockFetch,
  type MockHandler,
  type MockRequest,
  type MockResponse,
} from './clob-mock.ts';
import { createPolymarketLiveExecutor } from '../src/host/executor.ts';
import {
  ZERO_BYTES32, EXCHANGE_STANDARD_V2, EXCHANGE_NEG_RISK_V2, EXCHANGE_V3,
  exchangeDomainOf,
  orderTypedData,
  type PolymarketOrderFields,
} from '../src/host/clob-signing.ts';
import { hashTypedData } from '../src/host/crypto/eip712.ts';
import { recoverAddress, signatureFromHex } from '../src/host/crypto/secp256k1.ts';

const ORDER_ID = '0x' + '12'.repeat(32);
const ACCOUNT = liveAccount();

function makeExecutor(
  handler: MockHandler,
  options: { readonly values?: Readonly<Record<string, string>> | null } = {},
) {
  const mock = mockFetch(handler);
  const values = options.values === undefined ? defaultCredentials() : options.values;
  const executor = createPolymarketLiveExecutor({
    ...(values === null ? {} : { credentials: credentialsOf(values) }),
    fetch: mock.fetch,
    now: () => FIXED_NOW,
    salt: () => FIXED_SALT,
    clobBase: CLOB_BASE,
    gammaBase: GAMMA_BASE,
    dataApiBase: DATA_API_BASE,
  });
  return { executor, mock };
}

function intentOf(overrides: Record<string, unknown> = {}): OrderIntent {
  return {
    clientOrderId: 'local-1',
    executorSessionId: 'session-1',
    accountId: ACCOUNT.id,
    instrument: { venue: 'polymarket', ticker: '559652', market: 'prediction' },
    side: 'buy',
    qty: 10,
    basis: 'test',
    type: 'limit',
    limitPrice: 0.53,
    ...overrides,
  } as OrderIntent;
}

function okOrder(status = 'live', extra: Record<string, unknown> = {}) {
  return {
    success: true,
    orderID: ORDER_ID,
    status,
    makingAmount: '0',
    takingAmount: '0',
    tradeIDs: [],
    ...extra,
  };
}

function baseHandler(overrides: Partial<Record<string, (request: MockRequest) => MockResponse | Promise<MockResponse>>> = {}): MockHandler {
  return (request) => {
    const { pathname } = request.url;
    const custom = overrides[`${request.method} ${pathname}`];
    if (custom !== undefined) return custom(request);
    if (pathname === '/api/geoblock') return { status: 200, body: { blocked: false } };
    if (pathname === '/balance-allowance') return { status: 200, body: {
      balance: '100000000',
      allowances: Object.fromEntries([EXCHANGE_STANDARD_V2, EXCHANGE_NEG_RISK_V2, EXCHANGE_V3].map((address) => [address, '100000000'])),
    } };
    if (request.method === 'GET' && pathname === '/markets') {
      const condition = request.url.searchParams.get('condition_ids');
      if (condition === CONDITION) return { status: 200, body: [gammaMarketV1()] };
      return { status: 200, body: [] };
    }
    if (request.method === 'GET' && pathname === '/markets/559652') return { status: 200, body: gammaMarketV1() };
    if (request.method === 'GET' && pathname === '/markets/700001') return { status: 200, body: gammaMarketV2() };
    if (request.method === 'GET' && pathname === '/book') {
      const token = request.url.searchParams.get('token_id');
      if (token === '9999') {
        return {
          status: 200,
          body: book({
            asset_id: '9999', version: 'v2', tick_size: '0.001', min_order_size: '10',
            bids: [{ price: '0.50', size: '100' }],
            asks: [{ price: '0.51', size: '100' }],
          }),
        };
      }
      return { status: 200, body: book() };
    }
    if (request.method === 'POST' && pathname === '/order') return { status: 200, body: okOrder() };
    if (request.method === 'DELETE' && pathname === '/order') {
      return { status: 200, body: { canceled: [ORDER_ID], not_canceled: {} } };
    }
    return { status: 404, body: { error: 'not found' } };
  };
}

function expectedL2Signature(timestamp: number, method: string, path: string, body?: string): string {
  return createHmac('sha256', Buffer.from(API_SECRET, 'base64'))
    .update(`${String(timestamp)}${method}${path}${body ?? ''}`, 'utf8')
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function orderFieldsOf(body: Record<string, unknown>): PolymarketOrderFields {
  const order = body['order'] as Record<string, unknown>;
  return {
    salt: String(order['salt']),
    maker: order['maker'] as string,
    signer: order['signer'] as string,
    tokenId: order['tokenId'] as string,
    makerAmount: order['makerAmount'] as string,
    takerAmount: order['takerAmount'] as string,
    side: (order['side'] as string).toLowerCase() === 'sell' ? 'sell' : 'buy',
    signatureType: order['signatureType'] as 0 | 1 | 2 | 3,
    timestamp: order['timestamp'] as string,
    metadata: order['metadata'] as string,
    builder: order['builder'] as string,
  };
}

describe('live order placement', () => {
  it('places a GTC buy limit with a real EIP-712 signature and L2 headers', async () => {
    const { executor, mock } = makeExecutor(baseHandler());
    const placed = await executor.place(intentOf(), ACCOUNT) as RestingOrder;
    expect(placed).toMatchObject({
      resting: true,
      clientOrderId: 'local-1',
      venueOrderId: ORDER_ID,
      qty: 10,
      price: 0.53,
      filledQty: 0,
      side: 'buy',
    });
    expect(placed.instrument.ticker).toBe('559652');
    expect(mock.requests.map((request) => `${request.method} ${request.url.pathname}`)).toEqual([
      'GET /markets/559652',
      'GET /book',
      'GET /api/geoblock',
      'GET /balance-allowance',
      'POST /order',
    ]);
    const post = mock.requests[4]!;
    const body = JSON.parse(post.body!) as Record<string, unknown>;
    expect(body['orderType']).toBe('GTC');
    expect(body['owner']).toBe('test-api-key');
    expect(body['deferExec']).toBe(false);
    const order = body['order'] as Record<string, unknown>;
    expect(order).toMatchObject({
      salt: Number(FIXED_SALT),
      maker: TEST_ADDRESS,
      signer: TEST_ADDRESS,
      tokenId: '101',
      makerAmount: '5300000',
      takerAmount: '10000000',
      side: 'BUY',
      signatureType: 0,
      timestamp: String(FIXED_NOW),
      expiration: '0',
      metadata: ZERO_BYTES32,
      builder: ZERO_BYTES32,
    });
    expect('taker' in order).toBe(false);
    const fields = orderFieldsOf(body);
    const domain = exchangeDomainOf({});
    const digest = hashTypedData(orderTypedData(fields, domain));
    const signature = signatureFromHex(order['signature'] as string);
    expect(signature).toBeDefined();
    expect(recoverAddress(digest, signature!)).toBe(TEST_ADDRESS);

    expect(post.headers['POLY_ADDRESS']).toBe(TEST_ADDRESS);
    expect(post.headers['POLY_API_KEY']).toBe('test-api-key');
    expect(post.headers['POLY_PASSPHRASE']).toBe('test-passphrase');
    expect(post.headers['POLY_TIMESTAMP']).toBe('1700000000');
    expect(post.headers['POLY_SIGNATURE']).toBe(expectedL2Signature(1700000000, 'POST', '/order', post.body));
    expect(post.headers['Content-Type']).toBe('application/json');
  });

  it('places a SELL limit with shares as makerAmount and USDC as takerAmount, truncating size', async () => {
    const { executor, mock } = makeExecutor(baseHandler());
    const placed = await executor.place(intentOf({
      side: 'sell',
      qty: 21.049,
      limitPrice: 0.56,
    }), ACCOUNT) as RestingOrder;
    expect(placed.qty).toBe(21.04);
    const post = mock.requests.find((request) => request.method === 'POST')!;
    const order = (JSON.parse(post.body!) as Record<string, unknown>)['order'] as Record<string, unknown>;
    expect(order['makerAmount']).toBe('21040000');
    expect(order['takerAmount']).toBe('11782400');
    expect(order['side']).toBe('SELL');
    expect(order['tokenId']).toBe('101');
  });

  it('uses a book-derived marketable price for market orders and maps IOC/FOK to FAK/FOK', async () => {
    const { executor, mock } = makeExecutor(baseHandler());
    const placed = await executor.place(intentOf({
      type: 'market',
      referencePrice: 0.5,
      timeInForce: 'IOC',
    }), ACCOUNT) as RestingOrder;
    expect(placed.price).toBe(0.53);
    const first = JSON.parse(mock.requests.find((request) => request.method === 'POST')!.body!) as Record<string, unknown>;
    expect(first['orderType']).toBe('FAK');
    expect((first['order'] as Record<string, unknown>)['makerAmount']).toBe('5300000');
    expect((first['order'] as Record<string, unknown>)['takerAmount']).toBe('10000000');

    await executor.place(intentOf({ clientOrderId: 'local-2', type: 'market', referencePrice: 0.5, timeInForce: 'FOK' }), ACCOUNT);
    const posts = mock.requests.filter((request) => request.method === 'POST');
    const second = JSON.parse(posts[1]!.body!) as Record<string, unknown>;
    expect(second['orderType']).toBe('FOK');
  });

  it('includes postOnly only for GTC limits and rejects reduceOnly before any request', async () => {
    const { executor, mock } = makeExecutor(baseHandler());
    await executor.place(intentOf({ postOnly: true }), ACCOUNT);
    const body = JSON.parse(mock.requests.find((request) => request.method === 'POST')!.body!) as Record<string, unknown>;
    expect(body['postOnly']).toBe(true);
    expect(body['orderType']).toBe('GTC');

    const { executor: fresh, mock: freshMock } = makeExecutor(baseHandler());
    await expect(fresh.place(intentOf({ reduceOnly: true }), ACCOUNT)).rejects.toMatchObject({ code: 'not-covered' });
    expect(freshMock.requests).toHaveLength(0);
  });

  it('uses positionIds for Protocol V2 markets and signs with domain version 3', async () => {
    const { executor, mock } = makeExecutor(baseHandler());
    await executor.place(intentOf({
      instrument: { venue: 'polymarket', ticker: '700001', market: 'prediction' },
      qty: 20,
      limitPrice: 0.5,
    }), ACCOUNT);
    const post = mock.requests.find((request) => request.method === 'POST')!;
    const body = JSON.parse(post.body!) as Record<string, unknown>;
    const order = body['order'] as Record<string, unknown>;
    expect(order['tokenId']).toBe('9999');
    const fields = orderFieldsOf(body);
    const digest = hashTypedData(orderTypedData(fields, exchangeDomainOf({ bookVersion: 'v2' })));
    const signature = signatureFromHex(order['signature'] as string)!;
    expect(recoverAddress(digest, signature)).toBe(TEST_ADDRESS);
    const wrong = hashTypedData(orderTypedData(fields, exchangeDomainOf({})));
    expect(recoverAddress(wrong, signature)).not.toBe(TEST_ADDRESS);
  });

  it('returns a fill for a fully matched order and includes trade/fill ids', async () => {
    const handler = baseHandler({
      'POST /order': () => ({
        status: 200,
        body: okOrder('matched', {
          makingAmount: '5300000',
          takingAmount: '10000000',
          tradeIDs: ['trade-1'],
        }),
      }),
    });
    const { executor } = makeExecutor(handler);
    const fill = await executor.place(intentOf(), ACCOUNT) as OrderFill;
    expect(fill).toMatchObject({
      clientOrderId: 'local-1',
      venueOrderId: ORDER_ID,
      accountId: ACCOUNT.id,
      side: 'buy',
      qty: 10,
      price: 0.53,
      notional: 5.3,
      fillId: 'trade-1',
    });
    expect(fill.instrument.ticker).toBe('559652');
  });

  it('returns the partial fill for a matched FAK market order', async () => {
    const handler = baseHandler({
      'POST /order': () => ({
        status: 200,
        body: okOrder('matched', {
          makingAmount: '2650000',
          takingAmount: '5000000',
          tradeIDs: ['partial-trade'],
        }),
      }),
    });
    const { executor } = makeExecutor(handler);
    const fill = await executor.place(intentOf({
      type: 'market',
      referencePrice: 0.5,
      timeInForce: 'IOC',
    }), ACCOUNT) as OrderFill;
    expect(fill).toMatchObject({ qty: 5, price: 0.53, notional: 2.65, fillId: 'partial-trade' });
  });

  it('returns a resting remainder for a partially matched GTC order', async () => {
    const handler = baseHandler({
      'POST /order': () => ({
        status: 200,
        body: okOrder('matched', {
          makingAmount: '2650000',
          takingAmount: '5000000',
          tradeIDs: ['partial-trade'],
        }),
      }),
    });
    const { executor } = makeExecutor(handler);
    const placed = await executor.place(intentOf(), ACCOUNT) as RestingOrder;
    expect(placed).toMatchObject({ resting: true, qty: 10, filledQty: 5, filledNotional: 2.65 });
  });

  it('maps 400 order errors to rejected, 401 to unauthorized and transport failures to unknown', async () => {
    const rejected = makeExecutor(baseHandler({
      'POST /order': () => ({ status: 400, body: { error: 'not enough balance / allowance' } }),
    }));
    await expect(rejected.executor.place(intentOf(), ACCOUNT)).rejects.toMatchObject({
      code: 'rejected',
      message: expect.stringContaining('not enough balance / allowance'),
    });
    const unauthorized = makeExecutor(baseHandler({
      'POST /order': () => ({ status: 401, body: { error: 'Invalid API key' } }),
    }));
    await expect(unauthorized.executor.place(intentOf(), ACCOUNT)).rejects.toMatchObject({ code: 'unauthorized' });
    const network = makeExecutor((request) => {
      if (request.method === 'POST' && request.url.pathname === '/order') throw new Error('socket closed');
      return baseHandler()(request);
    });
    await expect(network.executor.place(intentOf(), ACCOUNT)).rejects.toMatchObject({ code: 'unknown' });
  });
});

describe('order state and cancellation', () => {
  it('queries a single order and maps LIVE + size_matched to partial', async () => {
    const handler = baseHandler({
      [`GET /data/order/${ORDER_ID}`]: () => ({
        status: 200,
        body: {
          id: ORDER_ID,
          status: 'LIVE',
          original_size: '10',
          size_matched: '4',
          price: '0.53',
          order_type: 'GTC',
        },
      }),
    });
    const { executor, mock } = makeExecutor(handler);
    const view = await executor.orderStatus!(ACCOUNT, {
      resting: true,
      clientOrderId: 'local-1',
      accountId: ACCOUNT.id,
      instrument: { venue: 'polymarket', ticker: '559652', market: 'prediction' },
      side: 'buy',
      type: 'limit',
      qty: 10,
      price: 0.53,
      filledQty: 0,
      venueOrderId: ORDER_ID,
      createdAt: FIXED_NOW,
    });
    expect(view).toMatchObject({ status: 'partial', filledQty: 4, filledNotional: 2.12, venueOrderId: ORDER_ID });
    const request = mock.requests[0]!;
    expect(request.url.pathname).toBe(`/data/order/${ORDER_ID}`);
    expect(request.headers['POLY_SIGNATURE']).toBe(
      expectedL2Signature(1700000000, 'GET', `/data/order/${ORDER_ID}`),
    );
  });

  it('returns unknown for a 404 order', async () => {
    const { executor } = makeExecutor(baseHandler());
    const view = await executor.orderStatus!(ACCOUNT, {
      resting: true,
      clientOrderId: 'local-1',
      accountId: ACCOUNT.id,
      instrument: { venue: 'polymarket', ticker: '559652', market: 'prediction' },
      side: 'buy',
      type: 'limit',
      qty: 10,
      price: 0.53,
      filledQty: 0,
      venueOrderId: ORDER_ID,
      createdAt: FIXED_NOW,
    });
    expect(view.status).toBe('unknown');
  });

  it('lists open orders with ticker-resolved instruments from the condition id', async () => {
    const handler = baseHandler({
      'GET /data/orders': () => ({
        status: 200,
        body: {
          data: [{
            id: ORDER_ID,
            status: 'LIVE',
            side: 'BUY',
            original_size: '10',
            size_matched: '2',
            price: '0.53',
            order_type: 'GTC',
            market: CONDITION,
            asset_id: '101',
            outcome: 'Yes',
          }],
          next_cursor: 'LTE=',
        },
      }),
    });
    const { executor, mock } = makeExecutor(handler);
    const rows = await executor.openOrders!(ACCOUNT) as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      clientOrderId: ORDER_ID,
      venueOrderId: ORDER_ID,
      side: 'buy',
      qty: 10,
      price: 0.53,
      filledQty: 2,
      status: 'partial',
      type: 'limit',
    });
    expect((rows[0]!['instrument'] as { ticker?: string }).ticker).toBe('559652');
    const gamma = mock.requests.find((request) => request.url.pathname === '/markets')!;
    expect(gamma.url.searchParams.get('condition_ids')).toBe(CONDITION);
    expect(gamma.url.searchParams.get('closed')).toBe('any');
    expect(gamma.headers['POLY_SIGNATURE']).toBeUndefined();
  });

  it('cancels a known local order through DELETE /order + JSON body and remembers nothing after', async () => {
    const { executor, mock } = makeExecutor(baseHandler());
    await executor.place(intentOf(), ACCOUNT);
    expect(await executor.cancel!(ACCOUNT, 'local-1')).toBe(true);
    const request = mock.requests.find((item) => item.method === 'DELETE')!;
    expect(request.url.pathname).toBe('/order');
    expect(request.body).toBe(JSON.stringify({ orderID: ORDER_ID }));
    expect(request.headers['POLY_SIGNATURE']).toBe(
      expectedL2Signature(1700000000, 'DELETE', '/order', request.body),
    );
    expect(await executor.cancel!(ACCOUNT, 'local-1')).toBe(false);
  });

  it('reports false when the venue says not_canceled', async () => {
    const handler = baseHandler({
      'DELETE /order': () => ({ status: 200, body: { canceled: [], not_canceled: { [ORDER_ID]: 'already matched' } } }),
    });
    const { executor } = makeExecutor(handler);
    expect(await executor.cancel!(ACCOUNT, ORDER_ID)).toBe(false);
  });
});

it.each([
  ['blocked', '/api/geoblock', { blocked: true }],
  ['missing', '/api/geoblock', {}],
  ['balance', '/balance-allowance', { balance: '5299999', allowances: { [EXCHANGE_STANDARD_V2]: '9999999' } }],
  ['allowance', '/balance-allowance', { balance: '5300000', allowances: { [EXCHANGE_STANDARD_V2]: '5299999' } }],
  ['spender', '/balance-allowance', { balance: '5300000', allowances: { unrelated: '9999999' } }],
] as const)('preflight refuses %s before posting', async (_, path, body) => {
  const { executor, mock } = makeExecutor(baseHandler({ ['GET ' + path]: () => ({ status: 200, body }) }));
  await expect(executor.place(intentOf(), ACCOUNT)).rejects.toBeDefined();
  expect(mock.requests.some((r) => r.method === 'POST')).toBe(false);
  const geo = mock.requests.find((r) => r.url.pathname === '/api/geoblock')!;
  expect(geo.url.origin).toBe('https://polymarket.com');
  expect(geo.headers['POLY_API_KEY']).toBeUndefined();
});

it('scopes aliases by account, accepts restored ids, rejects ambiguous cancellation', async () => {
  const { executor, mock } = makeExecutor(baseHandler({
    'DELETE /order': () => ({ status: 200, body: {} }),
  }));
  await executor.place(intentOf(), ACCOUNT);
  expect(await executor.cancel!({ ...ACCOUNT, id: 'other' }, 'local-1')).toBe(false);
  expect(mock.requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);
  await expect(executor.cancel!(ACCOUNT, 'local-1')).rejects.toMatchObject({ code: 'unknown' });
  const fresh = makeExecutor(baseHandler());
  expect(await fresh.executor.cancel!(ACCOUNT, 'local-1', ORDER_ID)).toBe(true);
});

it('blocks ambiguous replay and conceals transport context', async () => {
  const { executor, mock } = makeExecutor(baseHandler({
    'POST /order': () => { throw new Error('secret-test-marker'); },
  }));
  await expect(executor.place(intentOf(), ACCOUNT)).rejects.toMatchObject({ code: 'unknown', message: expect.not.stringContaining('secret-test-marker') });
  await expect(executor.place(intentOf(), ACCOUNT)).rejects.toMatchObject({ code: 'unknown' });
  expect(mock.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
});

it('rejects wrong environments and incomplete order pagination', async () => {
  const { executor, mock } = makeExecutor(baseHandler({
    'GET /data/orders': () => ({ status: 200, body: { data: [], next_cursor: 'same' } }),
  }));
  await expect(executor.place(intentOf(), { ...ACCOUNT, mode: 'testnet' })).rejects.toBeDefined();
  expect(mock.requests).toEqual([]);
  await expect(executor.openOrders!(ACCOUNT)).rejects.toMatchObject({ code: 'venue-error' });
  expect(mock.requests).toHaveLength(2);
});
