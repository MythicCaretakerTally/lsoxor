// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分块读取:大窗口拆成若干 ≤500 天的小请求,顺序、去重与失败传播都要对。
 * @module tests/daily
 */

import { describe, expect, it } from 'vitest';
import { CHUNK_DAYS, chunkRanges, fetchDailyBars } from '../src/host/daily.ts';
import { API_BASE } from '../src/shared/descriptor.ts';
import { eodRow, fakeHttp } from './helpers.ts';

/** 一天。 */
const DAY = 86_400_000;

/** 一个 UTC 日零点。 */
function day(text: string): number {
  return Date.parse(`${text}T00:00:00Z`);
}

describe('chunkRanges', () => {
  it('小窗口只有一块,区间就是原窗口', () => {
    const from = day('2026-10-01');
    const to = day('2026-10-30');
    expect(chunkRanges(from, to)).toEqual([{ from, to }]);
  });

  it('大窗口按 500 天切开,首尾相接、不重叠、不丢毫秒', () => {
    const from = day('2024-02-01');
    const to = day('2026-10-30');
    const ranges = chunkRanges(from, to);
    expect(ranges.length).toBeGreaterThan(1);
    expect(ranges[0]?.from).toBe(from);
    expect(ranges.at(-1)?.to).toBe(to);
    for (let index = 1; index < ranges.length; index += 1) {
      expect(ranges[index]!.from).toBe(ranges[index - 1]!.to + 1);
    }
    for (const range of ranges) {
      expect(range.to - range.from).toBeLessThanOrEqual(CHUNK_DAYS * DAY);
    }
  });

  it('超过 MAX_CHUNKS 时只保留最近的块(老的由后续分页补)', () => {
    const from = day('1970-01-05');
    const to = day('2026-10-30');
    const ranges = chunkRanges(from, to, CHUNK_DAYS, 3);
    expect(ranges).toHaveLength(3);
    expect(ranges.at(-1)?.to).toBe(to);
    expect(ranges[0]!.from).toBeGreaterThan(from);
  });

  it('空/反向区间返回空数组(不打上游)', () => {
    expect(chunkRanges(10, 10)).toEqual([]);
    expect(chunkRanges(20, 10)).toEqual([]);
    expect(chunkRanges(Number.NaN, 10)).toEqual([]);
  });
});

describe('fetchDailyBars', () => {
  it('小窗口只打一次 EOD,Key 在头里', async () => {
    const fake = fakeHttp(() => ({ status: 200, body: [eodRow('2026-10-29', 9), eodRow('2026-10-30', 10)] }));
    const bars = await fetchDailyBars({
      http: fake.http,
      apiKey: 'k',
      symbol: 'AAPL',
      from: day('2026-10-01'),
      to: day('2026-10-30'),
    });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.url).toBe(`${API_BASE}/historical-price-eod/full?symbol=AAPL&from=2026-10-01&to=2026-10-30`);
    expect(fake.calls[0]?.headers['apikey']).toBe('k');
    expect(bars.map((bar) => bar.close)).toEqual([9, 10]);
  });

  it('大窗口拆成多块,合并后仍是升序', async () => {
    // 每块只回它自己请求区间的那一天,模拟上游按窗口裁。
    const fake = fakeHttp((url) => {
      const match = /from=(\d{4}-\d{2}-\d{2})&to=(\d{4}-\d{2}-\d{2})/.exec(url);
      const from = match?.[1] ?? '2026-01-01';
      const to = match?.[2] ?? '2026-01-01';
      return { status: 200, body: [eodRow(from, 1), eodRow(to, 2)] };
    });
    const bars = await fetchDailyBars({
      http: fake.http,
      apiKey: 'k',
      symbol: 'AAPL',
      from: day('2024-02-01'),
      to: day('2026-10-30'),
    });
    expect(fake.calls.length).toBeGreaterThan(1);
    const times = bars.map((bar) => bar.time);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    // 相邻两块的边界日会被两边各回一次,合并时去重。
    expect(new Set(times).size).toBe(times.length);
  });

  it('任一块失败就整次失败(不能悄悄少一段历史)', async () => {
    let calls = 0;
    const fake = fakeHttp(() => {
      calls += 1;
      return calls === 2 ? { status: 402, body: undefined } : { status: 200, body: [eodRow('2026-01-02', 1)] };
    });
    await expect(fetchDailyBars({
      http: fake.http,
      apiKey: 'k',
      symbol: 'AAPL',
      from: day('2024-02-01'),
      to: day('2026-10-30'),
    })).rejects.toThrow(/免费订阅不覆盖/);
  });

  it('空区间不打上游', async () => {
    const fake = fakeHttp(() => ({ status: 200, body: [] }));
    expect(await fetchDailyBars({
      http: fake.http, apiKey: 'k', symbol: 'AAPL', from: 10, to: 10,
    })).toEqual([]);
    expect(fake.calls).toHaveLength(0);
  });
});
