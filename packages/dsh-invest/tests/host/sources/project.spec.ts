import { describe, expect, it } from 'vitest';
import { projectVenue } from '../../../src/host/invest/project.ts';
import { sourceInfoOf } from '../../../src/host/sources/project.ts';
import { loadSourceInfos } from '../../../src/client/sources-store.ts';
import { sampleManifest } from '../../shared/invest/helpers.ts';

const port = { fetchJson: async () => ({ status: 200, body: {} }) };

/** 递归收集一份投影里的函数路径。 */
function functionPaths(value: unknown, path = ''): string[] {
  if (typeof value === 'function') return [path];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, one]) =>
    functionPaths(one, path === '' ? key : `${path}.${key}`));
}

/** 一份带市场 tick 的 manifest（目录行故意混一行自带 mintick）。 */
function manifestWithTick() {
  const base = sampleManifest();
  return sampleManifest({
    markets: [{ ...base.markets[0]!, tick: { price: 0.001, amount: 0.1 } }],
    facets: {
      ...base.facets,
      catalog: {
        caps: {},
        list: async () => [{ ticker: '510050' }, { ticker: '510051', mintick: 0.5 }],
      },
    },
  });
}

describe('tick 投影（价格步长）', () => {
  it('目录行缺 mintick 时回退 markets[].tick.price', async () => {
    const venue = projectVenue(manifestWithTick())!;
    const rows = await venue.symbols!(port);
    expect(rows[0]!.mintick).toBe(0.001);
    // 目录行自己的 mintick 优先，不被市场声明覆盖。
    expect(rows[1]!.mintick).toBe(0.5);
  });

  it('多市场的 tick 各自回退到自己的市场声明', async () => {
    const base = sampleManifest();
    const spot = {
      ...base.markets[0]!,
      family: 'spot' as const,
      tick: { price: 0.01, amount: 0.001 },
    };
    const perp = {
      ...base.markets[0]!,
      family: 'perp' as const,
      contract: { margin: 'linear' as const, settle: 'USDT' },
      tick: { price: 0.1, amount: 0.01 },
    };
    const manifest = sampleManifest({
      markets: [spot, perp],
      facets: {
        ...base.facets,
        catalog: {
          caps: {},
          list: async (market) => (market === 'spot'
            ? [{ ticker: '510001' }]
            : [{ ticker: '510002' }]),
        },
      },
    });
    const rows = await projectVenue(manifest)!.symbols!(port);
    expect(Object.fromEntries(rows.map((row) => [row.ticker, row.mintick]))).toEqual({
      '510001': 0.01,
      '510002': 0.1,
    });
  });

  it('/sources 直接带市场声明（family/contract），客户端不必解键', () => {
    const base = sampleManifest();
    const manifest = sampleManifest({
      markets: [
        { ...base.markets[0]!, family: 'spot' },
        {
          ...base.markets[0]!,
          family: 'perp',
          contract: { margin: 'linear', settle: 'USDT' },
        },
      ],
    });
    const info = sourceInfoOf(manifest, projectVenue(manifest), false);
    expect(info.venue!.markets).toEqual([
      { family: 'spot', display: { zh: '沪市 ETF', en: 'SSE ETF' } },
      { family: 'perp', contract: { margin: 'linear', settle: 'USDT' }, display: { zh: '沪市 ETF', en: 'SSE ETF' } },
    ]);
  });

  it('manifest.symbolIcon 过 /sources 的 venue 投影', () => {
    const manifest = sampleManifest({ symbolIcon: 'https://icons.test/{base}.png' });
    const info = sourceInfoOf(manifest, projectVenue(manifest), false);
    expect(info.venue!.symbolIcon).toBe('https://icons.test/{base}.png');
    // 同一份投影过 JSON 后仍带着模板：客户端按它渲染标的 logo。
    const wire = JSON.parse(JSON.stringify(info)) as { venue?: { symbolIcon?: string } };
    expect(wire.venue?.symbolIcon).toBe('https://icons.test/{base}.png');
  });

  it('/sources 不再携带 ticks（wire 无消费者；价格步长走 mintick）', () => {
    const manifest = manifestWithTick();
    const info = sourceInfoOf(manifest, projectVenue(manifest), false);
    expect(info.venue!.markets).toEqual([{ family: 'etf', display: { zh: '沪市 ETF', en: 'SSE ETF' } }]);
    expect('ticks' in info.venue!).toBe(false);
  });
});

describe('/sources 的客户端 round-trip', () => {
  it('aliases / venue.requiresApiKey 过 JSON 后客户端仍读得到', async () => {
    const base = sampleManifest();
    const manifest = sampleManifest({
      id: 'fmp',
      display: { zh: 'FMP', en: 'FMP' },
      requiresApiKey: true,
      aliases: ['financialmodelingprep'],
      facets: base.facets,
    });
    const info = sourceInfoOf(manifest, projectVenue(manifest), false);
    // 先按真实 wire 走一遍 JSON：函数/undefined 不能靠对象引用偷偷传过去。
    const wire = JSON.parse(JSON.stringify(info)) as unknown;
    const [source] = await loadSourceInfos(async () => ({
      ok: true, status: 200, json: async () => ({ sources: [wire] }),
    }));
    expect(source!.aliases).toEqual(['financialmodelingprep']);
    expect(source!.venue?.requiresApiKey).toBe(true);
  });
});

describe('caps 的 wire 投影', () => {
  it('剥掉 stream.connKey：wire 对象里没有函数，JSON 往返稳定', () => {
    const base = sampleManifest();
    const manifest = sampleManifest({
      markets: [{ ...base.markets[0]!, tick: { price: 0.001, amount: 0.1 } }],
      facets: {
        ...base.facets,
        stream: {
          caps: {
            channels: ['bars'],
            markets: ['etf'],
            timeframes: ['1m'],
            unwatch: true,
            connKey: () => 'sse#public',
          },
          connect: async () => {
            throw new Error('unused');
          },
        },
      },
    });
    const info = sourceInfoOf(manifest, projectVenue(manifest), true);
    const stream = info.venue!.caps!.stream!;
    expect(Object.hasOwn(stream, 'connKey')).toBe(false);
    expect(stream).toMatchObject({ channels: ['bars'], markets: ['etf'], timeframes: ['1m'], unwatch: true });
    // caps 是纯数据：整份投影里不该再出现任何函数。
    expect(functionPaths(info.venue!.caps)).toEqual([]);

    const round = JSON.parse(JSON.stringify(info)) as unknown;
    expect(JSON.stringify(round)).toBe(JSON.stringify(info));
    expect(JSON.stringify(round)).not.toContain('connKey');
  });

  it('`lake` 切面不上 wire：日历只服务 host 路由', () => {
    const base = sampleManifest();
    const manifest = sampleManifest({
      facets: {
        ...base.facets,
        lake: {
          caps: {
            markets: ['etf'],
            kinds: ['trade'],
            weightPerMinute: 60,
            calendars: {
              etf: {
                timezone: 'Asia/Shanghai',
                sessions: [{ open: '09:30', close: '15:00' }],
                holidays: ['2026-01-01'],
              },
            },
          },
          create: () => [],
        },
      },
    });
    const info = sourceInfoOf(manifest, projectVenue(manifest), false);
    // 其余切面照常过 wire，`lake` 连键都不出现。
    expect(Object.hasOwn(info.venue!.caps!, 'history')).toBe(true);
    expect(Object.hasOwn(info.venue!.caps!, 'lake')).toBe(false);
  });
});
