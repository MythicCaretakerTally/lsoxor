import { describe, expect, it } from 'vitest';
import type { HoldingView, OrderIntent } from 'dsh-invest';
import {
  API_SECRET,
  CLOB_BASE,
  CONDITION,
  DATA_API_BASE,
  FIXED_NOW,
  GAMMA_BASE,
  TEST_ADDRESS,
  book,
  credentialsOf,
  defaultCredentials,
  gammaMarketV1,
  liveAccount,
  mockFetch,
  type MockHandler,
} from './clob-mock.ts';
import { createPolymarketLiveExecutor } from '../src/host/executor.ts';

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
    salt: () => '479249096354',
    clobBase: CLOB_BASE,
    gammaBase: GAMMA_BASE,
    dataApiBase: DATA_API_BASE,
  });
  return { executor, mock };
}

const MARKET_HANDLER: MockHandler = (request) => {
  if (request.method === 'GET' && request.url.pathname === '/markets') {
    const condition = request.url.searchParams.get('condition_ids');
    return { status: 200, body: condition === CONDITION ? [gammaMarketV1()] : [] };
  }
  if (request.method === 'GET' && request.url.pathname === '/markets/559652') {
    return { status: 200, body: gammaMarketV1() };
  }
  if (request.method === 'GET' && request.url.pathname === '/book') {
    return { status: 200, body: book() };
  }
  return { status: 404, body: { error: 'not found' } };
};

describe('account snapshot', () => {
  it('reads collateral balance + Data API positions and maps tickers via condition id', async () => {
    const handler: MockHandler = (request) => {
      if (request.method === 'GET' && request.url.pathname === '/balance-allowance') {
        return { status: 200, body: { balance: '2500000', allowances: { '0xAbC': '123' } } };
      }
      if (request.method === 'GET' && request.url.pathname === '/v2/positions') {
        return {
          status: 200,
          body: {
            data: [{
              condition_id: CONDITION,
              outcome_index: 1,
              token_id: '102',
              outcome: 'No',
              current_size: 7.5,
              avg_price: 0.3,
              current_price: 0.4,
              current_value: 3,
            }],
            pagination: { has_more: false, next_cursor: null },
          },
        };
      }
      return MARKET_HANDLER(request);
    };
    const { executor, mock } = makeExecutor(handler);
    const balance = await executor.balanceAllowance(ACCOUNT);
    expect(balance).toEqual({ balanceRaw: '2500000', balance: 2.5, allowances: { '0xabc': '123' } });
    const balanceRequest = mock.requests.find((request) => request.url.pathname === '/balance-allowance')!;
    expect(balanceRequest.url.searchParams.get('asset_type')).toBe('COLLATERAL');
    expect(balanceRequest.url.searchParams.get('signature_type')).toBe('0');
    expect(balanceRequest.headers['POLY_ADDRESS']).toBe(TEST_ADDRESS);

    const snapshot = await executor.snapshot!(ACCOUNT);
    expect(snapshot.cash).toBe(2.5);
    expect(snapshot.equity).toBe(5.5);
    expect(snapshot.positions).toHaveLength(1);
    const position = snapshot.positions[0] as HoldingView;
    expect(position.instrument).toEqual({ venue: 'polymarket', ticker: '559652.1', market: 'prediction' });
    expect(position).toMatchObject({ qty: 7.5, avgPrice: 0.3, markPrice: 0.4, notional: 3 });

    const positionsRequest = mock.requests.find((request) => request.url.pathname === '/v2/positions')!;
    expect(positionsRequest.url.searchParams.get('user')).toBe(TEST_ADDRESS);
    expect(positionsRequest.url.searchParams.get('status')).toBe('OPEN');
    expect(positionsRequest.url.searchParams.get('limit')).toBe('500');
    expect(positionsRequest.headers['POLY_SIGNATURE']).toBeUndefined();
  });

  it('fails rather than returning fake data when a non-zero position cannot be mapped', async () => {
    const handler: MockHandler = (request) => {
      if (request.url.pathname === '/balance-allowance') return { status: 200, body: { balance: '1000000' } };
      if (request.url.pathname === '/v2/positions') {
        return {
          status: 200,
          body: {
            data: [{ condition_id: '0x' + 'ef'.repeat(32), outcome_index: 0, token_id: 'x', current_size: 1, current_price: 0.5 }],
            pagination: { has_more: false },
          },
        };
      }
      if (request.url.pathname === '/markets') return { status: 200, body: [] };
      return { status: 404, body: {} };
    };
    const { executor } = makeExecutor(handler);
    await expect(executor.snapshot!(ACCOUNT)).rejects.toMatchObject({ code: 'venue-error' });
  });
});

