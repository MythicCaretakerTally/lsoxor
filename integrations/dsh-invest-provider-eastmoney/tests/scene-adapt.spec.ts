/**
 * `eastmoney:stock-ownership` → `instrument:shareholder-count` 的映射。
 *
 * @module tests/scene-adapt
 */

import { describe, expect, it } from 'vitest';
import { toHolderCountScene, toLimitUpReviewScene } from '../src/host/scene-adapt.ts';

describe('toHolderCountScene', () => {
  it('从五段 bundle 里挑出 holders，并保留环比', () => {
    expect(toHolderCountScene({
      ticker: '600519',
      sections: {
        holders: {
          status: 'ready',
          rows: [
            { date: '2026-09-30', holderNum: 120000, changeRatio: -3.2 },
            { date: '2026-06-30', holderNum: 124000 },
          ],
        },
        margin: { status: 'ready', rows: [] },
      },
    })).toEqual({
      ticker: '600519',
      rows: [
        { date: '2026-09-30', holderNum: 120000, changeRatio: -3.2 },
        { date: '2026-06-30', holderNum: 124000 },
      ],
    });
  });

  it('坏行丢掉；没有 holders 段给空表', () => {
    expect(toHolderCountScene({
      ticker: '600519',
      sections: { holders: { status: 'ready', rows: [{ date: '', holderNum: 1 }, { date: 'x', holderNum: Number.NaN }] } },
    })).toEqual({ ticker: '600519', rows: [] });
    expect(toHolderCountScene({ ticker: '600519', sections: {} })).toEqual({ ticker: '600519', rows: [] });
  });
});

describe('toLimitUpReviewScene', () => {
  it('搬运昨日段的完整均值与晋级率', () => {
    expect(toLimitUpReviewScene({
      date: '2026-12-09',
      yesterday: { count: 4, promoted: 1, avgChangePct: 5.14, medianChangePct: 7.5, up: 3, down: 1, flat: 0 },
      sentiment: { promotionPct: 25 },
    })).toEqual({
      date: '2026-12-09',
      count: 4,
      promoted: 1,
      promotionPct: 25,
      avgChangePct: 5.14,
      medianChangePct: 7.5,
      up: 3,
      down: 1,
      flat: 0,
    });
  });

  it('缺昨日段时抛错，不用 0 冒充', () => {
    expect(() => toLimitUpReviewScene({ date: '2026-12-09' })).toThrow(/昨日涨停段/u);
    expect(() => toLimitUpReviewScene(null)).toThrow(/昨日涨停段/u);
  });
});
