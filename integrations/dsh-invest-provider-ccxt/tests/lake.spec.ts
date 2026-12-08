// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  createCcxtBarSource,
  decodeLakeSymbol,
  encodeLakeSymbol,
  weightPerMinuteOf,
} from '../src/host/lake.ts';
import type { CcxtExchangeLike } from '../src/host/venue.ts';

/** 固定时钟:让「形成中的那根」可复现。 */
const NOW = 1_700_000_000_000;
const HOUR = 3_600_000;

/** 出站面替身;湖驱动自己会把它包成 ccxt 的 fetch,测试里不真的发请求。 */
const http = async () => ({ status: 200, body: {} });

function fakeExchange(overrides: Partial<CcxtExchangeLike> = {}): CcxtExchangeLike {
  return {
    precisionMode: 2,
    markets: {
      'BTC/USDT': {
        symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', spot: true, active: true,
        precision: { price: 2 },
        limits: { amount: { min: 0.0001 }, cost: { min: 10 } },
      },
      'ETH/USDT:USDT': {
        symbol: 'ETH/USDT:USDT', base: 'ETH', quote: 'USDT', spot: false,
        contract: true, swap: true, linear: true, settle: 'USDT', active: true,
        precision: { price: 0.5 },
      },
      'BTC/USD:BTC': {
        symbol: 'BTC/USD:BTC', base: 'BTC', quote: 'USD', spot: false,
        contract: true, swap: true, inverse: true, settle: 'BTC', active: true,
      },
      'OLD/USDT': { symbol: 'OLD/USDT', base: 'OLD', quote: 'USDT', spot: true, active: false },
    },
    async loadMarkets() { return this.markets; },
    async fetchOHLCV() {
      return [
        [NOW - 3 * HOUR, 1, 2, 0.5, 1.5, 100],
        [NOW - 2 * HOUR, 2, 3, 1.5, 2.5, 200],
        // 形成中的那根:eventTime + 1h > NOW,必须被丢掉。
        [NOW - 1 * HOUR + 1, 3, 4, 2.5, 3.5, 300],
      ];
    },
    ...overrides,
  };
}

function driver(exchange = fakeExchange()) {
  return createCcxtBarSource({
    id: 'gate',
    http,
    rateLimitMs: 200,
    marketTypes: ['inverse-btc', 'linear-usdt', 'spot'],
    now: () => NOW,
    load: async () => exchange,
  });
}

describe('符号编码', () => {
  it('把 ccxt 的 / 与 : 编成单个路径段,并能解回来', () => {
    expect(encodeLakeSymbol('BTC/USDC:USDC')).toBe('BTC%2FUSDC%3AUSDC');
    expect(decodeLakeSymbol('BTC%2FUSDC%3AUSDC')).toBe('BTC/USDC:USDC');
    expect(decodeLakeSymbol('bad%')).toBe('bad%');
  });
});

describe('节流权重', () => {
  it('rateLimit 200ms → 300 次/分钟;未知时保守 60', () => {
    expect(weightPerMinuteOf(200)).toBe(300);
    expect(weightPerMinuteOf(0)).toBe(60);
    expect(weightPerMinuteOf(undefined)).toBe(60);
    expect(weightPerMinuteOf(90_000)).toBe(1);
  });
});

