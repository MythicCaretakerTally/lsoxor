// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance REST 公共层:签名/凭据/宽松读数/过滤器。
 *
 * 两个执行器共用这一层,所以它的边界行为(缺省注入、畸形过滤器、凭据回退)值得
 * 单独钉住 —— 这些分支在各自的执行器用例里只会被「顺带」走到一部分。
 * @module tests/host/trading/binance-rest
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
  createBinanceRest,
  credentialPrefixOf,
  feesFromTrades,
  formatStep,
  numberText,
  orderStatusOf,
  type BinanceFetchResponse,
} from '../src/host/binance-rest.ts';
import { DEFAULT_RISK_LIMITS, type TradingAccount } from '../../../packages/dsh-invest/src/shared/trading/index.ts';

function account(
  mode: TradingAccount['mode'] = 'testnet',
  credentialRef?: { testnet?: string; live?: string },
  executorId = 'live:binance:linear-usdt',
): TradingAccount {
  return {
    id: 'a1', label: 'rest', executorId, mode,
    ...(credentialRef === undefined ? {} : { credentialRef }),
    limits: DEFAULT_RISK_LIMITS, defaultRiskRuleId: 'full-access', 
    createdAt: 1, updatedAt: 1,
  } as TradingAccount;
}

function reply(body: unknown, status = 200): BinanceFetchResponse {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

/** 测试内的环境与全局 fetch 都要还原:默认值分支只能在一个受控环境里验。 */
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  Reflect.deleteProperty(process.env, 'BINANCE_REST_TEST_API_KEY');
  Reflect.deleteProperty(process.env, 'BINANCE_REST_TEST_API_SECRET');
});

/** 一个只读的 rest 面(不需要网络)。 */
function offlineRest() {
  return createBinanceRest({
    env: {},
    fetch: async () => reply({}),
    now: () => 1,
    baseUrlOf: () => 'https://rest.test',
    credentialPrefixOf: () => 'BINANCE_REST_TEST',
  });
}

