// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { projectVenue } from '../../../packages/dsh-invest/src/host/invest/project.ts';
import { catalogOf, ccxtLongTailManifests, ccxtManifests, ccxtMarketDecl, ccxtSymbolGrammar } from '../src/shared/manifest.ts';
import { exchangeIdOfVenue, SOURCES, venueIdOfExchange } from '../src/shared/descriptor.ts';
import type { CcxtExchangeInfo } from '../src/host/discovery.ts';

/** 上游交易所 id → 本插件的 venue id。 */
const venue = venueIdOfExchange;

/** 长尾 manifest 的假发现结果;`has` 只声明这里测得到的那几个方法。 */
function infoOf(id: string, marketTypes: readonly string[], has: Record<string, boolean> = {}) {
  return {
    id,
    marketTypes,
    hasFetchOHLCV: true,
    timeframes: ['1m', '1d'],
    has,
  };
}

/** 一个市场声明 → 规范 marketKey(测试里只用来断言,不引生产代码)。 */
function keyOf(market: { family: string; contract?: { margin: string; settle: string } }): string {
  return market.family === 'spot' ? 'spot' : `${market.contract!.margin}-${market.contract!.settle.toLowerCase()}`;
}

describe('ccxtMarketDecl', () => {
  it('spot / 显式 settle 的永续', () => {
    expect(ccxtMarketDecl('spot')).toMatchObject({ family: 'spot' });
    expect(ccxtMarketDecl('linear-usdc')).toMatchObject({
      family: 'perp', contract: { margin: 'linear', settle: 'USDC' },
    });
    expect(ccxtMarketDecl('inverse-btc')).toMatchObject({
      family: 'perp', contract: { margin: 'inverse', settle: 'BTC' },
    });
    expect(() => ccxtMarketDecl('any')).toThrow(/market/i);
  });

  it('settle 未知时不含糊：不产出 linear-usdt / inverse-btc', () => {
    expect(() => ccxtMarketDecl('linear')).toThrow(/settle/i);
    expect(() => ccxtMarketDecl('inverse')).toThrow(/settle/i);
    // resolvedMarketTypes 已把 `-unknown` 折成族名,这里守住“折过也不再猜”。
    expect(() => ccxtMarketDecl('linear-unknown')).toThrow(/settle/i);
  });

  it('future / option 是显式能力边界：不注册', () => {
    expect(() => ccxtMarketDecl('future-usdt')).toThrow(/future/i);
    expect(() => ccxtMarketDecl('option-usdt')).toThrow(/option/i);
    expect(() => ccxtSymbolGrammar('future-usdt')).toThrow(/future/i);
    expect(() => ccxtSymbolGrammar('option-usdt')).toThrow(/option/i);
  });
});

