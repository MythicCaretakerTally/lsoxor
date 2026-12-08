// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页榜的载荷映射：TuShare 的列名与首页「龙虎榜」的字段不同。
 *
 * @module tests/rankings
 */

import { describe, expect, it } from 'vitest';
import { lhbRowsOf } from '../src/host/rankings.ts';

describe('lhbRowsOf', () => {
  it('ts_code 剥成 6 位，net_amount 变 netBuy', () => {
    const payload = { api: 'top_list', fields: [], rows: [
      { ts_code: '600519.SH', name: '贵州茅台', net_amount: 1.2e8, pct_change: 3.1, reason: '日涨幅偏离' },
    ] };
    expect(lhbRowsOf(payload).rows).toEqual([
      { ticker: '600519', name: '贵州茅台', netBuy: 120000000, changePct: 3.1, reason: '日涨幅偏离' },
    ]);
  });

  it('缺代码或净额的行丢掉', () => {
    expect(lhbRowsOf({ rows: [{ name: '无码', net_amount: 1 }, { ts_code: '600519.SH', name: '茅台' }] }).rows)
      .toEqual([]);
    expect(lhbRowsOf({ rows: null }).rows).toEqual([]);
  });
});