describe('listInstruments', () => {
  it('一个驱动按真实身份枚举 spot / linear / inverse,跳过下架,并带 tick/下限', async () => {
    const files = await driver().listInstruments();
    expect(files).toEqual([
      {
        schemaVersion: 1,
        venue: 'gate',
        marketType: 'spot',
        symbol: 'BTC%2FUSDT',
        status: 'TRADING',
        tickSize: 0.01,
        minQty: 0.0001,
        minNotional: 10,
        listings: [{ validFrom: 0 }],
      },
      {
        schemaVersion: 1,
        venue: 'gate',
        marketType: 'linear-usdt',
        symbol: 'ETH%2FUSDT%3AUSDT',
        status: 'TRADING',
        // precisionMode=2 + price 0.5 是非整数小数位:不猜 tick。
        listings: [{ validFrom: 0 }],
      },
      {
        schemaVersion: 1,
        venue: 'gate',
        marketType: 'inverse-btc',
        symbol: 'BTC%2FUSD%3ABTC',
        status: 'TRADING',
        listings: [{ validFrom: 0 }],
      },
    ]);
  });

  it('venue id 带命名空间时,驱动按 venue id 落盘、按交易所 id 加载', async () => {
    const seen: string[] = [];
    const source = createCcxtBarSource({
      id: 'ccxt.polymarket',
      http,
      marketTypes: ['linear-pusd'],
      now: () => NOW,
      load: async (exchange) => {
        seen.push(exchange);
        return fakeExchange({
          markets: {
            'SP500/USD:PUSD': {
              symbol: 'SP500/USD:PUSD', base: 'SP500', quote: 'USD', settle: 'PUSD',
              spot: false, contract: true, swap: true, linear: true,
            },
          },
        });
      },
    });
    const files = await source.listInstruments();
    expect(source.id).toBe('ccxt.polymarket');
    expect(seen).toEqual(['polymarket']);
    expect(files[0]).toMatchObject({ venue: 'ccxt.polymarket', marketType: 'linear-pusd', symbol: 'SP500%2FUSD%3APUSD' });
  });


  it('只声明 spot 的驱动不列 linear/inverse(即使市场表里有)', async () => {
    const files = await createCcxtBarSource({
      id: 'gate', http, marketTypes: ['spot'], now: () => NOW, load: async () => fakeExchange(),
    }).listInstruments();
    expect(files.map((file) => file.marketType)).toEqual(['spot']);
  });

  it('发现阶段只知道 linear-unknown 时,实际 linear-usdt 落到该驱动键', async () => {
    const files = await createCcxtBarSource({
      id: 'gate', http, marketTypes: ['linear-unknown'], now: () => NOW, load: async () => fakeExchange(),
    }).listInstruments();
    expect(files.map((file) => [file.marketType, file.symbol]))
      .toEqual([['linear-unknown', 'ETH%2FUSDT%3AUSDT']]);
  });

  it('期权归 option-<settle>,不混进 swap 身份', async () => {
    const base = fakeExchange();
    const exchange = fakeExchange({
      markets: {
        ...base.markets,
        'DOGE/USDT:USDT-261127-0.08-C': {
          symbol: 'DOGE/USDT:USDT-261127-0.08-C', base: 'DOGE', quote: 'USDT',
          spot: false, contract: true, swap: false, type: 'option', linear: true,
          settle: 'USDT', expiry: Date.UTC(2026, 10, 27), strike: 0.08, optionType: 'call', active: true,
        },
      },
    });
    const files = await createCcxtBarSource({
      id: 'gate', http, marketTypes: ['option-usdt'], now: () => NOW, load: async () => exchange,
    }).listInstruments();
    expect(files.map((file) => file.marketType)).toEqual(['option-usdt']);
    expect(files[0]?.symbol).toContain('261127');
  });

  it('交割合约:粗声明 future-usdt 服务实际 future,名录仍写驱动键', async () => {
    const base = fakeExchange();
    const exchange = fakeExchange({
      markets: {
        ...base.markets,
        'BTC/USDT:USDT-250328': {
          symbol: 'BTC/USDT:USDT-250328', base: 'BTC', quote: 'USDT',
          spot: false, contract: true, type: 'future', future: true, linear: true,
          settle: 'USDT', expiry: Date.UTC(2025, 2, 28), active: true,
        },
      },
    });
    const files = await createCcxtBarSource({
      id: 'gate', http, marketTypes: ['future-usdt'], now: () => NOW, load: async () => exchange,
    }).listInstruments();
    expect(files.map((file) => file.marketType)).toEqual(['future-usdt']);
  });

  it('precisionMode 不可判定时不写 tickSize', async () => {
    const exchange = fakeExchange({ precisionMode: 3 });
    const [file] = await driver(exchange).listInstruments();
    expect(file).not.toHaveProperty('tickSize');
  });
});

