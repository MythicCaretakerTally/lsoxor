// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 指数/板块 K 线：secid 映射、窗口与 Bar 转换。
 */

import { describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import { eastmoneyIndexHistoryFacet } from '../src/host/index-history.ts';

function fakePort(body: unknown) {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        return { status: 200, body };
      },
    } as EgressPort,
  };
}

function query(symbol: string): HistoryQuery {
  const venue = symbol.startsWith('BK')
    ? 'eastmoney.board'
    : /^[A-Za-z]/.test(symbol)
      ? 'eastmoney.index.world'
      : 'eastmoney.index';
  return {
    series: {
      venue,
      family: 'stock',
      symbol,
      timeframe: '1d',
    },
    from: Date.parse('2026-11-01T00:00:00Z'),
    to: Date.parse('2026-11-20T00:00:00Z'),
    limit: 10,
  };
}

const BODY = {
  rc: 0,
  data: { klines: ['2026-11-18,100,110,111,99,1000,2000', '2026-11-19,110,120,121,109,1200,2400'] },
};

describe('eastmoney index/board history', () => {
  it('指数走 1.<code>，解析成契约 Bar', async () => {
    const fake = fakePort(BODY);
    const page = await eastmoneyIndexHistoryFacet('index').fetch(query('000300'), fake.port);
    expect(fake.urls[0]).toContain('secid=1.000300');
    expect(page.bars).toHaveLength(2);
    expect(page.bars[1]).toMatchObject({ open: 110, high: 121, low: 109, close: 120, volume: 1200, amount: 2400 });
  });

  it('板块走 90.<BK>', async () => {
    const fake = fakePort(BODY);
    await eastmoneyIndexHistoryFacet('board').fetch(query('BK0475'), fake.port);
    expect(fake.urls[0]).toContain('secid=90.BK0475');
  });

  it('全球指数走 100.<CODE>，小写代码归一成大写', async () => {
    const fake = fakePort(BODY);
    await eastmoneyIndexHistoryFacet('world').fetch(query('n225'), fake.port);
    expect(fake.urls[0]).toContain('secid=100.N225');
    await expect(eastmoneyIndexHistoryFacet('world').fetch(query('000001'), fakePort(BODY).port))
      .rejects.toThrow();
  });

  it('坏代码抛错，429 分类 rate-limited', async () => {
    await expect(eastmoneyIndexHistoryFacet('index').fetch(query('ABC'), fakePort(BODY).port))
      .rejects.toThrow();
    const port = { async fetchJson() { return { status: 429, body: undefined }; } } as EgressPort;
    const facet = eastmoneyIndexHistoryFacet('index');
    await expect(facet.fetch(query('000300'), port)).rejects.toThrow();
    // classifyError 只看消息，不依赖 HTTP 响应对象。
    expect(facet.classifyError!(new Error('东方财富 K 线返回 HTTP 429。'))).toBe('rate-limited');
  });

  it('指数与板块声明 1m，且走 trends2', async () => {
    expect(eastmoneyIndexHistoryFacet('index').caps.timeframes).toContain('1m');
    expect(eastmoneyIndexHistoryFacet('board').caps.timeframes).toContain('1m');
    const fake = fakePort({ rc: 0, data: { trends: ['2026-11-20 09:31,100,100,101,99,1000,2000,100'] } });
    const base = query('000300');
    const q: HistoryQuery = {
      ...base,
      series: { ...base.series, timeframe: '1m' },
      from: Date.parse('2026-11-20T00:00:00Z'),
      to: Date.parse('2026-11-20T08:00:00Z'),
    };
    const page = await eastmoneyIndexHistoryFacet('index').fetch(q, fake.port);
    expect(fake.urls[0]).toContain('/api/qt/stock/trends2/get');
    expect(page.bars).toHaveLength(1);
    expect(page.bars[0]!.eventTime).toBe(Date.UTC(2026, 10, 20, 1, 31));
  });

  it('全球指数不声明 1m：没有可靠的时区映射', () => {
    expect(eastmoneyIndexHistoryFacet('world').caps.timeframes).toEqual(['1d', '1w', '1M']);
  });
});