describe('Binance REST 公共层', () => {
  it('缺省读进程环境/全局 fetch/Date.now,凭据走前缀', async () => {
    process.env['BINANCE_REST_TEST_API_KEY'] = 'env-key';
    process.env['BINANCE_REST_TEST_API_SECRET'] = 'env-secret';
    const urls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      urls.push(url);
      return reply({ ok: true });
    }) as unknown as typeof fetch;
    const rest = createBinanceRest({
      baseUrlOf: () => 'https://rest.test',
      credentialPrefixOf: () => 'BINANCE_REST_TEST',
    });
    const credentials = rest.credentialsOf(account());
    expect(credentials).toEqual({ key: 'env-key', secret: 'env-secret' });
    const before = Date.now();
    await expect(rest.request(account(), 'GET', '/ping', {}, credentials)).resolves.toEqual({ ok: true });
    const url = new URL(urls[0]!);
    expect(url.origin).toBe('https://rest.test');
    expect(url.pathname).toBe('/ping');
    expect(Number(url.searchParams.get('timestamp'))).toBeGreaterThanOrEqual(before);
    expect(url.searchParams.get('recvWindow')).toBe('5000');
    expect(url.searchParams.get('signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('时钟偏移(-1021)时对一次时再重试,而不是报成密钥错误', async () => {
    let accountCalls = 0;
    const urls: string[] = [];
    const rest = createBinanceRest({
      fetch: async (url: string) => {
        urls.push(url);
        const target = new URL(url);
        if (target.pathname === '/fapi/v1/time') return reply({ serverTime: 9000 });
        accountCalls += 1;
        if (accountCalls === 1) return reply({ code: -1021, msg: 'Timestamp for this request is outside of the recvWindow.' }, 400);
        return reply({ ok: true });
      },
      now: () => 1000,
      baseUrlOf: () => 'https://rest.test',
      credentialPrefixOf: () => 'BINANCE_REST_TEST',
    });
    await expect(rest.request(account(), 'GET', '/fapi/v1/account', {}, { key: 'k', secret: 's' }))
      .resolves.toEqual({ ok: true });
    expect(urls.some((url) => new URL(url).pathname === '/fapi/v1/time')).toBe(true);
    const retried = urls.filter((url) => new URL(url).pathname === '/fapi/v1/account').at(-1)!;
    expect(new URL(retried).searchParams.get('timestamp')).toBe('9000');
  });

  it('COIN-M 的时对走 dapi 路径（testnet 共用主机，按请求的 dapi 前缀认）', async () => {
    let accountCalls = 0;
    const urls: string[] = [];
    const rest = createBinanceRest({
      fetch: async (url: string) => {
        urls.push(url);
        const target = new URL(url);
        if (target.pathname === '/dapi/v1/time') return reply({ serverTime: 9000 });
        accountCalls += 1;
        if (accountCalls === 1) return reply({ code: -1021, msg: 'Timestamp for this request is outside of the recvWindow.' }, 400);
        return reply({ ok: true });
      },
      now: () => 1000,
      baseUrlOf: () => 'https://rest.test',
      credentialPrefixOf: () => 'BINANCE_REST_TEST',
    });
    await expect(rest.request(account('testnet', undefined, 'testnet:binance:inverse-btc'), 'GET', '/dapi/v1/account', {}, { key: 'k', secret: 's' }))
      .resolves.toEqual({ ok: true });
    expect(urls.some((url) => new URL(url).pathname === '/dapi/v1/time')).toBe(true);
  });

  it('业务码/HTTP 状态折成执行面封闭码（私有串留在 message）', async () => {
    const cases: ReadonlyArray<readonly [number, number, string]> = [
      [-1022, 400, 'unauthorized'],
      [-2014, 401, 'unauthorized'],
      [-2015, 401, 'unauthorized'],
      [-2010, 400, 'rejected'],
      [-2011, 400, 'rejected'],
      [-2019, 400, 'rejected'],
      [-1121, 400, 'not-covered'],
      [400, 400, 'rejected'],
      [401, 401, 'unauthorized'],
      [403, 403, 'unauthorized'],
      [418, 418, 'venue-error'],
      [429, 429, 'venue-error'],
      [500, 500, 'venue-error'],
      [503, 503, 'venue-error'],
    ];
    for (const [bodyCode, status, expected] of cases) {
      const rest = createBinanceRest({
        fetch: async () => reply({ code: bodyCode, msg: 'boom' }, status),
        now: () => 1,
        baseUrlOf: () => 'https://rest.test',
        credentialPrefixOf: () => 'BINANCE_REST_TEST',
      });
      const error = await rest.request(account(), 'GET', '/account', {}, { key: 'k', secret: 's' })
        .then(() => undefined, (reason: unknown) => reason) as { code?: string; message?: string } | undefined;
      expect(error?.code, String(bodyCode)).toBe(expected);
      expect(error?.message).toContain(`binance-error-${bodyCode}`);
    }
  });

  it('账户存储的凭据优先;缺一半或空串时退回环境前缀', () => {
    const rest = createBinanceRest({
      fetch: async () => reply({}),
      baseUrlOf: () => 'https://rest.test',
      credentialPrefixOf: () => 'BINANCE_REST_TEST',
    });
    process.env['BINANCE_REST_TEST_API_KEY'] = 'env-key';
    process.env['BINANCE_REST_TEST_API_SECRET'] = 'env-secret';
    expect(rest.credentialsOf(account(), { apiKey: 'stored', apiSecret: 'stored-secret' }))
      .toEqual({ key: 'stored', secret: 'stored-secret' });
    expect(rest.credentialsOf(account(), { apiKey: 'only' }))
      .toEqual({ key: 'env-key', secret: 'env-secret' });
    expect(rest.credentialsOf(account(), { apiKey: '', apiSecret: '' }))
      .toEqual({ key: 'env-key', secret: 'env-secret' });
    Reflect.deleteProperty(process.env, 'BINANCE_REST_TEST_API_KEY');
    Reflect.deleteProperty(process.env, 'BINANCE_REST_TEST_API_SECRET');
    expect(rest.credentialsOf(account())).toBeUndefined();
  });

  it('三个前缀来源:实盘/测试网出厂值与账户覆盖', () => {
    const defaults = { live: 'LIVE', testnet: 'TESTNET' };
    expect(credentialPrefixOf(account('live'), defaults)).toBe('LIVE');
    expect(credentialPrefixOf(account('testnet'), defaults)).toBe('TESTNET');
    expect(credentialPrefixOf(account('live', { live: 'CUSTOM' }), defaults)).toBe('CUSTOM');
    expect(credentialPrefixOf(account('testnet', { testnet: '' }), defaults)).toBe('TESTNET');
  });

  it('宽松读数:数字/数字字符串才收,数组里只留对象', () => {
    const rest = offlineRest();
    expect(rest.numberField({ n: 3 }, 'n')).toBe(3);
    expect(rest.numberField({ n: 2.5 }, 'n')).toBe(2.5);
    expect(rest.numberField({ n: '2.5' }, 'n')).toBe(2.5);
    expect(rest.numberField({ n: Number.NaN }, 'n')).toBeUndefined();
    expect(rest.numberField({ n: Number.POSITIVE_INFINITY }, 'n')).toBeUndefined();
    expect(rest.numberField({ n: '' }, 'n')).toBeUndefined();
    expect(rest.numberField({ n: 'nope' }, 'n')).toBeUndefined();
    expect(rest.numberField({}, 'n')).toBeUndefined();
    expect(rest.arrayOf([{ a: 1 }, null, 2, 'x'])).toEqual([{ a: 1 }]);
    expect(rest.arrayOf({ a: 1 })).toEqual([]);
    expect(rest.rowsOf({ rows: [{ a: 1 }, null] }, 'rows')).toEqual([{ a: 1 }]);
    expect(rest.rowsOf(null, 'rows')).toEqual([]);
    expect(rest.rowsOf({ rows: 'nope' }, 'rows')).toEqual([]);
  });

  it('步长格式化:整数/小数/非法步长都要给交易所可接受的字符串', () => {
    expect(numberText(1)).toBe('1');
    expect(numberText(1.5)).toBe('1.5');
    expect(formatStep(1.9, undefined)).toBe('1.9');
    expect(formatStep(1.9, 'abc')).toBe('1.9');
    expect(formatStep(1.9, '0')).toBe('1.9');
    expect(formatStep(1.2345, '0.001')).toBe('1.234');
  });

  it('过滤器:认两种 MIN_NOTIONAL 拼写,MARKET_LOT_SIZE 只收字符串字段,并缓存', async () => {
    let calls = 0;
    const rest = createBinanceRest({
      env: {},
      now: () => 1,
      baseUrlOf: () => 'https://rest.test',
      credentialPrefixOf: () => 'X',
      fetch: async () => {
        calls += 1;
        return reply({ symbols: [{ filters: [
          { filterType: 'MARKET_LOT_SIZE' },
          { filterType: 'MARKET_LOT_SIZE', stepSize: 5, minQty: 5 },
          { filterType: 'MIN_NOTIONAL', notional: 'abc' },
          { filterType: 'NOTIONAL', minNotional: '7' },
          { filterType: 'LOT_SIZE', stepSize: '0.1', minQty: '0.1' },
        ] }] });
      },
    });
    await expect(rest.filtersFor(account(), 'BTCUSDT', '/fapi/v1/exchangeInfo')).resolves.toEqual({
      stepSize: '0.1', minQty: 0.1, minNotional: 7,
    });
    // 同 mode/路径/symbol 的第二次请求不再打上游。
    await rest.filtersFor(account(), 'BTCUSDT', '/fapi/v1/exchangeInfo');
    expect(calls).toBe(1);
  });

  it('拿不到 exchangeInfo 时退化为空过滤器,由交易所自己校验', async () => {
    const rest = createBinanceRest({
      env: {},
      now: () => 1,
      baseUrlOf: () => 'https://rest.test',
      credentialPrefixOf: () => 'X',
      fetch: async () => reply({ code: -1, msg: 'nope' }, 500),
    });
    await expect(rest.filtersFor(account(), 'BTCUSDT', '/fapi/v1/exchangeInfo')).resolves.toEqual({});
  });

  it('maps exchange statuses and folds fees without guessing', () => {
    expect(orderStatusOf('NEW')).toBe('open');
    expect(orderStatusOf('PENDING_CANCEL')).toBe('open');
    expect(orderStatusOf('PARTIALLY_FILLED')).toBe('partial');
    expect(orderStatusOf('FILLED')).toBe('filled');
    expect(orderStatusOf('CANCELED')).toBe('canceled');
    expect(orderStatusOf('EXPIRED_IN_MATCH')).toBe('expired');
    expect(orderStatusOf('REJECTED')).toBe('rejected');
    expect(orderStatusOf('WHATEVER')).toBe('unknown');

    expect(feesFromTrades([
      { commission: '0.1', commissionAsset: 'USDT', price: '10' },
      { commission: '0', commissionAsset: 'BNB' },
      { commission: '2', commissionAsset: 'BTC', price: '10' },
    ], 'BTC', 'USDT')).toBeCloseTo(20.1, 10);
    expect(feesFromTrades([{ commission: '1', commissionAsset: 'BNB', price: '10' }], 'BTC', 'USDT')).toBeUndefined();
    expect(feesFromTrades([{ commission: 1, commissionAsset: 'BTC', price: 10 }], 'BTC', 'USDT')).toBe(10);
    expect(feesFromTrades([], 'BTC', 'USDT')).toBeUndefined();
    expect(feesFromTrades([{}], 'BTC', 'USDT')).toBeUndefined();
    expect(feesFromTrades([{ commission: '0' }], 'BTC', 'USDT')).toBe(0);
  });
});
