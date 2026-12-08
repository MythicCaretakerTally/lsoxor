// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 导航偏好的 localStorage 落盘：键、位置、坏值、禁用存储。
 *
 * 纯合并规则在 `tests/shared/nav.spec.ts`；这一支只钉存储边界 —— 尤其是
 * 「浏览器不让读/写」必须如实报出来，而不是假装保存成功。
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  NAV_STORAGE_KEY,
  clearNavPreferences,
  readNavPreferences,
  writeNavPreferences,
} from '../../src/client/nav-storage.ts';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('readNavPreferences', () => {
  test('空存储读出空表且可用', () => {
    expect(readNavPreferences()).toEqual({ pages: [], available: true });
  });

  test('坏 JSON 按空表处理（下次保存覆盖它）', () => {
    localStorage.setItem(NAV_STORAGE_KEY, '{not json');
    expect(readNavPreferences()).toEqual({ pages: [], available: true });
  });

  test('坏行逐条丢掉，保留下来的按 position 排序', () => {
    localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify({
      schemaVersion: 1,
      pages: [
        { id: 'strategy', position: 1, visible: false, updatedAt: 2 },
        { id: '', position: 0, visible: true, updatedAt: 1 },
        { id: 'chart', position: 0, visible: true, updatedAt: 1 },
      ],
    }));
    expect(readNavPreferences().pages.map((page) => [page.id, page.position, page.visible])).toEqual([
      ['chart', 0, true],
      ['strategy', 1, false],
    ]);
  });

  test('localStorage 被禁用：available=false，不抛', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(readNavPreferences()).toEqual({ pages: [], available: false });
  });
});

describe('writeNavPreferences', () => {
  test('数组顺序写成 position；可见性写对；再读回来一致', () => {
    const result = writeNavPreferences([
      { id: 'strategy', visible: true },
      { id: 'chart', visible: false },
    ], () => 42);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pages).toEqual([
      { id: 'strategy', position: 0, visible: true, updatedAt: 42 },
      { id: 'chart', position: 1, visible: false, updatedAt: 42 },
    ]);
    expect(readNavPreferences().pages).toEqual(result.pages);
  });

  test('写请求先校验：非法 id / 重复 id 直接拒绝，不写坏值', () => {
    expect(writeNavPreferences([{ id: '', visible: true }]).ok).toBe(false);
    expect(writeNavPreferences([
      { id: 'chart', visible: true },
      { id: 'chart', visible: false },
    ]).ok).toBe(false);
    expect(localStorage.getItem(NAV_STORAGE_KEY)).toBeNull();
  });

  test('localStorage 写失败：ok=false + 可读原因', () => {
    const broken = {
      getItem: () => null,
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => { /* 无 */ },
    };
    vi.stubGlobal('localStorage', broken);
    const result = writeNavPreferences([{ id: 'chart', visible: true }]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('QuotaExceededError');
  });
});

describe('clearNavPreferences', () => {
  test('删掉键；存储被禁用时返回 false', () => {
    writeNavPreferences([{ id: 'chart', visible: true }]);
    expect(clearNavPreferences()).toBe(true);
    expect(localStorage.getItem(NAV_STORAGE_KEY)).toBeNull();

    vi.stubGlobal('localStorage', {
      removeItem: () => { throw new Error('no'); },
    });
    expect(clearNavPreferences()).toBe(false);
  });
});
