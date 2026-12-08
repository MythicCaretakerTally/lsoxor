/**
 * 会话面板 hover K 线的取数策略：有交易时段用分时，连续市场用 24h，粗周期退回
 * 最近 60 根。这里只测纯选择，不碰网络与 Vela。
 * @module tests/client/quote-chart-plan
 */

import { describe, expect, it } from 'vitest';
import type { VenueClock } from '../../src/shared/venue-clock.ts';
import { quoteChartPlanOf } from '../../src/client/quote-chart-plan.ts';

const A_SHARE_CLOCK: VenueClock = {
  timezone: 'Asia/Shanghai',
  sessions: [
    { open: '09:30', close: '11:30' },
    { open: '13:00', close: '15:00' },
  ],
};

const MORNING = Date.parse('2026-12-16T10:00:00+08:00');
const AFTER_CLOSE = Date.parse('2026-12-16T16:00:00+08:00');

describe('quoteChartPlanOf', () => {
  it('A 股有交易时段：画最近一场的分时，窗口只覆盖这场', () => {
    const plan = quoteChartPlanOf({
      timeframes: ['1', '5', 'D'],
      clock: A_SHARE_CLOCK,
      now: MORNING,
    });
    expect(plan).toMatchObject({
      mode: 'intraday',
      timeframe: '1',
      priceStyle: 'line',
      from: Date.parse('2026-12-16T09:30:00+08:00'),
      to: MORNING,
      clock: A_SHARE_CLOCK,
    });
    expect(plan.limit).toBeGreaterThanOrEqual(330);
  });

  it('收盘后仍取最近一场，不把 after-close 的空分钟算进窗口', () => {
    const plan = quoteChartPlanOf({
      timeframes: ['1'],
      clock: A_SHARE_CLOCK,
      now: AFTER_CLOSE,
    });
    expect(plan.mode).toBe('intraday');
    expect(plan.to).toBe(Date.parse('2026-12-16T15:00:00+08:00'));
    expect(plan.from).toBe(Date.parse('2026-12-16T09:30:00+08:00'));
  });

  it('没有时钟的连续市场：24 小时 1 分钟 K 线', () => {
    const plan = quoteChartPlanOf({
      timeframes: ['1', '5', 'D'],
      now: MORNING,
    });
    expect(plan).toMatchObject({
      mode: 'window',
      timeframe: '1',
      priceStyle: 'candles',
      from: MORNING - 24 * 60 * 60 * 1000,
      to: MORNING,
      limit: 1440,
    });
    expect(plan.clock).toBeUndefined();
  });

  it('只有日线的场所退回最近 60 根，而不是 24 小时里的一根', () => {
    expect(quoteChartPlanOf({ timeframes: ['D'], now: MORNING })).toMatchObject({
      mode: 'recent',
      timeframe: 'D',
      priceStyle: 'candles',
      limit: 60,
    });
    expect(quoteChartPlanOf({
      timeframes: ['D'],
      clock: A_SHARE_CLOCK,
      now: MORNING,
    })).toMatchObject({
      mode: 'recent',
      timeframe: 'D',
      priceStyle: 'candles',
      limit: 60,
    });
  });
});
