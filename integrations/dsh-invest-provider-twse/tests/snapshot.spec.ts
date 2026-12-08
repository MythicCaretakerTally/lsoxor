// free signals: https://194-242-56-10.sslip.io/m/gh
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { twseSnapshotFacet } from '../src/host/snapshot.ts';
import { fakePort } from './helpers.ts';

const dayAll = JSON.parse(
  readFileSync(new URL('./fixtures/stock-day-all.json', import.meta.url), 'utf8'),
) as unknown;

describe('收盘快照', () => {
  it('只留四位数股票；涨跌幅按昨收算；零价跳过', async () => {
    const port = fakePort(() => ({ status: 200, body: dayAll }));
    const page = await twseSnapshotFacet({ now: () => 1_000 }).read(port);
    expect(page.asOf).toBe(1_000);
    expect(page.tickers.map((row) => row.ticker)).toEqual(['1101', '2330']);
    const tsmc = page.tickers[1];
    expect(tsmc?.price).toBe(2010);
    expect(tsmc?.prevClose).toBe(2110);
    expect(tsmc?.changePct).toBeCloseTo(-100 / 2110 * 100, 10);
    expect(tsmc?.quoteVolume).toBe(80_230_835_936);
    expect(tsmc?.volume).toBe(39_832_879);
    expect(port.calls[0]?.url).toBe('https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL');
  });

  it('429 是 rate-limited', async () => {
    const port = fakePort(() => ({ status: 429, body: null }));
    await expect(twseSnapshotFacet().read(port)).rejects.toMatchObject({ kind: 'rate-limited' });
  });
});
