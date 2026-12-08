// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { discoverExchangeIds, discoverExchanges, type ExchangeListLoader } from '../src/host/discovery.ts';

/** 用一个固定返回值冒充 ccxt 模块;注入 loader 让测试不依赖真的 ccxt。 */
function loaderOf(module: unknown): ExchangeListLoader {
  return async () => module;
}

describe('discoverExchangeIds', () => {
  it('CJS 互操作形状 { default: { exchanges } }:归一化并去重', async () => {
    const load = loaderOf({ default: { exchanges: ['Gate', ' gate ', 'MEXC'] } });
    await expect(discoverExchangeIds(load)).resolves.toEqual(['gate', 'mexc']);
  });

  it('命名空间形状 { exchanges }:原样读出', async () => {
    const load = loaderOf({ exchanges: ['kraken'] });
    await expect(discoverExchangeIds(load)).resolves.toEqual(['kraken']);
  });

  it('元素里的 null / 42 / 空串被忽略,不影响其余 id', async () => {
    const load = loaderOf({ exchanges: [null, 42, '', ' bybit '] });
    await expect(discoverExchangeIds(load)).resolves.toEqual(['bybit']);
  });

  it('形状不认时抛可读错误', async () => {
    await expect(discoverExchangeIds(loaderOf({}))).rejects.toThrow(/exchanges/);
    await expect(discoverExchangeIds(loaderOf({ exchanges: 'nope' }))).rejects.toThrow(/exchanges/);
  });

  it('清单为空时抛错,而不是静默注册零个交易所', async () => {
    await expect(discoverExchangeIds(loaderOf({ exchanges: [] }))).rejects.toThrow(/exchanges/);
  });

  it('注入的加载器抛错时原样冒泡', async () => {
    const boom = new Error('没装 ccxt');
    const load: ExchangeListLoader = async () => { throw boom; };
    await expect(discoverExchangeIds(load)).rejects.toBe(boom);
  });
});

