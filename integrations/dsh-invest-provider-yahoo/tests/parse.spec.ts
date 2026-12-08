// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { YahooError, barsOf } from '../src/host/parse.ts';

const readFixture = (name: string): any =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

describe('barsOf', () => {
  const body = readFixture('chart-aapl-1m.json');

  it('分钟：毫秒开盘时刻，OHLC 齐全', () => {
    const bars = barsOf(body, '1m');
    expect(bars.length).toBeGreaterThan(10);
    expect(bars[0]!.eventTime % 60_000).toBe(0);
    expect(bars.every((bar) => bar.high >= bar.low)).toBe(true);
    expect(bars[0]!.volume).toBeTypeOf('number');
  });

  it('日线折到 00:00 UTC', () => {
    const bars = barsOf(readFixture('chart-600519-1d.json'), '1d');
    expect(bars.length).toBeGreaterThan(10);
    expect(bars[0]!.eventTime % 86_400_000).toBe(0);
  });

  it('null 槽位丢整行，不补 0', () => {
    const before = barsOf(body, '1m');
    const withNulls = structuredClone(body);
    withNulls.chart.result[0].indicators.quote[0].open[0] = null;
    const after = barsOf(withNulls, '1m');
    expect(after.length).toBe(before.length - 1);
    expect(after.some((bar) => bar.eventTime === before[0]!.eventTime)).toBe(false);
  });

  it('上游 error 抛 not-covered / upstream-error', () => {
    expect(() => barsOf({ chart: { result: null, error: { code: 'Not Found', description: 'x' } } }, '1m'))
      .toThrow(YahooError);
    try {
      barsOf({ chart: { result: null, error: { code: 'Internal', description: 'x' } } }, '1m');
    } catch (error) {
      expect((error as YahooError).kind).toBe('upstream-error');
    }
  });

  it('空时间戳是合法空页', () => {
    expect(barsOf({ chart: { result: [{ timestamp: [], indicators: { quote: [{}] } }] } }, '1m')).toEqual([]);
  });
});
