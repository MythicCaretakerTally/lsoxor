// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { nseHistoryFacet } from '../src/host/history.ts';
import { createDayFiles } from '../src/host/days.ts';
import { bhavcopyOf, dayOfUrl, fakePort, queryOf } from './helpers.ts';

/** 2026-12-11 是周五。 */
const friday = Date.UTC(2026, 11, 11);
const monday = Date.UTC(2026, 11, 7);

/** 一个只认日期的替身端口:周末与指定休市日返回 404。 */
function portOf(holidays: readonly string[] = [], closeOf: (day: string) => number = () => 1204) {
  return fakePort((url) => {
    const day = dayOfUrl(url);
    if (holidays.includes(day)) return { status: 404, body: '' };
    return { status: 200, body: bhavcopyOf(day, closeOf(day)) };
  });
}

describe('日线', () => {
  it('按交易日拼一页：eventTime 是 00:00 UTC，跳过周末', async () => {
    const port = portOf();
    const result = await nseHistoryFacet({
      days: createDayFiles({ intervalMs: 0 }),
      concurrency: 4,
    }).fetch(queryOf('INFY', { from: monday, to: friday, limit: 10 }), port);
    expect(result.bars.map((bar) => bar.eventTime)).toEqual([
      Date.UTC(2026, 11, 7), Date.UTC(2026, 11, 8), Date.UTC(2026, 11, 9),
      Date.UTC(2026, 11, 10), Date.UTC(2026, 11, 11),
    ]);
    expect(result.bars[0]).toMatchObject({ open: 101, high: 103, low: 99, close: 1204, volume: 1000 });
  });

  it('休市日（404）跳过，不报错', async () => {
    const port = portOf(['08122026']);
    const result = await nseHistoryFacet({ days: createDayFiles({ intervalMs: 0 }) })
      .fetch(queryOf('INFY', { from: monday, to: friday, limit: 10 }), port);
    expect(result.bars).toHaveLength(4);
  });

  it('超出 limit 时留离 to 最近的尾部', async () => {
    const port = portOf();
    const result = await nseHistoryFacet({ days: createDayFiles({ intervalMs: 0 }) })
      .fetch(queryOf('INFY', { from: monday, to: friday, limit: 2 }), port);
    expect(result.bars.map((bar) => bar.eventTime)).toEqual([
      Date.UTC(2026, 11, 10), Date.UTC(2026, 11, 11),
    ]);
  });

  it('日文件按日期缓存：同一窗口的第二只票不再打上游', async () => {
    const port = portOf();
    const days = createDayFiles({ intervalMs: 0 });
    const facet = nseHistoryFacet({ days });
    await facet.fetch(queryOf('INFY', { from: monday, to: friday, limit: 10 }), port);
    const afterFirst = port.calls.length;
    await facet.fetch(queryOf('RELIANCE', { from: monday, to: friday, limit: 10 }), port);
    expect(port.calls.length).toBe(afterFirst);
  });

  it('429 是 rate-limited；1h 是 not-covered', async () => {
    const limited = fakePort(() => ({ status: 429, body: '' }));
    await expect(nseHistoryFacet({ days: createDayFiles({ intervalMs: 0 }) }).fetch(
      queryOf('INFY', { from: monday, to: friday, limit: 10 }),
      limited,
    )).rejects.toMatchObject({ kind: 'rate-limited' });

    const hourly = fakePort(() => ({ status: 200, body: bhavcopyOf('11122026', 1204) }));
    await expect(nseHistoryFacet({ days: createDayFiles({ intervalMs: 0 }) }).fetch(
      queryOf('INFY', { timeframe: '1h', from: monday, to: friday }),
      hourly,
    )).rejects.toMatchObject({ kind: 'not-covered' });
    expect(hourly.calls).toHaveLength(0);
  });

  it('裸代码与 .NS 后缀是同一只票', async () => {
    const port = portOf();
    const window = { from: friday, to: friday + 86_400_000, limit: 1 };
    const bare = await nseHistoryFacet({ days: createDayFiles({ intervalMs: 0 }) })
      .fetch(queryOf('INFY', window), port);
    const suffixed = await nseHistoryFacet({ days: createDayFiles({ intervalMs: 0 }) })
      .fetch(queryOf('INFY.NS', window), port);
    expect(suffixed.bars).toEqual(bare.bars);
    expect(bare.bars).toHaveLength(1);
  });
});
