// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  bar, barFromJson, columnsFor, dataFor, DEFAULT_LAKE_TIMEFRAMES, lakeTimeframeMs, validateBar,
} from '../../../src/host/lake/types.ts';
import type { Bar } from '../../../src/shared/market/series.ts';

describe('lake types', () => {
  it('lakeTimeframeMs 覆盖全部 11 个周期', () => {
    expect(DEFAULT_LAKE_TIMEFRAMES).toHaveLength(11);
    for (const tf of DEFAULT_LAKE_TIMEFRAMES) expect(lakeTimeframeMs(tf)).toBeGreaterThan(0);
    expect(lakeTimeframeMs('1h')).toBe(3_600_000);
    expect(lakeTimeframeMs('1d')).toBe(86_400_000);
  });

  it('dataFor 把 INT64 列写成 bigint', () => {
    const cols = dataFor('trade', [bar(1_729_900_800_000, 1, 2, 0, 1.5)]);
    const byName = new Map(cols.map((c) => [c.name, c]));
    expect(typeof byName.get('eventTime')?.data[0]).toBe('bigint');
    expect(byName.get('rev')?.data[0]).toBe(-1n);
    expect(byName.get('kt')?.data[0]).toBe(-1n);
  });

  it('barFromJson 丢弃缺字段的坏行', () => {
    expect(barFromJson('{"eventTime":1}')).toBeUndefined();
    expect(barFromJson(null)).toBeUndefined();
    expect(barFromJson({ eventTime: 1, open: 1, high: 2, low: 0, close: 1.5 })).toBeDefined();
  });

  it('validateBar 拒绝缺字段与多余字段', () => {
    expect(validateBar(bar(1, 1, 2, 0, 1.5))).toBeUndefined();
    expect(validateBar({ eventTime: 1, open: 1, high: 2, low: 0 } as Bar)).toMatch(/close/);
    expect(validateBar({ ...bar(1, 1, 2, 0, 1), extra: 1 } as Bar)).toMatch(/extra/);
  });

  it('columnsFor 给出 8 个 OHLCV 列', () => {
    expect(columnsFor('trade').map((c) => c.name)).toEqual([
      'eventTime', 'open', 'high', 'low', 'close', 'volume', 'amount', 'openInterest',
    ]);
  });
});
