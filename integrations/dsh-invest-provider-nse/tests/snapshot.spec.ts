// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { nseSnapshotFacet } from '../src/host/snapshot.ts';
import { createDayFiles } from '../src/host/days.ts';
import { bhavcopyOf, dayOfUrl, fakePort } from './helpers.ts';

/** 2026-12-13 是周日,最近一个交易日是 12-11。 */
const sunday = Date.UTC(2026, 11, 13, 6);

describe('收盘快照', () => {
  it('读最近一个交易日的全市场文件,涨跌幅按昨收算', async () => {
    const port = fakePort((url) => ({ status: 200, body: bhavcopyOf(dayOfUrl(url), 1204) }));
    const page = await nseSnapshotFacet({
      days: createDayFiles({ intervalMs: 0 }),
      now: () => sunday,
    }).read(port);
    expect(port.calls[0]?.url).toContain('sec_bhavdata_full_11122026.csv');
    const infy = page.tickers.find((row) => row.ticker === 'INFY');
    expect(infy).toMatchObject({ price: 1204, prevClose: 100 });
    expect(infy?.changePct).toBeCloseTo((1204 - 100) / 100 * 100, 10);
    expect(infy?.quoteVolume).toBe(1_000_000);
  });

  it('休市日跳过，没有任何文件时报错', async () => {
    const port = fakePort(() => ({ status: 404, body: '' }));
    await expect(nseSnapshotFacet({
      days: createDayFiles({ intervalMs: 0 }),
      now: () => sunday,
    }).read(port)).rejects.toMatchObject({ kind: 'upstream-error' });
  });
});
