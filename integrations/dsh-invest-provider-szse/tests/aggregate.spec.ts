// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 周/月聚合:ISO 周与自然月的切桶、OHLC 取值与成交量求和。
 *
 * 时间戳取值是**周期起点**的 00:00 UTC(ISO 周一 / 当月 1 日),不是桶内第一个
 * 交易日 —— 这也是「一根 K 线的开盘时间」的语义,并且让同一根周/月线在整段
 * 周期内保持同一个时间戳。
 */

import { describe, expect, it } from 'vitest';
import { aggregateBars, bucketStartOf } from '../src/host/aggregate.ts';
import type { FeedBar } from 'dsh-invest';

/** `YYYY-MM-DD` → 该交易日 00:00 UTC(与 venue 的时间约定一致)。 */
function utc(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

/** 一根日线。 */
function bar(date: string, open: number, high: number, low: number, close: number, volume?: number, amount?: number): FeedBar {
  return {
    time: utc(date),
    open,
    high,
    low,
    close,
    ...(volume === undefined ? {} : { volume }),
    ...(amount === undefined ? {} : { quoteVolume: amount }),
  };
}

describe('bucketStartOf', () => {
  it('ISO 周从周一开始(周日属于上一周)', () => {
    // 依据:2026-10-26 是周一、2026-11-01 是周日 —— 两者同属 ISO 第 44 周。
    expect(bucketStartOf(utc('2026-10-26'), 'W')).toBe(utc('2026-10-26'));
    expect(bucketStartOf(utc('2026-10-29'), 'W')).toBe(utc('2026-10-26'));
    expect(bucketStartOf(utc('2026-11-01'), 'W')).toBe(utc('2026-10-26'));
    expect(bucketStartOf(utc('2026-11-02'), 'W')).toBe(utc('2026-11-02'));
  });

  it('跨年的 ISO 周按周一起点,不按 1 月 1 日切', () => {
    // 2026-01-01 是周四,它属于 2025-12-29(周一)开始的那一周(ISO 2026-W01)。
    expect(bucketStartOf(utc('2026-01-01'), 'W')).toBe(utc('2025-12-29'));
  });

  it('自然月落在当月 1 日', () => {
    expect(bucketStartOf(utc('2026-10-30'), 'M')).toBe(utc('2026-10-01'));
    expect(bucketStartOf(utc('2026-11-02'), 'M')).toBe(utc('2026-11-01'));
  });
});

describe('aggregateBars', () => {
  it('周线:open 首根、close 末根、high=max、low=min、volume 求和', () => {
    const daily = [
      bar('2026-10-29', 3.10, 3.20, 3.05, 3.15, 100, 1000),
      bar('2026-10-30', 3.15, 3.30, 3.12, 3.25, 200, 2000),
      bar('2026-11-02', 3.26, 3.28, 3.20, 3.22, 50, 500),
    ];
    const weekly = aggregateBars(daily, 'W');
    expect(weekly).toHaveLength(2);
    // 第 44 周:首根 10-29 开盘、末根 10-30 收盘;最高/最低跨两根。
    expect(weekly[0]).toEqual({
      time: utc('2026-10-26'),
      open: 3.10,
      high: 3.30,
      low: 3.05,
      close: 3.25,
      volume: 300,
      quoteVolume: 3000,
    });
    expect(weekly[1]).toEqual({
      time: utc('2026-11-02'),
      open: 3.26,
      high: 3.28,
      low: 3.20,
      close: 3.22,
      volume: 50,
      quoteVolume: 500,
    });
  });

  it('月线:自然月切桶,跨月分成两根', () => {
    const monthly = aggregateBars([
      bar('2026-10-29', 3.10, 3.20, 3.05, 3.15, 100),
      bar('2026-10-30', 3.15, 3.30, 3.12, 3.25, 200),
      bar('2026-11-02', 3.26, 3.28, 3.20, 3.22, 50),
    ], 'M');
    expect(monthly.map((one) => one.time)).toEqual([utc('2026-10-01'), utc('2026-11-01')]);
    expect(monthly[0]).toMatchObject({ open: 3.10, close: 3.25, high: 3.30, low: 3.05, volume: 300 });
    expect(monthly[1]).toMatchObject({ open: 3.26, close: 3.22, volume: 50 });
  });

  it('输入乱序也按时间聚合', () => {
    const weekly = aggregateBars([
      bar('2026-10-30', 3.15, 3.30, 3.12, 3.25, 200),
      bar('2026-10-29', 3.10, 3.20, 3.05, 3.15, 100),
    ], 'W');
    expect(weekly).toHaveLength(1);
    expect(weekly[0]).toMatchObject({ time: utc('2026-10-26'), open: 3.10, close: 3.25, volume: 300 });
  });

  it('整桶都没有成交量时不输出 volume(0 会被画成零成交)', () => {
    const weekly = aggregateBars([
      bar('2026-10-29', 3.10, 3.20, 3.05, 3.15),
      bar('2026-10-30', 3.15, 3.30, 3.12, 3.25),
    ], 'W');
    expect(weekly).toHaveLength(1);
    expect(weekly[0]).not.toHaveProperty('volume');
    expect(weekly[0]).not.toHaveProperty('quoteVolume');
  });

  it('只求和存在的成交量,不把缺的那根当 0 参与统计', () => {
    const weekly = aggregateBars([
      bar('2026-10-29', 3.10, 3.20, 3.05, 3.15, 100),
      bar('2026-10-30', 3.15, 3.30, 3.12, 3.25),
    ], 'W');
    expect(weekly[0]!.volume).toBe(100);
  });

  it('空输入返回空数组', () => {
    expect(aggregateBars([], 'W')).toEqual([]);
  });
});
