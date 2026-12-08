// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 周/月聚合与窗口裁剪:桶的时间是周期起点,窗口按重叠而不是「起点落在窗口内」。
 * @module tests/aggregate
 */

import { describe, expect, it } from 'vitest';
import {
  aggregateBars,
  bucketEndOf,
  bucketStartOf,
  selectWindow,
} from '../src/host/aggregate.ts';

/** 一个日线(UTC 零点)。 */
function day(date: string, close: number, volume = 100): {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
} {
  return {
    time: Date.parse(`${date}T00:00:00Z`),
    open: close - 1,
    high: close + 1,
    low: close - 1,
    close,
    volume,
    quoteVolume: close * volume,
  };
}

describe('bucketStartOf', () => {
  it('周:周一是起点(2026-10-28 是周三 → 10-26 周一)', () => {
    expect(bucketStartOf(Date.parse('2026-10-28T00:00:00Z'), 'W'))
      .toBe(Date.parse('2026-10-26T00:00:00Z'));
  });

  it('周:周日本身归到前一个周一', () => {
    // 2026-11-01 是周日。
    expect(bucketStartOf(Date.parse('2026-11-01T00:00:00Z'), 'W'))
      .toBe(Date.parse('2026-10-26T00:00:00Z'));
  });

  it('月:1 日 00:00 UTC', () => {
    expect(bucketStartOf(Date.parse('2026-10-30T00:00:00Z'), 'M'))
      .toBe(Date.parse('2026-10-01T00:00:00Z'));
  });
});

describe('bucketEndOf', () => {
  it('日/周/月各加一个周期', () => {
    const time = Date.parse('2026-10-01T00:00:00Z');
    expect(bucketEndOf(time, 'D')).toBe(time + 86_400_000);
    expect(bucketEndOf(time, 'W')).toBe(time + 7 * 86_400_000);
    expect(bucketEndOf(time, 'M')).toBe(Date.parse('2026-11-01T00:00:00Z'));
  });

  it('月跨年', () => {
    expect(bucketEndOf(Date.parse('2026-12-01T00:00:00Z'), 'M'))
      .toBe(Date.parse('2027-01-01T00:00:00Z'));
  });
});

describe('aggregateBars', () => {
  it('OHLC 与成交量按桶合成,时间取桶起点', () => {
    const bars = aggregateBars([
      day('2026-10-26', 10, 100),
      day('2026-10-27', 11, 200),
      day('2026-10-30', 12, 300),
    ], 'W');
    expect(bars).toHaveLength(1);
    expect(bars[0]).toMatchObject({
      time: Date.parse('2026-10-26T00:00:00Z'),
      open: 9,
      high: 13,
      low: 9,
      close: 12,
      volume: 600,
      quoteVolume: 10 * 100 + 11 * 200 + 12 * 300,
    });
  });

  it('跨周分成两根,并按时间升序(输入乱序也接受)', () => {
    const bars = aggregateBars([
      day('2026-11-02', 20),
      day('2026-10-29', 10),
    ], 'W');
    expect(bars.map((bar) => bar.time)).toEqual([
      Date.parse('2026-10-26T00:00:00Z'),
      Date.parse('2026-11-02T00:00:00Z'),
    ]);
  });

  it('月线按自然月切', () => {
    const bars = aggregateBars([
      day('2026-09-30', 10),
      day('2026-10-01', 11),
      day('2026-10-31', 12),
    ], 'M');
    expect(bars).toHaveLength(2);
    expect(bars[0]?.close).toBe(10);
    expect(bars[1]?.close).toBe(12);
  });

  it('整桶都没有成交量时输出不带 volume(给 0 会被画成零成交)', () => {
    const bars = aggregateBars([
      { time: Date.parse('2026-10-26T00:00:00Z'), open: 1, high: 1, low: 1, close: 1 },
    ], 'W');
    expect(bars[0]?.volume).toBeUndefined();
    expect(bars[0]?.quoteVolume).toBeUndefined();
  });

  it('空输入返回空数组', () => {
    expect(aggregateBars([], 'W')).toEqual([]);
  });
});

describe('selectWindow', () => {
  it('按重叠取窗口,再留最后 limit 根', () => {
    const bars = [
      day('2026-10-01', 1),
      day('2026-10-02', 2),
      day('2026-10-03', 3),
    ];
    const from = Date.parse('2026-10-02T00:00:00Z');
    const to = Date.parse('2026-10-03T00:00:00Z');
    expect(selectWindow(bars, 'D', from, to, 10).map((bar) => bar.close)).toEqual([2, 3]);
    expect(selectWindow(bars, 'D', from, to, 1).map((bar) => bar.close)).toEqual([3]);
  });

  it('形成中的月线不会因为「起点早于窗口起点」被丢掉', () => {
    const [bar] = aggregateBars([day('2026-10-28', 10)], 'M');
    // 窗口从 10-20 开始:月的起点 10-01 早于它,但这一段与窗口重叠。
    expect(selectWindow([bar!], 'M', Date.parse('2026-10-20T00:00:00Z'), Date.parse('2026-10-30T00:00:00Z'), 10))
      .toHaveLength(1);
  });

  it('起点晚于窗口终点的 bar 被排除', () => {
    const bars = [day('2026-11-02', 1)];
    expect(selectWindow(bars, 'D', Date.parse('2026-10-01T00:00:00Z'), Date.parse('2026-10-30T00:00:00Z'), 10))
      .toEqual([]);
  });
});
