// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { Bar } from 'dsh-invest';
import {
  aggregateBars,
  barsOf,
  barSpanMs,
  sliceWindow,
  startOfUtcMonth,
  startOfUtcWeek,
} from '../src/host/parse.ts';
import { DAY, NOW } from './helpers.ts';

/** 一根日线；`t` 用纽约午夜的 UTC 秒（04:00Z，冬令时 05:00Z）。 */
function daily(day: number, open: number, close: number): Bar {
  return {
    eventTime: (day * DAY) as unknown as Bar['eventTime'],
    open, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, close, volume: 10,
  };
}

describe('barsOf', () => {
  it('解析 ok 响应，日线折到 00:00 UTC', () => {
    const seconds = Date.UTC(2026, 11, 1, 5) / 1000;
    const bars = barsOf({
      s: 'ok',
      t: [seconds],
      o: [1], h: [2], l: [0.5], c: [1.5], v: [100],
    }, '1d');
    expect(bars).toEqual([{
      eventTime: Date.UTC(2026, 11, 1),
      open: 1, high: 2, low: 0.5, close: 1.5, volume: 100,
    }]);
  });

  it('分钟线保留原始时刻', () => {
    const millis = NOW;
    const [bar] = barsOf({ s: 'ok', t: [millis / 1000], o: [1], h: [1], l: [1], c: [1] }, '1m');
    expect(bar!.eventTime).toBe(millis);
    expect(bar!.volume).toBeUndefined();
  });

  it('no_data 是合法空页；其它状态不认', () => {
    expect(barsOf({ s: 'no_data' }, '1d')).toEqual([]);
    expect(barsOf({ s: 'error' }, '1d')).toEqual([]);
    expect(barsOf(null, '1d')).toEqual([]);
  });

  it('缺字段的行丢掉，重复时间留最后一根', () => {
    const bars = barsOf({
      s: 'ok',
      t: [NOW / 1000, NOW / 1000],
      o: [1, 2], h: [1, 3], l: [1, 1], c: [1, 4], v: [1, 5],
    }, '1m');
    expect(bars).toHaveLength(1);
    expect(bars[0]!.close).toBe(4);
  });
});

describe('周/月聚合', () => {
  it('周锚在 UTC 周一，OHLC 合并、成交量相加', () => {
    // 2026-12-01 是周二；12-02 周三；上一条 2026-11-30 周一。
    const bars = [daily(Date.UTC(2026, 10, 30) / DAY, 10, 11), daily(Date.UTC(2026, 11, 1) / DAY, 11, 12), daily(Date.UTC(2026, 11, 2) / DAY, 12, 13)];
    const weeks = aggregateBars(bars, '1w');
    expect(weeks).toHaveLength(1);
    expect(weeks[0]!.eventTime).toBe(Date.UTC(2026, 10, 30));
    expect(weeks[0]).toMatchObject({ open: 10, high: 14, low: 9, close: 13, volume: 30 });
  });

  it('月锚在 1 日 00:00 UTC', () => {
    const bars = [daily(Date.UTC(2026, 10, 2) / DAY, 10, 11), daily(Date.UTC(2026, 10, 30) / DAY, 11, 12), daily(Date.UTC(2026, 11, 1) / DAY, 12, 13)];
    const months = aggregateBars(bars, '1M');
    expect(months.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1)]);
  });

  it('周起点与月起点都是纯函数', () => {
    expect(startOfUtcWeek(Date.UTC(2026, 11, 1))).toBe(Date.UTC(2026, 10, 30));
    expect(startOfUtcMonth(Date.UTC(2026, 11, 1))).toBe(Date.UTC(2026, 11, 1));
  });
});

describe('窗口与步长', () => {
  it('取尾部 limit 根', () => {
    const bars = [1, 2, 3, 4, 5].map((index) => daily(index, index, index));
    expect(sliceWindow(bars, 0, 10 * DAY, 2).map((bar) => bar.close)).toEqual([4, 5]);
    expect(sliceWindow(bars, 2 * DAY, 4 * DAY, 10).map((bar) => bar.close)).toEqual([2, 3, 4]);
  });

  it('周/月按 7 / 31 天估窗口', () => {
    expect(barSpanMs('1w')).toBe(7 * DAY);
    expect(barSpanMs('1M')).toBe(31 * DAY);
    expect(barSpanMs('1d')).toBe(DAY);
    expect(barSpanMs('15m')).toBe(15 * 60_000);
  });
});
