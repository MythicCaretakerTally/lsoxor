// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 湖命中率:把「有没有用上湖」变成数字。
 *
 * @module tests/host/feed/lake-stats
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { lakeStats } from '../../../src/host/feed/lake-stats.ts';

beforeEach(() => { lakeStats().reset(); });

describe('lake stats', () => {
  it('按来源计数,并算出湖的命中占比', () => {
    lakeStats().record('lake');
    lakeStats().record('lake');
    lakeStats().record('upstream');
    lakeStats().record('memory');
    lakeStats().record('live');
    lakeStats().recordGap(3);
    const snapshot = lakeStats().snapshot();
    expect(snapshot.hits).toEqual({ memory: 1, live: 1, lake: 2, upstream: 1 });
    expect(snapshot.gapFetches).toBe(1);
    expect(snapshot.gapBars).toBe(3);
    expect(snapshot.hitRate).toBeCloseTo(2 / 5);
  });

  it('还没读过时命中占比是 0(不是 NaN)', () => {
    expect(lakeStats().snapshot().hitRate).toBe(0);
  });

  it('snapshot 是副本:改它不影响下一次读', () => {
    lakeStats().record('lake');
    const first = lakeStats().snapshot();
    first.hits.lake = 99;
    expect(lakeStats().snapshot().hits.lake).toBe(1);
  });
});
