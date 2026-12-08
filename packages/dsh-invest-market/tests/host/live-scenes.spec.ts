import { describe, expect, it } from 'vitest';
import {
  LIVE_SCENES,
  SCENE_MARKET_CAPITAL_FLOW,
  SCENE_MARKET_FLASH,
  SCENE_MARKET_HEADLINES,
  SCENE_MARKET_HOT_SECTORS,
  SCENE_MARKET_HOTSPOTS,
  SCENE_MARKET_TURNOVER,
  validateMarketCapitalFlow,
  validateMarketHotSectors,
  validateMarketHotspots,
  validateMarketNews,
  validateMarketTurnover,
} from '../../src/shared/live-scenes.ts';

describe('行情页直连卡片场景', () => {
  it('六个场景都有先验顺序', () => {
    const orders = new Map(LIVE_SCENES.map((scene) => [scene.id, scene.order]));
    expect([...orders.keys()]).toEqual([
      SCENE_MARKET_HEADLINES,
      SCENE_MARKET_FLASH,
      SCENE_MARKET_HOTSPOTS,
      SCENE_MARKET_HOT_SECTORS,
      SCENE_MARKET_TURNOVER,
      SCENE_MARKET_CAPITAL_FLOW,
    ]);
    expect(orders.get(SCENE_MARKET_HEADLINES)).toEqual(['eastmoney:headlines', 'sina:news-roll']);
    expect(orders.get(SCENE_MARKET_HOTSPOTS)).toEqual(['eastmoney:hotspots', 'sina:sector-boards', 'sina:concept-boards']);
    expect(orders.get(SCENE_MARKET_TURNOVER)).toEqual(['tencent:turnover', 'eastmoney:turnover']);
    expect(orders.get(SCENE_MARKET_CAPITAL_FLOW)).toEqual(['eastmoney:capital-flow', 'sina:a-share-inflow']);
  });

  it('快讯：items 每行必须有 id/title/time/summary', () => {
    expect(validateMarketNews({ items: [{ id: '1', title: '要闻', time: '2026-12-08 10:00:00', summary: '' }] })).toBe(true);
    expect(validateMarketNews({ items: [{ id: '1', title: '要闻', time: '2026-12-08 10:00:00' }] })).toContain('summary');
    expect(validateMarketNews({ items: 'bad' })).toContain('数组');
  });

  it('板块热点：行业/概念两组与 unavailable', () => {
    const value = {
      industry: [{ code: 'BK1', name: '银行', changePct: 1 }],
      concept: [],
      unavailable: ['concept'],
    };
    expect(validateMarketHotspots(value)).toBe(true);
    expect(validateMarketHotspots({ ...value, unavailable: ['other'] })).toContain('industry/concept');
    expect(validateMarketHotspots({ ...value, industry: [{ code: 'BK1', name: '银行' }] })).toContain('changePct');
  });

  it('热门板块与成交额', () => {
    expect(validateMarketHotSectors({ rows: [{ code: 'BK1', name: '银行', changePct: 1, inflow: 10 }] })).toBe(true);
    expect(validateMarketTurnover({ points: [{ date: '2026-12-08', amount: 1 }] })).toBe(true);
    expect(validateMarketTurnover({ points: [{ date: '12-08', amount: 1 }] })).toContain('YYYY-MM-DD');
    expect(validateMarketTurnover({ points: [{ date: '2026-12-08', amount: -1 }] })).toContain('非负');
  });

  it('资金流：两种净额口径都能过，缺净额不行', () => {
    const main = { rows: [{ ticker: '600519', name: '贵州茅台', price: 1500, changePct: 1, mainNet: 10, mainPct: 0.5 }] };
    const net = { basis: 'net', rows: [{ ticker: '600519', name: '贵州茅台', price: 1500, changePct: 1, netAmount: 10, netPct: 0.5 }] };
    expect(validateMarketCapitalFlow(main)).toBe(true);
    expect(validateMarketCapitalFlow(net)).toBe(true);
    expect(validateMarketCapitalFlow({ rows: [{ ticker: '600519', name: '贵州茅台', price: 1500, changePct: 1 }] })).toContain('净额');
  });
});
