/**
 * 发现页卡片的场景声明：id 与 seed 对齐、候选顺序、载荷校验。
 *
 * @module tests/host/card-scenes
 */

import { describe, expect, it } from 'vitest';
import {
  HOME_CARD_SCENES,
  HOME_CARD_SCENE_VERSION,
  validateCalendar,
  validateCapitalFlow,
  validateHotSectors,
  validateHotStocks,
  validateLimitUp,
  validateToday,
  validateTurnover,
} from '../../src/shared/card-scenes.ts';
import { HOME_CARD_SEED } from '../../src/shared/catalog.ts';

describe('卡片场景声明', () => {
  it('七个场景、版本一致、id 不重复', () => {
    expect(HOME_CARD_SCENES.map((one) => one.id)).toEqual([
      'home:today',
      'home:hot-stocks',
      'home:hot-sectors',
      'home:limit-up',
      'home:turnover',
      'home:capital-flow',
      'home:calendar',
    ]);
    expect(new Set(HOME_CARD_SCENES.map((one) => one.id)).size).toBe(HOME_CARD_SCENES.length);
    expect(HOME_CARD_SCENES.every((one) => one.version === HOME_CARD_SCENE_VERSION)).toBe(true);
  });

  it('主源在候选顺序的第一位', () => {
    const byId = new Map(HOME_CARD_SCENES.map((one) => [one.id, one]));
    expect(byId.get('home:today')?.order?.[0]).toBe('eastmoney:headlines');
    expect(byId.get('home:hot-stocks')?.order?.[0]).toBe('eastmoney:hot-stocks');
    expect(byId.get('home:limit-up')?.order?.[0]).toBe('eastmoney:limit-up');
    expect(byId.get('home:turnover')?.order?.[0]).toBe('tencent:turnover');
    expect(byId.get('home:calendar')?.order?.[0]).toBe('eastmoney:calendar');
  });

  it('seed 声明的 scene 都有对应声明', () => {
    const declared = new Set(HOME_CARD_SCENES.map((one) => one.id));
    for (const seed of HOME_CARD_SEED) {
      const scene = seed.dataset?.scene;
      if (scene === undefined || !scene.startsWith('home:')) continue;
      expect(declared.has(scene)).toBe(true);
    }
  });

  it('每个校验器接住最小载荷，坏形状给出原因', () => {
    expect(validateToday({ items: [{ id: '1', title: '标题', time: '2026-12-08 10:00:00' }] })).toBe(true);
    expect(validateToday({ items: [{ id: '1' }] })).toMatch(/title/);
    expect(validateHotStocks({ rows: [{ ticker: '600519', name: '贵州茅台', price: 1500, changePct: 1.2 }] })).toBe(true);
    expect(validateHotStocks({ rows: [{ ticker: '600519', name: '贵州茅台', price: 1500 }] })).toMatch(/changePct/);
    expect(validateHotSectors({ rows: [{ code: 'BK0475', name: '银行', changePct: 2.4 }] })).toBe(true);
    expect(validateLimitUp({ count: 1, rows: [{ ticker: '600519', name: '贵州茅台', price: 1500, changePct: 10 }] })).toBe(true);
    expect(validateLimitUp({ rows: [] })).toMatch(/count/);
    expect(validateTurnover({ points: [{ date: '2026-12-08', amount: 1 }] })).toBe(true);
    expect(validateTurnover({ points: [{ date: '12-08', amount: 1 }] })).toMatch(/date/);
    expect(validateCapitalFlow({ rows: [{ ticker: '600519', name: '贵州茅台', netAmount: 1, netPct: 2 }] })).toBe(true);
    expect(validateCapitalFlow({ rows: [{ ticker: '600519' }] })).toMatch(/name/);
    expect(validateCalendar({ rows: [{ date: '2026-12-08', event: 'CPI' }] })).toBe(true);
    expect(validateCalendar({ rows: [{ date: '2026-12-08', event: 'CPI', importance: 9 }] })).toMatch(/importance/);
  });
});
