// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 解析:日线是 UTC 零点,盘中是美东墙钟,列序按字段名而不是响应顺序。
 * @module tests/parse
 */

import { describe, expect, it } from 'vitest';
import {
  easternTimeOf,
  easternToUtc,
  isEasternDaylightTime,
  numberOf,
  normalizeBars,
  parseEod,
  parseIntraday,
  utcDateOf,
  utcDayOf,
} from '../src/host/parse.ts';
import { eodRow, intradayRow } from './helpers.ts';

describe('numberOf', () => {
  it('数与数字字符串都认', () => {
    expect(numberOf(1.5, 'x')).toBe(1.5);
    expect(numberOf('2.5', 'x')).toBe(2.5);
  });

  it('空串/null/false/占位符一律拒绝(否则会被画成 0)', () => {
    for (const bad of ['', ' ', null, undefined, false, '-', 'n/a']) {
      expect(() => numberOf(bad, 'x')).toThrow(/不是数字/);
    }
  });
});

describe('utcDayOf / utcDateOf', () => {
  it('日期折成当日 00:00 UTC', () => {
    expect(utcDayOf('2026-10-30', 'x')).toBe(Date.parse('2026-10-30T00:00:00Z'));
  });

  it('带时间的 EOD 日期按日截断(不悄悄丢成 1970)', () => {
    expect(utcDayOf('2026-10-30 00:00:00', 'x')).toBe(Date.parse('2026-10-30T00:00:00Z'));
  });

  it('形状合法但日历上不存在的日期要拒绝', () => {
    expect(() => utcDayOf('2026-02-31', 'x')).toThrow(/不合法/);
    expect(() => utcDayOf('2026-13-01', 'x')).toThrow(/不合法/);
    expect(() => utcDayOf(20261030, 'x')).toThrow(/不是字符串/);
  });

  it('utcDateOf 是它的逆', () => {
    expect(utcDateOf(Date.parse('2026-10-30T23:59:59Z'))).toBe('2026-10-30');
  });
});

describe('美东时间换算', () => {
  it('夏令时:3 月第二个周日 02:00 之后是 -4', () => {
    // 2026-03-08 是三月第二个周日。
    expect(isEasternDaylightTime(Date.UTC(2026, 2, 8, 1, 59))).toBe(false);
    expect(isEasternDaylightTime(Date.UTC(2026, 2, 8, 2, 0))).toBe(true);
  });

  it('冬令时:11 月第一个周日 02:00 之后回到 -5', () => {
    // 2026-11-01 是十一月第一个周日。
    expect(isEasternDaylightTime(Date.UTC(2026, 10, 1, 1, 59))).toBe(true);
    expect(isEasternDaylightTime(Date.UTC(2026, 10, 1, 2, 0))).toBe(false);
  });

  it('开盘 09:30 ET → 13:30/14:30 UTC(随夏令时)', () => {
    // 2026-10-30 是夏令时内:09:30 ET = 13:30 UTC。
    expect(easternToUtc(2026, 10, 30, 9, 30, 0)).toBe(Date.parse('2026-10-30T13:30:00Z'));
    // 2026-12-15 是冬令时:09:30 ET = 14:30 UTC。
    expect(easternToUtc(2026, 12, 15, 9, 30, 0)).toBe(Date.parse('2026-12-15T14:30:00Z'));
  });

  it('easternTimeOf 认 FMP 的 `YYYY-MM-DD HH:mm:ss` 与缺秒的写法', () => {
    expect(easternTimeOf('2026-10-30 13:16:00', 'x')).toBe(Date.parse('2026-10-30T17:16:00Z'));
    expect(easternTimeOf('2026-10-30T13:16', 'x')).toBe(Date.parse('2026-10-30T17:16:00Z'));
  });

  it('easternTimeOf 拒绝坏时间', () => {
    expect(() => easternTimeOf('2026-10-30', 'x')).toThrow(/不合法/);
    expect(() => easternTimeOf('2026-10-30 24:00:00', 'x')).toThrow(/不合法/);
  });
});

describe('parseEod', () => {
  it('倒序响应变成升序,字段齐全', () => {
    const bars = parseEod([
      eodRow('2026-10-30', 10),
      eodRow('2026-10-29', 9),
      eodRow('2026-10-28', 8),
    ]);
    expect(bars.map((bar) => bar.time)).toEqual([
      Date.parse('2026-10-28T00:00:00Z'),
      Date.parse('2026-10-29T00:00:00Z'),
      Date.parse('2026-10-30T00:00:00Z'),
    ]);
    expect(bars[2]).toMatchObject({ open: 9, high: 12, low: 8, close: 10, volume: 1_000 });
  });

  it('quoteVolume = vwap × volume(自选的成交额列读它)', () => {
    const [bar] = parseEod([eodRow('2026-10-30', 10, { vwap: 9.5, volume: 200 })]);
    expect(bar?.quoteVolume).toBe(1_900);
  });

  it('缺 vwap 时不编成交额(给 0 会让「成交额」列说谎)', () => {
    const [bar] = parseEod([eodRow('2026-10-30', 10, { vwap: undefined })]);
    expect(bar?.quoteVolume).toBeUndefined();
  });

  it('空数组合法(窗口内没有交易日)', () => {
    expect(parseEod([])).toEqual([]);
  });

  it('一行坏掉整份作废(序列少一根会让指标偏掉)', () => {
    expect(() => parseEod([eodRow('2026-10-30', 10), { date: '2026-10-29' }])).toThrow(/不是数字/);
  });

  it('非数组响应抛错', () => {
    expect(() => parseEod({})).toThrow(/不是数组/);
  });

  it('同一时间戳重复时留最后一条', () => {
    const bars = parseEod([eodRow('2026-10-30', 10), eodRow('2026-10-30', 11)]);
    expect(bars).toHaveLength(1);
    expect(bars[0]?.close).toBe(11);
  });
});

describe('parseIntraday', () => {
  it('按字段名读 high/low(响应里 low 在 high 之前)', () => {
    const [bar] = parseIntraday([intradayRow('2026-10-30 09:30:00', 100)]);
    expect(bar).toMatchObject({ open: 99, high: 102, low: 98, close: 100, volume: 100 });
  });

  it('时间按美东解释(10-30 的 09:30 ET = 13:30 UTC)', () => {
    const [bar] = parseIntraday([intradayRow('2026-10-30 09:30:00', 100)]);
    expect(bar?.time).toBe(Date.parse('2026-10-30T13:30:00Z'));
  });

  it('倒序响应变成升序', () => {
    const bars = parseIntraday([
      intradayRow('2026-10-30 09:35:00', 101),
      intradayRow('2026-10-30 09:30:00', 100),
    ]);
    expect(bars[0]?.close).toBe(100);
    expect(bars[1]?.close).toBe(101);
  });
});

describe('normalizeBars', () => {
  it('排序、去重、不改原数组', () => {
    const input = [
      { time: 3, open: 1, high: 1, low: 1, close: 1 },
      { time: 1, open: 1, high: 1, low: 1, close: 1 },
      { time: 3, open: 2, high: 2, low: 2, close: 2 },
    ];
    const out = normalizeBars(input);
    expect(out.map((bar) => bar.time)).toEqual([1, 3]);
    expect(out[1]?.close).toBe(2);
    expect(input).toHaveLength(3);
  });
});
