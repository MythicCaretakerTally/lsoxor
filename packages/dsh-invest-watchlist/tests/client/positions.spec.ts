/**
 * 「持仓」页签的数据层:跨组合保留重复、组合内顺序、搜索与结构化身份。
 */

import { describe, expect, it, vi } from 'vitest';
import {
  applyPortfolioDelta,
  filterPositionItems,
  groupPositionItems,
  positionItemsOf,
  positionsSourceOf,
} from '../../src/client/positions.ts';

/** 两个组合:同一只票在两本账里各有一份,组合内还有各自的头寸。 */
const PORTFOLIOS = [
  {
    id: 'acct:paper-main',
    label: 'Paper · Main',
    scope: { kind: 'account', accountId: 'paper-main' } as const,
    asOf: 1,
    positions: [
      { venue: 'binance', ticker: 'BTC/USDT', market: 'spot', qty: 0.1, avgPrice: 60_000, markPrice: 65_000, notional: 6_500, unrealizedPnl: 500, weight: 0.6 },
      { venue: 'binance', ticker: 'ETH/USDT', market: 'spot', qty: -1, avgPrice: 3_000, markPrice: 2_800, notional: -2_800, unrealizedPnl: 200, weight: -0.3 },
    ],
  },
  {
    id: 'strat:btc-momentum',
    label: 'BTC 动量',
    scope: { kind: 'strategy', strategyId: 'btc-momentum' } as const,
    asOf: 1,
    positions: [
      { venue: 'binance', ticker: 'BTCUSDT', market: 'spot', qty: 1, avgPrice: 60_000, markPrice: 65_000, notional: 65_000, unrealizedPnl: 5_000, weight: 1 },
    ],
  },
] as const;

describe('positionItemsOf', () => {
  it('同一标的跨组合各占一行,id 不撞', () => {
    const items = positionItemsOf(PORTFOLIOS);
    expect(items).toHaveLength(3);
    expect(items.filter((item) => item.ticker === 'BTC/USDT')).toHaveLength(1);
    expect(items.filter((item) => item.ticker === 'BTCUSDT')).toHaveLength(1);
    expect(new Set(items.map((item) => item.id)).size).toBe(3);
    expect(items.map((item) => item.groupId)).toEqual(['acct:paper-main', 'acct:paper-main', 'strat:btc-momentum']);
    expect(items.map((item) => item.order)).toEqual([0, 1, 0]);
  });

  it('直接用核心投影的 venue/ticker/market，不再从 id 反解', () => {
    const items = positionItemsOf(PORTFOLIOS);
    expect(items[2]).toMatchObject({
      venue: 'binance',
      market: 'spot',
      ticker: 'BTCUSDT',
    });
  });

  it('持仓没带 market 时用组合的 marketType', () => {
    const items = positionItemsOf([{
      id: 'acct:live',
      label: 'Live · Futures',
      scope: { kind: 'account', accountId: 'live' },
      asOf: 1,
      marketType: 'linear-usdt',
      positions: [{
        venue: 'binance',
        ticker: 'ANT/USDT:USDT',
        qty: 0.45,
        avgPrice: 89.96,
        markPrice: 108.5,
        notional: 48.8,
        unrealizedPnl: 8.3,
        weight: 1,
      }],
    }]);
    expect(items[0]).toMatchObject({
      venue: 'binance',
      market: 'linear-usdt',
      ticker: 'ANT/USDT:USDT',
    });
  });

  it('持仓自带 market 时优先于组合的 marketType', () => {
    const items = positionItemsOf([{
      ...PORTFOLIOS[0],
      marketType: 'linear-usdt',
    }]);
    expect(items[0]?.market).toBe('spot');
  });

  it('不丢份额为零的持仓:组合里有没有它是账本的事,不是视图的事', () => {
    const items = positionItemsOf([{
      ...PORTFOLIOS[0],
      positions: [{ ...PORTFOLIOS[0].positions[0], qty: 0 }],
    }]);
    expect(items).toHaveLength(1);
  });
});

describe('groupPositionItems', () => {
  it('按组合分段,组合内保持传入顺序,同一标的允许出现在不同段', () => {
    const items = positionItemsOf(PORTFOLIOS);
    const sections = groupPositionItems(items, PORTFOLIOS);
    expect(sections.map((section) => section.label)).toEqual(['Paper · Main', 'BTC 动量']);
    expect(sections[0]?.rows.map((row) => row.item.ticker)).toEqual(['BTC/USDT', 'ETH/USDT']);
    expect(sections[1]?.rows.map((row) => row.item.ticker)).toEqual(['BTCUSDT']);
  });

  it('没有持仓的组合不画标题行', () => {
    const sections = groupPositionItems(positionItemsOf([{
      ...PORTFOLIOS[0],
      positions: [],
    }]), [{
      ...PORTFOLIOS[0],
      positions: [],
    }]);
    expect(sections).toEqual([]);
  });

  it('组合列表还没跟上持仓时仍把行画出来,不用空段吞掉它', () => {
    const items = positionItemsOf(PORTFOLIOS);
    const sections = groupPositionItems(items, [PORTFOLIOS[0]]);
    expect(sections.map((section) => section.label)).toEqual(['Paper · Main', 'strat:btc-momentum']);
  });
});

describe('filterPositionItems', () => {
  const items = positionItemsOf(PORTFOLIOS);

  it('命中 ticker 与 venue', () => {
    expect(filterPositionItems(items, 'eth', new Map()).map((item) => item.ticker))
      .toEqual(['ETH/USDT']);
    expect(filterPositionItems(items, 'btcusdt', new Map()).map((item) => item.ticker))
      .toEqual(['BTCUSDT']);
    expect(filterPositionItems(items, 'BINANCE', new Map())).toHaveLength(3);
  });

  it('空搜索词原样返回', () => {
    expect(filterPositionItems(items, '  ', new Map())).toBe(items);
  });
});

describe('applyPortfolioDelta', () => {
  it('按 portfolio id 原位替换、追加新切片、删除消失的切片', () => {
    const changed = { ...PORTFOLIOS[0], label: 'Paper · Renamed' };
    const added = {
      ...PORTFOLIOS[1],
      id: 'strat:new',
      label: 'New',
      positions: [],
    };
    const next = applyPortfolioDelta(PORTFOLIOS, {
      upsert: [changed, added],
      remove: ['strat:btc-momentum'],
      failures: [],
      base: 0,
      seq: 1,
    });
    expect(next.map((one) => one.id)).toEqual(['acct:paper-main', 'strat:new']);
    expect(next[0]?.label).toBe('Paper · Renamed');
  });
});

describe('positionsSourceOf', () => {
  it('只认 subscribe 函数', () => {
    expect(positionsSourceOf({ subscribe: vi.fn() })).toBeDefined();
    expect(positionsSourceOf({ subscribe: 'x' })).toBeUndefined();
    expect(positionsSourceOf(null)).toBeUndefined();
    expect(positionsSourceOf({})).toBeUndefined();
  });
});
