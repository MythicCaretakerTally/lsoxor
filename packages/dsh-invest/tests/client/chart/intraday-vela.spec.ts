// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分时的 Vela 纯逻辑：barTransform 的昨收对称、百分比刻度。
 */
import { describe, expect, it } from 'vitest';
import type { OHLCV } from '@luxalgo/vela';
import {
  intradayBarTransform,
  intradayPriceAxisTicks,
} from '../../../src/client/chart/intraday-vela.ts';

type Bar = OHLCV & { prevClose?: number; quoteVolume?: number };

function bar(time: number, open: number, high: number, low: number, close: number, extra: Partial<Bar> = {}): Bar {
  return { time, open, high, low, close, volume: 1, ...extra };
}

describe('intradayBarTransform', () => {
  it('high/low 关于昨收对称，close/时间/额不变', () => {
    const raw = [
      bar(1, 100, 103, 98, 102, { prevClose: 100, quoteVolume: 1000 }),
      bar(2, 102, 110, 101, 108, { prevClose: 100, quoteVolume: 2000 }),
    ];
    const out = intradayBarTransform.full(raw) as Bar[];
    const half = 10 * 1.06;
    expect(out[0]).toMatchObject({ close: 102, time: 1, quoteVolume: 1000, prevClose: 100 });
    expect(out[0]?.high).toBeCloseTo(100 + half);
    expect(out[0]?.low).toBeCloseTo(100 - half);
    expect(out[1]?.high).toBeCloseTo(100 + half);
    expect(out[1]?.low).toBeCloseTo(100 - half);
  });

  it('没有昨收时原样返回', () => {
    const raw = [bar(1, 10, 12, 9, 11)];
    expect(intradayBarTransform.full(raw)).toEqual(raw);
  });
});

describe('intradayPriceAxisTicks', () => {
  const context = {
    mode: 'price',
    baseline: undefined,
    defaults: [{ price: 101, label: '101', major: true }, { price: 99, label: '99' }],
  } as const;

  it('按昨收算涨跌幅', () => {
    expect(intradayPriceAxisTicks(100)(context)).toEqual([
      { price: 101, label: '1.00%', major: true },
      { price: 99, label: '-1.00%' },
    ]);
  });

  it('没有昨收保留原生刻度', () => {
    expect(intradayPriceAxisTicks(undefined)(context)).toEqual(context.defaults);
  });

  it('percent 模式不抢原生刻度', () => {
    expect(intradayPriceAxisTicks(100)({ ...context, mode: 'percent' })).toBeNull();
  });
});
