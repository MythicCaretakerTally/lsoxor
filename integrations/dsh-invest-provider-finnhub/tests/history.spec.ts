// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { HistoryQuery } from 'dsh-invest';
import { finnhubHistoryFacet } from '../src/host/history.ts';
import { FinnhubError } from '../src/host/http.ts';
import { DAY, NOW, envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const facet = (key = 'k') =>
  finnhubHistoryFacet({ auth: envAuth(key), gate: openGate(), base: BASE, now: () => NOW });
const keylessFacet = () =>
  finnhubHistoryFacet({ auth: envAuth(undefined), gate: openGate(), base: BASE, now: () => NOW });

const query = (timeframe: HistoryQuery['series']['timeframe'], overrides: Partial<HistoryQuery> = {}): HistoryQuery => ({
  series: { venue: 'finnhub', family: 'stock', symbol: 'AAPL', timeframe },
  from: NOW - 3 * DAY,
  to: NOW,
  limit: 2,
  ...overrides,
});

/** 一条日线响应：`t` 是纽约午夜（05:00Z，冬令时）。 */
function dailyBody(days: readonly (readonly [number, number])[]): unknown {
  return {
    s: 'ok',
    t: days.map(([day]) => (day * DAY + 5 * 3_600_000) / 1000),
    o: days.map(([, price]) => price),
    h: days.map(([, price]) => price + 1),
    l: days.map(([, price]) => price - 1),
    c: days.map(([, price]) => price + 0.5),
    v: days.map(() => 100),
  };
}

describe('finnhubHistoryFacet', () => {
  it('日线按 UTC 日取整、裁窗口、留尾部', async () => {
    const days = [
      [Date.UTC(2026, 10, 27) / DAY, 10],
      [Date.UTC(2026, 10, 30) / DAY, 11],
      [Date.UTC(2026, 11, 1) / DAY, 12],
    ] as const;
    const fake = portOf(() => ({ status: 200, body: dailyBody(days) }));
    const page = await facet().fetch(query('1d'), fake.port);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 10, 30), Date.UTC(2026, 11, 1)]);
    expect(fake.calls[0]!.headers?.['X-Finnhub-Token']).toBe('k');
    expect(fake.calls[0]!.url).toContain('/stock/candle?');
    expect(fake.calls[0]!.url).toContain('resolution=D');
  });

  it('周线由日线聚合，锚在 UTC 周一', async () => {
    const days = [
      [Date.UTC(2026, 10, 30) / DAY, 10],
      [Date.UTC(2026, 11, 1) / DAY, 11],
    ] as const;
    const fake = portOf(() => ({ status: 200, body: dailyBody(days) }));
    const page = await facet().fetch(query('1w', { from: NOW - 30 * DAY, limit: 10 }), fake.port);
    expect(page.bars).toHaveLength(1);
    expect(page.bars[0]!.eventTime).toBe(Date.UTC(2026, 10, 30));
    expect(page.bars[0]!.close).toBe(11.5);
    // 请求的是日线，不是上游的 W。
    expect(fake.calls[0]!.url).toContain('resolution=D');
  });

  it('no_data 是空页', async () => {
    const fake = portOf(() => ({ status: 200, body: { s: 'no_data' } }));
    await expect(facet().fetch(query('1d'), fake.port)).resolves.toEqual({ bars: [] });
  });

  it('403 折成付费档说明，classifyError 认成 not-covered', async () => {
    const fake = portOf(() => ({ status: 403, body: {} }));
    const error = await facet().fetch(query('1d'), fake.port).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FinnhubError);
    expect((error as FinnhubError).code).toBe('forbidden');
    expect((error as Error).message).toMatch(/付费档/);
    expect(facet().classifyError!(error)).toBe('not-covered');
  });

  it('429 折成 rate-limited', async () => {
    const fake = portOf(() => ({ status: 429, body: {} }));
    const error = await facet().fetch(query('1d'), fake.port).catch((caught: unknown) => caught);
    expect(facet().classifyError!(error)).toBe('rate-limited');
  });

  it('缺 Key 与不支持的周期都直接拒绝', async () => {
    await expect(keylessFacet().fetch(query('1d'), portOf(() => ({ status: 200, body: {} })).port))
      .rejects.toThrow(/FINNHUB_API_KEY/);
    await expect(facet().fetch(query('2h'), portOf(() => ({ status: 200, body: {} })).port))
      .rejects.toThrow(/不支持周期/);
    await expect(facet().fetch(query('1d', { series: { venue: 'finnhub', family: 'stock', symbol: '600519', timeframe: '1d' } }), portOf(() => ({ status: 200, body: {} })).port))
      .rejects.toThrow(/不是美股代码/);
  });

  it('FINNHUB: 前缀会被剥掉', async () => {
    const fake = portOf(() => ({ status: 200, body: { s: 'no_data' } }));
    await facet().fetch(query('1d', { series: { venue: 'finnhub', family: 'stock', symbol: 'FINNHUB:aapl', timeframe: '1d' } }), fake.port);
    expect(fake.calls[0]!.url).toContain('symbol=AAPL');
  });
});
