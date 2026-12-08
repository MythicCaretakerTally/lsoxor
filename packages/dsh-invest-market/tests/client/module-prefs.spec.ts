// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情设置模型：默认顺序、开关、排序、恢复默认、本地持久化。
 *
 * @module dsh-invest-market/tests/client/module-prefs
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import {
  MODULE_PREFS_KEY,
  PAGE_MODULES,
  defaultOrderOf,
  settingsPageKeysOf,
  syncFromStorage,
  useModulePrefs,
} from '../../src/client/module-prefs.ts';
import { flush, mount, type Mounted } from './helpers/kit.ts';

/** jsdom 的 localStorage 在这个环境里没有 clear；换一个内存实现。 */
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => { map.clear(); },
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => { map.delete(key); },
    setItem: (key, value) => { map.set(key, value); },
  };
}

const storage = memoryStorage();
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });

let mounted: Mounted | undefined;

beforeEach(() => {
  storage.clear();
  syncFromStorage();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  storage.clear();
});

/** 用一个按钮看到 hook 的当前视图。 */
function Harness({ pageKey }: { readonly pageKey: string }): ReturnType<typeof createElement> {
  const prefs = useModulePrefs(pageKey);
  const order = prefs.rows.map((row) => `${row.id}:${row.enabled ? '1' : '0'}`).join(',');
  return createElement('div', null,
    createElement('span', { 'data-testid': 'order' }, order),
    createElement('button', { 'data-testid': 'toggle-first', onClick: () => { prefs.toggle(prefs.rows[0]!.id); } }),
    createElement('button', { 'data-testid': 'up-last', onClick: () => { prefs.move(prefs.rows[prefs.rows.length - 1]!.id, -1); } }),
    createElement('button', { 'data-testid': 'reset', onClick: () => { prefs.reset(); } }),
  );
}

describe('PAGE_MODULES', () => {
  it('每个分类都有模块表；A 股按分段拆三页', () => {
    for (const key of ['global', 'hk', 'us', 'etf', 'convertible', 'crypto']) {
      expect(PAGE_MODULES[key]?.groups[0]?.modules.length).toBeGreaterThan(1);
    }
    expect(settingsPageKeysOf('a-share')).toEqual(['a-share/market', 'a-share/sectors', 'a-share/stocks']);
    expect(settingsPageKeysOf('futures')).toEqual([]);
    expect(settingsPageKeysOf('gold')).toEqual([]);
  });

  it('默认顺序就是表里的顺序，全部显示', () => {
    expect(defaultOrderOf('global')).toEqual(['global.cross-asset', 'global.indices', 'global.futures', 'global.movers', 'global.news']);
    expect(defaultOrderOf('crypto')).toHaveLength(5);
  });
});

describe('useModulePrefs', () => {
  it('切换第一个模块：视图更新，并写进 localStorage', async () => {
    mounted = mount(createElement(Harness, { pageKey: 'global' }));
    expect(mounted.query('[data-testid="order"]')?.textContent).toBe('global.cross-asset:1,global.indices:1,global.futures:1,global.movers:1,global.news:1');
    await flush(() => { (mounted?.query('[data-testid="toggle-first"]') as HTMLElement | null)?.click(); });
    expect(mounted.query('[data-testid="order"]')?.textContent).toBe('global.cross-asset:0,global.indices:1,global.futures:1,global.movers:1,global.news:1');
    const raw = storage.getItem(MODULE_PREFS_KEY);
    expect(raw).toContain('"id":"global.cross-asset"');
    expect(raw).toContain('"enabled":false');
  });

  it('把最后一个模块上移一位', async () => {
    mounted = mount(createElement(Harness, { pageKey: 'global' }));
    await flush(() => { (mounted?.query('[data-testid="up-last"]') as HTMLElement | null)?.click(); });
    expect(mounted.query('[data-testid="order"]')?.textContent).toBe('global.cross-asset:1,global.indices:1,global.futures:1,global.news:1,global.movers:1');
  });

  it('恢复默认：清掉这一页的记录', async () => {
    mounted = mount(createElement(Harness, { pageKey: 'global' }));
    await flush(() => { (mounted?.query('[data-testid="toggle-first"]') as HTMLElement | null)?.click(); });
    await flush(() => { (mounted?.query('[data-testid="reset"]') as HTMLElement | null)?.click(); });
    expect(mounted.query('[data-testid="order"]')?.textContent).toBe('global.cross-asset:1,global.indices:1,global.futures:1,global.movers:1,global.news:1');
    const parsed = JSON.parse(storage.getItem(MODULE_PREFS_KEY) ?? '{"pages":{}}') as { pages: Record<string, unknown> };
    expect(parsed.pages['global']).toBeUndefined();
  });

  it('旧版短前缀 id 仍然生效，并折成新 id', async () => {
    storage.setItem(MODULE_PREFS_KEY, JSON.stringify({
      version: 1,
      pages: { global: [{ id: 'g.news', enabled: false }, { id: 'g.indices', enabled: false }] },
    }));
    syncFromStorage();
    mounted = mount(createElement(Harness, { pageKey: 'global' }));
    // 旧顺序保留；缺的模块按默认表补在后面。
    expect(mounted.query('[data-testid="order"]')?.textContent).toBe(
      'global.news:0,global.indices:0,global.cross-asset:1,global.futures:1,global.movers:1',
    );
    await flush(() => { (mounted?.query('[data-testid="toggle-first"]') as HTMLElement | null)?.click(); });
    const raw = storage.getItem(MODULE_PREFS_KEY) ?? '';
    expect(raw).toContain('"id":"global.news"');
    expect(raw).not.toContain('"id":"g.news"');
  });

  it('坏 JSON 不影响默认表', () => {
    storage.setItem(MODULE_PREFS_KEY, '{oops');
    syncFromStorage();
    mounted = mount(createElement(Harness, { pageKey: 'hk' }));
    expect(mounted.query('[data-testid="order"]')?.textContent).toBe('hk.quotes:1,hk.movers:1,hk.valuation:1');
  });
});
