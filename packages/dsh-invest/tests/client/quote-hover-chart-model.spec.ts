// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * hover 图几何：交易时段压缩、价格轴与分时均价。
 * @module tests/client/quote-hover-chart-model
 */

import { describe, expect, it } from 'vitest';
import type { OHLCV } from '@luxalgo/vela';
import {
  averagePriceSeries,
  priceScaleOf,
  ratioInWindows,
  sessionAxisOf,
  sessionWindowsOf,
} from '../../src/client/quote-hover-chart-model.ts';

const DAY = '2026-12-17';
const CLOCK = {
  timezone: 'Asia/Shanghai',
  sessions: [
    { open: '09:30', close: '11:30' },
    { open: '13:00', close: '15:00' },
  ],
  holidays: [],
} as const;

describe('hover 分时几何', () => {
  it('午休压成同一个横坐标，上下午之外的时间按累计交易时间推', () => {
    const from = Date.parse(`${DAY}T09:30:00+08:00`);
    const to = Date.parse(`${DAY}T15:00:00+08:00`);
    const windows = sessionWindowsOf(CLOCK, from, to);
    expect(windows).toEqual([
      { from, to: Date.parse(`${DAY}T11:30:00+08:00`) },
      { from: Date.parse(`${DAY}T13:00:00+08:00`), to },
    ]);
    expect(ratioInWindows(from, windows)).toBe(0);
    expect(ratioInWindows(Date.parse(`${DAY}T10:30:00+08:00`), windows)).toBe(0.25);
    expect(ratioInWindows(Date.parse(`${DAY}T11:30:00+08:00`), windows)).toBe(0.5);
    expect(ratioInWindows(Date.parse(`${DAY}T13:00:00+08:00`), windows)).toBe(0.5);
    expect(ratioInWindows(Date.parse(`${DAY}T14:00:00+08:00`), windows)).toBe(0.75);
    expect(ratioInWindows(to, windows)).toBe(1);
  });

  it('分时轴在午休处同时给出出、入两个标签', () => {
    const from = Date.parse(`${DAY}T09:30:00+08:00`);
    const to = Date.parse(`${DAY}T15:00:00+08:00`);
    const axis = sessionAxisOf(sessionWindowsOf(CLOCK, from, to));
    expect(axis.breaks).toEqual([0.5]);
    expect(axis.ticks.map((tick) => [tick.ratio, tick.align])).toEqual([
      [0, 'start'],
      [0.5, 'end'],
      [0.5, 'start'],
      [1, 'end'],
    ]);
  });

  it('连续市场退化成一段窗口，单窗口轴给起中末三个标签', () => {
    const windows = sessionWindowsOf(undefined, 10, 20);
    expect(windows).toEqual([{ from: 10, to: 20 }]);
    expect(sessionAxisOf(windows).ticks.map((tick) => tick.ratio)).toEqual([0, 0.5, 1]);
  });

  it('价格轴取整到 1、2、5 档，刻度落在取整后的域内', () => {
    const scale = priceScaleOf(1.2, 3.8, 3);
    expect(scale.min).toBe(1);
    expect(scale.max).toBe(4);
    expect(scale.ticks).toEqual([1, 2, 3, 4]);
  });

  it('均价按成交量加权典型价；没有成交量时退回典型价的均值', () => {
    const bars: OHLCV[] = [
      { time: 1, open: 10, high: 11, low: 9, close: 10, volume: 1 },
      { time: 2, open: 12, high: 13, low: 11, close: 12, volume: 3 },
    ];
    const weighted = averagePriceSeries(bars);
    expect(weighted[0]).toBe(10);
    expect(weighted[1]).toBeCloseTo(11.5, 3);
    const plain = averagePriceSeries(bars.map((bar) => ({ ...bar, volume: 0 })));
    expect(plain[0]).toBe(10);
    expect(plain[1]).toBe(11);
  });
});
