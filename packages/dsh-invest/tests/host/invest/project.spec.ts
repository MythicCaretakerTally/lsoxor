// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { projectVenue } from '../../../src/host/invest/project.ts';
import { InvestError } from '../../../src/shared/invest/errors.ts';
import { sampleManifest } from '../../shared/invest/helpers.ts';
import type { HistoryFacet } from '../../../src/shared/invest/manifest.ts';
import { epochMs } from '../../../src/shared/market/time.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

const port = { fetchJson: async () => ({ status: 200, body: {} }) };

/** 换掉 history 的一个字段，同时不动 readonly 的 manifest。 */
function withHistory(patch: Partial<HistoryFacet>): ReturnType<typeof sampleManifest> {
  const base = sampleManifest();
  return sampleManifest({ facets: { ...base.facets, history: { ...base.facets.history!, ...patch } } });
}

describe('projectVenue', () => {
  it('venue 的周期翻回 Vela，身份来自 manifest', () => {
    const venue = projectVenue(sampleManifest());
    expect(venue?.id).toBe('sse');
    expect(venue?.timeframes).toEqual(['D', 'W', 'M']);
    expect(venue?.accepts?.('510050')).toBe(true);
    expect(venue?.accepts?.('000001')).toBe(false);
  });
  it('manifest.aliases 投到旧 Venue.aliases', () => {
    const venue = projectVenue(sampleManifest({ aliases: ['old.venue'] }));
    expect(venue?.aliases).toEqual(['old.venue']);
  });
  it('bars 适配器把 FeedQuery 翻成 HistoryQuery，再把 Bar 翻回 FeedBar', async () => {
    const seen: unknown[] = [];
    const m = withHistory({
      fetch: async (q) => {
        seen.push(q);
        return { bars: [{ eventTime: epochMs(1000), open: 1, high: 2, low: 0.5, close: 1.5, volume: 7 }] };
      },
    });
    const bars = await projectVenue(m)!.bars!(
      { ticker: '510050', timeframe: 'D', from: 0, to: 2000, limit: 10 },
      { fetchJson: port.fetchJson },
    );
    expect(seen).toEqual([{
      series: { venue: 'sse', family: 'etf', symbol: '510050', timeframe: '1d', adjust: 'none' },
      from: 0, to: 2000, limit: 10,
    }]);
    expect(bars).toEqual([{ time: 1000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 7 }]);
  });
  it('目录行翻成 VenueSymbol（clock 随市场带上）', async () => {
    const base = sampleManifest();
    const m = sampleManifest({
      facets: { ...base.facets, catalog: { caps: {}, list: async () => [{ ticker: '510050', description: '50ETF', type: 'etf' }] } },
    });
    const rows = await projectVenue(m)!.symbols!({ fetchJson: port.fetchJson });
    expect(rows[0]).toMatchObject({ ticker: '510050', description: '50ETF', type: 'etf', market: 'etf' });
    expect(rows[0]!.clock).toEqual(m.markets[0]!.clock);
  });
  it('catalog.caps.names 投到 venue.catalogNames(有湖的源据此判断要不要名字)', () => {
    const base = sampleManifest();
    const m = sampleManifest({
      facets: {
        ...base.facets,
        catalog: { caps: { names: true }, list: async () => [{ ticker: '600519', description: '贵州茅台', type: 'stock' }] },
      },
    });
    expect(projectVenue(m)?.catalogNames).toBe(true);
    expect(projectVenue(sampleManifest())?.catalogNames).toBeUndefined();
  });

  it('每次读上游成功/失败都记到 hooks；not-covered 不算上游失败', async () => {
    const events: string[] = [];
    const hooks = {
      success: (venue: string) => { events.push(`ok:${venue}`); },
      failure: (venue: string) => { events.push(`fail:${venue}`); },
    };
    const good = projectVenue(withHistory({ fetch: async () => ({ bars: [] }) }), hooks)!;
    await good.bars!({ ticker: '510050', timeframe: 'D', from: 0, to: 1000, limit: 10 }, { fetchJson: port.fetchJson });
    const bad = projectVenue(withHistory({ fetch: async () => { throw new Error('429 rate limited'); } }), hooks)!;
    await expect(bad.bars!({ ticker: '510050', timeframe: 'D', from: 0, to: 1000, limit: 10 }, { fetchJson: port.fetchJson })).rejects.toThrow('429');
    // 标的根本不在这个源里：是调用方的问题，不该记成 provider 的失败。
    await expect(bad.bars!({ ticker: 'NOPE', timeframe: 'D', from: 0, to: 1000, limit: 10 }, { fetchJson: port.fetchJson }))
      .rejects.toThrow('不在');
    expect(events).toEqual(['ok:sse', 'fail:sse']);
  });

  it('分类器来自切面', () => {
    const m = withHistory({ classifyError: () => 'rate-limited' });
    expect(projectVenue(m)!.classifyError!(new Error('429'))).toBe('rate-limited');
  });
  it('caps.planes / synthetic 投到 venue.caps.history（K 线平面与选源都读它）', () => {
    const base = sampleManifest();
    const m = sampleManifest({
      facets: {
        ...base.facets,
        history: {
          ...base.facets.history!,
          caps: { ...base.facets.history!.caps, planes: { etf: 'etf:cn' }, synthetic: true },
        },
      },
    });
    const venue = projectVenue(m)!;
    expect(venue.caps?.history?.planes).toEqual({ etf: 'etf:cn' });
    expect(venue.caps?.history?.synthetic).toBe(true);
  });
  it('caps.adjust 只有 qfq → 旧 Venue 默认请求 qfq（它没有 adjust 轴）', async () => {
    const base = sampleManifest();
    const seen: unknown[] = [];
    const m = sampleManifest({
      facets: {
        ...base.facets,
        history: {
          ...base.facets.history!,
          caps: { ...base.facets.history!.caps, adjust: ['qfq'] },
          fetch: async (q) => { seen.push(q); return { bars: [] }; },
        },
      },
    });
    await projectVenue(m)!.bars!(
      { ticker: '510050', timeframe: 'D', from: 0, to: 1, limit: 10 },
      { fetchJson: port.fetchJson },
    );
    expect((seen[0] as { series: { adjust: string } }).series.adjust).toBe('qfq');
  });
  it('caps.markets 不含该市场 → 对应切面不挂到旧 Venue 上', () => {
    const base = sampleManifest();
    const m = sampleManifest({
      facets: {
        catalog: { ...base.facets.catalog!, caps: { markets: [] } },
        history: { ...base.facets.history!, caps: { ...base.facets.history!.caps, markets: [] } },
      },
    });
    expect(projectVenue(m)?.bars).toBeUndefined();
    expect(projectVenue(m)?.symbols).toBeUndefined();
    expect(projectVenue(m)?.timeframes).toEqual([]);
  });
  it('credentials 从旧 Venue.bars 透传到 history.fetch', async () => {
    const seen: Array<Readonly<Record<string, string>> | undefined> = [];
    const m = withHistory({ fetch: async (q) => { seen.push(q.credentials); return { bars: [] }; } });
    await projectVenue(m)!.bars!(
      { ticker: '510050', timeframe: 'D', from: 0, to: 1, limit: 10, credentials: { appKey: 'k' } },
      { fetchJson: port.fetchJson },
    );
    expect(seen).toEqual([{ appKey: 'k' }]);
  });

  it('session 从旧 Venue.bars 透传到 history.fetch', async () => {
    const seen: Array<string | undefined> = [];
    const m = withHistory({ fetch: async (q) => { seen.push(q.session); return { bars: [] }; } });
    await projectVenue(m)!.bars!(
      { ticker: '510050', timeframe: 'D', from: 0, to: 1, limit: 10, session: 'extended' },
      { fetchJson: port.fetchJson },
    );
    expect(seen).toEqual(['extended']);
  });

  it('Bar.amount 映射回旧 FeedBar.quoteVolume（成交额不能丢）', async () => {
    const m = withHistory({
      fetch: async () => ({ bars: [{ eventTime: epochMs(1), open: 1, high: 1, low: 1, close: 1, amount: 7 }] }),
    });
    const bars = await projectVenue(m)!.bars!(
      { ticker: '510050', timeframe: 'D', from: 0, to: 1, limit: 10 },
      { fetchJson: port.fetchJson },
    );
    expect(bars[0]!.quoteVolume).toBe(7);
  });

  it('多市场：选中的市场不在 history.caps.markets → not-covered，不调 provider', async () => {
    const base = sampleManifest();
    const perp = { ...base.markets[0]!, family: 'perp' as const, contract: { margin: 'linear' as const, settle: 'USDT' } };
    const m = sampleManifest({
      markets: [base.markets[0]!, perp],
      facets: {
        ...base.facets,
        history: { ...base.facets.history!, caps: { ...base.facets.history!.caps, markets: ['etf'] } },
      },
    });
    await expect(projectVenue(m)!.bars!(
      { ticker: 'linear-usdt:BTCUSDT', market: 'linear-usdt', timeframe: 'D', from: 0, to: 1, limit: 10 },
      { fetchJson: port.fetchJson },
    )).rejects.toMatchObject({ code: 'not-covered' });
  });

  it('多市场：accepts 是并集，bars 按 ticker 选唯一市场', async () => {
    const base = sampleManifest();
    const seen: unknown[] = [];
    const manifest = sampleManifest({
      markets: [
        { ...base.markets[0]!, family: 'spot', symbols: { matches: (t) => !t.includes(':') } },
        { ...base.markets[0]!, family: 'perp', contract: { margin: 'linear', settle: 'USDT' }, symbols: { matches: (t) => t.includes(':') } },
      ],
      facets: {
        ...base.facets,
        history: { ...base.facets.history!, fetch: async (q) => { seen.push(q.series); return { bars: [] }; } },
      },
    });
    const venue = projectVenue(manifest)!;
    expect(venue.accepts!('BTC/USDT')).toBe(true);
    expect(venue.accepts!('BTC/USDT:USDT')).toBe(true);
    await venue.bars!({ ticker: 'BTC/USDT:USDT', timeframe: 'D', from: 0, to: 1, limit: 10 }, { fetchJson: port.fetchJson });
    expect((seen[0] as { family: string }).family).toBe('perp');
  });

  it('多市场：同一 ticker 被两个市场接受 → bad-args，不猜第一个', async () => {
    const base = sampleManifest();
    const manifest = sampleManifest({
      markets: [
        { ...base.markets[0]!, family: 'spot', symbols: { matches: () => true } },
        { ...base.markets[0]!, family: 'perp', contract: { margin: 'linear', settle: 'USDT' }, symbols: { matches: () => true } },
      ],
    });
    const venue = projectVenue(manifest)!;
    await expect(venue.bars!({ ticker: 'BTCUSDT', timeframe: 'D', from: 0, to: 1, limit: 10 }, { fetchJson: port.fetchJson }))
      .rejects.toMatchObject({ code: 'bad-args' });
  });

  it('defaultMarket 投影到 Venue.defaultMarket', () => {
    const base = sampleManifest();
    const spot = { ...base.markets[0]!, family: 'spot' as const };
    const etf = base.markets[0]!;
    const venue = projectVenue(sampleManifest({ markets: [spot, etf], defaultMarket: 'etf' }))!;
    expect(venue.markets).toEqual(['spot', 'etf']);
    expect(venue.defaultMarket).toBe('etf');
    // 没声明时不能凭空猜一个。
    expect(projectVenue(sampleManifest())!.defaultMarket).toBeUndefined();
  });

  it('时钟：全部一致才保留，否则省略', () => {
    const base = sampleManifest();
    const perp = { ...base.markets[0]!, family: 'perp' as const, contract: { margin: 'linear' as const, settle: 'USDT' } };
    expect(projectVenue(sampleManifest({ markets: [base.markets[0]!, perp] }))?.clock).toBeDefined();
    const different = { ...perp, clock: { timezone: 'UTC', sessions: [{ open: '00:00', close: '23:59' }] } };
    expect(projectVenue(sampleManifest({ markets: [base.markets[0]!, different] }))?.clock).toBeUndefined();
  });

  it('多市场目录合并：同 ticker 首行胜出，各带自己的时钟', async () => {
    const base = sampleManifest();
    const spot = { ...base.markets[0]!, family: 'spot' as const, symbols: { matches: (t: string) => !t.includes(':') } };
    const perpClock = { timezone: 'UTC', sessions: [{ open: '00:00', close: '23:59' }] };
    const perp = {
      ...base.markets[0]!,
      family: 'perp' as const,
      contract: { margin: 'linear' as const, settle: 'USDT' },
      symbols: { matches: (t: string) => t.includes(':') },
      clock: perpClock,
    };
    const manifest = sampleManifest({
      markets: [spot, perp],
      facets: {
        catalog: {
          caps: {},
          list: async (market) => market === 'spot'
            ? [{ ticker: 'X', description: 'spot-X' }]
            : [{ ticker: 'X', description: 'perp-X' }, { ticker: 'Y', description: 'perp-Y' }],
        },
        history: base.facets.history!,
      },
    });
    const rows = await projectVenue(manifest)!.symbols!({ fetchJson: port.fetchJson });
    expect(rows.map((row) => row.ticker)).toEqual(['X', 'Y']);
    expect(rows[0]).toMatchObject({ description: 'spot-X', clock: spot.clock });
    expect(rows[1]!.clock).toEqual(perpClock);
  });

  it('snapshot 切面投影到 tickersRead（有端口、带 asOf）', async () => {
    const base = sampleManifest();
    const manifest = sampleManifest({
      facets: {
        ...base.facets,
        snapshot: {
          caps: {},
          read: async () => ({ tickers: [{ ticker: 'X', price: 1 }], asOf: 9 }),
        },
      },
    });
    const venue = projectVenue(manifest)!;
    expect(venue.tickersRead).toBeTypeOf('function');
    expect(await venue.tickersRead!({ fetchJson: port.fetchJson })).toEqual({
      tickers: [{ ticker: 'X', price: 1 }],
      asOf: 9,
    });
  });

  it('未知切面键拒绝', () => {
    const base = sampleManifest();
    expect(() => projectVenue(sampleManifest({ facets: { ...base.facets, orders: {} } as never }))).toThrow(/unsupported/);
  });
});