describe('probe / reconcile', () => {
  it('distinguishes connected, unauthorized, unreachable and read-only', async () => {
    const ok = (request: { url: URL }) => request.url.pathname === '/balance-allowance'
      ? { status: 200, body: { balance: '0' } }
      : { status: 404, body: {} };
    const connected = await makeExecutor(ok).executor.probe!(ACCOUNT);
    expect(connected.state).toBe('connected');

    const unauthorized = await makeExecutor(() => ({ status: 401, body: { error: 'Invalid API key' } })).executor.probe!(ACCOUNT);
    expect(unauthorized.state).toBe('unauthorized');
    const unreachable = await makeExecutor(() => { throw new Error('network down'); }).executor.probe!(ACCOUNT);
    expect(unreachable.state).toBe('unreachable');
    const readOnly = await makeExecutor(ok, {
      values: { address: TEST_ADDRESS, apiKey: 'k', apiSecret: API_SECRET, passphrase: 'p' },
    }).executor.probe!(ACCOUNT);
    expect(readOnly.state).toBe('read-only');
  });

  it('reports unauthorized without credentials and reconcile mirrors probe', async () => {
    const { executor, mock } = makeExecutor(MARKET_HANDLER, { values: null });
    const probed = await executor.probe!(ACCOUNT);
    expect(probed.state).toBe('unauthorized');
    await expect(executor.snapshot!(ACCOUNT)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(mock.requests).toHaveLength(0);

    const ok = makeExecutor((request) => request.url.pathname === '/balance-allowance'
      ? { status: 200, body: { balance: '1' } }
      : { status: 404, body: {} });
    await expect(ok.executor.reconcile!(ACCOUNT)).resolves.toEqual({ ok: true });
    const bad = makeExecutor(() => ({ status: 401, body: { error: 'bad key' } }));
    await expect(bad.executor.reconcile!(ACCOUNT)).resolves.toMatchObject({ ok: false });
  });
});

describe('order form and preview', () => {
  it('returns a truthful form using the order book tick/min size', async () => {
    const { executor, mock } = makeExecutor(MARKET_HANDLER);
    const form = (await executor.orderForm!({ account: ACCOUNT, ticker: '559652' }))!;
    expect(form.currency).toBe('USD');
    expect(form.entries.map((entry) => entry.type)).toEqual(['limit', 'market']);
    expect(form.quantity).toMatchObject({ unit: 'share', minQty: 5, step: 0.01, precision: 2 });
    expect(form.price.tick).toBe(0.01);
    expect(form.feeds).toEqual(['book', 'ticker']);
    expect(form.hints?.length).toBe(2);
    expect(mock.requests.some((request) => request.url.pathname === '/book')).toBe(true);
  });

  it('rejects an outcome that does not exist instead of fabricating a form', async () => {
    const { executor } = makeExecutor(MARKET_HANDLER);
    await expect(executor.orderForm!({ account: ACCOUNT, ticker: '559652.2' })).rejects.toMatchObject({ code: 'not-covered' });
  });

  it('previews limit and market orders without sending an order', async () => {
    const { executor } = makeExecutor(MARKET_HANDLER);
    const limit = await executor.previewOrder!(intent('limit'), ACCOUNT);
    expect(limit).toEqual({ qty: 10, price: 0.52, notional: 5.2, minQty: 5, stepSize: 0.01 });
    const market = await executor.previewOrder!(intent('market'), ACCOUNT);
    expect(market).toMatchObject({ qty: 10, price: 0.53, notional: 5.3 });
  });

  it('surfaces preview issues for reduce-only and non-tick prices', async () => {
    const { executor } = makeExecutor(MARKET_HANDLER);
    const reduced = await executor.previewOrder!(intent('limit', { reduceOnly: true }), ACCOUNT);
    expect(reduced?.issues?.join(' ')).toContain('reduce-only');
    const offTick = await executor.previewOrder!(intent('limit', { limitPrice: 0.525 }), ACCOUNT);
    expect(offTick?.issues?.join(' ')).toContain('not-on-tick');
  });
});

function intent(type: 'limit' | 'market', overrides: Record<string, unknown> = {}) {
  return {
    clientOrderId: 'local-1',
    executorSessionId: 'session-1',
    accountId: ACCOUNT.id,
    instrument: { venue: 'polymarket', ticker: '559652', market: 'prediction' },
    side: 'buy',
    qty: 10,
    basis: 'test',
    ...(type === 'limit' ? { type: 'limit', limitPrice: 0.52 } : { type: 'market', referencePrice: 0.5 }),
    ...overrides,
  } as OrderIntent;
}

describe('fills', () => {
  it('lists taker and maker fills, resolving instruments by condition id', async () => {
    const handler: MockHandler = (request) => {
      if (request.url.pathname === '/data/trades') {
        return {
          status: 200,
          body: {
            data: [
              {
                id: 'trade-1',
                taker_order_id: '0xorderT',
                market: CONDITION,
                asset_id: '101',
                side: 'BUY',
                size: '10',
                price: '0.52',
                outcome: 'Yes',
                status: 'CONFIRMED',
                match_time: '1700000000',
                trader_side: 'TAKER',
                transaction_hash: '0xhash',
              },
              {
                id: 'trade-2',
                market: CONDITION,
                asset_id: '102',
                side: 'SELL',
                size: '4',
                price: '0.4',
                outcome: 'No',
                status: 'CONFIRMED',
                match_time: '1700000001',
                trader_side: 'MAKER',
                maker_address: TEST_ADDRESS,
                maker_orders: [{
                  order_id: '0xorderM',
                  maker_address: TEST_ADDRESS,
                  side: 'SELL',
                  matched_amount: '4',
                  price: '0.4',
                  asset_id: '102',
                  outcome: 'No',
                }],
              },
            ],
            next_cursor: 'LTE=',
          },
        };
      }
      return MARKET_HANDLER(request);
    };
    const { executor, mock } = makeExecutor(handler);
    const fills = await executor.listFills(ACCOUNT);
    expect(fills).toHaveLength(2);
    expect(fills[0]).toMatchObject({
      fillId: 'trade-1',
      venueOrderId: '0xorderT',
      clientOrderId: '0xorderT',
      side: 'buy',
      qty: 10,
      price: 0.52,
      notional: 5.2,
      at: 1700000000000,
      status: 'CONFIRMED',
      transactionHash: '0xhash',
    });
    expect(fills[0]!.instrument.ticker).toBe('559652');
    expect(fills[1]).toMatchObject({
      fillId: 'trade-2',
      venueOrderId: '0xorderM',
      side: 'sell',
      qty: 4,
      price: 0.4,
      notional: 1.6,
    });
    expect(fills[1]!.instrument.ticker).toBe('559652.1');
    const request = mock.requests.find((item) => item.url.pathname === '/data/trades')!;
    expect(request.url.searchParams.get('maker_address')).toBe(TEST_ADDRESS);
  });

  it('passes optional trade filters and stops on the terminal cursor', async () => {
    const handler: MockHandler = (request) => {
      if (request.url.pathname === '/data/trades') return { status: 200, body: { data: [], next_cursor: 'LTE=' } };
      return MARKET_HANDLER(request);
    };
    const { executor, mock } = makeExecutor(handler);
    await executor.listFills(ACCOUNT, { conditionId: CONDITION, assetId: '101', after: 100, before: 200 });
    const request = mock.requests.find((item) => item.url.pathname === '/data/trades')!;
    expect(request.url.searchParams.get('market')).toBe(CONDITION);
    expect(request.url.searchParams.get('asset_id')).toBe('101');
    expect(request.url.searchParams.get('after')).toBe('100');
    expect(request.url.searchParams.get('before')).toBe('200');
  });
});

it.each([
  { data: [{ token_id: 'invalid', current_size: 1 }], pagination: { has_more: false } },
  { data: [], pagination: { has_more: true } },
  { data: [], pagination: { has_more: true, next_cursor: 'same' } },
])('refuses to publish an incomplete position snapshot %j', async (body) => {
  const { executor } = makeExecutor(({ url }) => url.pathname === '/balance-allowance'
    ? { status: 200, body: { balance: '7000000' } } : { status: 200, body });
  await expect(executor.snapshot!(ACCOUNT)).rejects.toMatchObject({ code: 'venue-error' });
});
