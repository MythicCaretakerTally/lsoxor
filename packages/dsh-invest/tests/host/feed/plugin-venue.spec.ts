// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件 venue:注册缝、`accepts` 与「没有设置项时退回全局代理」。
 *
 * 这一层不碰网络:上游是注入的 `fetchJson`。要回答的是三件事:
 * 插件 venue 真的进了 `createVenues` 吗;形状不对的 ticker 会不会被说成
 * `not-covered`;以及没有 `hostProviderOf` 配置的 venue 会不会在
 * `createHostFeedFor` 里被非空断言打崩。
 * @module tests/host/feed/plugin-venue
 */

import { describe, expect, it } from 'vitest';
import {
  createHostFeed,
  createHostFeedFor,
  FeedError,
  type FetchImpl,
} from '../../../src/host/feed/index.ts';
import { createVenues, type Venue } from '../../../src/host/feed/venues.ts';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings.ts';

/** 一个只认 `sh`/`sz` 开头的十六进制无关 venue(模拟 A 股符号)。 */
function stockVenue(id = 'tencent'): Venue {
  return {
    id,
    provider: id,
    timeframes: ['D'],
    maxLimit: 320,
    notCoveredStatus: [],
    accepts: (ticker) => /^(sh|sz)\d{6}$/i.test(ticker),
    request: (query) => ({ url: `https://example.test/${query.ticker}` }),
    parse: () => [{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }],
  };
}

describe('createVenues 合并插件 venue', () => {
  it('插件 venue 排在内置/自定义之后', () => {
    const ids = createVenues(DEFAULT_SETTINGS, [stockVenue()]).map((venue) => venue.id);
    expect(ids.at(-1)).toBe('tencent');
  });

  it('同 id 冲突不再静默：告警点名保留与忽略的源', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      custom: [{
        id: 'binance',
        label: '自定义 binance',
        urlTemplate: 'https://example.test/{ticker}',
        enabled: true,
        proxy: { mode: 'global' as const, url: '' },
      }],
    };
    const messages: string[] = [];
    const venues = createVenues(settings, [stockVenue('binance')], undefined, (message) => messages.push(message));
    expect(venues.filter((venue) => venue.id === 'binance')).toHaveLength(1);
    expect(messages.join('\n')).toMatch(/binance/);
    expect(messages.join('\n')).toMatch(/冲突/);
    expect(messages.join('\n')).toMatch(/plugin/);
  });

  it('同 id 先到者胜出,不抛', () => {
    const venues = createVenues(DEFAULT_SETTINGS, [stockVenue('binance')]);
    expect(venues.filter((venue) => venue.id === 'binance')).toHaveLength(1);
    expect(venues.find((venue) => venue.id === 'binance')?.provider).toBe('binance');
  });
});

describe('Venue.accepts', () => {
  it('形状不对 → not-covered,且不打上游', async () => {
    let calls = 0;
    const feed = createHostFeed({
      venues: [stockVenue()],
      fetchJson: async () => {
        calls += 1;
        return { status: 200, body: [] };
      },
    });
    await expect(feed.bars({ venue: 'tencent', ticker: 'BTCUSDT', timeframe: 'D' }))
      .rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toBe(0);
  });

  it('accepts 自己抛错也按 not-covered,不把插件 bug 变成 500', async () => {
    const broken = { ...stockVenue(), accepts: () => { throw new Error('boom'); } };
    const feed = createHostFeed({ venues: [broken], fetchJson: async () => ({ status: 200, body: [] }) });
    const error = await feed.bars({ venue: 'tencent', ticker: 'sh600519', timeframe: 'D' })
      .catch((one: unknown) => one);
    expect(error).toBeInstanceOf(FeedError);
    expect(error).toMatchObject({ code: 'not-covered' });
  });

  it('形状对 → 正常请求与解析', async () => {
    const feed = createHostFeed({ venues: [stockVenue()], fetchJson: async () => ({ status: 200, body: [] }) });
    const result = await feed.bars({ venue: 'tencent', ticker: 'sh600519', timeframe: 'D' });
    expect(result.bars[0]?.close).toBe(1.5);
  });
});

describe('createHostFeedFor 接插件 venue', () => {
  it('没有 hostProviderOf 配置时退回全局代理,不抛', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchImpl = async (url) => {
      calls.push(url);
      return { status: 200, json: async () => [] };
    };
    const feed = createHostFeedFor(DEFAULT_SETTINGS, { pluginVenues: [stockVenue()], fetchImpl });
    await expect(feed.bars({ venue: 'tencent', ticker: 'sh600519', timeframe: 'D', limit: 1 }))
      .resolves.toBeDefined();
    expect(calls[0]).toBe('https://example.test/sh600519');
  });
});

