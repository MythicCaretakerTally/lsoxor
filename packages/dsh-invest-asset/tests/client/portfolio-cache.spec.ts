/**
 * 组合视图缓存:只做展示加速,坏值不许冒到画面上。
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { readPortfolioCache, writePortfolioCache } from '../../src/client/portfolio-cache.ts';
import { ACCOUNT_WIRE, BODY, STRATEGY_WIRE } from './helpers/fixtures.ts';

const WORKSPACE = '/work/demo';

beforeEach(() => {
  window.localStorage.clear();
});

describe('组合缓存', () => {
  it('写进去的帧能原样读回来', () => {
    writePortfolioCache(WORKSPACE, {
      portfolios: BODY.portfolios,
      failures: BODY.failures,
      updatedAt: 1_760_000_000_000,
    });
    const cached = readPortfolioCache(WORKSPACE);
    expect(cached?.updatedAt).toBe(1_760_000_000_000);
    expect(cached?.portfolios.map((view) => view.id)).toEqual([ACCOUNT_WIRE.id, STRATEGY_WIRE.id]);
    expect(cached?.failures).toEqual(BODY.failures);
  });

  it('按工作区分开:另一个工作区读不到这一份', () => {
    writePortfolioCache(WORKSPACE, { portfolios: BODY.portfolios, failures: [], updatedAt: 1 });
    expect(readPortfolioCache('/work/other')).toBeUndefined();
  });

  it('坏 JSON / 形状不认 / 版本前缀不同 → 当作没有缓存', () => {
    window.localStorage.setItem('dsh-invest-asset:portfolios:v1:/work/demo', '{oops');
    expect(readPortfolioCache(WORKSPACE)).toBeUndefined();

    window.localStorage.setItem('dsh-invest-asset:portfolios:v1:/work/demo', JSON.stringify({
      portfolios: [{ id: 'acct:x' }],
      failures: [],
      updatedAt: 1,
    }));
    expect(readPortfolioCache(WORKSPACE)).toBeUndefined();

    window.localStorage.setItem('dsh-invest-asset:portfolios:v0:/work/demo', JSON.stringify({
      portfolios: BODY.portfolios,
      failures: [],
      updatedAt: 1,
    }));
    expect(readPortfolioCache(WORKSPACE)).toBeUndefined();
  });

  it('持仓里坏一行 → 整份当作没有缓存,不画半份组合', () => {
    const key = 'dsh-invest-asset:portfolios:v2:/work/demo';
    const frame = (positions: unknown) => JSON.stringify({
      portfolios: [{ ...ACCOUNT_WIRE, positions }],
      failures: [],
      updatedAt: 1,
    });

    window.localStorage.setItem(key, frame([null]));
    expect(readPortfolioCache(WORKSPACE)).toBeUndefined();

    // 缺一个数值字段:画出来就是 NaN 或失去稳定排序。
    window.localStorage.setItem(key, frame([{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1 }]));
    expect(readPortfolioCache(WORKSPACE)).toBeUndefined();

    // 数量不是有限数。
    window.localStorage.setItem(key, frame([{
      instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      qty: '1',
      avgPrice: 1,
      markPrice: 1,
      notional: 1,
      unrealizedPnl: 0,
      weight: 0,
    }]));
    expect(readPortfolioCache(WORKSPACE)).toBeUndefined();

    // 执行器身份坏掉:provider 持仓卡会按它选型,不能留给界面。
    window.localStorage.setItem(key, JSON.stringify({
      portfolios: [{ ...ACCOUNT_WIRE, executor: { pluginId: 'binance' } }],
      failures: [],
      updatedAt: 1,
    }));
    expect(readPortfolioCache(WORKSPACE)).toBeUndefined();

    // 好的一条仍然读得回来。
    window.localStorage.setItem(key, frame(ACCOUNT_WIRE.positions));
    expect(readPortfolioCache(WORKSPACE)?.portfolios).toHaveLength(1);
  });
});
