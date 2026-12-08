// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance USDⓈ-M 永续执行器。
 *
 * 与现货执行器的差别只有两处是**协议**上的(端点前缀 `fapi`、订单响应字段
 * `cumQuote`/`avgPrice`),其余(签名、精度、错误映射)必须与现货一致 —— 所以
 * 这里重点钉住「永续特有的字段真的被读了吗」,而不是把签名再验一遍。
 * @module tests/host/trading/binance-futures
 */

import { describe, expect, it } from 'vitest';
import {
  binanceFuturesCredentialPrefix,
  createBinanceFuturesExecutor,
} from '../src/host/binance-futures.ts';
import { type BinanceFetch } from '../src/host/binance-spot.ts';
import { upstreamTickerOf } from '../src/shared/market.ts';
import type { BinanceFetchResponse } from '../src/host/binance-rest.ts';
import { DEFAULT_RISK_LIMITS, type TradingAccount } from '../../../packages/dsh-invest/src/shared/trading/index.ts';
import { expectExecutionFailure } from './helpers.ts';

function account(
  mode: TradingAccount['mode'] = 'testnet',
  credentialRef?: { testnet?: string; live?: string },
): TradingAccount {
  return {
    id: 'fut1', label: 'binance perpetual', executorId: 'live:binance:linear-usdt', mode,
    ...(credentialRef === undefined ? {} : { credentialRef }),
    defaultRiskRuleId: 'full-access',  state: 'connected', createdAt: 1, updatedAt: 1,
  } as TradingAccount;
}

const intent = {
  clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'fut1', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
  side: 'buy' as const, type: 'limit' as const, qty: 0.01, limitPrice: 60_000, basis: 'sig',
};

/** 一次 fetch 调用。 */
interface Call {
  url: string;
  init?: { method?: string; headers?: Record<string, string> };
}

