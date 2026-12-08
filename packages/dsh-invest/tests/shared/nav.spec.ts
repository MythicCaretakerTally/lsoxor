// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 导航偏好的纯模型：校验、读取规整、与注册表合并。
 *
 * 这一层不碰 SQLite / HTTP / React：Host 与 Client 都必须走同一份规则，否则
 * 「界面顺序」与「库里顺序」会各说各话。
 */

import { describe, expect, test } from 'vitest';
import {
  NAV_PREFERENCE_SCHEMA_VERSION,
  mergeNavPreferences,
  normalizeNavId,
  normalizeNavPreferenceInput,
  normalizeNavPreferencesDocument,
  type NavPreferenceRow,
} from '../../src/shared/nav.ts';

/** 造一行偏好。 */
function row(id: string, position: number, visible = true, updatedAt = 1): NavPreferenceRow {
  return { id, position, visible, updatedAt };
}

describe('normalizeNavId', () => {
  test('去空白、限长、拒绝控制字符；路径分隔符保留', () => {
    expect(normalizeNavId('  chart  ')).toBe('chart');
    expect(normalizeNavId('plugin:page/1')).toBe('plugin:page/1');
    expect(normalizeNavId('')).toBeUndefined();
    expect(normalizeNavId('   ')).toBeUndefined();
    expect(normalizeNavId('a\u0000b')).toBeUndefined();
    expect(normalizeNavId('x'.repeat(129))).toBeUndefined();
    expect(normalizeNavId(42)).toBeUndefined();
  });
});

describe('normalizeNavPreferencesDocument', () => {
  test('坏行逐条丢掉；重复 id 后一条赢；按 position 排序', () => {
    const document = normalizeNavPreferencesDocument({
      schemaVersion: 99,
      pages: [
        { id: 'chart', position: 0, visible: true, updatedAt: 10 },
        { id: 'broken', position: 'x' },
        { id: 'strategy', position: 2, visible: false, updatedAt: 30 },
        { id: 'chart', position: 1, visible: false, updatedAt: 20 },
        null,
      ],
    });
    expect(document.schemaVersion).toBe(NAV_PREFERENCE_SCHEMA_VERSION);
    expect(document.pages).toEqual([
      row('chart', 1, false, 20),
      row('strategy', 2, false, 30),
    ]);
    // updatedAt 是所有行的最大值；空表是 0。
    expect(document.updatedAt).toBe(30);
    expect(normalizeNavPreferencesDocument(null)).toEqual({
      schemaVersion: NAV_PREFERENCE_SCHEMA_VERSION,
      pages: [],
      updatedAt: 0,
    });
  });
});

describe('normalizeNavPreferenceInput', () => {
  test('整份接受；数组顺序就是保存顺序', () => {
    const result = normalizeNavPreferenceInput({
      pages: [
        { id: 'strategy', visible: true },
        { id: ' chart ', visible: false },
      ],
    });
    expect(result).toEqual({
      ok: true,
      pages: [
        { id: 'strategy', visible: true },
        { id: 'chart', visible: false },
      ],
    });
  });

  test('写请求整体拒绝：缺 pages / 非法 id / 非布尔 / 重复', () => {
    for (const payload of [
      null,
      [],
      {},
      { pages: 'x' },
      { pages: [{ id: '', visible: true }] },
      { pages: [{ id: 'chart', visible: 'yes' }] },
      { pages: [{ id: 'chart', visible: true }, { id: 'chart', visible: false }] },
    ]) {
      const result = normalizeNavPreferenceInput(payload);
      expect(result.ok).toBe(false);
    }
  });

  test('最多 200 项', () => {
    const pages = Array.from({ length: 201 }, (_, index) => ({ id: `p${index}`, visible: true }));
    const result = normalizeNavPreferenceInput({ pages });
    expect(result.ok).toBe(false);
  });
});

describe('mergeNavPreferences', () => {
  test('已保存项按 position 排；隐藏项保留位置；新项追加在最后且默认显示', () => {
    const merged = mergeNavPreferences(
      [{ id: 'chart' }, { id: 'watchlist' }, { id: 'strategy' }, { id: 'extra' }],
      [row('strategy', 0, true), row('chart', 1, true), row('watchlist', 2, false)],
    );
    expect(merged).toEqual([
      { id: 'strategy', visible: true },
      { id: 'chart', visible: true },
      { id: 'watchlist', visible: false },
      { id: 'extra', visible: true },
    ]);
  });

  test('同一 position 时按注册顺序（坏库/手改库）', () => {
    const merged = mergeNavPreferences(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      [row('b', 0), row('a', 0), row('c', 1)],
    );
    expect(merged.map((one) => one.id)).toEqual(['a', 'b', 'c']);
  });

  test('全部隐藏时 fail open（否则导航条连长按入口都没有）', () => {
    const merged = mergeNavPreferences(
      [{ id: 'chart' }, { id: 'strategy' }],
      [row('chart', 0, false), row('strategy', 1, false)],
    );
    expect(merged.every((one) => one.visible)).toBe(true);
  });

  test('没有注册项时返回空；未知 id 的旧行不影响结果', () => {
    expect(mergeNavPreferences([], [row('gone', 0)])).toEqual([]);
    expect(mergeNavPreferences([{ id: 'chart' }], [row('gone', 0, false)])).toEqual([
      { id: 'chart', visible: true },
    ]);
  });
});
