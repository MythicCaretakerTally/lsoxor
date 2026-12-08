import { describe, expect, it } from 'vitest';
import type { FetchJson } from 'dsh-invest';
import { CCXT_TIMEFRAMES, ccxtVenue, marketTypeOf, type CcxtExchangeLike, type CcxtMarket } from '../src/host/venue.ts';
import { coinbaseTicker, hyperliquidTicker } from '../src/host/ticker.ts';
import { ccxtManifests } from '../src/shared/manifest.ts';

/** 一个假的 ccxt 客户端:只记调用、回固定数据。 */
function fakeExchange(overrides: Partial<CcxtExchangeLike> = {}): CcxtExchangeLike & {
  readonly calls: { symbol: string; timeframe?: string; since?: number; limit?: number }[];
} {
  const calls: { symbol: string; timeframe?: string; since?: number; limit?: number }[] = [];
  return {
    calls,
    markets: {
      'BTC/USDT': { symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', spot: true, active: true },
      'ETH/USDT': { symbol: 'ETH/USDT', base: 'ETH', quote: 'USDT', spot: true },
      'BTC/USDT:USDT': { symbol: 'BTC/USDT:USDT', base: 'BTC', quote: 'USDT', spot: false, contract: true, swap: true, linear: true, settle: 'USDT' },
      'OLD/USDT': { symbol: 'OLD/USDT', base: 'OLD', quote: 'USDT', spot: true, active: false },
      // 长尾交易所的市场表两类并存,且类型要等 loadMarkets() 之后才知道;'any' 用例需要纯 spot 与纯 perp 各一行。
      'DOGE/USDT': { symbol: 'DOGE/USDT', base: 'DOGE', quote: 'USDT', spot: true },
      'SOL/USDT:USDT': { symbol: 'SOL/USDT:USDT', base: 'SOL', quote: 'USDT', spot: false, contract: true, swap: true, linear: true, settle: 'USDT' },
      'BTC/USD:BTC': { symbol: 'BTC/USD:BTC', base: 'BTC', quote: 'USD', spot: false, contract: true, swap: true, inverse: true, settle: 'BTC' },
      // 下架的衍生品:用来钉住 'any' 的 active 过滤对衍生品同样生效。
      'DEAD/USDT:USDT': { symbol: 'DEAD/USDT:USDT', base: 'DEAD', quote: 'USDT', contract: true, swap: true, linear: true, settle: 'USDT', active: false },
    },
    async loadMarkets() { return this.markets; },
    async fetchOHLCV(symbol, timeframe, since, limit) {
      calls.push({ symbol, ...(timeframe === undefined ? {} : { timeframe }), ...(since === undefined ? {} : { since }), ...(limit === undefined ? {} : { limit }) });
      return [
        [1_600_000_000_000, 1, 2, 0.5, 1.5, 100],
        ['1600003600000', '1.1', '2.1', '0.6', '1.6', '110'],
      ];
    },
    ...overrides,
  };
}

/** 固定出站面。 */
const ports = { fetchJson: async () => ({ status: 200, body: {} }) };

describe('ccxtVenue', () => {
  it('把 Vela 周期映射成 ccxt timeframe,并把行读成 FeedBar', async () => {
    const exchange = fakeExchange();
    const venue = ccxtVenue({ id: 'okx', load: async () => exchange });

    expect(venue.id).toBe('okx');
    expect(venue.provider).toBe('okx');
    expect(venue.timeframes).toContain('60');

    const bars = await venue.bars!(
      { ticker: 'BTC/USDT', timeframe: '60', from: 1_600_000_000_000, to: 1_600_100_000_000, limit: 200 },
      ports,
    );
    expect(exchange.calls).toEqual([{ symbol: 'BTC/USDT', timeframe: '1h', since: 1_600_000_000_000, limit: 200 }]);
    expect(bars).toEqual([
      { time: 1_600_000_000_000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 },
      { time: 1_600_003_600_000, open: 1.1, high: 2.1, low: 0.6, close: 1.6, volume: 110 },
    ]);
  });


  it('venue id 带 ccxt 命名空间时,加载用反解析出的交易所 id', async () => {
    const seen: string[] = [];
    const venue = ccxtVenue({
      id: 'ccxt.polymarket',
      market: 'linear-pusd',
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
    expect(venue.id).toBe('ccxt.polymarket');
    expect(venue.provider).toBe('ccxt.polymarket');
    const rows = await venue.symbols!({ fetchJson: async () => ({ status: 200, body: {} }) });
    expect(rows.map((row) => row.ticker)).toEqual(['SP500/USD:PUSD']);
    // 命名空间是公共身份,加载仍然用上游交易所 id。
    expect(seen).toEqual(['polymarket']);
  });

  it('派生源(不在命名空间里)用显式 exchange 加载', async () => {
    const seen: string[] = [];
    const venue = ccxtVenue({
      id: 'okx_spot_conn1',
      exchange: 'okx',
      market: 'spot',
      load: async (exchange) => { seen.push(exchange); return fakeExchange(); },
    });
    await venue.symbols!({ fetchJson: async () => ({ status: 200, body: {} }) });
    expect(seen).toEqual(['okx']);
  });
  it('支持的周期之外抛错(调用方回退别的源)', async () => {
    const venue = ccxtVenue({ id: 'okx', load: async () => fakeExchange() });
    await expect(venue.bars!(
      { ticker: 'BTC/USDT', timeframe: '2', from: 1, to: 2, limit: 10 },
      ports,
    )).rejects.toThrow(/不支持周期/);
  });

  it('CCXT_TIMEFRAMES 有 2h / 6h / 8h / 12h 四档', () => {
    expect(CCXT_TIMEFRAMES).toMatchObject({ '120': '2h', '360': '6h', '480': '8h', '720': '12h' });
  });

  it('6h / 8h / 12h / 2h 不再抛「不支持周期」', async () => {
    const cases = [
      ['120', '2h'],
      ['360', '6h'],
      ['480', '8h'],
      ['720', '12h'],
    ] as const;
    for (const [vela, ccxtTimeframe] of cases) {
      const exchange = fakeExchange();
      const venue = ccxtVenue({ id: 'okx', load: async () => exchange });
      await expect(venue.bars!(
        { ticker: 'BTC/USDT', timeframe: vela, from: 1_600_000_000_000, to: 1_600_100_000_000, limit: 10 },
        ports,
      )).resolves.toHaveLength(2);
      expect(exchange.calls[0]?.timeframe).toBe(ccxtTimeframe);
    }
  });

  it('标的枚举只留 spot 且未下架的市场', async () => {
    const venue = ccxtVenue({ id: 'kraken', load: async () => fakeExchange() });
    await expect(venue.symbols!(ports)).resolves.toEqual([
      { ticker: 'BTC/USDT', description: 'BTC / USDT', type: 'crypto' },
      { ticker: 'ETH/USDT', description: 'ETH / USDT', type: 'crypto' },
      { ticker: 'DOGE/USDT', description: 'DOGE / USDT', type: 'crypto' },
    ]);
  });

  it('整张市场表都标成下架时仍返回,状态记 UNKNOWN', async () => {
    // btcbox:ccxt 的网站元数据被 Cloudflare 挡住、enable 缺失,全表都成了 active=false。
    const venue = ccxtVenue({
      id: 'ccxt.btcbox',
      market: 'spot',
      load: async () => fakeExchange({
        markets: {
          'BTC/JPY': { symbol: 'BTC/JPY', base: 'BTC', quote: 'JPY', spot: true, active: false },
          'ETH/JPY': { symbol: 'ETH/JPY', base: 'ETH', quote: 'JPY', spot: true, active: false },
        },
      }),
    });
    await expect(venue.symbols!(ports)).resolves.toEqual([
      { ticker: 'BTC/JPY', description: 'BTC / JPY', type: 'crypto', status: 'UNKNOWN' },
      { ticker: 'ETH/JPY', description: 'ETH / JPY', type: 'crypto', status: 'UNKNOWN' },
    ]);
  });

  it("market: 'any' 时现货与永续都枚举,type 按每个市场自己的旗标决定", async () => {
    const venue = ccxtVenue({ id: 'kraken', market: 'any', load: async () => fakeExchange() });
    const symbols = await venue.symbols!(ports);
    const tickers = symbols.map((symbol) => symbol.ticker);
    const typeOf = (ticker: string): string | undefined =>
      symbols.find((symbol) => symbol.ticker === ticker)?.type;

    // 长尾交易所的多种市场混在同一张表里,都不能被过滤掉。
    expect(typeOf('BTC/USDT')).toBe('crypto');
    expect(typeOf('SOL/USDT:USDT')).toBe('crypto');
    expect(typeOf('BTC/USD:BTC')).toBe('crypto');

    // active 过滤仍在:下架的现货与下架的永续一视同仁。
    expect(tickers).not.toContain('OLD/USDT');
    expect(tickers).not.toContain('DEAD/USDT:USDT');
  });

  it('currencies 端点挂掉时仍能读到市场表(cryptomus)', async () => {
    const installed: Record<string, CcxtMarket> = {};
    const venue = ccxtVenue({
      id: 'ccxt.cryptomus',
      market: 'spot',
      load: async () => ({
        get markets() { return Object.keys(installed).length === 0 ? undefined : installed; },
        loadMarkets: async () => { throw new Error('GET /v1/exchange/market/assets 404'); },
        fetchMarkets: async () => [{ symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', spot: true }],
        setMarkets: (markets: readonly CcxtMarket[]) => {
          for (const market of markets) installed[market.symbol] = market;
          return installed;
        },
        fetchOHLCV: async () => [],
      }),
    });
    await expect(venue.symbols!(ports)).resolves.toEqual([
      { ticker: 'BTC/USDT', description: 'BTC / USDT', type: 'crypto' },
    ]);
  });

  it('第一次加载失败不缓存,下一次可以重试', async () => {
    let attempt = 0;
    const venue = ccxtVenue({
      id: 'bybit',
      load: async () => {
        attempt += 1;
        if (attempt === 1) throw new Error('没装 ccxt');
        return fakeExchange();
      },
    });
    await expect(venue.bars!(
      { ticker: 'BTC/USDT', timeframe: '60', from: 1, to: 2, limit: 10 },
      ports,
    )).rejects.toThrow(/没装 ccxt/);
    const bars = await venue.bars!(
      { ticker: 'BTC/USDT', timeframe: '60', from: 1, to: 2, limit: 10 },
      ports,
    );
    expect(bars).toHaveLength(2);
  });

  it('两个出站面各用各的客户端:后一个工作区不会走前一个的代理', async () => {
    const seen: string[] = [];
    const port = (label: string): FetchJson => async (url) => {
      seen.push(`${label}:${url}`);
      return { status: 200, body: {} };
    };
    const portA = port('A');
    const portB = port('B');
    const loadCalls: string[] = [];
    const venue = ccxtVenue({
      id: 'okx',
      load: async (_exchange, fetchImpl) => {
        loadCalls.push('load');
        return fakeExchange({
          async fetchOHLCV() {
            // 真实 ccxt 的每个请求都经过它自己的 fetch;这里显式走一遍端口。
            await fetchImpl('https://okx.test/ohlcv');
            return [[1_600_000_000_000, 1, 2, 0.5, 1.5, 100]];
          },
        });
      },
    });

    const query = { ticker: 'BTC/USDT', timeframe: '60', from: 1, to: 2, limit: 10 };
    await venue.bars!(query, { fetchJson: portA });
    await venue.bars!(query, { fetchJson: portB });

    // 两个端口各被自己的请求打了一次,没有任何一次串到对方。
    expect(seen).toEqual(['A:https://okx.test/ohlcv', 'B:https://okx.test/ohlcv']);
    expect(loadCalls).toHaveLength(2);

    // 同一端口再来一次仍复用已加载的客户端(缓存没有被拆成每次请求一个)。
    await venue.bars!(query, { fetchJson: portA });
    expect(loadCalls).toHaveLength(2);
  });

  it('ccxt 的坏行(非数字/非数组)抛错,不把 0 当价格', async () => {
    const venue = ccxtVenue({
      id: 'okx',
      load: async () => fakeExchange({ fetchOHLCV: async () => [['x', 1, 2, 3, 4, 5]] }),
    });
    await expect(venue.bars!(
      { ticker: 'BTC/USDT', timeframe: '60', from: 1, to: 2, limit: 10 },
      ports,
    )).rejects.toThrow(/不是数字/);

    const nested = ccxtVenue({ id: 'okx', load: async () => fakeExchange({ fetchOHLCV: async () => [1] as unknown as readonly unknown[][] }) });
    await expect(nested.bars!(
      { ticker: 'BTC/USDT', timeframe: '60', from: 1, to: 2, limit: 10 },
      ports,
    )).rejects.toThrow(/不是数组/);
  });
});

describe('marketTypeOf', () => {
  const market = (overrides: Partial<CcxtMarket>): CcxtMarket => ({ symbol: 'X', ...overrides });

  it('线性/反向永续的键保持不变', () => {
    expect(marketTypeOf(market({ type: 'swap', swap: true, linear: true, settle: 'USDT' })))
      .toBe('linear-usdt');
    expect(marketTypeOf(market({ type: 'swap', swap: true, inverse: true, settle: 'BTC' })))
      .toBe('inverse-btc');
    // 少数交易所只把方向写在 type 上,没有 linear/inverse 旗标。
    expect(marketTypeOf(market({ type: 'linear', settle: 'USDT' }))).toBe('linear-usdt');
  });

  it('交割合约先认 type=future,不因 linear 旗标撞进永续键', () => {
    // 20:00 UTC 已是次日(东八区):日期必须按 UTC 折,否则同一合约会有两个键。
    const expiry = Date.UTC(2025, 2, 28, 20);
    expect(marketTypeOf(market({ type: 'future', future: true, linear: true, settle: 'USDT', expiry })))
      .toBe('future-linear-usdt-20250328');
    expect(marketTypeOf(market({ type: 'future', future: true, inverse: true, settle: 'USD', expiry })))
      .toBe('future-inverse-usd-20250328');
  });

  it('contract + expiry 但没有 type 时也认成交割', () => {
    expect(marketTypeOf(market({ contract: true, linear: true, settle: 'USDT', expiry: Date.UTC(2025, 2, 28) })))
      .toBe('future-linear-usdt-20250328');
  });

  it('期权键带 margin/settle/UTC 到期日/行权价/方向', () => {
    // 20:00 UTC 在东八区已是次日,键里的日期仍取 UTC。
    const expiry = Date.UTC(2024, 11, 27, 20);
    expect(marketTypeOf(market({
      type: 'option', option: true, inverse: true, settle: 'BTC', expiry, strike: 100000, optionType: 'call',
    }))).toBe('option-inverse-btc-20241227-100000-C');
    expect(marketTypeOf(market({
      type: 'option', linear: true, settle: 'USDT', expiry, strike: 0.08, optionType: 'P',
    }))).toBe('option-linear-usdt-20241227-0.08-P');
  });

  it('结算币缺失记 unknown,不默认 USDT', () => {
    expect(marketTypeOf(market({ swap: true, linear: true }))).toBe('linear-unknown');
  });

  it('缺 expiry / strike / optionType 时认不出,不编假日期或默认方向', () => {
    const expiry = Date.UTC(2025, 2, 28);
    expect(marketTypeOf(market({ type: 'future', linear: true, settle: 'USDT' }))).toBeUndefined();
    expect(marketTypeOf(market({ type: 'future', linear: true, settle: 'USDT', expiry: Number.NaN }))).toBeUndefined();
    expect(marketTypeOf(market({ type: 'option', linear: true, settle: 'USDT', expiry, optionType: 'call' }))).toBeUndefined();
    expect(marketTypeOf(market({ type: 'option', linear: true, settle: 'USDT', strike: 100, optionType: 'call' }))).toBeUndefined();
    expect(marketTypeOf(market({ type: 'option', linear: true, settle: 'USDT', expiry, strike: 100 }))).toBeUndefined();
  });

  it('没有保证金方向或认不出 type 时返回 undefined', () => {
    expect(marketTypeOf(market({ type: 'swap', swap: true, settle: 'USDT' }))).toBeUndefined();
    expect(marketTypeOf(market({ type: 'future', settle: 'USDT', expiry: Date.UTC(2025, 2, 28) }))).toBeUndefined();
    expect(marketTypeOf(market({ type: 'margin', settle: 'USDT' }))).toBeUndefined();
    expect(marketTypeOf(market({}))).toBeUndefined();
  });

  it('spot 优先级最高', () => {
    expect(marketTypeOf(market({ spot: true, type: 'option' }))).toBe('spot');
  });
});

describe('ccxt 的永续与老 ticker 写法', () => {
  it('linear marketType 只枚举同身份的线性永续,type=futures', async () => {
    const venue = ccxtVenue({
      id: 'hyperliquid',
      market: 'linear-usdc',
      load: async () => ({
        markets: {
          'BTC/USDC:USDC': { symbol: 'BTC/USDC:USDC', base: 'BTC', quote: 'USDC', contract: true, swap: true, linear: true, settle: 'USDC' },
          'ETH/USDC:USDC': { symbol: 'ETH/USDC:USDC', base: 'ETH', quote: 'USDC', swap: true, linear: true, settle: 'USDC' },
          'BTC/USDC': { symbol: 'BTC/USDC', base: 'BTC', quote: 'USDC', spot: true },
          'OLD/USDC:USDC': { symbol: 'OLD/USDC:USDC', base: 'OLD', quote: 'USDC', contract: true, linear: true, settle: 'USDC', active: false },
        },
        async fetchOHLCV() { return []; },
      }),
    });
    await expect(venue.symbols!(ports)).resolves.toEqual([
      { ticker: 'BTC/USDC:USDC', description: 'BTC / USDC', type: 'crypto' },
      { ticker: 'ETH/USDC:USDC', description: 'ETH / USDC', type: 'crypto' },
    ]);
  });

  it('inverse marketType 与 linear 互不串味', async () => {
    const venue = ccxtVenue({
      id: 'binancecoinm',
      market: 'inverse-usd',
      load: async () => ({
        markets: {
          'BTC/USD:BTC': { symbol: 'BTC/USD:BTC', base: 'BTC', quote: 'USD', contract: true, swap: true, inverse: true, settle: 'USD' },
          'ETH/USDT:USDT': { symbol: 'ETH/USDT:USDT', base: 'ETH', quote: 'USDT', contract: true, swap: true, linear: true, settle: 'USDT' },
        },
        async fetchOHLCV() { return []; },
      }),
    });
    await expect(venue.symbols!(ports)).resolves.toEqual([
      { ticker: 'BTC/USD:BTC', description: 'BTC / USD', type: 'crypto' },
    ]);
  });

  it('ticker 映射只在请求时用:老写法折成 ccxt unified symbol', async () => {
    const calls: string[] = [];
    const venue = ccxtVenue({
      id: 'hyperliquid',
      ticker: (raw) => (raw.includes('/') ? raw : `${raw}/USDC:USDC`),
      load: async () => ({
        markets: {},
        async fetchOHLCV(symbol) {
          calls.push(symbol);
          return [];
        },
      }),
    });
    await venue.bars!({ ticker: 'BTC', timeframe: '60', from: 1, to: 2, limit: 10 }, ports);
    await venue.bars!({ ticker: 'ETH/USDC:USDC', timeframe: '60', from: 1, to: 2, limit: 10 }, ports);
    expect(calls).toEqual(['BTC/USDC:USDC', 'ETH/USDC:USDC']);
  });

  it('timeframes / maxLimit 可以由源覆盖', () => {
    const venue = ccxtVenue({
      id: 'coinbase',
      timeframes: ['1', '5', 'D'],
      maxLimit: 300,
      load: async () => ({ markets: {}, async fetchOHLCV() { return []; } }),
    });
    expect(venue.timeframes).toEqual(['1', '5', 'D']);
    expect(venue.maxLimit).toBe(300);
  });
});

describe('Ticker 映射函数', () => {
  it('coinbase: `BTC-USD` / `btcusd` → `BTC/USD`', () => {
    expect(coinbaseTicker('BTC-USD')).toBe('BTC/USD');
    expect(coinbaseTicker('btc/usd')).toBe('BTC/USD');
  });

  it('hyperliquid: 裸 ticker → `/USDC:USDC`,已带分隔符原样', () => {
    expect(hyperliquidTicker('BTC')).toBe('BTC/USDC:USDC');
    expect(hyperliquidTicker('BTC/USDC:USDC')).toBe('BTC/USDC:USDC');
  });
});

describe('错误三分类', () => {
  const classify = (error: unknown): string | undefined =>
    ccxtVenue({ id: 'okx', load: async () => fakeExchange() }).classifyError?.(error);

  it('ccxt 的限速类折成 rate-limited', () => {
    expect(classify(Object.assign(new Error('slow down'), { name: 'RateLimitExceeded' })))
      .toBe('rate-limited');
    expect(classify(new Error('HTTP 429 too many requests'))).toBe('rate-limited');
    expect(classify(new Error('rate limit exceeded'))).toBe('rate-limited');
  });

  it('没有这个标的折成 not-covered', () => {
    expect(classify(Object.assign(new Error('bad'), { name: 'BadSymbol' }))).toBe('not-covered');
    // 交易所明确说「不支持这个周期/能力」也是 not-covered，不是上游故障。
    expect(classify(Object.assign(new Error('unsupported'), { name: 'NotSupported' }))).toBe('not-covered');
    expect(classify(new Error('binance does not have market symbol BTCUSDT')))
      .toBe('not-covered');
    expect(classify(new Error('market BTC/USDT not found'))).toBe('not-covered');
  });

  it('其余一律 upstream-error', () => {
    expect(classify(new Error('boom'))).toBe('upstream-error');
    expect(classify(new Error('authentication failed'))).toBe('upstream-error');
  });
});

describe('最小价格变动', () => {
  function precisionExchange(precisionMode: number | undefined, price: unknown): CcxtExchangeLike {
    return fakeExchange({
      ...(precisionMode === undefined ? {} : { precisionMode }),
      markets: {
        'BTC/USDT': {
          symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', spot: true,
          precision: { price: price as number },
        },
      },
    });
  }

  it('TICK_SIZE: precision.price 就是 tick', async () => {
    const venue = ccxtVenue({ id: 'okx', load: async () => precisionExchange(4, 0.01) });
    await expect(venue.symbols!(ports)).resolves.toEqual([
      { ticker: 'BTC/USDT', description: 'BTC / USDT', type: 'crypto', mintick: 0.01 },
    ]);
  });

  it('DECIMAL_PLACES: precision.price 是小数位数', async () => {
    const venue = ccxtVenue({ id: 'okx', load: async () => precisionExchange(2, 2) });
    await expect(venue.symbols!(ports)).resolves.toEqual([
      { ticker: 'BTC/USDT', description: 'BTC / USDT', type: 'crypto', mintick: 0.01 },
    ]);
  });

  it('未知 precisionMode / 非数 / 缺失都不写 mintick', async () => {
    for (const exchange of [
      precisionExchange(3, 2),
      precisionExchange(4, 'nope'),
      precisionExchange(undefined, 0.01),
    ]) {
      const venue = ccxtVenue({ id: 'okx', load: async () => exchange });
      const [symbol] = await venue.symbols!(ports);
      expect(symbol).not.toHaveProperty('mintick');
    }
  });
});

describe('湖映射', () => {
  it('现货/永续各自声明,any 不声明', async () => {
    const { ccxtVenue } = await import('../src/host/venue.ts');
    const { encodeLakeSymbol } = await import('../src/host/lake.ts');
    const spot = ccxtVenue({ id: 'okx', market: 'spot', load: async () => ({}) as never });
    expect(spot.lake).toMatchObject({ venue: 'okx', marketType: 'spot' });
    expect(spot.lake?.ticker('BTC/USDT')).toBe(encodeLakeSymbol('BTC/USDT'));
    expect(spot.lake?.timeframe('1')).toBe('1m');
    // 湖现在也认 `3m`；超过一天的月线仍不映射，读继续走上游。
    expect(spot.lake?.timeframe('3')).toBe('3m');
    expect(spot.lake?.timeframe('3M')).toBeUndefined();
    expect(ccxtVenue({ id: 'okx', market: 'linear-usdt', load: async () => ({}) as never }).lake?.marketType).toBe('linear-usdt');
    // 长尾交易所混着现货与永续:猜一个 marketType 会把数据写进错的序列。
    expect(ccxtVenue({ id: 'okx', market: 'any', load: async () => ({}) as never }).lake).toBeUndefined();
  });

  it('派生源的湖 venue 用交易所 id,不是派生 id', async () => {
    const { ccxtVenue } = await import('../src/host/venue.ts');
    const derived = ccxtVenue({ id: 'okx_spot_abc123', exchange: 'okx', market: 'spot', load: async () => ({}) as never });
    expect(derived.lake?.venue).toBe('okx');
  });
});

describe('标的图标', () => {
  it('manifest 声明加密图标模板', () => {
    const icon = 'https://crypto-icons.ledger.com/{base}.png';
    for (const manifest of ccxtManifests()) expect(manifest.symbolIcon).toBe(icon);
  });
});
