// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选共享契约的**不变量**。
 *
 * 这些断言钉的是 01 计划里跨包冻结的那几条:features 的名字与顺序、贡献 id 必须
 * 带命名空间、以及「文档里不许出现行情字段」。最后一条是整份设计的地基 ——
 * 价格一旦能进 JSON,导入/导出/迁移就会把它当成用户数据。
 */

import { describe, expect, it, test } from 'vitest';
import {
  WATCHLIST_FEATURES,
  WATCHLIST_HOST_FEATURES,
  WATCHLIST_LIMITS,
  WATCHLIST_PRICE_FIELDS,
  WATCHLIST_SCHEMA_VERSION,
  assertNoPriceFields,
  findPriceField,
  isWatchlistContributionId,
} from '../../src/shared/watchlist.ts';

describe('版本与能力', () => {
  test('schema 版本是 3(结构化 venue/ticker 的 membership)', () => {
    expect(WATCHLIST_SCHEMA_VERSION).toBe(3);
  });

  test('客户端四个扩展能力都在,顺序是契约', () => {
    expect(WATCHLIST_FEATURES).toEqual([
      'watchlist:columns',
      'watchlist:rowActions',
      'watchlist:detailTabs',
      'watchlist:events',
    ]);
  });

  test('host 三个能力都在', () => {
    expect(WATCHLIST_HOST_FEATURES).toEqual([
      'watchlist:document',
      'watchlist:quotes',
      'watchlist:changes',
    ]);
  });

  test('安全上限远大于 1,000 行(不写死 1k)', () => {
    expect(WATCHLIST_LIMITS.items).toBeGreaterThan(10_000);
    expect(WATCHLIST_LIMITS.items).toBe(50_000);
    expect(WATCHLIST_LIMITS.groups).toBe(1_000);
    expect(WATCHLIST_LIMITS.bytes).toBe(8 * 1024 * 1024);
    expect(WATCHLIST_LIMITS.quoteBatch).toBeGreaterThanOrEqual(60);
  });
});

describe('贡献 id 命名空间', () => {
  test('合法:带冒号的两段小写 id', () => {
    expect(isWatchlistContributionId('alert:pe')).toBe(true);
    expect(isWatchlistContributionId('dsh-invest-watchlist:name')).toBe(true);
    expect(isWatchlistContributionId('a:b')).toBe(true);
  });

  test('非法:没有命名空间、空段、大写、非法字符', () => {
    for (const id of ['pe', ':pe', 'alert:', 'Alert:pe', 'alert:PE', 'alert:pe:x', 'alert pe:x', '$a:b']) {
      expect(isWatchlistContributionId(id), id).toBe(false);
    }
  });
});

describe('不允许行情字段', () => {
  const clean = {
    schemaVersion: 3,
    revision: 0,
    createdAt: 0,
    updatedAt: 0,
    groups: [{ id: 'g', name: '自选', parentId: null, order: 0 }],
    items: [{
      id: 'i-1', venue: 'tencent', ticker: '600519', name: '贵州茅台', groupId: 'g', order: 0, addedAt: 0,
    }],
  };

  test('干净文档的原样序列化不含价格词', () => {
    const text = JSON.stringify(clean);
    expect(text).not.toMatch(/price|pct|chg|amount|turnover|prevClose/);
    expect(findPriceField(clean)).toBeUndefined();
    expect(() => { assertNoPriceFields(clean); }).not.toThrow();
  });

  test('顶层 / 条目 / 嵌套对象里的价格字段都能定位', () => {
    expect(findPriceField({ price: 1 })).toBe('$.price');
    expect(findPriceField({ items: [{ pct: 1 }] })).toBe('$.items[0].pct');
    expect(findPriceField({ groups: { 'cn:1': { amount: 1 } } })).toBe('$.groups.cn:1.amount');
    expect(findPriceField({ nested: [{ deep: { volume: 1 } }] })).toBe('$.nested[0].deep.volume');
  });

  test('价格字段名单覆盖需求里点名的那些', () => {
    for (const key of ['price', 'pct', 'chg', 'amount', 'turnover', 'vr', 'funding']) {
      expect(WATCHLIST_PRICE_FIELDS).toContain(key);
    }
    // funding 与 vr 同一层:行情派生的字段,写进文档就是错。
    expect(findPriceField({ funding: 0.01 })).toBe('$.funding');
  });

  test('非对象/数组/原始值不抛,也不误报', () => {
    expect(findPriceField(null)).toBeUndefined();
    expect(findPriceField('price')).toBeUndefined();
    expect(findPriceField(1)).toBeUndefined();
    expect(findPriceField([])).toBeUndefined();
    expect(findPriceField([{ ok: 1 }])).toBeUndefined();
  });

  test('assertNoPriceFields 抛出可读错误', () => {
    expect(() => { assertNoPriceFields({ price: 1 }); }).toThrow('不允许包含行情字段');
    expect(() => { assertNoPriceFields({ items: [{ open: 1 }] }); }).toThrow('$.items[0].open');
  });
});
