/**
 * 展示格式：方向、价格、涨跌幅、成交额单位、时间。
 */

import { describe, expect, it } from 'vitest';
import {
  formatAmount,
  formatClock,
  formatCount,
  formatDay,
  formatMarketTime,
  formatPct,
  formatPrice,
  toneOf,
} from '../../src/client/format.ts';

describe('format', () => {
  it('方向', () => {
    expect(toneOf(1)).toBe('up');
    expect(toneOf(-1)).toBe('down');
    expect(toneOf(0)).toBe('flat');
    expect(toneOf(null)).toBe('flat');
    expect(toneOf(Number.NaN)).toBe('flat');
  });

  it('价格/涨跌幅/计数', () => {
    expect(formatPrice(3587.8317, 'en')).toBe('3,587.83');
    expect(formatPct(0.09)).toBe('+0.09%');
    expect(formatPct(-0.91)).toBe('-0.91%');
    expect(formatCount(2000, 'en')).toBe('2,000');
  });

  it('成交额单位：中文亿/万，英文 B/M/K 不是同一刻度', () => {
    expect(formatAmount(650_231_688_071, 'zh')).toBe('6502.32亿');
    expect(formatAmount(650_231_688_071, 'en')).toBe('650.23B');
    expect(formatAmount(1_200_000_000_000, 'zh')).toBe('1.20万亿');
    expect(formatAmount(1_200_000_000_000, 'en')).toBe('1.20T');
    expect(formatAmount(12_000, 'zh')).toBe('1.20万');
    expect(formatAmount(12_000, 'en')).toBe('12.00K');
  });

  it('时间', () => {
    expect(formatMarketTime('2026-11-18 19:00:00')).toBe('19:00');
    expect(formatMarketTime('19:01')).toBe('19:01');
    expect(formatDay('2026-11-18')).toBe('11-18');
    expect(formatDay('20261118')).toBe('20261118');
    expect(formatClock(Date.parse('2026-11-18T13:01:02Z'), 'zh')).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });
});
