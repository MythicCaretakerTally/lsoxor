// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  dayOf,
  dayOfYmd,
  eventTimeOf,
  startOfUtcMonth,
  startOfUtcWeek,
  ymdOf,
} from '../src/host/time.ts';

describe('tushare 日期换算', () => {
  it('YYYYMMDD → 当日 00:00 UTC，往返一致', () => {
    const ms = dayOfYmd('20261020');
    expect(ms).toBe(Date.parse('2026-10-20T00:00:00Z'));
    expect(ymdOf(ms!)).toBe('20261020');
  });

  it('不是真实日期就返回 undefined（不滚到下个月）', () => {
    expect(dayOfYmd('20260231')).toBeUndefined();
    expect(dayOfYmd('2026-10-20')).toBeUndefined();
    expect(dayOfYmd('2026102')).toBeUndefined();
    expect(dayOf(2026, 2, 29)).toBeUndefined();
    expect(dayOf(2024, 2, 29)).toBe(Date.parse('2024-02-29T00:00:00Z'));
  });

  it('周起点是周一 00:00 UTC（周日归上一周）', () => {
    expect(startOfUtcWeek(Date.parse('2026-11-16T00:00:00Z'))).toBe(Date.parse('2026-11-16T00:00:00Z'));
    expect(startOfUtcWeek(Date.parse('2026-11-20T15:00:00Z'))).toBe(Date.parse('2026-11-16T00:00:00Z'));
    expect(startOfUtcWeek(Date.parse('2026-11-22T00:00:00Z'))).toBe(Date.parse('2026-11-16T00:00:00Z'));
  });

  it('月起点是当月 1 日 00:00 UTC', () => {
    expect(startOfUtcMonth(Date.parse('2026-11-20T15:00:00Z'))).toBe(Date.parse('2026-11-01T00:00:00Z'));
    expect(startOfUtcMonth(Date.parse('2026-12-31T23:59:59Z'))).toBe(Date.parse('2026-12-01T00:00:00Z'));
  });

  it('周期事件时间：日线是当天，周线是周一，月线是 1 日', () => {
    expect(eventTimeOf('20261120', '1d')).toBe(Date.parse('2026-11-20T00:00:00Z'));
    expect(eventTimeOf('20261120', '1w')).toBe(Date.parse('2026-11-16T00:00:00Z'));
    expect(eventTimeOf('20261120', '1M')).toBe(Date.parse('2026-11-01T00:00:00Z'));
    expect(eventTimeOf('20261120', '1h')).toBeUndefined();
    expect(eventTimeOf('20261340', '1d')).toBeUndefined();
  });

  it('日线时间戳不受宿主进程时区影响（date-only 字符串不走 Date.parse）', () => {
    // 若按本地时区解析 `2026/10/20`，在 Asia/Shanghai 会得到前一天 16:00 UTC。
    expect(dayOfYmd('20261020')).toBe(Date.UTC(2026, 9, 20));
  });
});
