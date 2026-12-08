// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `tushare:top-list` → 行情页龙虎榜场景的映射。
 */

import { describe, expect, it } from 'vitest';
import { toLhbScene } from '../src/host/lhb-scene.ts';

describe('toLhbScene', () => {
  it('ts_code → ticker，net_amount → netBuy，字符串数值也收', () => {
    const payload = toLhbScene({
      rows: [
        { ts_code: '600212.SH', name: '绿能慧充', net_amount: 86_340_000, pct_change: 10.02, reason: '涨幅偏离值达 7%' },
        { ts_code: '000001.SZ', name: '平安银行', net_amount: '-1200000', pct_change: '-1.5' },
        { ts_code: 'bad', name: '坏', net_amount: 1 },
        { ts_code: '600214.SH', name: '缺净额' },
      ],
    });
    expect(payload.rows).toEqual([
      { ticker: '600212', name: '绿能慧充', netBuy: 86_340_000, changePct: 10.02, reason: '涨幅偏离值达 7%' },
      { ticker: '000001', name: '平安银行', netBuy: -1_200_000, changePct: -1.5 },
    ]);
  });

  it('缺 rows 时给空表', () => {
    expect(toLhbScene(null)).toEqual({ rows: [] });
    expect(toLhbScene({ rows: 'x' })).toEqual({ rows: [] });
  });
});
