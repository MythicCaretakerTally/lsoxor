// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { RANKING_CATEGORIES } from '../../../src/shared/rankings.ts';
import { HOME_RANKINGS_SLOT } from '../../../src/client/constants.ts';

describe('榜单契约', () => {
  it('类目种子有稳定的 id 与顺序', () => {
    expect(RANKING_CATEGORIES.map((one) => one.id)).toEqual([
      'a-share',
      'sector',
      'etf',
      'convertible',
      'futures',
      'hk',
      'us',
      'index',
      'crypto',
      'commodity',
      'global',
    ]);
  });

  it('席位名是公开字面量', () => {
    expect(HOME_RANKINGS_SLOT).toBe('dsh-invest-home.rankings');
  });
});
