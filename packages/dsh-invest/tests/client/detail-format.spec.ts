// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from 'vitest';
import {
  formatAmount,
  formatClock,
  formatCompact,
  formatMarketPrice,
  formatDateTime,
  formatPercent,
  formatPrice,
  formatQuantity,
  formatRelativeTime,
  formatVolume,
} from '../../src/client/detail-format.ts';

describe('detail formatting', () => {
  test('价格保留两位，非法值给破折号', () => {
    expect(formatPrice(1452)).toBe('1452.00');
    expect(formatPrice(0.5)).toBe('0.50');
    expect(formatPrice(undefined)).toBe('—');
    expect(formatPrice(Number.NaN)).toBe('—');
  });

  test('金额/量用万/亿', () => {
    expect(formatAmount(1.2e8)).toBe('1.20亿');
    expect(formatAmount(123400)).toBe('12.34万');
    expect(formatVolume(123400)).toBe('12.34万');
    expect(formatVolume(undefined)).toBe('—');
  });

  test('数量保留有效位；逐笔时间只到秒', () => {
    expect(formatQuantity(123400)).toBe('12.34万');
    expect(formatQuantity(200)).toBe('200.00');
    expect(formatQuantity(0.5)).toBe('0.5000');
    expect(formatQuantity(0.0012)).toBe('0.0012');
    expect(formatQuantity(0)).toBe('0.00');
    expect(formatQuantity(undefined)).toBe('—');
    const value = Date.parse('2026-11-05T16:14:41+08:00');
    expect(formatClock(value, 'Asia/Shanghai')).toBe('16:14:41');
    expect(formatClock(undefined)).toBe('—');
  });

  test('加密价格按量级给小数位；紧凑数用 K/M/B', () => {
    expect(formatMarketPrice(60707.1)).toBe('60707.10');
    expect(formatMarketPrice(1.2345)).toBe('1.234');
    expect(formatMarketPrice(0.00001234)).toBe('0.00001234');
    expect(formatCompact(68170)).toBe('68.17K');
    expect(formatCompact(1532000)).toBe('1.53M');
    expect(formatCompact(0.0012)).toBe('0.0012');
    expect(formatCompact(undefined)).toBe('—');
  });

  test('百分比带符号', () => {
    expect(formatPercent(1.234)).toBe('+1.23%');
    expect(formatPercent(-0.5)).toBe('-0.50%');
    expect(formatPercent(0)).toBe('0.00%');
    expect(formatPercent(undefined)).toBe('—');
  });

  test('时间按给定时区显示', () => {
    const value = Date.parse('2026-11-05T16:14:41+08:00');
    expect(formatDateTime(value, 'Asia/Shanghai')).toContain('2026');
    expect(formatDateTime(value, 'Asia/Shanghai')).toContain('11');
    expect(formatDateTime(value, 'Asia/Shanghai')).toContain('16:14:41');
    expect(formatDateTime(undefined)).toBe('—');
  });

  test('相对时间：刚刚/分钟/小时/昨天/日期', () => {
    const now = Date.parse('2026-11-05T12:00:00+08:00');
    expect(formatRelativeTime(now - 10_000, now)).toBe('刚刚');
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe('5分钟前');
    expect(formatRelativeTime(now - 2 * 3_600_000, now)).toBe('2小时前');
    expect(formatRelativeTime(now - 30 * 3_600_000, now)).toBe('昨天');
    expect(formatRelativeTime(now - 5 * 86_400_000, now)).toContain('2026');
    expect(formatRelativeTime(undefined, now)).toBe('—');
  });
});
