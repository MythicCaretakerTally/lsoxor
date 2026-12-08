/**
 * 日线 → 周线 / 月线聚合。
 *
 * @module tests/host/feed/aggregate
 */

import { describe, expect, it } from 'vitest';
import {
  aggregateBars,
  bucketEndOf,
  bucketStartOf,
  selectAggregatedWindow,
} from '../../../src/host/feed/aggregate.ts';
import type { FeedBar } from '../../../src/host/feed/index.ts';

const daily = (time: number, open: number, high: number, low: number, close: number, volume?: number): FeedBar => ({
  time,
  open,
  high,
  low,
  close,
  ...(volume === undefined ? {} : { volume }),
});

describe('日线 → 周/月聚合', () => {
  it('月桶从自然月 1 日零点开始，OHLC 取首尾与极值，成交量求和', () => {
    const bars = [
      daily(Date.UTC(2026, 0, 5), 10, 12, 9, 11, 100),
      daily(Date.UTC(2026, 0, 20), 11, 15, 8, 12, 300),
      daily(Date.UTC(2026, 1, 2), 12, 13, 7, 9, 400),
    ];
    expect(aggregateBars(bars, 'M')).toEqual([
      { time: Date.UTC(2026, 0, 1), open: 10, high: 15, low: 8, close: 12, volume: 400 },
      { time: Date.UTC(2026, 1, 1), open: 12, high: 13, low: 7, close: 9, volume: 400 },
    ]);
  });

  it('周桶从周一零点开始（周日归入同一周）', () => {
    // 2026-01-05 是周一，2026-01-11 是周日。
    expect(bucketStartOf(Date.UTC(2026, 0, 5), 'W')).toBe(Date.UTC(2026, 0, 5));
    expect(bucketStartOf(Date.UTC(2026, 0, 11), 'W')).toBe(Date.UTC(2026, 0, 5));
    expect(bucketEndOf(Date.UTC(2026, 0, 5), 'W')).toBe(Date.UTC(2026, 0, 12));
  });

  it('年桶从 1 月 1 日零点开始，跨年日线归入各自年份', () => {
    expect(bucketStartOf(Date.UTC(2026, 6, 15), 'Y')).toBe(Date.UTC(2026, 0, 1));
    expect(bucketEndOf(Date.UTC(2026, 0, 1), 'Y')).toBe(Date.UTC(2027, 0, 1));
    const bars = [
      daily(Date.UTC(2025, 11, 31), 1, 1, 1, 1),
      daily(Date.UTC(2026, 0, 2), 2, 2, 2, 2),
      daily(Date.UTC(2026, 6, 1), 3, 3, 3, 3),
    ];
    expect(aggregateBars(bars, 'Y').map((bar) => bar.time)).toEqual([Date.UTC(2025, 0, 1), Date.UTC(2026, 0, 1)]);
  });

  it('缺成交量的桶不补 0', () => {
    const bars = [daily(Date.UTC(2026, 0, 5), 1, 1, 1, 1), daily(Date.UTC(2026, 0, 6), 1, 1, 1, 1)];
    const [month] = aggregateBars(bars, 'M');
    expect(month).not.toHaveProperty('volume');
  });

  it('日线桶按 UTC 零点对齐：小时线落在哪一天就归哪一天', () => {
    expect(bucketStartOf(Date.UTC(2026, 0, 5, 7, 30), 'D')).toBe(Date.UTC(2026, 0, 5));
    expect(bucketEndOf(Date.UTC(2026, 0, 5), 'D')).toBe(Date.UTC(2026, 0, 6));
  });

  it('固定时长桶按 epoch 对齐：1h 聚成 4h', () => {
    expect(bucketStartOf(Date.UTC(2026, 0, 5, 1, 30), '240')).toBe(Date.UTC(2026, 0, 5, 0, 0));
    expect(bucketEndOf(Date.UTC(2026, 0, 5, 0, 0), '240')).toBe(Date.UTC(2026, 0, 5, 4, 0));
    const hourly = [0, 1, 2, 3, 4].map((hour) => ({
      time: Date.UTC(2026, 0, 5, hour),
      open: hour + 1, high: hour + 2, low: hour, close: hour + 1,
    }));
    expect(aggregateBars(hourly, '240')).toEqual([
      { time: Date.UTC(2026, 0, 5, 0), open: 1, high: 5, low: 0, close: 4 },
      { time: Date.UTC(2026, 0, 5, 4), open: 5, high: 6, low: 4, close: 5 },
    ]);
  });

  it('窗口按重叠裁：窗口起点落在月中间也保留那根月线，并只留最后 limit 根', () => {
    const bars = aggregateBars([
      daily(Date.UTC(2025, 11, 2), 1, 1, 1, 1),
      daily(Date.UTC(2026, 0, 5), 2, 2, 2, 2),
      daily(Date.UTC(2026, 1, 2), 3, 3, 3, 3),
    ], 'M');
    const window = selectAggregatedWindow(bars, 'M', Date.UTC(2026, 0, 20), Date.UTC(2026, 1, 28), 1);
    expect(window.map((bar) => bar.time)).toEqual([Date.UTC(2026, 1, 1)]);
  });
});