describe('fetchBars', () => {
  it('解回 unified symbol、丢掉形成中的那根、返回 nextFrom', async () => {
    const calls: unknown[] = [];
    const exchange = fakeExchange({
      async fetchOHLCV(symbol, timeframe, since, limit) {
        calls.push({ symbol, timeframe, since, limit });
        return [
          [NOW - 3 * HOUR, 1, 2, 0.5, 1.5, 100],
          [NOW - 2 * HOUR, 2, 3, 1.5, 2.5, 200],
          [NOW - 1 * HOUR + 1, 3, 4, 2.5, 3.5, 300],
        ];
      },
    });
    const page = await driver(exchange).fetchBars({
      venue: 'gate',
      marketType: 'spot',
      symbol: 'BTC%2FUSDT',
      kind: 'trade',
      tf: '1h',
      from: NOW - 4 * HOUR,
      to: NOW,
      limit: 10,
    });
    expect(calls).toEqual([{ symbol: 'BTC/USDT', timeframe: '1h', since: NOW - 4 * HOUR, limit: 10 }]);
    expect(page.records.map((record) => record.eventTime)).toEqual([NOW - 3 * HOUR, NOW - 2 * HOUR]);
    expect(page.nextFrom).toBe(NOW - HOUR);
  });

  it('粗声明能服务精确实际键;结算币不同仍然拒绝', async () => {
    const source = createCcxtBarSource({
      id: 'gate', http, marketTypes: ['future-usdt', 'option-usdt'], now: () => NOW, load: async () => fakeExchange(),
    });
    const page = await source.fetchBars({
      venue: 'gate', marketType: 'future-linear-usdt-20250328', symbol: 'BTC%2FUSDT%3AUSDT',
      kind: 'trade', tf: '1h', from: NOW - 4 * HOUR, to: NOW, limit: 10,
    });
    expect(page.records).toHaveLength(2);
    await expect(source.fetchBars({
      venue: 'gate', marketType: 'option-linear-usdt-20261127-0.08-C', symbol: 'BTC%2FUSDT%3AUSDT',
      kind: 'trade', tf: '1h', from: NOW - 4 * HOUR, to: NOW, limit: 10,
    })).resolves.toBeDefined();
    await expect(source.fetchBars({
      venue: 'gate', marketType: 'future-linear-usdc-20250328', symbol: 'BTC%2FUSDT%3AUSDT',
      kind: 'trade', tf: '1h', from: 1, to: 2, limit: 1,
    })).rejects.toThrow(/只服务/);
  });

  it('市场类型不符 / kind 不符直接拒绝', async () => {
    await expect(driver().fetchBars({
      venue: 'gate', marketType: 'future-usdt', symbol: 'BTC%2FUSDT', kind: 'trade', tf: '1h', from: 1, to: 2, limit: 1,
    })).rejects.toThrow(/只服务/);
    await expect(driver().fetchBars({
      venue: 'gate', marketType: 'spot', symbol: 'BTC%2FUSDT', kind: 'markPrice', tf: '1h', from: 1, to: 2, limit: 1,
    })).rejects.toThrow(/trade/);
  });
});

describe('classifyError', () => {
  const classify = (error: unknown) => driver().classifyError(error);

  it('限速 / 未知标的 / 网络 / 其它', () => {
    expect(classify(Object.assign(new Error('x'), { name: 'RateLimitExceeded' }))).toEqual({
      kind: 'rate-limit', retryAfterMs: 60_000,
    });
    expect(classify(Object.assign(new Error('x'), { name: 'BadSymbol' }))).toEqual({ kind: 'fatal' });
    expect(classify(new Error('ETIMEDOUT'))).toEqual({ kind: 'transient' });
    expect(classify(new Error('boom'))).toEqual({ kind: 'fatal' });
  });
});
