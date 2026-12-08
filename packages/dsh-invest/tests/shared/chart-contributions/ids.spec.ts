// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  domIdOf,
  iconIdOf,
  normalizeContributionId,
} from '../../../src/shared/chart-contributions/ids.ts';

describe('贡献 id', () => {
  it('拆开合法的 <plugin>:<local>', () => {
    expect(normalizeContributionId('ccxt:venue')).toEqual({ namespace: 'ccxt', local: 'venue' });
    expect(normalizeContributionId('dsh-invest:watchlist')).toEqual({
      namespace: 'dsh-invest',
      local: 'watchlist',
    });
  });

  it('拒绝没有命名空间或形状不对的 id', () => {
    for (const bad of ['CCXT:venue', 'venue', 'a:b:c', 'a:', ':b', '1a:b', 'a:1b', '', 42, null]) {
      expect(normalizeContributionId(bad)).toBeUndefined();
    }
  });

  it('派生 DOM id 时只换冒号', () => {
    expect(domIdOf('ccxt:venue')).toBe('ccxt--venue');
    expect(domIdOf('dsh-invest-watchlist')).toBe('dsh-invest-watchlist');
  });

  it('图标 id 统一加 dsh-invest- 前缀', () => {
    expect(iconIdOf('ccxt:venue')).toBe('dsh-invest-ccxt--venue');
    expect(iconIdOf('dsh-invest-watchlist')).toBe('dsh-invest-dsh-invest-watchlist');
  });
});
