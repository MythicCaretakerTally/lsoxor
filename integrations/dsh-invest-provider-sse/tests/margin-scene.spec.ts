/**
 * `sse:margin-trading` → 行情页两融场景的映射。
 */

import { describe, expect, it } from 'vitest';
import { toMarginScene } from '../src/host/datasets.ts';

describe('toMarginScene', () => {
  it('code → ticker；融券余额 null 时省略该键（不写 0）', () => {
    const payload = toMarginScene({
      date: '2026-12-03',
      total: 2,
      rows: [
        { code: '600519', name: '贵州茅台', marginBalance: 1.2e10, marginBuy: 3e8, shortBalance: null },
        { code: '600000', name: '浦发银行', marginBalance: 5e9, shortBalance: 1.5e7 },
        { code: 'sh600001', name: '坏代码', marginBalance: 1 },
        { code: '600002', name: '缺余额' },
      ],
    });
    expect(payload.date).toBe('2026-12-03');
    expect(payload.rows).toEqual([
      { ticker: '600519', name: '贵州茅台', marginBalance: 12_000_000_000, marginBuy: 300_000_000 },
      { ticker: '600000', name: '浦发银行', marginBalance: 5_000_000_000, shortBalance: 15_000_000 },
    ]);
  });

  it('坏载荷不抛', () => {
    expect(toMarginScene(null)).toEqual({ rows: [] });
    expect(toMarginScene({ rows: 'x' })).toEqual({ rows: [] });
  });
});
