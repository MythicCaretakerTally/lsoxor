// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance COIN-M 永续执行器。
 *
 * 这一份用例只钉 DAPI 自己的协议事实:路径是 `/dapi/v1/*`、账户快照从
 * `assets[]`/`positions[]` 读、仓位数量是「张」、testnet 与 live 的 origin 分开。
 * 签名/过滤器/状态映射属于 {@link ../src/host/binance-rest.ts},不在里重复。
 *
 * @module tests/host/trading/binance-coinm
 */

import { describe, expect, it } from 'vitest';
import {
  binanceCoinmCredentialPrefix,
  binanceCoinmInstrument,
  binanceCoinmSymbol,
  createBinanceCoinmExecutor,
} from '../src/host/binance-coinm.ts';
import type { BinanceFetch, BinanceFetchResponse } from '../src/host/binance-rest.ts';
import type { TradingAccount } from '../../../packages/dsh-invest/src/shared/trading/index.ts';
import { expectExecutionFailure } from './helpers.ts';

function account(mode: TradingAccount['mode'] = 'testnet'): TradingAccount {
  return {
    id: 'cm1', label: 'binance coinm', executorId: 'live:binance:inverse-btc', mode,
    defaultRiskRuleId: 'full-access', state: 'connected', createdAt: 1, updatedAt: 1,
  } as TradingAccount;
}

const intent = {
  clientOrderId: 'cm-limit', executorSessionId: 'r1', accountId: 'cm1', instrument: { venue: 'binance', market: 'inverse-btc', ticker: 'BTC/USD:BTC' },
  side: 'buy' as const, type: 'limit' as const, qty: 2, limitPrice: 60_000, basis: 'sig',
};

interface Call {
  url: string;
  init?: { method?: string; headers?: Record<string, string> };
}

function reply(body: unknown, status = 200): BinanceFetchResponse {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

const EXCHANGE_INFO = {
  symbols: [{
    symbol: 'BTCUSD_PERP',
    contractSize: '100',
    filters: [
      { filterType: 'LOT_SIZE', stepSize: '1', minQty: '1' },
      { filterType: 'PRICE_FILTER', tickSize: '0.1' },
      { filterType: 'MIN_NOTIONAL', notional: '100' },
    ],
  }, { symbol: 'ETHUSD_PERP', contractSize: 10 }],
};

function exchange(
  routes: Record<string, (url: string, init?: { method?: string }) => BinanceFetchResponse>,
  calls: Call[] = [],
): { fetch: BinanceFetch; calls: Call[] } {
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, ...(init === undefined ? {} : { init }) });
      const path = new URL(url).pathname;
      const handler = routes[path];
      if (handler === undefined) throw new Error(`unexpected path ${path}`);
      return handler(url, init);
    },
  };
}

const testnetCreds = {
  BINANCE_COINM_TESTNET_API_KEY: 'key',
  BINANCE_COINM_TESTNET_API_SECRET: 'secret',
};