describe('ccxtManifests', () => {
  it('七条 curated：venue id 在 ccxt 命名空间里，市场身份显式声明', () => {
    const manifests = ccxtManifests();
    expect(manifests.map((one) => one.id)).toEqual([
      'ccxt.coinbase', 'ccxt.hyperliquid', 'ccxt.polymarket', 'ccxt.okx', 'ccxt.bybit', 'ccxt.kraken',
    ]);
    expect(manifests.map((one) => keyOf(one.markets[0]!))).toEqual([
      'spot', 'linear-usdc', 'linear-pusd', 'spot', 'spot', 'spot',     ]);
    expect(manifests[1]!.markets[0]).toMatchObject({
      family: 'perp', contract: { margin: 'linear', settle: 'USDC' },
    });
  });

  it('curated 的湖权重用发现到的 rateLimit；没发现时仍是保守 60', () => {
    const source = SOURCES.find((one) => one.id === 'ccxt.okx')!;
    expect(ccxtManifests([source])[0]!.facets.lake!.caps.weightPerMinute).toBe(60);
    const info = {
      id: 'okx', timeframes: ['1d'], has: {}, marketTypes: ['spot'],
      requiredCredentials: [], rateLimitMs: 100, apiUrl: 'https://okx.test/api',
    };
    const discovered = ccxtManifests([source], new Map([['okx', info as never]]))[0]!;
    const lake = discovered.facets.lake!;
    expect(lake.caps.weightPerMinute).toBe(600);
    // 湖实际注册的是 create() 造出来的 BarSource，权重必须也跟上。
    const created = lake.create({ fetchJson: async () => { throw new Error('unused'); } } as never);
    const driver = Array.isArray(created) ? created[0]! : created;
    expect(driver.bars.limits.weightPerMinute).toBe(600);
  });

  it('Polymarket 永续在命名空间里,与预测市场的 venue `polymarket` 井水不犯河水', () => {
    const source = SOURCES.find((one) => one.id === 'ccxt.polymarket')!;
    expect(exchangeIdOfVenue(source.id)).toBe('polymarket');
    // 命名空间规则是双向的:裸 `polymarket` 不属于 ccxt 的 id 空间。
    expect(exchangeIdOfVenue('polymarket')).toBeUndefined();
    const manifest = ccxtManifests([source])[0]!;
    expect(manifest.id).toBe('ccxt.polymarket');
    expect(manifest.markets[0]).toMatchObject({
      family: 'perp', contract: { margin: 'linear', settle: 'PUSD' },
    });
    expect(manifest.facets.history).toBeDefined();
    expect(manifest.facets.catalog).toBeDefined();
  });

  it('Polymarket 永续的符号语法只认 PUSD 后缀的永续', () => {
    const grammar = ccxtSymbolGrammar('linear-pusd');
    if (!('matches' in grammar)) throw new Error('永续的符号语法应该是谓词');
    expect(grammar.matches('SP500/USD:PUSD')).toBe(true);
    expect(grammar.matches('BTC/USD:PUSD')).toBe(true);
    expect(grammar.matches('BTC/USDT:USDT')).toBe(false);
    expect(grammar.matches('BTC/USD')).toBe(false);
  });

  it('未发现时 curated 用保守周期表（kraken 不含 6h/8h/12h）', () => {
    const kraken = ccxtManifests().find((one) => one.id === venue('kraken'))!;
    const caps = kraken.facets.history!.caps.timeframes;
    expect(caps).toEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M']);
    expect(kraken.facets.history!.caps.planes).toEqual({ spot: 'crypto:spot' });
    for (const unsupported of ['2h', '6h', '8h', '12h']) {
      expect(caps, unsupported).not.toContain(unsupported);
    }
  });

  it('Coinbase 的 360（6h）进入 caps，不被静默丢掉', () => {
    const coinbase = ccxtManifests().find((one) => one.id === venue('coinbase'))!;
    expect(coinbase.facets.history!.caps.timeframes).toContain('6h');
    expect(coinbase.facets.history!.caps.timeframes).toEqual(['1m', '5m', '15m', '1h', '6h', '1d']);
  });

  it('history 切面挂了 classifyError（核心投影会带到 Venue.classifyError）', () => {
    const history = ccxtManifests()[0]!.facets.history!;
    expect(history.classifyError).toBeTypeOf('function');
    const classify = history.classifyError!;
    expect(classify(Object.assign(new Error('slow'), { name: 'RateLimitExceeded' }))).toBe('rate-limited');
    expect(classify(Object.assign(new Error('missing'), { name: 'BadSymbol' }))).toBe('not-covered');
    expect(classify(new Error('boom'))).toBe('upstream-error');
  });

  it('核心投影把 history.classifyError 带到 Venue.classifyError', () => {
    const venue = projectVenue(ccxtManifests()[0]!);
    expect(venue).toBeDefined();
    expect(venue!.classifyError).toBeTypeOf('function');
    expect(venue!.classifyError!(Object.assign(new Error('slow'), { name: 'RateLimitExceeded' })))
      .toBe('rate-limited');
    expect(venue!.classifyError!(Object.assign(new Error('missing'), { name: 'BadSymbol' })))
      .toBe('not-covered');
  });

  it('curated 只声明 spot 时，adapter 不声明 perp 执行器/账户卡', () => {
    const okxInfo = {
      id: 'okx',
      timeframes: ['1m', '1d'],
      hasFetchOHLCV: true,
      sandbox: false,
      marketTypes: ['spot', 'linear-usdt'],
      spot: true,
      perp: true,
      has: {
        createOrder: true, cancelOrder: true, fetchBalance: true, fetchPositions: false,
        fetchOrders: false, fetchMyTrades: false, setLeverage: false, setMarginMode: false,
      },
      requiredCredentials: ['apiKey', 'secret'],
      rateLimitMs: 0,
      apiUrl: 'https://okx.test/api',
    };
    const source = SOURCES.find((one) => one.id === venue('okx'))!;
    const manifest = ccxtManifests([source], new Map([['okx', okxInfo as never]]))[0]!;
    const execution = manifest.facets.execution!;
    expect(execution.caps.markets).toEqual(['spot']);
    expect(execution.adapter!.executorIds).toEqual([`paper:${venue('okx')}:spot`, `live:${venue('okx')}:spot`]);

    const cards = execution.adapter!.cards({
      connectionId: 'conn', label: 'OKX', mode: 'live',
      capabilities: execution.adapter!.capabilities.map((capability) => ({ ...capability, available: true })),
      probeMeta: { spot: true, perp: true },
    });
    // 即使探针说 perp 可用，manifest 没声明 linear-usdt 就不该出 perp 卡。
    expect(cards.accounts.map((one) => one.market)).toEqual(['spot']);
    expect(cards.sources.map((one) => one.market)).toEqual(['spot']);
  });

  it('live/testnet 执行器与 paper 一样带 venue（账户/票据据此找行情）', () => {
    const okxInfo = {
      id: 'okx', timeframes: ['1m'], hasFetchOHLCV: true, sandbox: false,
      marketTypes: ['spot'], spot: true, perp: false,
      has: { createOrder: true, cancelOrder: true, fetchBalance: true, fetchPositions: false },
      requiredCredentials: ['apiKey', 'secret'], rateLimitMs: 0, apiUrl: 'https://okx.test/api',
    };
    const source = SOURCES.find((one) => one.id === venue('okx'))!;
    const execution = ccxtManifests([source], new Map([['okx', okxInfo as never]]))[0]!.facets.execution!;
    const scope = { root: '/tmp', now: () => 0, egress: async () => async () => ({ ok: true }) } as never;
    for (const mode of ['live', 'testnet'] as const) {
      const executor = execution.createIn!(mode, 'spot', scope);
      expect(executor.venue).toBe(venue('okx'));
      expect(executor.mode).toBe(mode);
      expect(executor.modes).toEqual([mode]);
      expect(executor.accountKind).toBe('cash');
      expect(executor.supportsLeverage).toBe(false);
    }
  });

  it('只有 Hyperliquid 有 stream；connKey 按 symbol + timeframe 分开', () => {
    const manifests = ccxtManifests();
    const hyper = manifests.find((one) => one.id === venue('hyperliquid'))!;
    expect(hyper.facets.stream).toBeDefined();
    expect(manifests.filter((one) => one.id !== venue('hyperliquid')).every((one) => one.facets.stream === undefined)).toBe(true);
    const spec = (timeframe: '1m' | '1d') => ({
      key: 'x',
      series: { venue: venue('hyperliquid'), family: 'perp' as const, symbol: 'BTC/USDC:USDC', timeframe },
      channel: 'bars' as const,
    });
    expect(hyper.facets.stream!.caps.connKey(spec('1m'))).toBe(`${venue('hyperliquid')}#BTC/USDC:USDC#1`);
    expect(hyper.facets.stream!.caps.connKey(spec('1d'))).toBe(`${venue('hyperliquid')}#BTC/USDC:USDC#D`);
    // 驱动没有上游退订帧：不能对 Hub 说「可以退订」。
    expect(hyper.facets.stream!.caps.unwatch).toBe(false);
  });

  it('发现后以交易所自己的周期表为准，不多报不支持的档位', () => {
    /** 一条发现结果：只带本用例关心的字段。 */
    const infoWith = (id: string, timeframes: readonly string[]) => ({
      id,
      timeframes,
      hasFetchOHLCV: true,
      sandbox: false,
      marketTypes: ['spot'],
      has: {},
    });
    const infos = new Map([
      // 2026-11 的 ccxt 4.5.90：kraken 没有 6h/8h/12h/1M；okx/bybit 有 6h/12h/1M
      // 但没有 8h。旧实现给三家都声明了 ccxt 全集，于是全都多报 8h。
      ['kraken', infoWith('kraken', ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '2w'])],
      ['okx', infoWith('okx', ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w', '1M', '3M'])],
      ['bybit', infoWith('bybit', ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w', '1M'])],
    ]);
    const manifests = ccxtManifests(undefined, infos as never);
    const timeframesOf = (id: string) => manifests.find((one) => one.id === venue(id))!
      .facets.history!.caps.timeframes;

    expect(timeframesOf('kraken')).toEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']);
    expect(timeframesOf('okx')).toEqual([
      '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w', '1M', '3M',
    ]);
    expect(timeframesOf('bybit')).toEqual([
      '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w', '1M',
    ]);
    for (const id of ['kraken', 'okx', 'bybit']) {
      expect(timeframesOf(id), id).not.toContain('8h');
    }
  });
});

describe('ccxtSymbolGrammar', () => {
  const matches = (market: string) => (ticker: string) => {
    const grammar = ccxtSymbolGrammar(market);
    return 'matches' in grammar ? grammar.matches(ticker) : grammar.includes(ticker);
  };
  it('spot/perp 的语法互斥', () => {
    expect(matches('spot')('BTC/USDT')).toBe(true);
    expect(matches('spot')('BTC/USDT:USDT')).toBe(false);
    expect(matches('linear-usdt')('BTC/USDT:USDT')).toBe(true);
    expect(matches('linear-usdt')('BTC/USDT')).toBe(false);
  });

  it('交割/期权与别的结算币都不算永续', () => {
    expect(matches('linear-usdt')('BTC/USDT:USDT-251226')).toBe(false);
    expect(matches('linear-usdt')('BTC/USD:BTC-251226-30000-C')).toBe(false);
    // 结算币也参与匹配：inverse 的币本位永续不属于 linear-usdt。
    expect(matches('linear-usdt')('BTC/USD:BTC')).toBe(false);
    expect(matches('inverse-btc')('BTC/USD:BTC')).toBe(true);
  });
});

describe('ccxtLongTailManifests', () => {
  it('缺 settle 的 linear 不产出 linear-usdt；同 venue 的 spot 保留', () => {
    const manifests = ccxtLongTailManifests([infoOf('gate', ['spot', 'linear', 'inverse'])] as never);
    expect(manifests.map((one) => one.id)).toEqual([venue('gate')]);
    expect(manifests[0]!.markets.map(keyOf)).toEqual(['spot']);
    expect(manifests[0]!.facets.lake!.caps).toMatchObject({ markets: ['spot'], kinds: ['trade'] });
  });

  it('能表达的市场逐个保留；future / option 跳过但带走同 venue 的 spot/perp', () => {
    const manifests = ccxtLongTailManifests([
      infoOf('mixed', ['spot', 'linear-usdt', 'inverse', 'future-usdt', 'option-usdt'], { createOrder: true }),
    ] as never);
    expect(manifests.map((one) => one.id)).toEqual([venue('mixed')]);
    expect(manifests[0]!.markets.map(keyOf)).toEqual(['linear-usdt', 'spot']);
    // 湖驱动只服务已声明的市场,不再把粗 `inverse` / future / option 塞回去。
    expect(manifests[0]!.facets.lake!.caps.markets).toEqual(['linear-usdt', 'spot']);
    expect(manifests[0]!.facets.execution!.caps.markets).toEqual(['linear-usdt', 'spot']);
  });

  it('一个市场都表达不出的 venue 不注册', () => {
    const manifests = ccxtLongTailManifests([
      infoOf('weird', ['option-btc']),
      infoOf('nosettle', ['linear-unknown', 'inverse-unknown']),
      infoOf('has-spot', ['spot']),
    ] as never);
    expect(manifests.map((one) => one.id)).toEqual([venue('has-spot')]);
  });

  it('execution methods 是「执行器实现了」与 ccxt has 的交集', () => {
    const manifests = ccxtLongTailManifests([
      infoOf('trader', ['spot'], {
        createOrder: true,
        cancelOrder: true,
        fetchBalance: true,
        fetchPositions: false,
        // ccxt 常声明这些，但本执行器没有实现；不能进 caps。
        fetchOrders: true,
        fetchMyTrades: true,
        setLeverage: true,
        setMarginMode: true,
      }),
    ] as never);
    expect(manifests[0]!.facets.execution!.caps.methods).toEqual([
      'createOrder', 'cancelOrder', 'fetchBalance',
    ]);
  });

  it('execution methods 只声明 has 里真的有的方法', () => {
    const manifests = ccxtLongTailManifests([
      infoOf('trader', ['spot'], {
        createOrder: true,
        cancelOrder: true,
        fetchBalance: true,
        fetchPositions: false,
        fetchOrders: false,
        fetchMyTrades: false,
        setLeverage: false,
        setMarginMode: false,
      }),
    ] as never);
    expect(manifests[0]!.facets.execution!.caps.methods).toEqual(['createOrder', 'cancelOrder', 'fetchBalance']);
  });

  it('一个执行方法都没有时不注册 execution 切面（核心拒收空 methods）', () => {
    const manifests = ccxtLongTailManifests([infoOf('data-only', ['spot'])] as never);
    expect(manifests[0]!.facets.catalog).toBeDefined();
    expect(manifests[0]!.facets.execution).toBeUndefined();
  });

  it('没有 OHLCV 的交易所仍注册 execution 与 adapter，只有历史与湖缺席', () => {
    const manifests = ccxtLongTailManifests([{
      ...infoOf('no-ohlcv', ['spot'], {
        createOrder: true,
        cancelOrder: true,
        fetchBalance: true,
      }),
      hasFetchOHLCV: false,
      requiredCredentials: ['apiKey', 'secret'],
    }] as never);
    const manifest = manifests[0]!;
    expect(manifest.facets.history).toBeUndefined();
    expect(manifest.facets.lake).toBeUndefined();
    expect(manifest.facets.catalog).toBeDefined();
    expect(manifest.facets.quote).toBeDefined();
    expect(manifest.facets.execution!.caps).toMatchObject({
      modes: ['paper', 'live'],
      markets: ['spot'],
      methods: ['createOrder', 'cancelOrder', 'fetchBalance'],
    });
    expect(manifest.facets.execution!.adapter!.executorIds).toEqual([
      'paper:ccxt.no-ohlcv:spot',
      'live:ccxt.no-ohlcv:spot',
    ]);
  });

  it('没有 OHLCV 的交易所仍声明 Pro 推送通道', () => {
    const manifests = ccxtLongTailManifests([{
      ...infoOf('no-ohlcv-stream', ['spot']),
      hasFetchOHLCV: false,
      hasWatchTicker: true,
      hasWatchTrades: true,
    } as unknown as CcxtExchangeInfo]);
    expect(manifests[0]!.facets.stream?.caps.channels).toEqual(['ticker', 'trades']);
    expect(manifests[0]!.facets.history).toBeUndefined();
  });
});

describe('catalogOf 按市场过滤', () => {
  /** 一张混着 spot / 永续 / 交割 / 期权的 ccxt 市场表。 */
  const rows = [
    'BTC/USDT',
    'BTC/USDT:USDT',
    'BTC/USD:BTC',
    'BTC/USDT:USDT-251226',
    'BTC/USD:BTC-251226-30000-C',
  ].map((ticker) => ({ ticker, type: 'crypto' }));

  /** 只实现 `symbols()` 的 venue 替身（catalog 只用到它）。 */
  const venue = {
    id: 'mixed',
    symbols: async () => rows,
  } as never;

  const markets = [
    ccxtMarketDecl('spot'),
    ccxtMarketDecl('linear-usdt'),
    ccxtMarketDecl('inverse-btc'),
  ];

  it('spot / linear / inverse 各自只返回自己语法接受的 ticker', async () => {
    const facet = catalogOf(venue, markets);
    const port = { fetchJson: async () => ({ status: 200, body: {} }) };

    await expect(facet.list('spot', port)).resolves.toEqual([{ ticker: 'BTC/USDT', type: 'crypto', status: 'TRADING' }]);
    await expect(facet.list('linear-usdt', port)).resolves.toEqual([{ ticker: 'BTC/USDT:USDT', type: 'crypto', status: 'TRADING' }]);
    await expect(facet.list('inverse-btc', port)).resolves.toEqual([{ ticker: 'BTC/USD:BTC', type: 'crypto', status: 'TRADING' }]);
  });

  it('provider 给的 status 透传,不统一抬成 TRADING', async () => {
    const withStatus = {
      id: 'mixed',
      symbols: async () => [
        { ticker: 'BTC/USDT', status: 'UNKNOWN' },
        { ticker: 'ETH/USDT' },
      ],
    } as never;
    await expect(catalogOf(withStatus, [ccxtMarketDecl('spot')]).list('spot', { fetchJson: vi.fn() }))
      .resolves.toEqual([
        { ticker: 'BTC/USDT', status: 'UNKNOWN' },
        { ticker: 'ETH/USDT', status: 'TRADING' },
      ]);
  });

  it('交割 / 期权行不会进任何已声明市场', async () => {
    const facet = catalogOf(venue, markets);
    const port = { fetchJson: async () => ({ status: 200, body: {} }) };
    for (const market of ['spot', 'linear-usdt', 'inverse-btc']) {
      const listed = await facet.list(market, port);
      expect(listed.map((row) => row.ticker), market).not.toContain('BTC/USDT:USDT-251226');
      expect(listed.map((row) => row.ticker), market).not.toContain('BTC/USD:BTC-251226-30000-C');
    }
  });

  it('未声明的市场在请求前就抛（接线错误不静默成空目录）', async () => {
    const facet = catalogOf(venue, markets);
    await expect(facet.list('future-linear-usdt-20261231', { fetchJson: vi.fn() }))
      .rejects.toThrow(/没有市场/);
  });
});

describe('ccxt 私有流的能力声明', () => {
  it('有凭据存储且 has.watch* 为 true 时才声明私有通道', () => {
    const info = {
      ...infoOf('mexc', ['spot']),
      requiredCredentials: [],
      hasWatchBalance: true,
      hasWatchOrders: true,
      hasWatchPositions: true,
      hasWatchMyTrades: true,
    } as unknown as CcxtExchangeInfo;
    const store = () => ({
      read: async () => ({ apiKey: 'k', secret: 's' }),
      write: async () => {},
      remove: async () => {},
    });
    const withStore = ccxtLongTailManifests([info], store as never)[0]!;
    expect(withStore.facets.stream?.caps.channels).toEqual(
      expect.arrayContaining(['balance', 'orders', 'positions', 'myTrades']),
    );
    const connKey = withStore.facets.stream!.caps.connKey;
    const specOf = (credentialRef: string) => ({
      key: credentialRef,
      series: { venue: 'ccxt.mexc', family: 'spot' as const, symbol: '*', timeframe: '1m' as const },
      channel: 'balance' as const,
      credentialRef,
    });
    expect(connKey(specOf('conn-a'))).not.toBe(connKey(specOf('conn-b')));

    const withoutStore = ccxtLongTailManifests([info])[0]!;
    expect(withoutStore.facets.stream?.caps.channels ?? []).not.toContain('balance');
  });
});

describe('ccxt Pro bars 的能力声明', () => {
  it('只有 hasWatchOHLCV 为 true 的交易所才声明 stream 切面', () => {
    const withWs = ccxtLongTailManifests([{
      ...infoOf('mexc', ['spot']),
      hasWatchOHLCV: true,
      hasWatchTicker: true,
      hasWatchTrades: true,
      hasWatchOrderBook: true,
      hasWatchMarkPrice: true,
      hasWatchFundingRate: true,
      hasWatchLiquidations: true,
      hasWatchBidsAsks: true,
    } as unknown as CcxtExchangeInfo])[0]!;
    expect(withWs.facets.stream?.caps.channels).toEqual([
      'bars', 'ticker', 'trades', 'orderbook', 'markPrice', 'fundingRate', 'liquidations', 'bidsAsks',
    ]);
    expect(withWs.facets.stream?.caps.unwatch).toBe(true);

    const withoutWs = ccxtLongTailManifests([{ ...infoOf('mexc', ['spot']), hasWatchOHLCV: false } as unknown as CcxtExchangeInfo])[0]!;
    expect(withoutWs.facets.stream).toBeUndefined();
  });
});
