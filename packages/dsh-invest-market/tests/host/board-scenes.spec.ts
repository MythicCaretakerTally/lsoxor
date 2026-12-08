// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 五张单源板的场景声明与载荷校验。
 *
 * @module dsh-invest-market/tests/host/board-scenes
 */

import { describe, expect, it } from 'vitest';
import {
  BOARD_SCENES,
  SCENE_CONVERTIBLE_RANKING,
  SCENE_ETF_RANKING,
  SCENE_HK_QUOTES,
  SCENE_US_QUOTES,
  SCENE_WORLD_INDICES,
  validateOverseasPayload,
  validateRankingPayload,
} from '../../src/shared/board-scenes.ts';
import { MARKET_SCENES } from '../../src/shared/scenes.ts';

describe('单源板场景', () => {
  it('五个场景都进了 MARKET_SCENES，版本 1', () => {
    expect(BOARD_SCENES.map((scene) => scene.id)).toEqual([
      SCENE_WORLD_INDICES, SCENE_HK_QUOTES, SCENE_US_QUOTES,
      SCENE_ETF_RANKING, SCENE_CONVERTIBLE_RANKING,
    ]);
    for (const id of BOARD_SCENES.map((scene) => scene.id)) {
      const scene = MARKET_SCENES.find((one) => one.id === id);
      expect(scene?.version).toBe(1);
    }
    expect(new Set(MARKET_SCENES.map((scene) => scene.id)).size).toBe(MARKET_SCENES.length);
  });

  it('先验顺序里原主源在前、第二家在后', () => {
    const orders = new Map(BOARD_SCENES.map((scene) => [scene.id, scene.order]));
    expect(orders.get(SCENE_WORLD_INDICES)).toEqual(['sina:world-indices', 'eastmoney:world-indices']);
    expect(orders.get(SCENE_HK_QUOTES)).toEqual(['sina:hk', 'tencent:hk-snapshot']);
    expect(orders.get(SCENE_US_QUOTES)).toEqual(['sina:us', 'tencent:us-snapshot']);
    expect(orders.get(SCENE_ETF_RANKING)).toEqual(['eastmoney:etf-quotes', 'sina:etf-quotes']);
    expect(orders.get(SCENE_CONVERTIBLE_RANKING)).toEqual(['sina:convertibles', 'eastmoney:convertible-quotes']);
  });
});

describe('海外快照校验', () => {
  const quote = {
    id: 'hsi', price: 22694.77, previousClose: 22226.88, open: 22263.7,
    high: 22781.03, low: 22263.7, change: 467.89, changePct: 2.11,
  };

  it('新浪/腾讯的完整行与东财的可选 null 都过', () => {
    expect(validateOverseasPayload({ quotes: [quote], unavailable: [] })).toBe(true);
    expect(validateOverseasPayload({
      quotes: [{ ...quote, previousClose: null, open: null, high: null, low: null }],
      unavailable: ['nasdaq'],
    })).toBe(true);
    // 腾讯快照可能不带 unavailable（只有部分行）。
    expect(validateOverseasPayload({ quotes: [quote] })).toBe(true);
  });

  it('缺 id/price/change/changePct、非法可选格 → 字符串原因', () => {
    expect(validateOverseasPayload({ quotes: [{ ...quote, id: '' }] })).toMatch(/id/u);
    expect(validateOverseasPayload({ quotes: [{ ...quote, price: '1' }] })).toMatch(/price/u);
    expect(validateOverseasPayload({ quotes: [{ ...quote, changePct: null }] })).toMatch(/changePct/u);
    expect(validateOverseasPayload({ quotes: [{ ...quote, open: '1' }] })).toMatch(/open/u);
    expect(validateOverseasPayload({ quotes: [quote], unavailable: [1] })).toMatch(/unavailable/u);
  });
});

describe('榜单校验', () => {
  it('东财的带 market/开高低与新浪的只有基础格都过', () => {
    expect(validateRankingPayload({
      rows: [{
        code: '510300', name: '沪深300ETF', price: 4.123, change: 0.129, changePct: 3.23,
        amount: 5.6e8, volume: 123456, market: 1, open: 4.0, high: 4.15, low: 3.98,
      }],
    })).toBe(true);
    // 新浪的 ETF/可转债行：change 必有，其余可选格可以没有。
    expect(validateRankingPayload({
      rows: [{ code: '511360', name: '短融ETF海富通', price: 114.184, change: -0.022, changePct: -0.019, amount: 67043964360 }],
    })).toBe(true);
  });

  it('缺 code/name/price/changePct 或可选格不是数 → 字符串原因', () => {
    const row = { code: '510300', name: '沪深300ETF', price: 4.123, changePct: 3.23 };
    expect(validateRankingPayload({ rows: [{ ...row, code: '' }] })).toMatch(/code/u);
    expect(validateRankingPayload({ rows: [{ ...row, name: ' ' }] })).toMatch(/name/u);
    expect(validateRankingPayload({ rows: [{ ...row, price: null }] })).toMatch(/price/u);
    expect(validateRankingPayload({ rows: [{ ...row, change: '1' }] })).toMatch(/change/u);
    expect(validateRankingPayload({ rows: {} })).toMatch(/rows/u);
  });
});
