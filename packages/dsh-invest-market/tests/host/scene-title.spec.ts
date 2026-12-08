// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景展示名：一律写成「行情 > 类目 > 槽位名」的界面路径。
 *
 * @module dsh-invest-market/tests/host/scene-title
 */

import { describe, expect, it } from 'vitest';
import { DICT_EN } from '../../src/client/i18nEn.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import { SCENE_CATEGORY_LABELS } from '../../src/shared/scene-title.ts';
import { MARKET_SCENES } from '../../src/shared/scenes.ts';

describe('场景展示名', () => {
  it('每个场景都写成路径，最后一段不是空的', () => {
    for (const scene of MARKET_SCENES) {
      expect(scene.title.zh.startsWith('行情 > ')).toBe(true);
      expect(scene.title.en.startsWith('Market > ')).toBe(true);
      expect(scene.title.zh.split(' > ')).toHaveLength(3);
      expect(scene.title.en.split(' > ')).toHaveLength(3);
    }
  });

  it('路径里的类目就是它出现在行情页的那一类', () => {
    const titles = new Map(MARKET_SCENES.map((scene) => [scene.id, scene.title.zh]));
    expect(titles.get('market:world-indices')).toBe('行情 > 全球 > 全球指数九格');
    expect(titles.get('market:a-share-indices')).toBe('行情 > A 股 > A 股指数快照');
    expect(titles.get('market:breadth')).toBe('行情 > A 股 > 涨跌家数');
    expect(titles.get('market:index-valuation')).toBe('行情 > 指数 > 指数估值');
    expect(titles.get('market:crypto-top')).toBe('行情 > 加密货币 > 加密市值榜');
    expect(titles.get('market:hk-quotes')).toBe('行情 > 港股 > 港股快照');
    expect(titles.get('market:us-quotes')).toBe('行情 > 美股 > 美股快照');
    expect(titles.get('market:etf-ranking')).toBe('行情 > ETF > ETF 榜单');
    expect(titles.get('market:convertible-ranking')).toBe('行情 > 可转债 > 可转债榜单');
  });

  it('类目文案与客户端字典同源，页面上看到的是同一个词', () => {
    const zh = DICT_ZH as Record<string, string>;
    const en = DICT_EN as Record<string, string>;
    for (const [id, label] of Object.entries(SCENE_CATEGORY_LABELS)) {
      // 指数是跨市场的类目，行情页没有对应的 tab。
      if (id === 'index') continue;
      expect(label.zh).toBe(zh[`category.${id}`]);
      expect(label.en).toBe(en[`category.${id}`]);
    }
  });
});
