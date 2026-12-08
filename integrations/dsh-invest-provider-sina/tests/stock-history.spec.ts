/**
 * `sina.cn` 的 A 股 history：1m 北京时间、amount、日线、窗口与错误。
 */

import { describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import { sinaStockHistoryFacet } from '../src/host/stock-history.ts';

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

const MINUTE = [
  { day: '2026-12-04 09:31:00', open: '1500', high: '1502', low: '1499', close: '1501', volume: '100', amount: '150100' },
  { day: '2026-12-04 09:32:00', open: '1501', high: '1503', low: '1500', close: '1502', volume: '200', amount: '300400' },
];

const DAILY = [
  { day: '2026-12-03', open: '1480', high: '1490', low: '1478', close: '1485', volume: '2983443' },
  { day: '2026-12-04', open: '1489', high: '1518', low: '1472', close: '1513', volume: '5751546' },
];

function query(symbol: string, timeframe: HistoryQuery['series']['timeframe'], from?: number, to?: number): HistoryQuery {
  return {
    series: { venue: 'sina.cn', family: 'stock', symbol, timeframe },
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    limit: 300,
  };
}

describe('sina.cn stock history', () => {
  it('可按 venue 覆盖 markets 与平面', () => {
    const facet = sinaStockHistoryFacet({ markets: ['etf'], planes: { etf: 'etf:cn' } });
    expect(facet.caps.markets).toEqual(['etf']);
    expect(facet.caps.planes).toEqual({ etf: 'etf:cn' });
  });

  it('1m：scale=1，北京时间折成 epoch，amount 保留', async () => {
    const fake = fakePort(MINUTE);
    const page = await sinaStockHistoryFacet().fetch(query('sh600519', '1m'), fake.port);
    expect(fake.urls[0]).toContain('symbol=sh600519');
    expect(fake.urls[0]).toContain('scale=1');
    expect(page.bars).toHaveLength(2);
    expect(page.bars[0]).toMatchObject({
      eventTime: Date.UTC(2026, 11, 4, 1, 31),
      close: 1501,
      volume: 100,
      amount: 150100,
    });
  });

  it('1d：scale=240，UTC 零点，无 amount', async () => {
    const fake = fakePort(DAILY);
    const page = await sinaStockHistoryFacet().fetch(query('sh600519', '1d'), fake.port);
    expect(fake.urls[0]).toContain('scale=240');
    expect(page.bars[1]).toMatchObject({ eventTime: Date.UTC(2026, 11, 4), close: 1513 });
    expect(page.bars[1]?.amount).toBeUndefined();
  });

  it('from/to 过滤，并留尾部 limit', async () => {
    const facet = sinaStockHistoryFacet();
    const page = await facet.fetch(
      query('sh600519', '1m', Date.UTC(2026, 11, 4, 1, 32), Date.UTC(2026, 11, 4, 1, 33)),
      fakePort(MINUTE).port,
    );
    expect(page.bars).toHaveLength(1);
    expect(page.bars[0]?.eventTime).toBe(Date.UTC(2026, 11, 4, 1, 32));
  });

  it('坏代码/不支持的周期抛错', async () => {
    const facet = sinaStockHistoryFacet();
    await expect(facet.fetch(query('600519', '1m'), fakePort(MINUTE).port)).rejects.toThrow();
    await expect(facet.fetch(query('sh600519', '2h'), fakePort(MINUTE).port)).rejects.toThrow(/不支持/);
  });
});
