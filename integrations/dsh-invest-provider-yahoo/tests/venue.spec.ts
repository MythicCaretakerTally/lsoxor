// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import { YahooError } from '../src/host/parse.ts';
import { yahooHistoryFacet } from '../src/host/venue.ts';

const NOW = Date.UTC(2026, 10, 25, 12);

/** 造一个带 `count` 根、每根 `stepMs` 的响应。 */
/** 用显式的行造响应（去重/裁剪用）。 */
function bodyFrom(rows: { t: number; open?: number; close?: number }[]): unknown {
  return {
    chart: {
      result: [{
        timestamp: rows.map((row) => Math.floor(row.t / 1000)),
        indicators: {
          quote: [{
            open: rows.map((row) => row.open ?? 100),
            high: rows.map((row) => (row.open ?? 100) + 1),
            low: rows.map((row) => (row.open ?? 100) - 1),
            close: rows.map((row) => row.close ?? 100.5),
            volume: rows.map(() => 10),
          }],
        },
      }],
      error: null,
    },
  };
}

function bodyOf(count: number, end: number, stepMs = 60_000): unknown {
  const timestamp: number[] = [];
  const open: number[] = [];
  const high: number[] = [];
  const low: number[] = [];
  const close: number[] = [];
  const volume: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const seconds = Math.floor((end - (count - 1 - index) * stepMs) / 1000);
    timestamp.push(seconds);
    open.push(100 + index);
    high.push(101 + index);
    low.push(99 + index);
    close.push(100.5 + index);
    volume.push(1000 + index);
  }
  return { chart: { result: [{ timestamp, indicators: { quote: [{ open, high, low, close, volume }] } }], error: null } };
}

interface FakePort extends EgressPort {
  readonly calls: { url: string; headers?: Record<string, string> }[];
}

function fakePort(respond: (url: string) => { status: number; body: unknown }): FakePort {
  const calls: FakePort['calls'] = [];
  return {
    calls,
    async fetchJson(url, init) {
      calls.push({ url, ...(init?.headers === undefined ? {} : { headers: { ...init.headers } }) });
      return respond(url);
    },
  };
}

const query = (overrides: Partial<HistoryQuery['series']> = {}, window: { from?: number; to?: number; limit?: number } = {}): HistoryQuery => ({
  series: { venue: 'yahoo.us', family: 'stock', symbol: 'AAPL', timeframe: '1m', ...overrides } as HistoryQuery['series'],
  from: window.from ?? NOW - 3_600_000,
  to: window.to ?? NOW,
  limit: window.limit ?? 10,
});

describe('yahooHistoryFacet', () => {
  it('留的是尾部（离 to 最近的 limit 根），不是头部', async () => {
    const facet = yahooHistoryFacet('us', { now: () => NOW });
    const port = fakePort(() => ({ status: 200, body: bodyOf(10, NOW) }));
    const page = await facet.fetch(query({}, { limit: 2 }), port);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([NOW - 60_000, NOW]);
  });

  it('同一时刻重复时留最后一条', async () => {
    const facet = yahooHistoryFacet('us', { now: () => NOW });
    const body = bodyFrom([
      { t: NOW - 120_000, close: 1 },
      { t: NOW - 60_000, close: 2 },
      { t: NOW - 60_000, close: 3 },
    ]);
    const page = await facet.fetch(query({}, { limit: 10 }), fakePort(() => ({ status: 200, body })));
    expect(page.bars.map((bar) => bar.close)).toEqual([1, 3]);
  });

  it('窗口外的 bar 被裁掉', async () => {
    const facet = yahooHistoryFacet('us', { now: () => NOW });
    const body = bodyFrom([
      { t: NOW - 600_000 },
      { t: NOW - 60_000 },
      { t: NOW + 60_000 },
    ]);
    const page = await facet.fetch(query({}, { from: NOW - 300_000, to: NOW, limit: 10 }), fakePort(() => ({ status: 200, body })));
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([NOW - 60_000]);
  });

  it('窗口跨过保留期边界时，起点夹到 now - 保留期（不是 to - 保留期）', async () => {
    const facet = yahooHistoryFacet('us', { now: () => NOW });
    const port = fakePort(() => ({ status: 200, body: bodyOf(3, NOW - 6 * 86_400_000) }));
    // to 比 now 早 6 天：to - 7d 会落到保留期外，而 now - 7d 不会。
    await facet.fetch(query({}, { from: NOW - 30 * 86_400_000, to: NOW - 6 * 86_400_000, limit: 3 }), port);
    const url = new URL(port.calls[0]!.url);
    expect(Number(url.searchParams.get('period1'))).toBe(Math.floor((NOW - 7 * 86_400_000) / 1000));
  });

  it('请求带 UA 与 interval', async () => {
    const facet = yahooHistoryFacet('us', { now: () => NOW });
    const port = fakePort(() => ({ status: 200, body: bodyOf(3, NOW) }));
    await facet.fetch(query({}, { limit: 3 }), port);
    const url = new URL(port.calls[0]!.url);
    expect(url.searchParams.get('interval')).toBe('1m');
    expect(port.calls[0]!.headers?.['User-Agent']).toMatch(/Mozilla/);
  });

  it('超出保留期的窗口不发请求、直接空页', async () => {
    const facet = yahooHistoryFacet('us', { now: () => NOW });
    const port = fakePort(() => ({ status: 200, body: bodyOf(3, NOW) }));
    const page = await facet.fetch(query({}, { from: NOW - 30 * 86_400_000, to: NOW - 20 * 86_400_000 }), port);
    expect(page.bars).toEqual([]);
    expect(port.calls).toHaveLength(0);
  });

  it('非本市场的符号是 not-covered', async () => {
    const facet = yahooHistoryFacet('us', { now: () => NOW });
    const port = fakePort(() => ({ status: 200, body: bodyOf(1, NOW) }));
    await expect(facet.fetch(query({ symbol: '600519.SS' }), port)).rejects.toMatchObject({ kind: 'not-covered' });
  });

  it('错误分类：429 限流、404 无覆盖', () => {
    const facet = yahooHistoryFacet('us', { now: () => NOW });
    expect(facet.classifyError!(new Error('HTTP 429'))).toBe('rate-limited');
    expect(facet.classifyError!(new YahooError('x', 'not-covered'))).toBe('not-covered');
    expect(facet.classifyError!(new Error('boom'))).toBeUndefined();
  });

  it('404 抛 YahooError not-covered', async () => {
    const facet = yahooHistoryFacet('us', { now: () => NOW });
    const port = fakePort(() => ({ status: 404, body: {} }));
    await expect(facet.fetch(query(), port)).rejects.toMatchObject({ kind: 'not-covered' });
  });
});