describe('Binance COIN-M 永续执行器', () => {
  it('声明执行器身份、模式与独立凭据前缀', () => {
    const executor = createBinanceCoinmExecutor({ env: {}, fetch: async () => reply({}) });
    expect(executor.id).toBe('binance');
    expect(executor.modes).toEqual(['testnet', 'live']);
    expect(executor.market).toBe('perp');
    // 合并后只有一个行情身份；注册表的执行器 id 由 manifest 给。
    expect(executor.venue).toBe('binance');
    expect(executor.orderTypes).toEqual(['limit', 'market']);
    expect(executor.credentialFields?.map((field) => field.key)).toEqual(['apiKey', 'apiSecret']);
    expect(binanceCoinmCredentialPrefix(account('testnet'))).toBe('BINANCE_COINM_TESTNET');
    expect(binanceCoinmCredentialPrefix(account('live'))).toBe('BINANCE_COINM');
  });

  it('DAPI 合约符号与 venue 标的互转,不把币本位写成 USDT-M', () => {
    expect(binanceCoinmSymbol('BTC/USD:BTC')).toBe('BTCUSD_PERP');
    expect(binanceCoinmSymbol('BTC/USD:BTC-250328')).toBe('BTCUSD_250328');
    expect(binanceCoinmSymbol('BTC/USD')).toBe('BTCUSD_PERP');
    expect(binanceCoinmInstrument('BTCUSD_PERP')).toBe('BTC/USD:BTC');
    expect(binanceCoinmInstrument('BTCUSD_250328')).toBe('BTC/USD:BTC-250328');
    expect(binanceCoinmInstrument('WEIRD')).toBe('WEIRD');
  });

  it('testnet 限价单走 testnet.binancefuture.com 的 /dapi/v1/order', async () => {
    const { fetch, calls } = exchange({
      '/dapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/dapi/v1/order': () => reply({
        orderId: 31, status: 'FILLED', executedQty: '2', avgPrice: '60000', cumBase: '0.0033',
      }),
    });
    const executor = createBinanceCoinmExecutor({ env: testnetCreds, fetch, now: () => 1000 });
    await expect(executor.previewOrder!({ ...intent, qty: 2.9, limitPrice: 60_000.05 }, account('testnet')))
      .resolves.toMatchObject({ qty: 2, price: 60000, issues: ['qty-invalid', 'price-invalid'] });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({
      clientOrderId: 'cm-limit', accountId: 'cm1', instrument: { venue: 'binance', market: 'inverse-btc', ticker: 'BTC/USD:BTC' }, side: 'buy',
      qty: 2, price: 60000, notional: 200, at: 1000, venueOrderId: '31',
    });
    const post = calls.find((call) => call.init?.method === 'POST')!;
    expect(post.url.startsWith('https://testnet.binancefuture.com/dapi/v1/order?')).toBe(true);
    expect(post.init?.headers?.['X-MBX-APIKEY']).toBe('key');
    const query = new URL(post.url).searchParams;
    expect(query.get('symbol')).toBe('BTCUSD_PERP');
    expect(query.get('side')).toBe('BUY');
    expect(query.get('type')).toBe('LIMIT');
    expect(query.get('timeInForce')).toBe('GTC');
    expect(query.get('quantity')).toBe('2');
    expect(query.get('price')).toBe('60000.0');
    expect(query.get('newOrderRespType')).toBe('RESULT');
    expect(query.get('newClientOrderId')).toBe('cm-limit');
    expect(query.get('signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('市价单也走 /dapi/v1/order,不带 price/timeInForce', async () => {
    const exchanges = { ...EXCHANGE_INFO };
    const { fetch, calls } = exchange({
      '/dapi/v1/exchangeInfo': () => reply(exchanges),
      '/dapi/v1/order': () => reply({
        orderId: 32, status: 'FILLED', executedQty: '3', avgPrice: '60000', cumBase: '0.005',
      }),
    });
    const executor = createBinanceCoinmExecutor({ env: testnetCreds, fetch, now: () => 1 });
    await expect(executor.place({
      clientOrderId: 'cm-market', executorSessionId: 'r1', accountId: 'cm1', instrument: { venue: 'binance', market: 'inverse-btc', ticker: 'BTC/USD:BTC' },
      side: 'sell', type: 'market', qty: 3, referencePrice: 60_000, basis: 'sig',
    }, account('testnet'))).resolves.toMatchObject({ qty: 3, price: 60000, notional: 300 });

    const post = calls.find((call) => call.init?.method === 'POST')!;
    const query = new URL(post.url).searchParams;
    expect(query.get('type')).toBe('MARKET');
    expect(query.get('quantity')).toBe('3');
    expect(query.has('price')).toBe(false);
    expect(query.has('timeInForce')).toBe(false);
  });

  it('未成交的限价单返回挂单,不谎报成交', async () => {
    const { fetch } = exchange({
      '/dapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/dapi/v1/order': () => reply({ orderId: 33, status: 'NEW', executedQty: '0' }),
    });
    const executor = createBinanceCoinmExecutor({ env: testnetCreds, fetch, now: () => 7 });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({
      resting: true, clientOrderId: 'cm-limit', qty: 2, price: 60000, filledQty: 0, venueOrderId: '33', createdAt: 7,
    });
  });

  it('明确拒绝条件单,不把 stopPrice 丢掉当普通限价单发', async () => {
    const executor = createBinanceCoinmExecutor({ env: testnetCreds, fetch: async () => reply({}) });
    await expectExecutionFailure(executor.place({ ...intent, stopPrice: 59_000 }, account('testnet')), 'not-covered', 'binance-coinm-conditional-unsupported');
  });

  it('账户快照读 /dapi/v1/account 的 assets[] 与 positions[],并结合 positionRisk', async () => {
    const { fetch, calls } = exchange({
      '/dapi/v1/account': () => reply({
        canTrade: true,
        assets: [{ asset: 'BTC', walletBalance: '0.5', marginBalance: '0.51' }],
        positions: [
          { symbol: 'BTCUSD_PERP', positionAmt: '2', entryPrice: '60000', positionSide: 'BOTH', leverage: '5', isolated: true },
          { symbol: 'ETHUSD_PERP', positionAmt: '-3', entryPrice: '3000', positionSide: 'BOTH', leverage: '3', isolated: false },
          { symbol: 'SOLUSD_PERP', positionAmt: '0', entryPrice: '0' },
        ],
      }),
      '/dapi/v1/positionRisk': () => reply([
        { symbol: 'BTCUSD_PERP', positionSide: 'BOTH', markPrice: '61000', liquidationPrice: '55000', leverage: '5', marginType: 'isolated' },
        { symbol: 'ETHUSD_PERP', positionSide: 'BOTH', markPrice: '2900', liquidationPrice: '0', leverage: '3', marginType: 'cross' },
      ]),
      '/dapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
    });
    const executor = createBinanceCoinmExecutor({ env: testnetCreds, fetch, now: () => 1 });
    await expect(executor.snapshot?.(account('testnet'))).resolves.toEqual({
      cash: 0.5,
      equity: 0.51,
      positions: [
        {
          instrument: { venue: 'binance', market: 'inverse-btc', ticker: 'BTC/USD:BTC' },
          qty: 2, avgPrice: 60000, markPrice: 61000, notional: 200,
          liquidationPrice: 55000, leverage: 5, marginMode: 'isolated',
        },
        {
          instrument: { venue: 'binance', market: 'inverse-btc', ticker: 'ETH/USD:ETH' },
          qty: -3, avgPrice: 3000, markPrice: 2900, notional: 30,
          leverage: 3, marginMode: 'cross',
        },
      ],
    });
    expect(calls.some((call) => call.url.startsWith('https://testnet.binancefuture.com/dapi/v1/account?'))).toBe(true);
    expect(calls.some((call) => call.url.startsWith('https://testnet.binancefuture.com/dapi/v1/positionRisk?'))).toBe(true);
  });

  it('币本位余额只投影 BTC 分账，缺少账户数据时拒绝快照', async () => {
    const { fetch } = exchange({
      '/dapi/v1/account': () => reply({
        assets: [
          { asset: 'BTC', walletBalance: '0.1', marginBalance: '0.11' },
          { asset: 'ETH', walletBalance: '0.2', marginBalance: '0.22' },
        ],
        positions: [],
      }),
      '/dapi/v1/positionRisk': () => reply([]),
    });
    const executor = createBinanceCoinmExecutor({ env: testnetCreds, fetch, now: () => 1 });
    await expect(executor.snapshot?.(account('testnet'))).resolves.toEqual({
      cash: expect.closeTo(0.1, 10),
      equity: expect.closeTo(0.11, 10),
      positions: [],
    });

    const empty = createBinanceCoinmExecutor({ env: testnetCreds, fetch: async () => reply(null) });
    await expect(empty.snapshot?.(account('testnet'))).rejects.toThrow(/snapshot/);
  });

  it('挂单/撤单/探活都走 DAPI 的裸数组与私有账户端点', async () => {
    const { fetch, calls } = exchange({
      '/dapi/v1/openOrders': () => reply([
        { clientOrderId: 'c1', symbol: 'BTCUSD_PERP' },
        null,
        { clientOrderId: 'c2', symbol: 'ETHUSD_PERP' },
      ]),
      '/dapi/v1/order': (_url, init) => init?.method === 'DELETE' ? reply({ status: 'CANCELED' }) : reply({}),
      '/dapi/v1/account': () => reply({ canTrade: true }),
    });
    const executor = createBinanceCoinmExecutor({ env: testnetCreds, fetch, now: () => 1 });
    await expect(executor.openOrders?.(account('testnet'))).resolves.toMatchObject([
      { clientOrderId: 'c1', symbol: 'BTCUSD_PERP', instrument: { venue: 'binance', ticker: 'BTC/USD:BTC', market: 'inverse-btc' } },
      { clientOrderId: 'c2', symbol: 'ETHUSD_PERP', instrument: { venue: 'binance', ticker: 'ETH/USD:ETH', market: 'inverse-btc' } },
    ]);
    await expect(executor.cancel?.(account('testnet'), 'c2')).resolves.toBe(true);
    const cancel = calls.find((call) => call.init?.method === 'DELETE')!;
    expect(new URL(cancel.url).pathname).toBe('/dapi/v1/order');
    expect(new URL(cancel.url).searchParams.get('symbol')).toBe('ETHUSD_PERP');
    await expect(executor.cancel?.(account('testnet'), 'missing')).resolves.toBe(false);
    await expect(executor.probe?.(account('testnet'))).resolves.toEqual({ state: 'connected' });
  });

  it('live 用 dapi.binance.com,testnet 用 testnet.binancefuture.com,两边凭据不串', async () => {
    const urls: string[] = [];
    const fetch: BinanceFetch = async (url, init) => {
      urls.push(url);
      const path = new URL(url).pathname;
      if (path === '/dapi/v1/exchangeInfo') return reply(EXCHANGE_INFO);
      if (path === '/dapi/v1/order') return reply({ status: 'FILLED', executedQty: '2', avgPrice: '60000', cumBase: '0.0033' });
      return reply({ canTrade: true });
    };
    const live = createBinanceCoinmExecutor({
      env: { BINANCE_COINM_API_KEY: 'live-key', BINANCE_COINM_API_SECRET: 'live-secret' },
      fetch,
      now: () => 1,
    });
    await live.place(intent, account('live'));
    expect(urls.some((url) => url.startsWith('https://dapi.binance.com/dapi/v1/order?'))).toBe(true);

    const testnet = createBinanceCoinmExecutor({ env: testnetCreds, fetch, now: () => 1 });
    await testnet.place(intent, account('testnet'));
    expect(urls.some((url) => url.startsWith('https://testnet.binancefuture.com/dapi/v1/order?'))).toBe(true);
  });

  it('时钟偏移(-1021)时按 DAPI 路径对时,不会去打 /api/v3/time', async () => {
    const urls: string[] = [];
    let orders = 0;
    const executor = createBinanceCoinmExecutor({
      env: testnetCreds,
      now: () => 1000,
      fetch: async (url) => {
        urls.push(url);
        const path = new URL(url).pathname;
        if (path === '/dapi/v1/time') return reply({ serverTime: 9000 });
        if (path === '/dapi/v1/exchangeInfo') return reply(EXCHANGE_INFO);
        orders += 1;
        if (orders === 1) return reply({ code: -1021, msg: 'Timestamp for this request is outside of the recvWindow.' }, 400);
        return reply({ orderId: 41, status: 'FILLED', executedQty: '2', avgPrice: '60000', cumBase: '0.0033' });
      },
    });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({ qty: 2 });
    expect(urls.some((url) => new URL(url).pathname === '/dapi/v1/time')).toBe(true);
    expect(urls.some((url) => new URL(url).pathname === '/api/v3/time')).toBe(false);
    const retried = urls.filter((url) => new URL(url).pathname === '/dapi/v1/order').at(-1)!;
    expect(new URL(retried).searchParams.get('timestamp')).toBe('9000');
  });

  it('快照与挂单需要凭据', async () => {
    const executor = createBinanceCoinmExecutor({ env: {}, fetch: async () => reply({}) });
    await expectExecutionFailure(executor.snapshot?.(account('testnet')), 'unauthorized', 'binance-credentials-missing');
    await expectExecutionFailure(executor.openOrders?.(account('testnet')), 'unauthorized', 'binance-credentials-missing');
    await expectExecutionFailure(executor.cancel?.(account('testnet'), 'c1'), 'unauthorized', 'binance-credentials-missing');
  });
});

describe('执行面封闭码', () => {
  it('空 symbol 映射到 not-covered（私有串留在 message）', async () => {
    const executor = createBinanceCoinmExecutor({ env: testnetCreds, fetch: async () => reply({}) });
    await expectExecutionFailure(
      executor.place({ ...intent, instrument: { venue: 'binance', market: 'inverse-btc', ticker: '' } }, account('testnet')),
      'not-covered',
      'binance-coinm-symbol-missing',
    );
  });

});

describe('反向计价', () => {
  it('面值贯穿票据、预览、风控、部分成交、改单与同步', async () => {
    const { fetch, calls } = exchange({
      '/dapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/dapi/v1/order': (_url, init) => init?.method === 'POST'
        ? reply({ orderId: 45, status: 'PARTIALLY_FILLED', executedQty: '1', avgPrice: '59000', cumBase: '0.00169' })
        : reply({ orderId: 45, status: 'FILLED', executedQty: '2', avgPrice: '59495.798' }),
      '/dapi/v1/userTrades': () => reply([
        { id: 2, orderId: 45, qty: '1', price: '60000' },
        { id: 1, orderId: 45, qty: '1', price: '59000' },
      ]),
    });
    const ex = createBinanceCoinmExecutor({ env: testnetCreds, fetch });
    const acct = account();
    await expect(ex.orderForm!({ account: acct, ticker: 'BTCUSD_PERP' })).resolves.toMatchObject({
      currency: 'USD', quantity: { unit: 'contract', inverse: true, contractSize: 100 }, settlement: { currency: 'BTC' },
    });
    await expect(ex.previewOrder!(intent, acct)).resolves.toMatchObject({ notional: 200 });
    expect(await ex.riskNotional!('BTCUSD_PERP', 'buy', 2, 60000, acct)).toBe(200);
    await expect(ex.place({ ...intent, timeInForce: 'IOC' }, acct)).resolves.toMatchObject({
      resting: true, filledQty: 1, filledPrice: 59000, filledNotional: 100,
    });
    expect(new URL(calls.find(c => c.init?.method === 'POST')!.url).searchParams.get('timeInForce')).toBe('IOC');
    const order = { ...intent, resting: true as const, filledQty: 1, filledNotional: 100, price: 60000, createdAt: 1 };
    const result = { filledQty: 2, filledNotional: 200, incrementalPrice: 60000 };
    await expect(ex.orderStatus!(acct, order)).resolves.toMatchObject(result);
    await expect(ex.modify!(acct, order, { price: 60100 })).resolves.toMatchObject(result);
  });

  it('查不到面值不能借另一标的规格，失败后允许重查，非法步长不出站', async () => {
    let ok = false;
    const { fetch, calls } = exchange({
      '/dapi/v1/exchangeInfo': () => reply(ok ? EXCHANGE_INFO : { symbols: [EXCHANGE_INFO.symbols[1]] }),
    });
    const ex = createBinanceCoinmExecutor({ env: testnetCreds, fetch });
    await expect(ex.previewOrder!(intent, account())).rejects.toThrow(/contract-size/);
    await expect(ex.place(intent, account())).rejects.toThrow(/contract-size/);
    ok = true;
    await expect(ex.place({ ...intent, qty: 1.1 }, account())).rejects.toThrow(/precision/);
    await expect(ex.place({ ...intent, limitPrice: 59999.99 }, account())).rejects.toThrow(/precision/);
    await expect(ex.place({ ...intent, postOnly: true }, account())).rejects.toThrow(/unsupported/);
    expect(calls.every(c => c.init?.method === 'GET')).toBe(true);
  });
});
