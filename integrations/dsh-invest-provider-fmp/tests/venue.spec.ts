// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * venue:周期表、取数、以及「402 就地解释」。
 * @module tests/venue
 */

import { describe, expect, it } from 'vitest';
import { createFmpVenue } from '../src/host/venue.ts';
import { classifyFmpError } from '../src/host/errors.ts';
import { API_BASE } from '../src/shared/descriptor.ts';
import { fmpManifests } from '../src/shared/manifest.ts';
import { eodRow, fakeHttp, fixedAuth, intradayRow } from './helpers.ts';

/** 一次日线查询。 */
const dayQuery = {
  ticker: 'AAPL',
  timeframe: 'D',
  from: Date.parse('2026-10-20T00:00:00Z'),
  to: Date.parse('2026-10-30T23:59:59Z'),
  limit: 100,
};

/** 造一个 venue(默认免费订阅:盘中关)。 */
function venueOf(overrides: {
  readonly intraday?: boolean;
  readonly http?: ReturnType<typeof fakeHttp>;
  readonly handler?: Parameters<typeof fakeHttp>[0];
} = {}) {
  const fake = overrides.http ?? fakeHttp(overrides.handler ?? (() => ({ status: 200, body: [] })));
  const venue = createFmpVenue({
    auth: fixedAuth(),
    intraday: overrides.intraday ?? false,
  });
  return { venue, fake };
}

describe('createFmpVenue 的静态面', () => {
  it('id/provider 都是 fmp,上限 5000,没有可判定的 4xx 集合', () => {
    const { venue } = venueOf();
    expect(venue.id).toBe('fmp');
    expect(venue.provider).toBe('fmp');
    expect(venue.maxLimit).toBe(5000);
    expect(venue.notCoveredStatus).toEqual([]);
  });

  it('周期表按注册期的 intraday 声明:关只有日/周/月,开才是全集', () => {
    expect(createFmpVenue({ auth: fixedAuth(), intraday: false }).timeframes)
      .toEqual(['D', 'W', 'M']);
    expect(createFmpVenue({ auth: fixedAuth(), intraday: true }).timeframes)
      .toEqual(['1', '5', '15', '30', '60', '240', 'D', 'W', 'M']);
  });

  it('声明美股常规时段，不猜盘前盘后', () => {
    const { venue } = venueOf();
    expect(venue.clock).toMatchObject({
      timezone: 'America/New_York',
      sessions: [{ open: '09:30', close: '16:00' }],
    });
    expect(venue.clock?.extended).toBeUndefined();
    expect(venue.clock?.holidays).toContain('2026-12-25');
    expect(venue.requiresApiKey).toBe(true);
  });

  it('manifest 声明美股 logo 模板', () => {
    expect(fmpManifests({ auth: fixedAuth(), intraday: false })[0]!.symbolIcon)
      .toBe('https://financialmodelingprep.com/image-stock/{ticker}.png');
  });

  it('accepts 只认 FMP 代码形状', () => {
    const { venue } = venueOf();
    expect(venue.accepts?.('aapl')).toBe(true);
    expect(venue.accepts?.('BRK.B')).toBe(true);
    expect(venue.accepts?.('fmp:AAPL')).toBe(false);
  });
});

