// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { Bar, Resolution } from 'dsh-invest';
import { barsOfPoints, bucketStartOf, pageOfBars } from '../src/host/bucket.ts';

/** 2026-10-20 00:00:00 UTC。 */
const DAY = Date.parse('2026-10-20T00:00:00Z');

/** 造一个点。 */
function point(time: number, price: number): { time: number; price: number } {
  return { time, price };
}

/** 造一根 bar(只为 pageOfBars 的用例)。 */
function bar(time: number): Bar {
  return { eventTime: time as Bar['eventTime'], open: 0.1, high: 0.1, low: 0.1, close: 0.1 };
}

describe('分桶起点(UTC)', () => {
  it('小时与 4 小时按 epoch 向下取整', () => {
    const at = DAY + 3 * 3_600_000 + 17 * 60_000;
    expect(bucketStartOf(at, '1h')).toBe(DAY + 3 * 3_600_000);
    expect(bucketStartOf(at, '4h')).toBe(DAY);
  });

  it('日线是 00:00 UTC —— 不是任何市场的本地零点', () => {
    expect(bucketStartOf(DAY + 23 * 3_600_000, '1d')).toBe(DAY);
    // 上海时区的 10-20 08:00 = UTC 00:00
    expect(bucketStartOf(Date.parse('2026-10-20T08:00:00+08:00'), '1d')).toBe(DAY);
  });

  it('周线是周一 00:00 UTC', () => {
    // 2026-10-20 是周二。
    expect(bucketStartOf(DAY, '1w')).toBe(Date.parse('2026-10-19T00:00:00Z'));
    // 周日仍属于上一周(周一为一周之始)。
    expect(bucketStartOf(Date.parse('2026-10-25T12:00:00Z'), '1w')).toBe(Date.parse('2026-10-19T00:00:00Z'));
  });

  it('月线是 1 日 00:00 UTC', () => {
    expect(bucketStartOf(DAY, '1M')).toBe(Date.parse('2026-10-01T00:00:00Z'));
    expect(bucketStartOf(Date.parse('2026-12-31T23:59:59Z'), '1M')).toBe(Date.parse('2026-12-01T00:00:00Z'));
  });

  it('未知周期 undefined', () => {
    expect(bucketStartOf(DAY, '7m' as Resolution)).toBeUndefined();
  });
});

describe('点聚成 K 线', () => {
  it('open 取桶内第一点、close 取最后一点、high/low 取极值', () => {
    const bars = barsOfPoints([
      point(DAY + 60_000, 0.2),
      point(DAY + 30 * 60_000, 0.35),
      point(DAY + 59 * 60_000, 0.1),
    ], '1h');
    expect(bars).toEqual([{
      eventTime: DAY as Bar['eventTime'],
      open: 0.2,
      high: 0.35,
      low: 0.1,
      close: 0.1,
    }]);
  });

  it('输入乱序也按时间聚合,输出升序', () => {
    const bars = barsOfPoints([
      point(DAY + 2 * 3_600_000, 0.4),
      point(DAY + 10 * 60_000, 0.2),
      point(DAY + 3_600_000, 0.3),
    ], '1h');
    expect(bars.map((one) => one.eventTime)).toEqual([DAY, DAY + 3_600_000, DAY + 2 * 3_600_000]);
    expect(bars.map((one) => one.close)).toEqual([0.2, 0.3, 0.4]);
  });

  it('同刻的重复点保留最后一条', () => {
    const bars = barsOfPoints([
      point(DAY + 60_000, 0.2),
      point(DAY + 60_000, 0.9),
    ], '1h');
    expect(bars[0]!.open).toBe(0.2);
    expect(bars[0]!.high).toBe(0.9);
    expect(bars[0]!.close).toBe(0.9);
  });

  it('直接给概率 0 也是真实价格', () => {
    const bars = barsOfPoints([point(DAY, 0)], '1d');
    expect(bars[0]).toMatchObject({ open: 0, high: 0, low: 0, close: 0 });
  });

  it('没有点时是空数组', () => {
    expect(barsOfPoints([], '1d')).toEqual([]);
  });

  it('周线/月线把 UTC 日点聚成周期 K 线', () => {
    const weekly = barsOfPoints([
      point(Date.parse('2026-10-19T00:00:00Z'), 0.1),
      point(Date.parse('2026-10-23T00:00:00Z'), 0.3),
    ], '1w');
    expect(weekly).toHaveLength(1);
    expect(weekly[0]!.eventTime).toBe(Date.parse('2026-10-19T00:00:00Z') as Bar['eventTime']);

    const monthly = barsOfPoints([
      point(Date.parse('2026-10-01T00:00:00Z'), 0.1),
      point(Date.parse('2026-10-31T00:00:00Z'), 0.2),
      point(Date.parse('2026-11-01T00:00:00Z'), 0.3),
    ], '1M');
    expect(monthly).toHaveLength(2);
  });
});

describe('裁一页', () => {
  const bars = [bar(DAY), bar(DAY + 3_600_000), bar(DAY + 2 * 3_600_000), bar(DAY + 3 * 3_600_000)];

  it('超过 limit 时留紧邻 to 的 tail', () => {
    const page = pageOfBars(bars, DAY, DAY + 3 * 3_600_000, 2);
    expect(page.map((one) => one.eventTime)).toEqual([DAY + 2 * 3_600_000, DAY + 3 * 3_600_000]);
  });

  it('窗口外的 bar 不返回', () => {
    const page = pageOfBars(bars, DAY + 3_600_000, DAY + 2 * 3_600_000, 10);
    expect(page.map((one) => one.eventTime)).toEqual([DAY + 3_600_000, DAY + 2 * 3_600_000]);
  });

  it('同刻去重留最后一条', () => {
    const first: Bar = { eventTime: DAY as Bar['eventTime'], open: 1, high: 1, low: 1, close: 1 };
    const last: Bar = { eventTime: DAY as Bar['eventTime'], open: 2, high: 2, low: 2, close: 2 };
    expect(pageOfBars([first, last], DAY, DAY, 10)).toEqual([last]);
  });

  it('空窗口是空页', () => {
    expect(pageOfBars(bars, DAY + 10 * 3_600_000, DAY + 11 * 3_600_000, 10)).toEqual([]);
  });
});
