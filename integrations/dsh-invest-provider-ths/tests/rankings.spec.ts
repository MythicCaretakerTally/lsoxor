/**
 * 首页榜的载荷映射：同花顺的涨停载荷与首页「涨停」榜的形状不同。
 *
 * @module tests/rankings
 */

import { describe, expect, it } from 'vitest';
import { limitUpCardOf, limitUpRowsOf } from '../src/host/rankings.ts';

describe('limitUpRowsOf', () => {
  it('items 映射成 rows，并解析连板数', () => {
    const payload = { items: [
      { ticker: '002242', name: '九阳股份', changePct: 10.01, streak: '3天2板', firstSealAt: '09:31:00', reason: '小家电' },
      { ticker: '600519', name: '贵州茅台', changePct: 9.99, streak: '首板', firstSealAt: '10:02:03' },
    ] };
    expect(limitUpRowsOf(payload).rows).toEqual([
      { ticker: '002242', name: '九阳股份', changePct: 10.01, streak: 2, time: '09:31:00', reason: '小家电' },
      { ticker: '600519', name: '贵州茅台', changePct: 9.99, streak: 1, time: '10:02:03' },
    ]);
  });

  it('缺 ticker / name 的行丢掉，items 不是数组时给空 rows', () => {
    expect(limitUpRowsOf({ items: [{ ticker: '600519' }, { name: '无码' }] }).rows).toEqual([]);
    expect(limitUpRowsOf({ items: null }).rows).toEqual([]);
    expect(limitUpRowsOf(undefined).rows).toEqual([]);
  });

  it('连板数解析不出时不留 streak', () => {
    expect(limitUpRowsOf({ items: [{ ticker: '600519', name: '贵州茅台', streak: '持续上榜' }] }).rows)
      .toEqual([{ ticker: '600519', name: '贵州茅台' }]);
  });
});


describe('limitUpCardOf', () => {
  it('卡片要总数、价格与封板时间', () => {
    const payload = {
      stats: { limitUp: { today: { count: 42 } } },
      items: [
        { ticker: '002242', name: '九阳股份', price: 12.3, changePct: 10.01, streak: '3天2板', firstSealAt: '09:31:00', reason: '小家电' },
        { ticker: '600519', name: '贵州茅台', price: 1500, changePct: 9.99, streak: '首板', firstSealAt: '10:02:03' },
      ],
    };
    expect(limitUpCardOf(payload)).toEqual({
      count: 42,
      rows: [
        { ticker: '002242', name: '九阳股份', price: 12.3, changePct: 10.01, streak: 2, time: '09:31:00', reason: '小家电' },
        { ticker: '600519', name: '贵州茅台', price: 1500, changePct: 9.99, streak: 1, time: '10:02:03' },
      ],
    });
  });

  it('缺统计时总数退回本次行数；缺价的行走掉', () => {
    const payload = { items: [
      { ticker: '002242', name: '九阳股份', price: 12.3, changePct: 10.01 },
      { ticker: '600519', name: '贵州茅台', changePct: 9.99 },
    ] };
    expect(limitUpCardOf(payload)).toEqual({
      count: 1,
      rows: [{ ticker: '002242', name: '九阳股份', price: 12.3, changePct: 10.01 }],
    });
  });
});