describe('discoverExchanges', () => {
  /** 执行方法全为 false 的 `has` 子集:只有行情能力的假交易所。 */
  const NO_METHODS = {
    createOrder: false,
    createStopOrder: false,
    createStopLimitOrder: false,
    createStopMarketOrder: false,
    createTakeProfitOrder: false,
    createTrailingPercentOrder: false,
    createPostOnlyOrder: false,
    cancelOrder: false,
    fetchBalance: false,
    fetchPositions: false,
    fetchOrders: false,
    fetchMyTrades: false,
    setLeverage: false,
    setMarginMode: false,
  };

  /** 一个够用的假交易所类:构造函数只填静态元数据,不联网。 */
  function fakeExchange(config: {
    fetchOHLCV?: boolean | 'emulated';
    sandbox?: boolean;
    spot?: boolean;
    swap?: boolean;
    future?: boolean;
    option?: boolean;
    types?: readonly string[];
    defaultSubType?: string;
    defaultSettle?: string;
    timeframes?: Record<string, number>;
    requiredCredentials?: Record<string, boolean>;
    rateLimit?: number;
    urls?: unknown;
    /** 执行方法的 `has` 旗标;未写的视为 false。 */
    execution?: Readonly<Record<string, boolean | 'emulated'>>;
  }) {
    return class Fake {
      readonly has = {
        fetchOHLCV: config.fetchOHLCV ?? true,
        sandbox: config.sandbox ?? false,
        spot: config.spot,
        swap: config.swap,
        future: config.future,
        option: config.option,
        ...(config.execution ?? {}),
      };
      readonly options = {
        ...(config.types === undefined ? {} : { fetchMarkets: { types: config.types } }),
        ...(config.defaultSubType === undefined ? {} : { defaultSubType: config.defaultSubType }),
        ...(config.defaultSettle === undefined ? {} : { defaultSettle: config.defaultSettle }),
      };
      readonly timeframes = config.timeframes ?? {};
      readonly requiredCredentials = config.requiredCredentials ?? {};
      readonly rateLimit = config.rateLimit ?? 0;
      readonly urls = config.urls;
    };
  }

  it('读出每个交易所的静态能力;构造失败也不丢 id', async () => {
    const load = loaderOf({
      exchanges: ['alpha', 'beta', 'gamma'],
      alpha: fakeExchange({
        timeframes: { '1m': 1, '1h': 1, '1d': 1 },
        sandbox: true,
        spot: true,
        requiredCredentials: { apiKey: true, secret: true, password: false },
        rateLimit: 200,
        urls: { api: { public: 'https://alpha.test/api' } },
      }),
      beta: fakeExchange({ fetchOHLCV: false, spot: false, swap: true }),
      gamma: class { constructor() { throw new Error('boom'); } },
    });
    await expect(discoverExchanges(load)).resolves.toEqual([
      {
        id: 'alpha',
        timeframes: ['1m', '1h', '1d'],
        hasFetchOHLCV: true,
        hasWatchOHLCV: false,
        sandbox: true,
        marketTypes: ['spot'],
        spot: true,
        perp: false,
        has: NO_METHODS,
        requiredCredentials: ['apiKey', 'secret'],
        rateLimitMs: 200,
        apiUrl: 'https://alpha.test/api',
      },
      {
        id: 'beta',
        timeframes: [],
        hasFetchOHLCV: false,
        hasWatchOHLCV: false,
        sandbox: false,
        // has.swap 但没有方向声明:ccxt 的默认方向是 linear;settle 未知。
        marketTypes: ['linear-unknown'],
        spot: false,
        perp: true,
        has: NO_METHODS,
        requiredCredentials: [],
        rateLimitMs: 0,
        apiUrl: 'https://beta.ccxt.invalid',
      },
      {
        id: 'gamma',
        timeframes: [],
        hasFetchOHLCV: true,
        hasWatchOHLCV: false,
        sandbox: false,
        // 构造失败时退到 ccxt unified 的缺省市场(现货),不是空集合。
        marketTypes: ['spot'],
        spot: true,
        perp: false,
        has: NO_METHODS,
        requiredCredentials: [],
        rateLimitMs: 0,
        apiUrl: 'https://gamma.ccxt.invalid',
      },
    ]);
  });

  it('只有 has.fetchOHLCV、没有任何市场旗标时退到现货，不返回空集合', async () => {
    const load = loaderOf({
      exchanges: ['no-capability'],
      'no-capability': class {
        readonly has = { fetchOHLCV: true };
        readonly timeframes = { '1h': 1 };
        readonly requiredCredentials = {};
      },
    });
    await expect(discoverExchanges(load)).resolves.toMatchObject([
      { id: 'no-capability', marketTypes: ['spot'], spot: true, perp: false },
    ]);
  });

  it("'emulated' 也算支持 fetchOHLCV;缺构造函数的 id 用保守默认", async () => {
    const load = loaderOf({
      default: {
        exchanges: ['alpha', 'missing'],
        alpha: fakeExchange({ fetchOHLCV: 'emulated' }),
      },
    });
    const infos = await discoverExchanges(load);
    expect(infos[0]?.hasFetchOHLCV).toBe(true);
    expect(infos[1]).toEqual({
      id: 'missing',
      timeframes: [],
      hasFetchOHLCV: true,
      hasWatchOHLCV: false,
      sandbox: false,
      marketTypes: ['spot'],
      spot: true,
      perp: false,
      has: NO_METHODS,
      requiredCredentials: [],
      rateLimitMs: 0,
      apiUrl: 'https://missing.ccxt.invalid',
    });
  });

  it("执行能力从 has 投影;'emulated' 与 true 一样算有", async () => {
    const load = loaderOf({
      exchanges: ['trader'],
      trader: fakeExchange({
        types: ['spot'],
        execution: {
          createOrder: true,
          cancelOrder: 'emulated',
          fetchBalance: true,
          fetchPositions: 'emulated',
          fetchOrders: false,
          setMarginMode: false,
        },
      }),
    });
    await expect(discoverExchanges(load)).resolves.toMatchObject([
      {
        id: 'trader',
        has: {
          createOrder: true,
          cancelOrder: true,
          fetchBalance: true,
          fetchPositions: true,
          fetchOrders: false,
          fetchMyTrades: false,
          setLeverage: false,
          setMarginMode: false,
        },
      },
    ]);
  });

  it('市场身份来自真实声明:inverse 不会被硬塞成 linear;future 不进可注册市场', async () => {
    const load = loaderOf({
      exchanges: ['coinm'],
      coinm: fakeExchange({
        types: ['inverse'],
        defaultSubType: 'inverse',
        defaultSettle: 'USD',
        future: true,
      }),
    });
    await expect(discoverExchanges(load)).resolves.toMatchObject([
      // future 是 provider 的能力边界:它不在输出里,也不该把 inverse 挤掉。
      { id: 'coinm', marketTypes: ['inverse-usd'], spot: false, perp: true },
    ]);
  });

  it('spot + linear + inverse 三种身份都注册;settle 缺失记 unknown', async () => {
    const load = loaderOf({
      exchanges: ['mixed'],
      mixed: fakeExchange({
        types: ['spot', 'linear', 'inverse'],
        option: true,
      }),
    });
    await expect(discoverExchanges(load)).resolves.toMatchObject([
      {
        id: 'mixed',
        marketTypes: ['inverse-unknown', 'linear-unknown', 'spot'],
        spot: true,
        perp: true,
      },
    ]);
  });

  it('只有 future / option 时不给假身份，也不退到现货', async () => {
    const load = loaderOf({
      exchanges: ['future-only'],
      'future-only': fakeExchange({ types: ['future', 'option'], defaultSettle: 'USDT' }),
    });
    await expect(discoverExchanges(load)).resolves.toMatchObject([
      { id: 'future-only', marketTypes: [], spot: false, perp: false },
    ]);
  });

  it('fetchMarkets.types 优先于 has;defaultSettle 折进 settle', async () => {
    const load = loaderOf({
      exchanges: ['bybit-like'],
      'bybit-like': fakeExchange({
        spot: true,
        swap: true,
        types: ['spot', 'linear', 'inverse', 'option'],
        defaultSubType: 'linear',
        defaultSettle: 'USDT',
      }),
    });
    await expect(discoverExchanges(load)).resolves.toMatchObject([
      { marketTypes: ['inverse-usdt', 'linear-usdt', 'spot'] },
    ]);
  });

  it('没有合约族时 defaultSubType 不造出永续身份（bybiteu）', async () => {
    const load = loaderOf({
      exchanges: ['bybiteu'],
      bybiteu: fakeExchange({
        spot: true,
        swap: false,
        types: ['spot'],
        defaultSubType: 'linear',
        defaultSettle: 'USDT',
      }),
    });
    await expect(discoverExchanges(load)).resolves.toMatchObject([
      { id: 'bybiteu', marketTypes: ['spot'], spot: true, perp: false },
    ]);
  });

  it('curated 手写身份优先于静态推断(Hyperliquid → linear-usdc)', async () => {
    const load = loaderOf({
      exchanges: ['hyperliquid'],
      hyperliquid: fakeExchange({ spot: true, swap: true, types: ['spot', 'swap', 'hip3'] }),
    });
    await expect(discoverExchanges(load)).resolves.toMatchObject([
      { marketTypes: ['linear-usdc', 'spot'] },
    ]);
  });

  it('curated 的 settle 提示同样覆盖 Polymarket 永续(pUSD)', async () => {
    // ccxt 的静态元数据里 polymarket 没有 defaultSettle,推断出来是 linear-unknown;
    // curated 手写的 `linear-pusd` 必须替换掉它 —— 否则 venue 的市场键、执行器市场
    // 与湖映射会三处对不上。
    const load = loaderOf({
      exchanges: ['polymarket'],
      polymarket: fakeExchange({ swap: true, types: ['swap'] }),
    });
    await expect(discoverExchanges(load)).resolves.toMatchObject([
      { id: 'polymarket', marketTypes: ['linear-pusd'] },
    ]);
  });

  it('形状不认 / 空清单时抛与 id 版相同的错误', async () => {
    await expect(discoverExchanges(loaderOf({}))).rejects.toThrow(/exchanges/);
    await expect(discoverExchanges(loaderOf({ exchanges: [] }))).rejects.toThrow(/exchanges/);
  });
});
