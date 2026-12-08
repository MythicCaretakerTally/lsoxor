// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页榜的载荷映射：把东财的 dataset 载荷折成首页场景声明的形状。
 *
 * @module tests/rankings
 */

import { describe, expect, it } from 'vitest';
import { popularityItemsOf } from '../src/host/rankings.ts';

describe('popularityItemsOf', () => {
  it('rows 映射成首页人气榜的 items，字段原样保留', () => {
    const payload = { count: 1, enriched: true, rows: [
      { ticker: '600519', name: '贵州茅台', price: 1500, changePct: 1.2, rank: 1, rankChange: 3 },
    ] };
    expect(popularityItemsOf(payload)).toEqual({ items: [payload.rows[0]] });
  });

  it('没有 ticker 的行丢掉；rows 不是数组时给空 items', () => {
    expect(popularityItemsOf({ rows: [{ name: '坏行' }, { ticker: '600519', rank: 1 }] }))
      .toEqual({ items: [{ ticker: '600519', rank: 1 }] });
    expect(popularityItemsOf({ rows: 'nope' })).toEqual({ items: [] });
    expect(popularityItemsOf(null)).toEqual({ items: [] });
  });
});