function reply(body: unknown, status = 200): BinanceFetchResponse {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

/** 交易所信息的默认响应:永续的过滤器拼写(MIN_NOTIONAL 用 notional)。 */
const EXCHANGE_INFO = {
  symbols: [{
    symbol: 'BTCUSDT',
    filters: [
      { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
      { filterType: 'MARKET_LOT_SIZE', stepSize: '1', minQty: '1' },
      { filterType: 'PRICE_FILTER', tickSize: '0.1' },
      { filterType: 'MIN_NOTIONAL', notional: '5' },
    ],
  }],
};

/** 一个按路径分发的替身。 */
function exchange(routes: Record<string, (url: string, init?: { method?: string }) => BinanceFetchResponse>, calls: Call[] = []): { fetch: BinanceFetch; calls: Call[] } {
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

const creds = { BINANCE_FUTURES_TESTNET_API_KEY: 'key', BINANCE_FUTURES_TESTNET_API_SECRET: 'secret' };

describe('Binance USDⓈ-M 永续执行器', () => {
  it('声明永续执行器的模式、订单类型与凭据字段', () => {
    const executor = createBinanceFuturesExecutor({ env: {}, fetch: async () => reply({}) });
    expect(executor.id).toBe('binance');
    expect(executor.modes).toEqual(['testnet', 'live']);
    expect(executor.orderTypes).toEqual(['limit', 'market']);
    expect(executor.market).toBe('perp');
    expect(executor.credentialFields?.map((field) => field.key)).toEqual(['apiKey', 'apiSecret']);
  });

  it('复用 Binance 的符号写法,但凭据前缀是永续自己的', () => {
    expect(upstreamTickerOf({ ticker: 'BTC/USDT:USDT', market: 'linear-usdt' })).toBe('BTCUSDT');
    expect(binanceFuturesCredentialPrefix(account('testnet'))).toBe('BINANCE_FUTURES_TESTNET');
    expect(binanceFuturesCredentialPrefix(account('live'))).toBe('BINANCE_FUTURES');
    expect(binanceFuturesCredentialPrefix(account('live', { live: 'MY_FUT' }))).toBe('MY_FUT');
    expect(binanceFuturesCredentialPrefix(account('testnet', { testnet: '' }))).toBe('BINANCE_FUTURES_TESTNET');
  });

  it('在 testnet 上下签名限价单,按永续过滤器规整数量与价格', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/order': () => reply({
        orderId: 11, status: 'FILLED', executedQty: '0.012', avgPrice: '60000.0833', cumQuote: '720.001',
      }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1000 });
    const fill = await executor.place({ ...intent, qty: 0.0123, limitPrice: 60000.05 }, account('testnet'));
    expect(fill).not.toHaveProperty('feeNotional');
    expect(fill).toMatchObject({
      clientOrderId: 'c1', accountId: 'fut1',
      instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' }, side: 'buy',
      qty: 0.012, notional: 720.001, at: 1000, venueOrderId: '11',
    });

    const post = calls.find((call) => call.init?.method === 'POST')!;
    expect(post.url.startsWith('https://testnet.binancefuture.com/fapi/v1/order?')).toBe(true);
    expect(post.init?.headers?.['X-MBX-APIKEY']).toBe('key');
    const query = new URL(post.url).searchParams;
    expect(query.get('symbol')).toBe('BTCUSDT');
    expect(query.get('side')).toBe('BUY');
    expect(query.get('type')).toBe('LIMIT');
    expect(query.get('timeInForce')).toBe('GTC');
    expect(query.get('quantity')).toBe('0.012');
    expect(query.get('price')).toBe('60000.0');
    // 永续的 RESULT 响应才会带 cumQuote/avgPrice;ACK 只有一个 orderId。
    expect(query.get('newOrderRespType')).toBe('RESULT');
    expect(query.get('newClientOrderId')).toBe('c1');
    expect(query.get('reduceOnly')).toBeNull();
    expect(query.get('signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('结构化标的在发单前折成上游连写 symbol（USDⓈ-M 写法）', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/order': () => reply({ orderId: 14, status: 'FILLED', executedQty: '0.01', avgPrice: '60000', cumQuote: '600' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 3 });
    await executor.place({ ...intent, instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' } }, account('testnet'));

    const post = calls.find((call) => call.init?.method === 'POST')!;
    expect(new URL(post.url).searchParams.get('symbol')).toBe('BTCUSDT');
  });

  it('发单符号取自 intent.instrument.ticker', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/order': () => reply({ orderId: 15, status: 'FILLED', executedQty: '0.01', avgPrice: '60000', cumQuote: '600' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 4 });
    await executor.place({
      ...intent,
      instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTCUSDT' },
    }, account('testnet'));
    const post = calls.find((call) => call.init?.method === 'POST')!;
    expect(new URL(post.url).searchParams.get('symbol')).toBe('BTCUSDT');
  });

  it('市价单用 MARKET_LOT_SIZE,参考价偏离交给 risk rule', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/ticker/price': () => reply({ symbol: 'BTCUSDT', price: '60000' }),
      '/fapi/v1/order': () => reply({ orderId: 12, status: 'FILLED', executedQty: '1', avgPrice: '60000', cumQuote: '60000' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.place({
      clientOrderId: 'c-market', executorSessionId: 'r1', accountId: 'fut1', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
      side: 'sell', type: 'market', qty: 1.9, referencePrice: 60000, basis: 'sig',
    }, account('testnet'))).resolves.toMatchObject({ qty: 1, notional: 60000 });

    const post = calls.find((call) => call.init?.method === 'POST')!;
    const query = new URL(post.url).searchParams;
    expect(query.get('type')).toBe('MARKET');
    expect(query.get('quantity')).toBe('1');
    expect(query.has('price')).toBe(false);
    expect(query.has('timeInForce')).toBe(false);

  });

  it('按标的挑 exchangeInfo 里对应的那一行(永续回整张表,第一行永远是 BTC)', async () => {
    // 真实形状:?symbol= 被忽略,936 个标的按上架顺序排,BTCUSDT 在最前。
    const MULTI = {
      symbols: [
        {
          symbol: 'BTCUSDT',
          filters: [
            { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
            { filterType: 'PRICE_FILTER', tickSize: '0.1' },
            { filterType: 'MIN_NOTIONAL', notional: '50' },
          ],
        },
        {
          symbol: 'DOGEUSDT',
          filters: [
            { filterType: 'LOT_SIZE', stepSize: '1', minQty: '1' },
            { filterType: 'PRICE_FILTER', tickSize: '0.000010' },
            { filterType: 'MIN_NOTIONAL', notional: '5' },
          ],
        },
      ],
    };
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(MULTI),
      '/fapi/v1/order': () => reply({ orderId: 13, status: 'NEW', executedQty: '0', avgPrice: '0', cumQuote: '0' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 2 });
    await executor.place(
      { ...intent, instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'DOGE/USDT' }, qty: 300.9, limitPrice: 0.078349 },
      account('testnet'),
    );

    const post = calls.find((call) => call.init?.method === 'POST')!;
    const query = new URL(post.url).searchParams;
    expect(query.get('symbol')).toBe('DOGEUSDT');
    // 用 BTC 那一行会得到 0.301 与 0.1(甚至 0.0),并把 23 USDT 的单判成太小。
    expect(query.get('quantity')).toBe('300');
    expect(query.get('price')).toBe('0.078340');
  });

  it('ticker 读不到时市价单按参考价继续,不把行情故障当成拒单', async () => {
    const executor = createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      fetch: async (url) => {
        const path = new URL(url).pathname;
        if (path === '/fapi/v1/exchangeInfo') return reply(EXCHANGE_INFO);
        if (path === '/fapi/v1/ticker/price') throw new Error('ticker down');
        return reply({ status: 'FILLED', executedQty: '1', cumQuote: '60000' });
      },
    });
    await expect(executor.place({
      clientOrderId: 'c-market', executorSessionId: 'r1', accountId: 'fut1', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
      side: 'buy', type: 'market', qty: 1, referencePrice: 60000, basis: 'sig',
    }, account('testnet'))).resolves.toMatchObject({ qty: 1, notional: 60000 });
  });

  it('未成交的限价单成为挂单,不再发撤单', async () => {
    const methods: string[] = [];
    const executor = createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      fetch: async (url, init) => {
        methods.push(init?.method ?? 'GET');
        if (new URL(url).pathname === '/fapi/v1/exchangeInfo') return reply(EXCHANGE_INFO);
        return reply({ orderId: 12, status: 'NEW', executedQty: '0' });
      },
    });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({
      resting: true, clientOrderId: 'c1', qty: 0.01, price: 60000, filledQty: 0, venueOrderId: '12', createdAt: 1,
    });
    expect(methods).not.toContain('DELETE');
  });

  it('把 reduceOnly 原样交给交易所', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/order': () => reply({ status: 'FILLED', executedQty: '0.01', cumQuote: '600' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await executor.place({ ...intent, side: 'sell', reduceOnly: true }, account('testnet'));
    const query = new URL(calls.find((call) => call.init?.method === 'POST')!.url).searchParams;
    expect(query.get('reduceOnly')).toBe('true');
  });

  it('挂单保留交易所订单号,下单仍走 testnet 订单端点', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/order': () => reply({ orderId: 13, status: 'NEW', executedQty: '0' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({ resting: true, venueOrderId: '13' });
    const post = calls.find((call) => call.init?.method === 'POST')!;
    const query = new URL(post.url).searchParams;
    expect(post.url.startsWith('https://testnet.binancefuture.com/fapi/v1/order?')).toBe(true);
    expect(query.get('symbol')).toBe('BTCUSDT');
    expect(query.get('newClientOrderId')).toBe('c1');
    expect(calls.some((call) => call.init?.method === 'DELETE')).toBe(false);
  });

  it('部分成交的限价单带着已成交部分继续挂着', async () => {
    const { fetch } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/order': () => reply({ status: 'PARTIALLY_FILLED', executedQty: '0.005', cumQuote: '300' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({
      resting: true, filledQty: 0.005, filledNotional: 300, price: 60000,
    });
  });

  it('成交额按 cumQuote → cummulativeQuoteQty → avgPrice → 参考价 的顺序回退', async () => {
    const make = (body: Record<string, unknown>): ReturnType<typeof createBinanceFuturesExecutor> => createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      fetch: async (url) => new URL(url).pathname === '/fapi/v1/exchangeInfo'
        ? reply(EXCHANGE_INFO)
        : reply(body),
    });
    const intent2 = { ...intent, qty: 2, limitPrice: 50 };
    await expect(make({ status: 'FILLED', executedQty: '2', cummulativeQuoteQty: '100' }).place(intent2, account('testnet')))
      .resolves.toMatchObject({ qty: 2, price: 50, notional: 100 });
    await expect(make({ status: 'FILLED', executedQty: '2', avgPrice: '49' }).place(intent2, account('testnet')))
      .resolves.toMatchObject({ qty: 2, price: 49, notional: 98 });
    await expect(make({ status: 'FILLED', executedQty: '2' }).place(intent2, account('testnet')))
      .resolves.toMatchObject({ qty: 2, price: 50, notional: 100 });
  });

  it('响应带 fills 时按计价币/基础币把手续费折成名义金额', async () => {
    const { fetch } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/order': () => reply({
        status: 'FILLED', executedQty: '0.01', cumQuote: '600',
        fills: [
          { price: '60000', commission: '0.06', commissionAsset: 'USDT' },
          null,
          { price: '60000', commission: '0.00001', commissionAsset: 'BTC' },
        ],
      }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.place(intent, account('testnet'))).resolves.toMatchObject({
      feeNotional: expect.closeTo(0.66, 10),
    });
  });

  it('折不成计价币的佣金不编成 0', async () => {
    const { fetch } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/order': () => reply({
        status: 'FILLED', executedQty: '0.01', cumQuote: '600',
        fills: [{ price: '60000', commission: '0.06', commissionAsset: 'USDT' }, { commission: '1', commissionAsset: 'BNB' }],
      }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    const fill = await executor.place(intent, account('testnet')) as Record<string, unknown>;
    expect(fill['feeNotional']).toBeUndefined();
  });

  it('市价单没有 MARKET_LOT_SIZE 时退回 LOT_SIZE,非 USDT 计价不查 ticker', async () => {
    const urls: string[] = [];
    const executor = createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      fetch: async (url) => {
        urls.push(url);
        if (new URL(url).pathname === '/fapi/v1/exchangeInfo') {
          return reply({ symbols: [{ filters: [{ filterType: 'LOT_SIZE', stepSize: '0.01', minQty: '0.01' }] }] });
        }
        return reply({ status: 'FILLED', executedQty: '1.23', cumQuote: '73800' });
      },
    });
    await expect(executor.place({
      clientOrderId: 'c-market', executorSessionId: 'r1', accountId: 'fut1', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDC' },
      side: 'buy', type: 'market', qty: 1.239, referencePrice: 60000, basis: 'sig',
    }, account('testnet'))).resolves.toMatchObject({ qty: 1.23 });
    const post = urls.find((url) => url.includes('/fapi/v1/order?'))!;
    expect(new URL(post).searchParams.get('quantity')).toBe('1.23');
    expect(urls.some((url) => url.includes('/ticker/price'))).toBe(false);
  });

  it('按永续的 MIN_NOTIONAL.notional 拒绝过小的单', async () => {
    const { fetch } = exchange({
      '/fapi/v1/exchangeInfo': () => reply({ symbols: [{ filters: [{ filterType: 'MIN_NOTIONAL', notional: '1000' }] }] }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expectExecutionFailure(executor.place(intent, account('testnet')), 'rejected', 'binance-order-too-small');
  });

  it('读多空双向持仓,现金取钱包余额、权益取保证金余额', async () => {
    const { fetch } = exchange({
      '/fapi/v2/account': () => reply({
        totalWalletBalance: '1000',
        totalUnrealizedProfit: '15',
        totalMarginBalance: '1015',
        positions: [
          { symbol: 'BTCUSDT', positionAmt: '0.5', entryPrice: '60000', markPrice: '61000', unRealizedProfit: '500' },
          { symbol: 'ETHUSDT', positionAmt: '-2', entryPrice: '3000', markPrice: '2900', unRealizedProfit: '200' },
          { symbol: 'SOLUSDT', positionAmt: '0', entryPrice: '0', markPrice: '0' },
          { positionAmt: '1' },
        ],
      }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.snapshot?.(account('testnet'))).resolves.toEqual({
      cash: 1000,
      equity: 1015,
      unrealizedPnl: 15,
      positions: [
        {
          instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
          qty: 0.5, avgPrice: 60000, markPrice: 61000, notional: 30500,
        },
        {
          instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT' },
          qty: -2, avgPrice: 3000, markPrice: 2900, notional: 5800,
        },
      ],
    });
  });

  it('可用资金 / 保证金字段进快照；交易所没给的字段不出现', async () => {
    const { fetch } = exchange({
      '/fapi/v2/account': () => reply({
        totalWalletBalance: '1000',
        totalMarginBalance: '1015',
        totalUnrealizedProfit: '15',
        availableBalance: '900',
        totalInitialMargin: '115',
        totalMaintMargin: '40',
        positions: [],
      }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    const snapshot = await executor.snapshot?.(account('testnet'));
    expect(snapshot).toMatchObject({
      cash: 1000, equity: 1015, availableCash: 900, unrealizedPnl: 15, margin: 115, maintenanceMargin: 40,
    });
    expect(snapshot?.buyingPower).toBeUndefined();
    expect(snapshot?.realizedPnl).toBeUndefined();
  });

  it('权益缺失时用钱包余额加未实现盈亏,markPrice 缺失时退回开仓价', async () => {
    const { fetch } = exchange({
      '/fapi/v2/account': () => reply({
        totalWalletBalance: '100',
        totalUnrealizedProfit: '-5',
        positions: [
          { symbol: 'BTCUSDT', positionAmt: '0.001', entryPrice: '60000' },
          { symbol: 'ETHUSDT', positionAmt: 'x', entryPrice: '1', markPrice: '2' },
        ],
      }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.snapshot?.(account('testnet'))).resolves.toEqual({
      cash: 100,
      equity: 95,
      unrealizedPnl: -5,
      positions: [{
        instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
        qty: 0.001, avgPrice: 60000, markPrice: 60000, notional: 60,
      }],
    });
  });

  it('account 行不带 markPrice 时从 notional 还原标记价', async () => {
    const { fetch } = exchange({
      '/fapi/v2/account': () => reply({
        totalWalletBalance: '10',
        totalMarginBalance: '50',
        positions: [
          { symbol: 'BTCUSDT', positionAmt: '2', entryPrice: '100', notional: '240' },
          { symbol: 'ETHUSDT', positionAmt: '-2', entryPrice: '100', unrealizedProfit: '-40' },
        ],
      }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.snapshot?.(account('testnet'))).resolves.toEqual({
      cash: 10,
      equity: 50,
      positions: [
        {
          instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
          qty: 2, avgPrice: 100, markPrice: 120, notional: 240,
        },
        {
          instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT' },
          qty: -2, avgPrice: 100, markPrice: 120, notional: 240,
        },
      ],
    });
  });

  it('最多读 maxPositions 个仓位,认不出的符号原样保留', async () => {
    const responses: Record<string, unknown> = {
      totalWalletBalance: '1',
      totalMarginBalance: '1',
      positions: [
        { symbol: 'BTCUSDT', positionAmt: '1', entryPrice: '1', markPrice: '1' },
        { symbol: 'WEIRD', positionAmt: '2', entryPrice: '5', markPrice: '6' },
      ],
    };
    const make = (maxPositions?: number): ReturnType<typeof createBinanceFuturesExecutor> => createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      ...(maxPositions === undefined ? {} : { maxPositions }),
      fetch: async () => reply(responses),
    });
    await expect(make(1).snapshot?.(account('testnet'))).resolves.toMatchObject({
      positions: [{ instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' } }],
    });
    await expect(make().snapshot?.(account('testnet'))).resolves.toMatchObject({
      positions: [
        { instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' } },
        { instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'WEIRD' }, qty: 2, notional: 12 },
      ],
    });
  });

  it('快照、挂单与撤单都要求凭据', async () => {
    const executor = createBinanceFuturesExecutor({ env: {}, fetch: async () => reply({}) });
    await expectExecutionFailure(executor.snapshot?.(account('testnet')), 'unauthorized', 'binance-credentials-missing');
    await expectExecutionFailure(executor.openOrders?.(account('testnet')), 'unauthorized', 'binance-credentials-missing');
    await expectExecutionFailure(executor.cancel?.(account('testnet'), 'c1'), 'unauthorized', 'binance-credentials-missing');
  });

  it('列表与撤单走 fapi 的裸数组响应', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/openOrders': () => reply([
        { clientOrderId: 'c1', symbol: 'BTCUSDT' },
        null,
        { clientOrderId: 'c2', symbol: 'ETHUSDT' },
      ]),
      '/fapi/v1/order': (_url, init) => init?.method === 'DELETE' ? reply({ status: 'CANCELED' }) : reply({}),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.openOrders?.(account('testnet'))).resolves.toMatchObject([
      { clientOrderId: 'c1', symbol: 'BTCUSDT', instrument: { venue: 'binance', ticker: 'BTC/USDT:USDT', market: 'linear-usdt' } },
      { clientOrderId: 'c2', symbol: 'ETHUSDT', instrument: { venue: 'binance', ticker: 'ETH/USDT:USDT', market: 'linear-usdt' } },
    ]);
    await expect(executor.cancel?.(account('testnet'), 'c2')).resolves.toBe(true);
    const cancel = calls.find((call) => call.init?.method === 'DELETE')!;
    expect(new URL(cancel.url).searchParams.get('symbol')).toBe('ETHUSDT');
    await expect(executor.cancel?.(account('testnet'), 'missing')).resolves.toBe(false);
  });

  /*
   * 条件单在**另一本账**上：`/fapi/v1/openOrders` 与 `/fapi/v1/order` 都看不见它。
   * 下面三条钉住的是「两边都要认」—— 少任何一条，交易所侧真实存在的止损单都会
   * 在账本里变成隐形（`-4120` 那次留下的 `coid_543f5c4a34e5` 就是这样一直脏着的）。
   */
  it('挂单列表把条件单一起列出来,并归一化成账本认的字段', async () => {
    const { fetch } = exchange({
      '/fapi/v1/openOrders': () => reply([{ clientOrderId: 'c1', symbol: 'BTCUSDT' }]),
      '/fapi/v1/openAlgoOrders': () => reply([{
        algoId: 77, clientAlgoId: 'stop1', orderType: 'STOP', side: 'SELL',
        quantity: '0.010', price: '60100.0', triggerPrice: '60000.0', symbol: 'BTCUSDT',
      }]),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    const rows = await executor.openOrders?.(account('testnet'));
    expect(rows).toHaveLength(2);
    // 条件单必须带上核心读的那几个字段：clientOrderId / origQty / executedQty / orderId。
    expect(rows?.[1]).toMatchObject({
      clientOrderId: 'stop1', orderId: 77, status: 'NEW', type: 'STOP',
      origQty: '0.010', executedQty: '0', stopPrice: '60000.0',
    });
  });

  it('条件单能撤:普通挂单里没有时按 clientAlgoId 走撤单端点', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/openOrders': () => reply([]),
      '/fapi/v1/openAlgoOrders': () => reply([{ algoId: 77, clientAlgoId: 'stop1', symbol: 'BTCUSDT' }]),
      '/fapi/v1/algoOrder': (_url, init) => init?.method === 'DELETE' ? reply({ code: '200', msg: 'success' }) : reply({}),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.cancel?.(account('testnet'), 'stop1')).resolves.toBe(true);
    const del = calls.find((call) => call.init?.method === 'DELETE')!;
    expect(new URL(del.url).pathname).toBe('/fapi/v1/algoOrder');
    expect(new URL(del.url).searchParams.get('clientAlgoId')).toBe('stop1');
    // 不在任何一边的单子仍然要如实返回 false，不能假装撤成功。
    await expect(executor.cancel?.(account('testnet'), 'nope')).resolves.toBe(false);
  });

  it('查条件单状态:普通订单报 -2013 时回落到条件单账', async () => {
    const order = {
      resting: true as const, clientOrderId: 'stop1', accountId: 'fut1', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
      side: 'sell' as const, type: 'limit' as const, qty: 0.01, price: 60000, filledQty: 0, createdAt: 1,
    };
    const armed = createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      fetch: async (url) => new URL(url).pathname === '/fapi/v1/algoOrder'
        ? reply({ algoId: 77, clientAlgoId: 'stop1', algoStatus: 'NEW' })
        : reply({ code: -2013, msg: 'Order does not exist.' }, 400),
    });
    // 还没触发 → 仍算挂着的单。报 filled 会让账本提前把这条腿关掉。
    await expect(armed.orderStatus?.(account('testnet'), order)).resolves.toMatchObject({ status: 'open', filledQty: 0 });

    const canceled = createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      fetch: async (url) => new URL(url).pathname === '/fapi/v1/algoOrder'
        ? reply({ algoId: 77, clientAlgoId: 'stop1', algoStatus: 'CANCELED' })
        : reply({ code: -2013, msg: 'Order does not exist.' }, 400),
    });
    await expect(canceled.orderStatus?.(account('testnet'), order)).resolves.toMatchObject({ status: 'canceled' });
  });

  it('探活:缺凭据、只读 key、开启提现的 key、不可达', async () => {
    const missing = createBinanceFuturesExecutor({ env: {}, fetch: async () => reply({}) });
    await expect(missing.probe?.(account('testnet'))).resolves.toMatchObject({ state: 'unauthorized' });

    const readOnly = createBinanceFuturesExecutor({
      env: creds,
      fetch: async (url) => new URL(url).pathname === '/sapi/v1/account/apiRestrictions'
        ? reply({})
        : reply({ canTrade: false }),
    });
    await expect(readOnly.probe?.(account('testnet'))).resolves.toMatchObject({ state: 'read-only' });

    const withdrawing = createBinanceFuturesExecutor({
      env: creds,
      fetch: async (url) => new URL(url).pathname === '/sapi/v1/account/apiRestrictions'
        ? reply({ enableWithdrawals: true })
        : reply({ canTrade: true, canWithdraw: false }),
    });
    await expect(withdrawing.probe?.(account('testnet'))).resolves.toMatchObject({ state: 'connected' });

    const unreachable = createBinanceFuturesExecutor({
      env: creds,
      fetch: async () => { throw new Error('offline'); },
    });
    await expect(unreachable.probe?.(account('testnet'))).resolves.toMatchObject({ state: 'unreachable', message: 'offline' });
    await expect(unreachable.reconcile?.(account('testnet'))).resolves.toMatchObject({ ok: false, message: 'offline' });
  });

  it('sapi 权限接口不可用时仍判连接成功;缺凭据时 reconcile 失败', async () => {
    const executor = createBinanceFuturesExecutor({
      env: creds,
      fetch: async (url) => {
        if (new URL(url).pathname.startsWith('/sapi/')) throw new Error('no sapi');
        return reply({ canTrade: true, canWithdraw: false });
      },
    });
    await expect(executor.probe?.(account('testnet'))).resolves.toEqual({ state: 'connected' });
    await expect(executor.reconcile?.(account('testnet'))).resolves.toEqual({ ok: true });
    const allowed = createBinanceFuturesExecutor({
      env: creds,
      fetch: async (url) => new URL(url).pathname.startsWith('/sapi/')
        ? reply({ enableWithdrawals: false })
        : reply({ canTrade: true, canWithdraw: false }),
    });
    await expect(allowed.probe?.(account('testnet'))).resolves.toEqual({ state: 'connected' });
    const missing = createBinanceFuturesExecutor({ env: {}, fetch: async () => reply({}) });
    await expect(missing.reconcile?.(account('testnet'))).resolves.toMatchObject({ ok: false });
  });

  it('非 Error 的探活/对账异常折成兜底文案', async () => {
    const executor = createBinanceFuturesExecutor({
      env: creds,
      fetch: async () => { throw 'offline'; },
    });
    await expect(executor.probe?.(account('testnet'))).resolves.toEqual({
      state: 'unreachable', message: 'binance futures probe failed',
    });
    await expect(executor.reconcile?.(account('testnet'))).resolves.toEqual({
      ok: false, message: 'binance futures reconcile failed',
    });
  });

  it('live 用 fapi.binance.com,也接受账户里存的凭据', async () => {
    const headers: Array<string | undefined> = [];
    const urls: string[] = [];
    const { fetch } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/order': () => reply({ status: 'FILLED', executedQty: '1', cumQuote: '60000' }),
    }, []);
    const executor = createBinanceFuturesExecutor({
      env: {}, now: () => 1,
      credentials: {
        async read() { return { apiKey: 'stored', apiSecret: 'stored-secret' }; },
        async write() {},
        async remove() {},
      },
      fetch: async (url, init) => {
        urls.push(url);
        if (init?.method === 'POST') headers.push(init.headers?.['X-MBX-APIKEY']);
        return fetch(url, init);
      },
    });
    await executor.place({ ...intent, qty: 1 }, account('live'));
    expect(urls.some((url) => url.startsWith('https://fapi.binance.com/fapi/v1/order?'))).toBe(true);
    expect(headers).toEqual(['stored']);
  });

  it('缺凭据、交易所错误与畸形响应都有可读结果', async () => {
    const missing = createBinanceFuturesExecutor({ env: {}, fetch: async () => reply({}) });
    await expectExecutionFailure(missing.place(intent, account('testnet')), 'unauthorized', 'binance-credentials-missing');

    const rejected = createBinanceFuturesExecutor({
      env: creds,
      fetch: async () => reply({ code: -2019, msg: 'Margin is insufficient.' }, 400),
    });
    await expect(rejected.place(intent, account('testnet'))).rejects.toThrow('binance-error--2019: Margin is insufficient.');

    const malformed = createBinanceFuturesExecutor({
      env: creds,
      fetch: async (url) => {
        if (new URL(url).pathname === '/fapi/v1/openOrders') return reply(null);
        if (new URL(url).pathname === '/fapi/v1/exchangeInfo') return reply(null);
        if (new URL(url).pathname === '/fapi/v1/ticker/price') return reply({ price: 'nope' });
        if (new URL(url).pathname === '/fapi/v1/order') return reply(null);
        return reply(null);
      },
    });
    await expect(malformed.openOrders?.(account('testnet'))).resolves.toEqual([]);
    await expect(malformed.snapshot?.(account('testnet'))).resolves.toEqual({ cash: 0, equity: 0, positions: [] });
    await expect(malformed.place(intent, account('testnet'))).resolves.toMatchObject({ resting: true, filledQty: 0 });
  });

  it('查询挂单:状态映射、手续费与失败降级', async () => {
    const order = {
      resting: true as const, clientOrderId: 'c1', accountId: 'fut1', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
      side: 'buy' as const, type: 'limit' as const, qty: 0.01, price: 60000, filledQty: 0, createdAt: 1,
    };
    const partial = createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      fetch: async (url) => new URL(url).pathname === '/fapi/v1/userTrades'
        ? reply([{ commission: '0.01', commissionAsset: 'USDT', price: '60000' }])
        : reply({ orderId: 51, status: 'PARTIALLY_FILLED', executedQty: '0.005', cumQuote: '300' }),
    });
    await expect(partial.orderStatus?.(account('testnet'), order)).resolves.toMatchObject({
      status: 'partial', filledQty: 0.005, filledNotional: 300, feeNotional: expect.closeTo(0.01, 10), venueOrderId: '51',
    });

    const noTrades = createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      fetch: async (url) => new URL(url).pathname === '/fapi/v1/userTrades'
        ? reply([{ commission: '0.01', commissionAsset: 'BNB', price: '60000' }])
        : reply({ status: 'NEW', executedQty: '0' }),
    });
    await expect(noTrades.orderStatus?.(account('testnet'), order)).resolves.toMatchObject({ status: 'open', filledQty: 0, filledNotional: 0 });

    const failedTrades = createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      fetch: async (url) => {
        if (new URL(url).pathname === '/fapi/v1/userTrades') throw new Error('trades down');
        return reply({ orderId: 52, status: 'EXPIRED', executedQty: '0.002', avgPrice: '60000' });
      },
    });
    const status = await failedTrades.orderStatus?.(account('testnet'), order);
    expect(status).toMatchObject({ status: 'expired', filledQty: 0.002, filledNotional: 120, venueOrderId: '52' });
    expect(status?.feeNotional).toBeUndefined();

    const unknown = createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      fetch: async () => reply({ status: 'SOMETHING_NEW', executedQty: '0' }),
    });
    await expect(unknown.orderStatus?.(account('testnet'), order)).resolves.toMatchObject({ status: 'unknown' });
  });

  it('查询挂单需要凭据,并把交易所错误原样抛出', async () => {
    const order = {
      resting: true as const, clientOrderId: 'c1', accountId: 'fut1', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
      side: 'buy' as const, type: 'limit' as const, qty: 0.01, price: 60000, filledQty: 0, createdAt: 1,
    };
    const missing = createBinanceFuturesExecutor({ env: {}, fetch: async () => reply({}) });
    await expectExecutionFailure(missing.orderStatus?.(account('testnet'), order), 'unauthorized', 'binance-credentials-missing');
    const rejected = createBinanceFuturesExecutor({
      env: creds,
      fetch: async () => reply({ code: -2013, msg: 'Order does not exist.' }, 400),
    });
    await expect(rejected.orderStatus?.(account('testnet'), order)).rejects.toThrow('binance-error--2013: Order does not exist.');
  });

  it('下单前按账户设置对齐杠杆与保证金，并且只对齐一次', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/leverageBracket': () => reply([{ symbol: 'BTCUSDT', brackets: [{ initialLeverage: 20 }] }]),
      '/fapi/v1/marginType': () => reply({ code: 200, msg: 'success' }),
      '/fapi/v1/leverage': () => reply({ leverage: 5, maxNotionalValue: '1000000', symbol: 'BTCUSDT' }),
      '/fapi/v1/order': () => reply({ status: 'FILLED', executedQty: '0.01', cumQuote: '600' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    const configured = { ...account('testnet'), leverage: 5, marginMode: 'isolated' as const };
    await executor.place(intent, configured);
    const methods = calls.map((call) => `${call.init?.method ?? 'GET'} ${new URL(call.url).pathname}`);
    expect(methods).toEqual([
      'GET /fapi/v1/exchangeInfo',
      'GET /fapi/v1/leverageBracket',
      'POST /fapi/v1/marginType',
      'POST /fapi/v1/leverage',
      'POST /fapi/v1/order',
    ]);
    const marginType = new URL(calls[2]!.url).searchParams;
    expect(marginType.get('marginType')).toBe('ISOLATED');
    const leverage = new URL(calls[3]!.url).searchParams;
    // 账户写 5、标的上限 20：取小的那个。
    expect(leverage.get('leverage')).toBe('5');

    // 第二单不再重复对齐；账户设置没变时交易所要的只是下单本身。
    await executor.place({ ...intent, clientOrderId: 'c2' }, configured);
    expect(calls.filter((call) => new URL(call.url).pathname === '/fapi/v1/leverage')).toHaveLength(1);
  });

  it('账户杠杆高于标的档位时按档位收敛，而不是让 -4028 打回', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/leverageBracket': () => reply([{ symbol: 'BTCUSDT', brackets: [{ initialLeverage: 75 }] }]),
      '/fapi/v1/leverage': () => reply({ leverage: 75 }),
      '/fapi/v1/order': () => reply({ status: 'FILLED', executedQty: '0.01', cumQuote: '600' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.place(intent, { ...account('testnet'), leverage: 125 })).resolves.toMatchObject({ qty: 0.01 });
    const leverage = calls.find((call) => new URL(call.url).pathname === '/fapi/v1/leverage')!;
    expect(new URL(leverage.url).searchParams.get('leverage')).toBe('75');
  });

  it('双向持仓下带 positionSide，平仓用反向腿且不发 reduceOnly', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/positionSide/dual': () => reply({ code: 200, msg: 'success' }),
      '/fapi/v1/order': () => reply({ status: 'FILLED', executedQty: '0.01', cumQuote: '600' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    const hedged = { ...account('testnet'), positionMode: 'hedge' as const };

    await executor.place(intent, hedged);
    const dual = calls.find((call) => new URL(call.url).pathname === '/fapi/v1/positionSide/dual')!;
    expect(new URL(dual.url).searchParams.get('dualSidePosition')).toBe('true');
    const open = new URL(calls.find((call) => new URL(call.url).pathname === '/fapi/v1/order')!.url).searchParams;
    expect(open.get('side')).toBe('BUY');
    expect(open.get('positionSide')).toBe('LONG');
    expect(open.get('reduceOnly')).toBeNull();

    // 平多 = 卖 + 同一条腿；双向模式里 reduceOnly 会被交易所拒，必须不带。
    await executor.place({ ...intent, clientOrderId: 'c2', side: 'sell', reduceOnly: true }, hedged);
    const close = new URL(calls.filter((call) => new URL(call.url).pathname === '/fapi/v1/order')[1]!.url).searchParams;
    expect(close.get('side')).toBe('SELL');
    expect(close.get('positionSide')).toBe('LONG');
    expect(close.get('reduceOnly')).toBeNull();
  });

  it('仓位模式已是目标值时容忍 -4059', async () => {
    const { fetch } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/positionSide/dual': () => reply({ code: -4059, msg: 'No need to change position side.' }, 400),
      '/fapi/v1/order': () => reply({ status: 'FILLED', executedQty: '0.01', cumQuote: '600' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.place(intent, { ...account('testnet'), positionMode: 'one-way' })).resolves.toMatchObject({ qty: 0.01 });
  });

  it('保证金已经是目标值时容忍 -4046，其它错误让下单失败', async () => {
    const tolerant = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/marginType': () => reply({ code: -4046, msg: 'No need to change margin type.' }, 400),
      '/fapi/v1/leverage': () => reply({ leverage: 3 }),
      '/fapi/v1/order': () => reply({ status: 'FILLED', executedQty: '0.01', cumQuote: '600' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch: tolerant.fetch, now: () => 1 });
    await expect(executor.place(intent, { ...account('testnet'), leverage: 3, marginMode: 'cross' })).resolves.toMatchObject({ qty: 0.01 });

    const rejecting = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/marginType': () => reply({ code: -1, msg: 'nope' }, 400),
      '/fapi/v1/leverage': () => reply({ leverage: 3 }),
      '/fapi/v1/order': () => reply({ status: 'FILLED', executedQty: '0.01', cumQuote: '600' }),
    });
    const failing = createBinanceFuturesExecutor({ env: creds, fetch: rejecting.fetch, now: () => 1 });
    await expect(failing.place(intent, { ...account('testnet'), marginMode: 'cross' })).rejects.toThrow('binance-error--1');
    expect(rejecting.calls.some((call) => new URL(call.url).pathname === '/fapi/v1/order')).toBe(false);

    // 非 Error 的抛出也要走同一条失败路径，不能被当成 -4046 吞掉。
    const throwing = createBinanceFuturesExecutor({
      env: creds, now: () => 1,
      fetch: async (url) => {
        const path = new URL(url).pathname;
        if (path === '/fapi/v1/exchangeInfo') return reply(EXCHANGE_INFO);
        if (path === '/fapi/v1/marginType') throw 'margin down';
        return reply({ status: 'FILLED', executedQty: '0.01', cumQuote: '600' });
      },
    });
    await expect(throwing.place(intent, { ...account('testnet'), marginMode: 'cross' })).rejects.toBe('margin down');

    const leverageFails = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/leverage': () => reply({ code: -2027, msg: 'Exceeded the maximum leverage' }, 400),
      '/fapi/v1/order': () => reply({ status: 'FILLED', executedQty: '0.01', cumQuote: '600' }),
    });
    const forbidden = createBinanceFuturesExecutor({ env: creds, fetch: leverageFails.fetch, now: () => 1 });
    await expect(forbidden.place(intent, { ...account('testnet'), leverage: 200 })).rejects.toThrow('binance-error--2027');
  });

  it('只读快照带出强平价、杠杆与保证金模式', async () => {
    const { fetch } = exchange({
      '/fapi/v2/account': () => reply({
        totalWalletBalance: '1000', totalMarginBalance: '1015', totalUnrealizedProfit: '15',
        positions: [
          { symbol: 'BTCUSDT', positionAmt: '0.5', entryPrice: '60000', markPrice: '61000', liquidationPrice: '55000', leverage: '5', marginType: 'isolated' },
          { symbol: 'ETHUSDT', positionAmt: '-2', entryPrice: '3000', markPrice: '2900', liquidationPrice: '0', leverage: '3', marginType: 'cross' },
        ],
      }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.snapshot?.(account('testnet'))).resolves.toMatchObject({
      positions: [
        {
          instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
          liquidationPrice: 55000, leverage: 5, marginMode: 'isolated',
        },
        {
          instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT' },
          leverage: 3, marginMode: 'cross',
        },
      ],
    });
    const snapshot = await executor.snapshot?.(account('testnet')) as unknown as { positions: Array<Record<string, unknown>> };
    expect(snapshot.positions[1]).not.toHaveProperty('liquidationPrice');
  });


  /*
   * 交易所侧止损限价单（币安 STOP）。
   *
   * 与宿主侧保护单的区别是**谁来盯触发价**：宿主侧靠 observePrice（网络断了就
   * 不触发，2026-11-01 实测断了 8.5 小时），交易所侧托管在币安，与 agent 无关。
   * 它仍然是限价单，所以 D-25（live 禁市价）依然成立 —— 这条测试钉住的正是
   * 「带 stopPrice 时发的是 STOP 而不是 LIMIT，但字段仍然全是限价单那一套」。
   */
  it('带 stopPrice 的限价单走 Algo Order 端点(而不是 /fapi/v1/order)', async () => {
    /*
     * 2026-11-01 实测：`/fapi/v1/order` 带 `type: STOP` 会被 `-4120`
     * （Order type not supported for this endpoint）直接拒掉，并指路 Algo Order API。
     * 所以这条测试钉住的是**端点归属**，不只是参数名 —— 参数名换了（stopPrice →
     * triggerPrice、newClientOrderId → clientAlgoId），端点换了（/fapi/v1/algoOrder）。
     */
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/algoOrder': () => reply({ algoId: 21, clientAlgoId: 'c1', algoStatus: 'NEW' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await expect(executor.place({ ...intent, qty: 0.01, limitPrice: 60_100, stopPrice: 60_000 }, account('testnet')))
      .resolves.toMatchObject({ resting: true, clientOrderId: 'c1', type: 'limit', price: 60_100 });

    const post = calls.find((call) => call.init?.method === 'POST')!;
    expect(new URL(post.url).pathname).toBe('/fapi/v1/algoOrder');
    const query = new URL(post.url).searchParams;
    // 条件单必须声明 algoType，否则端点不知道这是哪本账。
    expect(query.get('algoType')).toBe('CONDITIONAL');
    expect(query.get('type')).toBe('STOP');
    // 参数改名：stopPrice → triggerPrice。
    expect(query.get('triggerPrice')).toBe('60000.0');
    expect(query.get('stopPrice')).toBeNull();
    // id 改名，但**串的是同一个值** —— 账本那头仍按 clientOrderId 对账。
    expect(query.get('clientAlgoId')).toBe('c1');
    expect(query.get('newClientOrderId')).toBeNull();
    expect(query.get('price')).toBe('60100.0');
    expect(query.get('timeInForce')).toBe('GTC');
    expect(query.get('workingType')).toBe('MARK_PRICE');
    expect(Number(query.get('quantity'))).toBe(0.01);
  });

  it('stop-market / take-profit / trailing 走 Algo 的对应 type', async () => {
    for (const [label, orderIntent, expected] of [
      ['stop-market', { ...intent, qty: 1, type: 'market' as const, referencePrice: 59_000, stopPrice: 59_500, stopKind: 'stop' as const }, { type: 'STOP_MARKET', price: null }],
      ['take-profit-limit', { ...intent, limitPrice: 65_000, stopPrice: 64_500, stopKind: 'take-profit' as const }, { type: 'TAKE_PROFIT', price: '65000.0' }],
      ['trailing', { ...intent, qty: 1, type: 'market' as const, referencePrice: 60_000, trailingStop: { percent: 1.5, activationPrice: 61_000 } }, { type: 'TRAILING_STOP_MARKET', price: null }],
    ] as const) {
      const { fetch, calls } = exchange({
        '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
        '/fapi/v1/algoOrder': () => reply({ algoId: 30, algoStatus: 'NEW' }),
      });
      const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
      const resting = await executor.place(orderIntent, account('testnet'));
      const query = new URL(calls.find((call) => call.init?.method === 'POST')!.url).searchParams;
      expect(query.get('type'), label).toBe(expected.type);
      expect(query.get('price'), label).toBe(expected.price);
      expect(query.get('triggerPrice'), label).toBe(label === 'trailing' ? null : label === 'stop-market' ? '59500.0' : '64500.0');
      if (label === 'trailing') {
        expect(query.get('callbackRate')).toBe('1.5');
        expect(query.get('activatePrice')).toBe('61000.0');
      }
      expect(resting).toMatchObject({ resting: true, entryType: label === 'stop-market' ? 'stop-market' : label === 'take-profit-limit' ? 'take-profit-limit' : 'trailing-stop' });
    }
  });

  it('没有 stopPrice 的限价单仍然是普通 LIMIT(不误发 STOP)', async () => {
    const { fetch, calls } = exchange({
      '/fapi/v1/exchangeInfo': () => reply(EXCHANGE_INFO),
      '/fapi/v1/order': () => reply({ orderId: 22, status: 'NEW', executedQty: '0' }),
    });
    const executor = createBinanceFuturesExecutor({ env: creds, fetch, now: () => 1 });
    await executor.place({ ...intent, stopPrice: 0 }, account('testnet'));
    const post = calls.find((call) => call.init?.method === 'POST')!;
    const query = new URL(post.url).searchParams;
    expect(query.get('type')).toBe('LIMIT');
    expect(query.get('stopPrice')).toBeNull();
  });
});