describe('projectSource 的湖热读映射', () => {
  it('facets.lake.map → Venue.lake，周期从契约层翻成湖周期', () => {
    const base = sampleManifest();
    const m = sampleManifest({
      facets: {
        ...base.facets,
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 60, calendars: { etf: ALWAYS_OPEN_CALENDAR } },
          map: { venue: 'sse', marketType: 'etf', ticker: (ticker) => ticker.toLowerCase() },
          create: () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never,
        },
      },
    });
    const lake = projectVenue(m)!.lake!;
    expect(lake.venue).toBe('sse');
    expect(lake.marketType).toBe('etf');
    expect(lake.ticker('510050')).toBe('510050');
    expect(lake.timeframe('60')).toBe('1h');
    expect(lake.timeframe('D')).toBe('1d');
    // 湖没有周/月；不允许的周期必须返回 undefined，让读路径直接走上游。
    expect(lake.timeframe('W')).toBeUndefined();
  });

  it('没有 map 的湖切面只回填，不伪造热读身份', () => {
    const base = sampleManifest();
    const m = sampleManifest({
      facets: {
        ...base.facets,
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 60, calendars: { etf: ALWAYS_OPEN_CALENDAR }, backfillOnly: true },
          create: () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never,
        },
      },
    });
    expect(projectVenue(m)!.lake).toBeUndefined();
  });
});

describe('projectVenue 的逐标的时钟', () => {
  it('MarketDecl.clocks 投影成 Venue.clockOf（后缀大小写/带点都认）', () => {
    const base = sampleManifest();
    const m = sampleManifest({
      markets: [{
        ...base.markets[0]!,
        clocks: {
          '.HK': { timezone: 'Asia/Hong_Kong', sessions: [{ open: '09:30', close: '16:00' }] },
          US: { timezone: 'America/New_York', sessions: [{ open: '09:30', close: '16:00' }] },
        },
      }],
    });
    const venue = projectVenue(m)!;
    expect(venue.clockOf!('700.HK')?.timezone).toBe('Asia/Hong_Kong');
    expect(venue.clockOf!('AAPL.US')?.timezone).toBe('America/New_York');
    expect(venue.clockOf!('510050')).toBeUndefined();
  });
});