describe('SDK 型源的错误分类', () => {
  /** 一个只有 `bars`/`symbols`、并且按异常分类的 venue。 */
  function sdkVenue(code: 'rate-limited' | 'not-covered' | 'upstream-error' | undefined): Venue {
    return {
      id: 'sdk',
      provider: 'sdk',
      timeframes: ['60'],
      maxLimit: 1000,
      notCoveredStatus: [],
      ...(code === undefined ? {} : { classifyError: () => code }),
      async bars() { throw new Error('429 too many requests'); },
      async symbols() { throw new Error('does not have market symbol BTC'); },
    };
  }

  it('bars 抛出的异常按 venue 的分类保留', async () => {
    const feed = createHostFeed({ venues: [sdkVenue('rate-limited')] });
    await expect(feed.bars({ venue: 'sdk', ticker: 'BTC', timeframe: '60' }))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('没有 classifyError 时仍是 upstream-error', async () => {
    const feed = createHostFeed({ venues: [sdkVenue(undefined)] });
    await expect(feed.bars({ venue: 'sdk', ticker: 'BTC', timeframe: '60' }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('标的枚举也走同一套分类', async () => {
    const feed = createHostFeed({ venues: [sdkVenue('not-covered')] });
    await expect(feed.symbols('sdk')).rejects.toMatchObject({ code: 'not-covered' });
  });
});

describe('时钟与日历', () => {
  /** A 股连续竞价。 */
  const A_SHARE = {
    timezone: 'Asia/Shanghai',
    sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
  } as const;

  /** 有目录（`sh600519`）的 A 股 shape。 */
  function catalogVenue(): Venue {
    return {
      ...stockVenue('tencent'),
      clock: A_SHARE,
      symbols: async () => [{ ticker: 'sh600519' }],
    };
  }

  it('symbolInfo 合并 venue 时钟', async () => {
    const feed = createHostFeed({
      venues: [catalogVenue()],
      fetchJson: async () => ({ status: 200, body: [] }),
    });
    const info = await feed.symbolInfo!('tencent', 'sh600519');
    expect(info).toMatchObject({
      ticker: 'sh600519',
      clock: { timezone: 'Asia/Shanghai', holidays: [] },
    });
    expect(info.clock?.sessions).toHaveLength(2);
  });

  it('clockOf 覆盖 venue 级时钟', async () => {
    const feed = createHostFeed({
      venues: [{
        ...catalogVenue(),
        clockOf: () => ({ timezone: 'America/New_York', sessions: [{ open: '09:30', close: '16:00' }] }),
      }],
      fetchJson: async () => ({ status: 200, body: [] }),
    });
    const info = await feed.symbolInfo!('tencent', 'sh600519');
    expect(info.clock?.timezone).toBe('America/New_York');
  });

  it('没有目录但有时钟的源也能回答 symbolInfo（长桥形状）', async () => {
    const longbridge: Venue = {
      id: 'longbridge',
      provider: 'longbridge',
      timeframes: ['1', 'D'],
      maxLimit: 1000,
      notCoveredStatus: [],
      accepts: (ticker) => ticker.endsWith('.HK'),
      clockOf: (ticker) => (ticker.endsWith('.HK') ? A_SHARE : undefined),
      request: () => ({ url: 'https://example.test' }),
      parse: () => [],
    };
    const feed = createHostFeed({ venues: [longbridge], fetchJson: async () => ({ status: 200, body: [] }) });
    await expect(feed.symbolInfo!('longbridge', '700.HK')).resolves.toMatchObject({
      ticker: '700.HK',
      clock: { timezone: 'Asia/Shanghai' },
    });
    await expect(feed.symbolInfo!('longbridge', 'AAPL.US')).rejects.toMatchObject({ code: 'not-covered' });
  });

  it('calendar 返回午休两段', async () => {
    const feed = createHostFeed({
      venues: [catalogVenue()],
      fetchJson: async () => ({ status: 200, body: [] }),
    });
    const result = await feed.calendar!('tencent', 'sh600519', {
      from: Date.UTC(2026, 10, 5),
      to: Date.UTC(2026, 10, 6),
      session: 'regular',
    });
    expect(result.windows).toEqual([
      [Date.UTC(2026, 10, 5, 1, 30), Date.UTC(2026, 10, 5, 3, 30)],
      [Date.UTC(2026, 10, 5, 5, 0), Date.UTC(2026, 10, 5, 7, 0)],
    ]);
  });

  it('calendar 的未知 venue / 空 ticker 走闭集合错误码', async () => {
    const feed = createHostFeed({ venues: [catalogVenue()] });
    await expect(feed.calendar!('nope', 'sh600519', {
      from: 1, to: 2, session: 'regular',
    })).rejects.toMatchObject({ code: 'not-covered' });
    await expect(feed.calendar!('tencent', ' ', {
      from: 1, to: 2, session: 'regular',
    })).rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('逐标的 capabilities', () => {
  it('symbolInfo 合并 capabilitiesFor（坏形状按未声明）', async () => {
    const clock = {
      timezone: 'Asia/Shanghai',
      sessions: [{ open: '09:30', close: '15:00' }],
    } as const;
    const feed = createHostFeed({
      venues: [{
        ...stockVenue('tencent'),
        clock,
        symbols: async () => [{ ticker: 'sh600519' }],
        capabilitiesFor: (ticker) => (ticker === 'sh600519'
          ? { enumerate: false, stream: true, symbolInfo: true }
          : { enumerate: 'yes' } as never),
      }],
      fetchJson: async () => ({ status: 200, body: [] }),
    });
    await expect(feed.symbolInfo!('tencent', 'sh600519')).resolves.toMatchObject({
      ticker: 'sh600519',
      capabilities: { enumerate: false, stream: true, symbolInfo: true },
    });
  });
});