describe('日线取数', () => {
  it('打 EOD 端点,日期是 UTC 日界,Key 只在头里', async () => {
    const { venue, fake } = venueOf({
      handler: () => ({ status: 200, body: [eodRow('2026-10-30', 10)] }),
    });
    const bars = await venue.bars!(dayQuery, { fetchJson: fake.http });
    expect(bars).toHaveLength(1);
    expect(fake.calls[0]?.url).toBe(
      `${API_BASE}/historical-price-eod/full?symbol=AAPL&from=2026-10-20&to=2026-10-30`,
    );
    expect(fake.calls[0]?.headers['apikey']).toBe('test-key');
    expect(fake.calls[0]?.url).not.toContain('test-key');
  });

  it('按请求窗口与 limit 裁(上游给整段)', async () => {
    const rows = [
      eodRow('2026-10-22', 1),
      eodRow('2026-10-23', 2),
      eodRow('2026-10-26', 3),
      eodRow('2026-10-27', 4),
    ];
    const { venue, fake } = venueOf({ handler: () => ({ status: 200, body: rows }) });
    const bars = await venue.bars!(
      { ...dayQuery, from: Date.parse('2026-10-23T00:00:00Z'), limit: 2 },
      { fetchJson: fake.http },
    );
    expect(bars.map((bar) => bar.close)).toEqual([3, 4]);
  });

  it('周/月由日线聚合,不额外打上游', async () => {
    const { venue, fake } = venueOf({
      handler: () => ({
        status: 200,
        body: [
          eodRow('2026-10-26', 10),
          eodRow('2026-10-27', 11),
          eodRow('2026-11-02', 12),
        ],
      }),
    });
    const bars = await venue.bars!(
      {
        ...dayQuery,
        timeframe: 'W',
        from: Date.parse('2026-10-01T00:00:00Z'),
        to: Date.parse('2026-11-03T00:00:00Z'),
      },
      { fetchJson: fake.http },
    );
    expect(fake.calls).toHaveLength(1);
    expect(bars).toHaveLength(2);
    expect(bars[0]).toMatchObject({ open: 9, high: 13, low: 8, close: 11, volume: 2_000 });
  });

  it('大窗口拆成多块上游请求(否则会撞核心 10s 超时)', async () => {
    const { venue, fake } = venueOf({
      handler: () => ({ status: 200, body: [eodRow('2026-10-30', 10)] }),
    });
    await venue.bars!(
      {
        ...dayQuery,
        from: Date.parse('2024-02-01T00:00:00Z'),
        to: Date.parse('2026-10-30T00:00:00Z'),
        limit: 1000,
      },
      { fetchJson: fake.http },
    );
    expect(fake.calls.length).toBeGreaterThan(1);
    for (const call of fake.calls) {
      expect(call.url).toContain('/historical-price-eod/full');
      expect(call.headers['apikey']).toBe('test-key');
    }
  });

  it('未知标的(402)→ not-covered,消息点出订阅', async () => {
    const { venue, fake } = venueOf({
      handler: () => ({ status: 402, body: undefined }),
    });
    const error = await venue.bars!({ ...dayQuery, ticker: 'VOO' }, { fetchJson: fake.http })
      .catch((one: unknown) => one);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/免费订阅不覆盖/);
    expect(classifyFmpError(error)).toBe('not-covered');
  });

  it('401 → 提示 Key 无效', async () => {
    const { venue, fake } = venueOf({ handler: () => ({ status: 401, body: undefined }) });
    const error = await venue.bars!(dayQuery, { fetchJson: fake.http }).catch((one: unknown) => one);
    expect((error as Error).message).toMatch(/API Key 无效/);
    expect(classifyFmpError(error)).toBe('upstream-error');
  });

  it('形状不对的 ticker 在请求前折成 not-covered', async () => {
    const { venue, fake } = venueOf();
    const error = await venue.bars!({ ...dayQuery, ticker: 'fmp:AAPL' }, { fetchJson: fake.http })
      .catch((one: unknown) => one);
    expect(classifyFmpError(error)).toBe('not-covered');
    expect(fake.calls).toHaveLength(0);
  });
});

describe('盘中取数', () => {
  it('打开后打 historical-chart,时间按美东换算', async () => {
    const { venue, fake } = venueOf({
      intraday: true,
      handler: () => ({ status: 200, body: [intradayRow('2026-10-30 09:30:00', 100)] }),
    });
    const bars = await venue.bars!(
      {
        ...dayQuery,
        timeframe: '60',
        from: Date.parse('2026-10-30T00:00:00Z'),
        to: Date.parse('2026-10-30T23:59:59Z'),
      },
      { fetchJson: fake.http },
    );
    expect(fake.calls[0]?.url).toBe(
      `${API_BASE}/historical-chart/1hour?symbol=AAPL&from=2026-10-30&to=2026-10-30`,
    );
    expect(bars[0]?.time).toBe(Date.parse('2026-10-30T13:30:00Z'));
  });

  it('4 小时周期映射到 4hour', async () => {
    const { venue, fake } = venueOf({ intraday: true, handler: () => ({ status: 200, body: [] }) });
    await venue.bars!({ ...dayQuery, timeframe: '240' }, { fetchJson: fake.http });
    expect(fake.calls[0]?.url).toContain('/historical-chart/4hour?');
  });

  it('402 说明是订阅问题,而不是「没有这个标的」', async () => {
    const { venue, fake } = venueOf({
      intraday: true,
      handler: () => ({ status: 402, body: undefined }),
    });
    const error = await venue.bars!({ ...dayQuery, timeframe: '5' }, { fetchJson: fake.http })
      .catch((one: unknown) => one);
    expect((error as Error).message).toMatch(/盘中 K 线需要付费订阅/);
    expect((error as Error).message).toMatch(/1D\/1W\/1M/);
    expect(classifyFmpError(error)).toBe('upstream-error');
  });

  it('按窗口裁盘中 bar', async () => {
    const { venue, fake } = venueOf({
      intraday: true,
      handler: () => ({
        status: 200,
        body: [
          intradayRow('2026-10-30 09:30:00', 100),
          intradayRow('2026-10-30 09:35:00', 101),
          intradayRow('2026-10-30 09:40:00', 102),
        ],
      }),
    });
    const bars = await venue.bars!(
      {
        ...dayQuery,
        timeframe: '5',
        from: Date.parse('2026-10-30T13:32:00Z'),
        to: Date.parse('2026-10-30T23:59:59Z'),
        limit: 2,
      },
      { fetchJson: fake.http },
    );
    expect(bars.map((bar) => bar.close)).toEqual([101, 102]);
  });
});

describe('标的目录', () => {
  it('全量名录可用时返回 VenueSymbol', async () => {
    const { venue, fake } = venueOf({
      handler: (url) => (url.endsWith('/stock-list')
        ? { status: 200, body: [{ symbol: 'AAPL', companyName: 'Apple Inc.' }] }
        : { status: 402, body: 'Restricted' }),
    });
    const symbols = await venue.symbols!({ fetchJson: fake.http });
    expect(symbols).toEqual([{ ticker: 'AAPL', description: 'Apple Inc.', type: 'stock', mintick: 0.01 }]);
  });
});
