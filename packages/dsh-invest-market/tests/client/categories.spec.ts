// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 分类注册表的纯数据：十项、顺序、文案 key 与覆盖度。
 *
 * @module dsh-invest-market/tests/client/categories
 */

import { describe, expect, it } from 'vitest';
import {
  CATEGORY_META,
  DEFAULT_CATEGORY_ID,
  MARKET_CATEGORY_IDS,
} from '../../src/client/category-meta.ts';
import { DICT_EN } from '../../src/client/i18nEn.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';

/** 两份字典按普通表读（key 的完整性由类型保证，这里查值存在）。 */
const DICTS: ReadonlyArray<readonly [string, Record<string, string>]> = [
  ['zh', DICT_ZH as unknown as Record<string, string>],
  ['en', DICT_EN as unknown as Record<string, string>],
];

describe('分类注册表', () => {
  it('十项、顺序固定：全球/A 股/港股/美股/加密货币/ETF/期货/黄金/可转债/全部分类', () => {
    const expected = [
      'global', 'a-share', 'hk', 'us', 'crypto',
      'etf', 'futures', 'gold', 'convertible', 'all',
    ];
    expect(CATEGORY_META.map((one) => one.id)).toEqual(expected);
    expect(MARKET_CATEGORY_IDS).toEqual(expected);
    expect(DEFAULT_CATEGORY_ID).toBe('global');
  });

  it('每一类的文案 key 在中文与英文字典里都有值', () => {
    for (const meta of CATEGORY_META) {
      const keys = [meta.titleKey, meta.summaryKey];
      for (const key of keys) {
        for (const [name, dict] of DICTS) {
          expect(dict[key], `${name} 缺少 ${key}`).toBeTypeOf('string');
        }
      }
    }
  });

  it('覆盖度与数据源自洽：每个分类都订阅数据，没有覆盖的分类不声明', () => {
    for (const meta of CATEGORY_META) {
      if (meta.id === 'all') continue; // 索引页不订阅数据
      if (meta.coverage === 'none') {
        expect(meta.datasets, `${meta.id} 没有数据源却声明了 id`).toEqual([]);
      } else {
        expect(meta.datasets.length, `${meta.id} 没有订阅任何数据`).toBeGreaterThan(0);
      }
      // 声明了订阅的分类，id 必须是 `<scope>:<local>[:<plane>]`（dataset 或场景）。
      for (const id of meta.datasets) expect(id).toMatch(/^[a-z][a-z0-9-]*(:[a-z0-9-]+)+$/);
    }
  });

  it('覆盖分工与现有 provider 一致', () => {
    const byId = new Map(CATEGORY_META.map((one) => [one.id, one]));
    for (const id of ['global', 'a-share', 'crypto', 'gold'] as const) {
      expect(byId.get(id)?.coverage, id).toBe('full');
    }
    for (const id of ['hk', 'us', 'etf', 'futures', 'convertible'] as const) {
      expect(byId.get(id)?.coverage, id).toBe('partial');
    }
    // 十个分类都有界面与数据源：不再有缺口页。
    expect(CATEGORY_META.filter((one) => one.coverage === 'none')).toEqual([]);
  });

  it('每个分类指向自己的订阅身份，不再共用 sina:global', () => {
    const byId = new Map(CATEGORY_META.map((one) => [one.id, one]));
    expect(byId.get('hk')?.datasets).toEqual(['market:hk-quotes']);
    expect(byId.get('us')?.datasets).toEqual(['market:us-quotes']);
    expect(byId.get('futures')?.datasets).toEqual(['market:futures']);
    expect(byId.get('gold')?.datasets).toEqual(['market:metals']);
    expect(byId.get('convertible')?.datasets).toEqual(['market:convertible-ranking']);
    expect(byId.get('etf')?.datasets).toEqual(['market:etf-ranking']);
    expect(byId.get('crypto')?.datasets).toEqual(['market:crypto-top', 'market:crypto-global']);
  });
});
