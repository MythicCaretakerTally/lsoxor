// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { binanceCredentialPrefix, createBinanceExecutor, type BinanceFetch } from '../src/host/binance-spot.ts';
import { upstreamTickerOf } from '../src/shared/market.ts';
import { DEFAULT_RISK_LIMITS, type TradingAccount } from '../../../packages/dsh-invest/src/shared/trading/index.ts';
import { expectExecutionFailure } from './helpers.ts';

function account(mode: TradingAccount['mode'] = 'testnet', credentialRef?: { testnet?: string; live?: string }): TradingAccount {
  return {
    id: 'a1', label: 'binance', executorId: 'binance', mode,
    ...(credentialRef === undefined ? {} : { credentialRef }),
    limits: DEFAULT_RISK_LIMITS, defaultRiskRuleId: 'full-access',  state: 'connected', createdAt: 1, updatedAt: 1,
  } as TradingAccount;
}

const intent = {
  clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
  side: 'buy' as const, type: 'limit' as const, qty: 0.01, limitPrice: 60_000, basis: 'sig',
};

function reply(body: unknown, status = 200): { ok: boolean; status: number; json(): Promise<unknown> } {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

describe('Binance Spot executor', () => {
  it('maps symbols and credential prefixes', () => {
    expect(upstreamTickerOf({ ticker: 'BTC/USDT', market: 'spot' })).toBe('BTCUSDT');
    expect(binanceCredentialPrefix(account('testnet'))).toBe('BINANCE_TESTNET');
    expect(binanceCredentialPrefix(account('live'))).toBe('BINANCE');
    expect(binanceCredentialPrefix(account('live', { live: 'MY_KEY' }))).toBe('MY_KEY');
    expect(binanceCredentialPrefix(account('testnet', { testnet: '' }))).toBe('BINANCE_TESTNET');
  });

  it('places a signed testnet limit order and returns a fill', async () => {
    const calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string> } }> = [];
    const fetchImpl: BinanceFetch = async (url, init) => {
      calls.push({ url, init });
      return reply({ orderId: 7, status: 'FILLED', executedQty: '0.01', cummulativeQuoteQty: '600', fills: [{ price: '60000', commission: '0.00001', commissionAsset: 'BTC' }] });
    };
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'key', BINANCE_TESTNET_API_SECRET: 'secret' },
      fetch: fetchImpl, now: () => 1000,
    });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({
      clientOrderId: 'c1', qty: 0.01, price: 60000, notional: 600, feeNotional: expect.closeTo(0.6, 10), at: 1000, venueOrderId: '7',
    });
    const call = calls.find((entry) => entry.init?.method === 'POST')!;
    expect(call.url.startsWith('https://testnet.binance.vision/api/v3/order?')).toBe(true);
    expect(call.init?.method).toBe('POST');
    expect(call.init?.headers?.['X-MBX-APIKEY']).toBe('key');
    const query = new URL(call.url).searchParams;
    const signature = query.get('signature')!;
    query.delete('signature');
    const expected = createHmac('sha256', 'secret').update(query.toString()).digest('hex');
    expect(signature).toBe(expected);
    expect(query.get('newClientOrderId')).toBe('c1');
    expect(query.get('timeInForce')).toBe('GTC');
  });

  it('places a stop-limit with trigger and IOC', async () => {
    const calls: Array<{ url: string; init?: { method?: string } }> = [];
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'key', BINANCE_TESTNET_API_SECRET: 'secret' },
      fetch: async (url, init) => {
        calls.push({ url, init });
        return reply({ orderId: 11, status: 'NEW', executedQty: '0', cummulativeQuoteQty: '0' });
      },
      now: () => 1000,
    });
    const resting = await executor.place({
      ...intent, clientOrderId: 'c-stop', limitPrice: 61_000, stopPrice: 60_500,
      timeInForce: 'IOC', stopKind: 'stop',
    }, account('testnet'));
    const query = new URL(calls.find((entry) => entry.init?.method === 'POST')!.url).searchParams;
    expect(query.get('type')).toBe('STOP_LOSS_LIMIT');
    expect(query.get('stopPrice')).toBe('60500');
    expect(query.get('price')).toBe('61000');
    expect(query.get('timeInForce')).toBe('IOC');
    expect(resting).toMatchObject({ resting: true, type: 'limit', entryType: 'stop-limit', triggerPrice: 60_500 });
  });

  it('places a post-only limit as LIMIT_MAKER', async () => {
    const calls: Array<{ url: string; init?: { method?: string } }> = [];
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'key', BINANCE_TESTNET_API_SECRET: 'secret' },
      fetch: async (url, init) => {
        calls.push({ url, init });
        return reply({ orderId: 12, status: 'NEW', executedQty: '0', cummulativeQuoteQty: '0' });
      },
      now: () => 1000,
    });
    await executor.place({ ...intent, clientOrderId: 'c-maker', postOnly: true }, account('testnet'));
    const query = new URL(calls.find((entry) => entry.init?.method === 'POST')!.url).searchParams;
    expect(query.get('type')).toBe('LIMIT_MAKER');
    expect(query.has('timeInForce')).toBe(false);
  });

  it('sends a MARKET order and reads the exchange fill', async () => {
    const calls: Array<{ url: string; init?: { method?: string } }> = [];
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'key', BINANCE_TESTNET_API_SECRET: 'secret' },
      fetch: async (url, init) => {
        calls.push({ url, init });
        return reply({
          orderId: 9, status: 'FILLED', executedQty: '0.01', cummulativeQuoteQty: '600.5',
          fills: [{ price: '60050', qty: '0.01', commission: '0.06', commissionAsset: 'USDT' }],
        });
      },
      now: () => 1000,
    });
    const fill = await executor.place({
      clientOrderId: 'c-market', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy', type: 'market', qty: 0.01, referencePrice: 60000, basis: 'sig',
    }, account('testnet'));
    const post = calls.find((entry) => entry.init?.method === 'POST')!;
    const query = new URL(post.url).searchParams;
    expect(query.get('type')).toBe('MARKET');
    expect(query.get('quantity')).toBe('0.01');
    expect(query.has('price')).toBe(false);
    expect(query.has('timeInForce')).toBe(false);
    expect(fill).toMatchObject({ qty: 0.01, price: 60050, notional: 600.5 });
  });

  it('reports a market order that did not fill without sending a cancel', async () => {
    const calls: Array<{ url: string; init?: { method?: string } }> = [];
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'key', BINANCE_TESTNET_API_SECRET: 'secret' },
      fetch: async (url, init) => {
        calls.push({ url, init });
        return reply({ status: 'PARTIALLY_FILLED', executedQty: '0', cummulativeQuoteQty: '0' });
      },
      now: () => 1000,
    });
    await expectExecutionFailure(executor.place({
      clientOrderId: 'c-market', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy', type: 'market', qty: 0.01, referencePrice: 60000, basis: 'sig',
    }, account('testnet')), 'rejected', 'binance-order-not-filled');
    expect(calls.some((entry) => entry.init?.method === 'DELETE')).toBe(false);
  });

  it('lets the risk rule, not the executor, decide a far market reference', async () => {
    const calls: string[] = [];
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'key', BINANCE_TESTNET_API_SECRET: 'secret' },
      fetch: async (url) => {
        calls.push(url);
        return url.includes('/ticker/price')
          ? reply({ price: '60000' })
          : reply({ status: 'FILLED', executedQty: '0.01', cummulativeQuoteQty: '600' });
      },
      now: () => 1000,
    });
    await expect(executor.place({
      clientOrderId: 'c-market', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy', type: 'market', qty: 0.01, referencePrice: 30000, basis: 'sig',
    }, account('testnet'))).resolves.toMatchObject({ qty: 0.01 });
    expect(calls.some((url) => url.includes('/api/v3/order'))).toBe(true);
  });

  it('accepts a market reference inside the exchange ticker band', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'key', BINANCE_TESTNET_API_SECRET: 'secret' },
      fetch: async (url) => url.includes('/ticker/price')
        ? reply({ price: '60000' })
        : reply({ status: 'FILLED', executedQty: '0.01', cummulativeQuoteQty: '600' }),
      now: () => 1000,
    });
    await expect(executor.place({
      clientOrderId: 'c-market', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy', type: 'market', qty: 0.01, referencePrice: 60000, basis: 'sig',
    }, account('testnet'))).resolves.toMatchObject({ qty: 0.01, price: 60000 });
  });

  it('reports the filled part of a partial market response', async () => {
    const calls: Array<{ url: string; init?: { method?: string } }> = [];
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'key', BINANCE_TESTNET_API_SECRET: 'secret' },
      fetch: async (url, init) => {
        calls.push({ url, init });
        return reply({ status: 'PARTIALLY_FILLED', executedQty: '0.005', cummulativeQuoteQty: '300' });
      },
      now: () => 1000,
    });
    const fill = await executor.place({
      clientOrderId: 'c-market', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy', type: 'market', qty: 0.01, referencePrice: 60000, basis: 'sig',
    }, account('testnet'));
    expect(fill).toMatchObject({ qty: 0.005, price: 60000, notional: 300 });
    expect(calls.some((entry) => entry.init?.method === 'DELETE')).toBe(false);
  });

  it('uses the live base URL and a custom credential prefix', async () => {
    const urls: string[] = [];
    const executor = createBinanceExecutor({
      env: { MY_KEY_API_KEY: 'k', MY_KEY_API_SECRET: 's' },
      fetch: async (url) => { urls.push(url); return reply({ executedQty: '1', cummulativeQuoteQty: '2' }); },
      now: () => 1,
    });
    await executor.place({ ...intent, qty: 1, limitPrice: 2 }, account('live', { live: 'MY_KEY' }));
    expect(urls.some((url) => url.startsWith('https://api.binance.com/api/v3/order?'))).toBe(true);
  });

  it('prefers credentials supplied by the account store', async () => {
    const headers: string[] = [];
    const executor = createBinanceExecutor({
      env: {}, now: () => 1,
      credentials: {
        async read() { return { apiKey: 'stored-key', apiSecret: 'stored-secret' }; },
        async write() {},
        async remove() {},
      },
      fetch: async (_url, init) => {
        if (init?.method === 'POST') headers.push(init.headers?.['X-MBX-APIKEY'] ?? '');
        return reply({ status: 'FILLED', executedQty: '0.01', cummulativeQuoteQty: '600' });
      },
    });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({ qty: 0.01 });
    expect(headers).toEqual(['stored-key']);
  });

  it('rejects a missing credential but keeps an unfilled limit order as resting', async () => {
    const executor = createBinanceExecutor({ env: {}, fetch: async () => reply({}) });
    await expectExecutionFailure(executor.place(intent, account('testnet')), 'unauthorized', 'binance-credentials-missing');
    const unfilled = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => reply({ orderId: 21, status: 'NEW', executedQty: '0' }),
      now: () => 1000,
    });
    await expect(unfilled.place(intent, account('testnet'))).resolves.toMatchObject({
      resting: true, clientOrderId: 'c1', qty: 0.01, price: 60000, filledQty: 0, venueOrderId: '21', createdAt: 1000,
    });
  });

  it('normalizes quantity and price to exchange filters', async () => {
    let orderUrl = '';
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url, init) => {
        if (url.includes('/api/v3/exchangeInfo')) {
          return reply({ symbols: [{ filters: [
            { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
            { filterType: 'PRICE_FILTER', tickSize: '0.1' },
            { filterType: 'NOTIONAL', minNotional: '5' },
          ] }] });
        }
        orderUrl = url;
        return reply({ status: 'FILLED', executedQty: '0.012', cummulativeQuoteQty: '720' });
      },
    });
    await expect(executor.place({ ...intent, qty: 0.0123, limitPrice: 60000.05 }, account('testnet'))).resolves.toMatchObject({ qty: 0.012 });
    const query = new URL(orderUrl).searchParams;
    expect(query.get('quantity')).toBe('0.012');
    expect(query.get('price')).toBe('60000.0');
    await expectExecutionFailure(executor.place({ ...intent, qty: 0.0005, limitPrice: 60000 }, account('testnet')), 'rejected', 'binance-order-too-small');
  });

  it('floors to the exchange step without losing a step to binary float error', async () => {
    let orderUrl = '';
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => {
        if (url.includes('/api/v3/exchangeInfo')) {
          return reply({ symbols: [{ filters: [{ filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' }] }] });
        }
        orderUrl = url;
        return reply({ status: 'FILLED', executedQty: '1.9', cummulativeQuoteQty: '114000' });
      },
    });
    // 1.9 / 0.001 在二进制浮点里是 1899.999…;直接 floor 会少一个步长。
    await expect(executor.place({ ...intent, qty: 1.9 }, account('testnet'))).resolves.toMatchObject({ qty: 1.9 });
    expect(new URL(orderUrl).searchParams.get('quantity')).toBe('1.900');
  });

  it('handles integer exchange steps', async () => {
    let orderUrl = '';
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => {
        if (url.includes('/api/v3/exchangeInfo')) return reply({ symbols: [{ filters: [
          { filterType: 'LOT_SIZE', stepSize: '1', minQty: '1' },
          { filterType: 'PRICE_FILTER', tickSize: '1' },
        ] }] });
        orderUrl = url;
        return reply({ status: 'FILLED', executedQty: '1', cummulativeQuoteQty: '60000' });
      },
    });
    await expect(executor.place({ ...intent, qty: 1.9, limitPrice: 60000.9 }, account('testnet'))).resolves.toMatchObject({ qty: 1 });
    const query = new URL(orderUrl).searchParams;
    expect(query.get('quantity')).toBe('1');
    expect(query.get('price')).toBe('60000');
  });

  it('tolerates malformed exchange filters and enforces minNotional', async () => {
    let minNotional = '5';
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url, init) => {
        if (url.includes('/api/v3/exchangeInfo')) {
          return reply({ symbols: [{ filters: [
            null,
            { filterType: 'LOT_SIZE', minQty: '0.001' },
            { filterType: 'LOT_SIZE', stepSize: 'abc' },
            { filterType: 'LOT_SIZE', stepSize: '0' },
            { filterType: 'PRICE_FILTER' },
            { filterType: 'NOTIONAL', minNotional },
          ] }] });
        }
        if (init?.method === 'POST') return reply({ status: 'FILLED', executedQty: '0.01', cummulativeQuoteQty: '600' });
        return reply({ balances: [{}], openOrders: [] });
      },
    });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({ qty: 0.01 });
    minNotional = '1000';
    const strict = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url, init) => {
        if (url.includes('/api/v3/exchangeInfo')) return reply({ symbols: [{ filters: [{ filterType: 'NOTIONAL', minNotional: '1000' }] }] });
        if (init?.method === 'POST') return reply({ status: 'FILLED', executedQty: '0.01', cummulativeQuoteQty: '600' });
        return reply({});
      },
    });
    await expectExecutionFailure(strict.place(intent, account('testnet')), 'rejected', 'binance-order-too-small');
  });

  it('keeps a partially filled limit order resting with its filled part', async () => {
    const methods: string[] = [];
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (_url, init) => {
        methods.push(init?.method ?? 'GET');
        return reply({ status: 'PARTIALLY_FILLED', executedQty: '0.005', cummulativeQuoteQty: '300' });
      },
    });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({
      resting: true, filledQty: 0.005, filledNotional: 300, qty: 0.01, price: 60000,
    });
    expect(methods.filter((method) => method !== 'GET')).toEqual(['POST']);
  });

  it('surfaces a Binance API error', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => reply({ code: -2010, msg: 'insufficient balance' }, 400),
    });
    await expect(executor.place(intent, account('testnet'))).rejects.toThrow('binance-error--2010: insufficient balance');
  });

  it('reads balances as cash and priced positions', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => {
        if (url.includes('/api/v3/account')) {
          return reply({ balances: [{ asset: 'USDT', free: '100', locked: '0' }, { asset: 'BTC', free: '2', locked: '0' }] });
        }
        return reply({ symbol: 'BTCUSDT', price: '50' });
      },
    });
    await expect(executor.snapshot?.(account('testnet'))).resolves.toEqual({
      cash: 100,
      availableCash: 100,
      frozenCash: 0,
      positions: [{
        instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
        qty: 2, avgPrice: 50, markPrice: 50, notional: 100,
      }],
    });
  });

  it('lists and cancels an open order', async () => {
    const calls: string[] = [];
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url, init) => {
        calls.push(`${init?.method ?? 'GET'} ${url}`);
        if ((init?.method ?? 'GET') === 'DELETE') return reply({ status: 'CANCELED' });
        return reply({ openOrders: [{ clientOrderId: 'c1', symbol: 'BTCUSDT' }] });
      },
    });
    await expect(executor.openOrders?.(account('testnet'))).resolves.toMatchObject([{
      clientOrderId: 'c1', symbol: 'BTCUSDT',
      instrument: { venue: 'binance', ticker: 'BTC/USDT', market: 'spot' },
    }]);
    await expect(executor.cancel?.(account('testnet'), 'c1')).resolves.toBe(true);
    expect(calls.some((call) => call.startsWith('DELETE '))).toBe(true);
    await expect(executor.cancel?.(account('testnet'), 'missing')).resolves.toBe(false);
  });

  it('handles malformed upstream payloads', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url, init) => {
        if (init?.method === 'POST') return reply(undefined, 500);
        if (url.includes('/api/v3/openOrders')) return reply({ notOrders: [] });
        if (url.includes('/api/v3/ticker/price')) return reply({ price: 'not-a-number' });
        return reply({ balances: [{ asset: 'USDT' }, { asset: 'ETH', free: '1' }] });
      },
    });
    await expect(executor.snapshot?.(account('testnet'))).resolves.toEqual({ cash: 0, availableCash: 0, frozenCash: 0, positions: [] });
    await expect(executor.openOrders?.(account('testnet'))).resolves.toEqual([]);
    await expect(executor.place(intent, account('testnet'))).rejects.toThrow('binance-error-500: request failed');
  });

  it('skips a position when the ticker request fails', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => {
        if (url.includes('/api/v3/ticker/price')) return reply({ code: -1121, msg: 'bad symbol' }, 400);
        return reply({ balances: [{ asset: 'USDT', free: '5' }, { asset: 'ETH', free: '1' }] });
      },
    });
    await expect(executor.snapshot?.(account('testnet'))).resolves.toEqual({ cash: 5, availableCash: 5, frozenCash: 0, positions: [] });
  });

  it('reads numeric balances and ignores an uncancellable order', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => {
        if (url.includes('/api/v3/openOrders')) return reply({ openOrders: [{ clientOrderId: 'c1' }] });
        if (url.includes('/api/v3/ticker/price')) return reply({ price: 50 });
        return reply({ balances: [{ asset: 'USDT', free: 1, locked: 2 }, { asset: 'BTC', free: '1', locked: 0 }] });
      },
    });
    await expect(executor.snapshot?.(account('testnet'))).resolves.toMatchObject({ cash: 3 });
    await expect(executor.cancel?.(account('testnet'), 'c1')).resolves.toBe(false);
  });

  it('falls back to the status when the error body is not JSON', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => ({ ok: false, status: 503, async json() { throw new Error('not json'); } }),
    });
    await expect(executor.place(intent, account('testnet'))).rejects.toThrow('binance-error-503: request failed');
  });

  it('handles null and empty upstream bodies', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url, init) => {
        if (init?.method === 'POST') return reply(null);
        if (url.includes('/api/v3/openOrders')) return reply(null);
        return reply(null);
      },
    });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({ resting: true, filledQty: 0 });
    await expect(executor.openOrders?.(account('testnet'))).resolves.toEqual([]);
    await expect(executor.snapshot?.(account('testnet'))).resolves.toEqual({ cash: 0, positions: [] });
    const empty = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => reply({ balances: [null] }),
    });
    await expect(empty.snapshot?.(account('testnet'))).resolves.toEqual({ cash: 0, positions: [] });
  });

  it('falls back to the limit price and a null ticker', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url, init) => {
        if (init?.method === 'POST') return reply({ executedQty: '1' });
        if (url.includes('/api/v3/ticker/price')) return reply(null);
        return reply({ balances: [{ asset: 'USDT', free: '0' }, { asset: 'BTC', free: '1' }] });
      },
    });
    await expect(executor.place({ ...intent, qty: 1, limitPrice: 2 }, account('testnet'))).resolves.toMatchObject({ price: 2, notional: 2 });
    await expect(executor.snapshot?.(account('testnet'))).resolves.toEqual({ cash: 0, availableCash: 0, frozenCash: 0, positions: [] });
  });

  it('keeps a probe connected when withdrawals are enabled', async () => {
    // 我们不提现:一把还能提现的 Key 在交易上完全可用,不该被记成降级态。
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => url.includes('/sapi/v1/account/apiRestrictions')
        ? reply({ enableWithdrawals: true })
        : reply({ balances: [], canWithdraw: true }),
    });
    await expect(executor.probe?.(account('testnet'))).resolves.toMatchObject({ state: 'connected' });
  });

  it('reports read-only and withdrawal-enabled API keys', async () => {
    const readOnly = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => url.includes('/sapi/v1/account/apiRestrictions') ? reply({}) : reply({ balances: [], canTrade: false }),
    });
    await expect(readOnly.probe?.(account('testnet'))).resolves.toMatchObject({ state: 'read-only' });
    const withdrawing = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => url.includes('/sapi/v1/account/apiRestrictions') ? reply({}) : reply({ balances: [], canWithdraw: true }),
    });
    await expect(withdrawing.probe?.(account('testnet'))).resolves.toMatchObject({ state: 'connected' });
  });

  it('keeps a probe connected when the restrictions endpoint is unavailable', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => { if (url.includes('/sapi/')) throw new Error('no sapi'); return reply({ balances: [] }); },
    });
    await expect(executor.probe?.(account('testnet'))).resolves.toMatchObject({ state: 'connected' });
  });

  it('falls back when the probe throws a non-error', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => { throw 'offline'; },
    });
    await expect(executor.probe?.(account('testnet'))).resolves.toMatchObject({ state: 'unreachable', message: 'binance probe failed' });
    await expect(executor.reconcile?.(account('testnet'))).resolves.toMatchObject({ ok: false, message: 'binance reconcile failed' });
  });

  it('requires credentials for snapshots and order queries', async () => {
    const executor = createBinanceExecutor({ env: {}, fetch: async () => reply({}) });
    await expectExecutionFailure(executor.snapshot?.(account('testnet')), 'unauthorized', 'binance-credentials-missing');
    await expectExecutionFailure(executor.openOrders?.(account('testnet')), 'unauthorized', 'binance-credentials-missing');
    await expectExecutionFailure(executor.cancel?.(account('testnet'), 'c1'), 'unauthorized', 'binance-credentials-missing');
  });

  it('probes, reconciles and explains missing credentials', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => reply({ balances: [] }),
    });
    await expect(executor.probe?.(account('testnet'))).resolves.toEqual({ state: 'connected' });
    await expect(executor.reconcile?.(account('testnet'))).resolves.toEqual({ ok: true });
    const missing = createBinanceExecutor({ env: {}, fetch: async () => reply({}) });
    await expect(missing.probe?.(account('testnet'))).resolves.toMatchObject({ state: 'unauthorized' });
    await expect(missing.reconcile?.(account('testnet'))).resolves.toMatchObject({ ok: false });
    const unreachable = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => { throw new Error('offline'); },
    });
    await expect(unreachable.probe?.(account('testnet'))).resolves.toMatchObject({ state: 'unreachable' });
    await expect(unreachable.reconcile?.(account('testnet'))).resolves.toMatchObject({ ok: false, message: 'offline' });
  });

  it('queries a resting order and sums fees from myTrades', async () => {
    const urls: string[] = [];
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => {
        urls.push(url);
        if (url.includes('/api/v3/myTrades')) {
          return reply([{ commission: '0.01', commissionAsset: 'USDT', price: '60000' }, { commission: '0.000001', commissionAsset: 'BTC', price: '60000' }]);
        }
        return reply({ orderId: 31, status: 'PARTIALLY_FILLED', executedQty: '0.005', cummulativeQuoteQty: '300' });
      },
    });
    await expect(executor.orderStatus?.(account('testnet'), {
      resting: true, clientOrderId: 'c1', accountId: 'a1',
      instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy', type: 'limit', qty: 0.01, price: 60000, filledQty: 0, createdAt: 1,
    })).resolves.toMatchObject({ status: 'partial', filledQty: 0.005, filledNotional: 300, feeNotional: expect.closeTo(0.07, 10), venueOrderId: '31' });
    expect(urls.some((url) => url.includes('orderId=31'))).toBe(true);
  });

  it('leaves the fee unknown for a resting order with no trades', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => url.includes('/myTrades')
        ? reply([{ commission: '0.01', commissionAsset: 'BNB', price: '60000' }])
        : reply({ status: 'NEW', executedQty: '0' }),
    });
    await expect(executor.orderStatus?.(account('testnet'), {
      resting: true, clientOrderId: 'c1', accountId: 'a1',
      instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy', type: 'limit', qty: 0.01, price: 60000, filledQty: 0, createdAt: 1,
    })).resolves.toMatchObject({ status: 'open', filledQty: 0, filledNotional: 0 });
  });

  it('survives a failing trades lookup and an unknown status', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => {
        if (url.includes('/myTrades')) throw new Error('offline');
        return reply({ orderId: 41, status: 'SOMETHING_NEW', executedQty: '0.002', cummulativeQuoteQty: '120' });
      },
    });
    const status = await executor.orderStatus?.(account('testnet'), {
      resting: true, clientOrderId: 'c1', accountId: 'a1',
      instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy', type: 'limit', qty: 0.01, price: 60000, filledQty: 0, createdAt: 1,
    });
    expect(status).toMatchObject({ status: 'unknown', filledQty: 0.002, venueOrderId: '41' });
    expect(status?.feeNotional).toBeUndefined();
  });

  it('keeps a resting order without an exchange order id and without a convertible fee', async () => {
    const resting = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => reply({ status: 'NEW', executedQty: '0' }),
      now: () => 1000,
    });
    await expect(resting.place(intent, account('testnet'))).resolves.toMatchObject({ resting: true, filledQty: 0 });
    await expect(resting.place(intent, account('testnet'))).resolves.not.toHaveProperty('venueOrderId');

    const bnbFee = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => reply({
        status: 'FILLED', executedQty: '0.01', cummulativeQuoteQty: '600',
        fills: [{ price: '60000', commission: '1', commissionAsset: 'BNB' }],
      }),
      now: () => 1000,
    });
    const fill = await bnbFee.place(intent, account('testnet')) as Record<string, unknown>;
    expect(fill['feeNotional']).toBeUndefined();
  });

  it('skips the trade lookup when the status has no exchange order id', async () => {
    const urls: string[] = [];
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async (url) => {
        urls.push(url);
        return reply({ status: 'PARTIALLY_FILLED', executedQty: '0.005', cummulativeQuoteQty: '300' });
      },
    });
    await expect(executor.orderStatus?.(account('testnet'), {
      resting: true, clientOrderId: 'c1', accountId: 'a1',
      instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy', type: 'limit', qty: 0.01, price: 60000, filledQty: 0, createdAt: 1,
    })).resolves.toMatchObject({ status: 'partial' });
    expect(urls.some((url) => url.includes('/myTrades'))).toBe(false);
  });

  it('maps a canceled or rejected order status', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => reply({ status: 'CANCELED', executedQty: '0' }),
    });
    const order = {
      resting: true as const, clientOrderId: 'c1', accountId: 'a1',
      instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy' as const, type: 'limit' as const, qty: 0.01, price: 60000, filledQty: 0, createdAt: 1,
    };
    await expect(executor.orderStatus?.(account('testnet'), order)).resolves.toMatchObject({ status: 'canceled' });
    const rejected = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => reply({ status: 'REJECTED', executedQty: '0' }),
    });
    await expect(rejected.orderStatus?.(account('testnet'), order)).resolves.toMatchObject({ status: 'rejected' });
  });

  it('falls back to the recorded venue id and rejects a status query without credentials', async () => {
    const executor = createBinanceExecutor({
      env: { BINANCE_TESTNET_API_KEY: 'k', BINANCE_TESTNET_API_SECRET: 's' },
      fetch: async () => reply({ status: 'FILLED', executedQty: '0.01', cummulativeQuoteQty: '600' }),
    });
    await expect(executor.orderStatus?.(account('testnet'), {
      resting: true, clientOrderId: 'c1', accountId: 'a1',
      instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy', type: 'limit', qty: 0.01, price: 60000, filledQty: 0, venueOrderId: '77', createdAt: 1,
    })).resolves.toMatchObject({ status: 'filled', filledNotional: 600, venueOrderId: '77' });
    const missing = createBinanceExecutor({ env: {}, fetch: async () => reply({}) });
    await expectExecutionFailure(missing.orderStatus?.(account('testnet'), {
      resting: true, clientOrderId: 'c1', accountId: 'a1',
      instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      side: 'buy', type: 'limit', qty: 0.01, price: 60000, filledQty: 0, createdAt: 1,
    }), 'unauthorized', 'binance-credentials-missing');
  });
});
