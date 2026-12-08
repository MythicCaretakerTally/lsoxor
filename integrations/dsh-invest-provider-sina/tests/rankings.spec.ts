/**
 * 首页 A 股涨幅榜的载荷映射：新浪列表给 `code`/`amount`，首页要 `ticker`/`turnover`。
 *
 * @module tests/rankings
 */

import { describe, expect, it } from 'vitest';
import { aShareGainersOf, aShareMoversSceneOf } from '../src/host/rankings.ts';

describe('aShareGainersOf', () => {
  it('code → ticker、amount → turnover，其余字段原样', () => {
    const payload = { rows: [
      { code: '920505', name: '九菱科技', price: 28.28, change: 6.52, changePct: 29.963, amount: 111402715 },
    ] };
    expect(aShareGainersOf(payload)).toEqual({ rows: [
      {
        code: '920505', name: '九菱科技', price: 28.28, change: 6.52, changePct: 29.963,
        amount: 111402715, ticker: '920505', turnover: 111402715,
        target: { venue: 'sina.cn', ticker: 'bj920505' },
      },
    ] });
  });

  it('没有 code 的行丢掉；rows 不是数组时给空数组', () => {
    expect(aShareGainersOf({ rows: [{ name: '坏行' }] })).toEqual({ rows: [] });
    expect(aShareGainersOf({})).toEqual({ rows: [] });
  });
});


describe('aShareMoversSceneOf', () => {
  it('只把涨幅榜映射进场景，另外三榜标 unavailable', () => {
    expect(aShareMoversSceneOf({ rows: [
      { code: '920505', name: '九菱科技', price: 28.28, changePct: 29.963 },
    ] })).toEqual({
      gainers: [{ ticker: '920505', name: '九菱科技', price: 28.28, changePct: 29.963 }],
      losers: [],
      netInflow: [],
      netOutflow: [],
      unavailable: ['losers', 'netInflow', 'netOutflow'],
    });
  });

  it('坏行丢掉；rows 不是数组时给空涨幅榜', () => {
    expect(aShareMoversSceneOf({ rows: [{ name: '坏行' }] }).gainers).toEqual([]);
    expect(aShareMoversSceneOf({}).gainers).toEqual([]);
  });
});
