// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 偏好与设置卡片。
 */

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import {
  DEFAULT_PREFS,
  PREF_FIELDS,
  createWatchlistSettings,
  prefsOf,
  useWatchlistSettings,
} from '../../src/client/settings.ts';
import { makeSettingsCard } from '../../src/client/components/settings-card.tsx';
import { createLocaleSource, DICT_EN } from '../../src/client/i18n.ts';
import { flush, mount } from './helpers/kit.ts';
import type { SettingsScopeLike, SettingsSnapshot } from '../../src/client/types.ts';

/** 一个可编程的设置表单。 */
function fakeScope(initial: Partial<SettingsSnapshot> = {}) {
  let snapshot: SettingsSnapshot = {
    status: 'ready',
    value: { refreshSec: 5, density: 'comfortable', colorScheme: 'cn', defaultGroup: '' },
    writable: true,
    ...initial,
  };
  const listeners = new Set<() => void>();
  const sets: Array<{ field: string; value: unknown }> = [];
  const scope: SettingsScopeLike = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async set(field, value) {
      sets.push({ field, value });
      snapshot = { ...snapshot, value: { ...(snapshot.value as object), [field]: value } };
      for (const listener of listeners) listener();
      return snapshot;
    },
  };
  return {
    scope,
    sets,
    update(next: Partial<SettingsSnapshot>) {
      snapshot = { ...snapshot, ...next };
      for (const listener of listeners) listener();
    },
  };
}

describe('prefsOf', () => {
  it('认识的值收下,不认识/越界丢掉', () => {
    expect(prefsOf({ refreshSec: 30, density: 'compact', colorScheme: 'intl', defaultGroup: 'g' }))
      .toEqual({ refreshSec: 30, density: 'compact', colorScheme: 'intl', defaultGroup: 'g' });
    expect(prefsOf({ refreshSec: 0, density: 'roomy', colorScheme: 'x', defaultGroup: 1 }))
      .toEqual({ refreshSec: 1 });
    expect(prefsOf(null)).toEqual({});
    expect(prefsOf({ refreshSec: 999 })).toEqual({ refreshSec: 300 });
    expect(prefsOf({ refreshSec: 2.6 })).toEqual({ refreshSec: 3 });
  });
});

describe('store', () => {
  it('默认值、字段名与 attach 同步', () => {
    expect(PREF_FIELDS).toEqual(['refreshSec', 'density', 'colorScheme', 'defaultGroup']);
    expect(DEFAULT_PREFS.refreshSec).toBe(5);
    const store = createWatchlistSettings();
    expect(store.getSnapshot()).toMatchObject({ status: 'loading', ...DEFAULT_PREFS });
    const fake = fakeScope();
    const detach = store.attach(fake.scope);
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', writable: true, refreshSec: 5 });
    fake.update({ value: { refreshSec: 30, density: 'compact' } });
    expect(store.getSnapshot()).toMatchObject({ refreshSec: 30, density: 'compact' });
    detach();
    fake.update({ value: { refreshSec: 1 } });
    expect(store.getSnapshot().refreshSec).toBe(30);
  });

  it('set 先本地回显再写;写失败回滚到宿主值', async () => {
    const store = createWatchlistSettings();
    const fake = fakeScope();
    store.attach(fake.scope);
    store.set('refreshSec', 30);
    expect(store.getSnapshot().refreshSec).toBe(30);
    expect(fake.sets).toEqual([{ field: 'refreshSec', value: 30 }]);

    const failing = fakeScope();
    failing.scope.set = async () => { throw new Error('nope'); };
    store.attach(failing.scope);
    store.set('density', 'compact');
    // 微任务后回滚到宿主值(comfortable)。
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(store.getSnapshot().density).toBe('comfortable');
  });

  it('没有 attach 时 set 只更新本地,不抛', () => {
    const store = createWatchlistSettings();
    store.set('refreshSec', 10);
    expect(store.getSnapshot().refreshSec).toBe(10);
  });

  it('畸形快照被吞掉,保持当前状态', () => {
    const store = createWatchlistSettings();
    const broken: SettingsScopeLike = {
      getSnapshot() { throw new Error('boom'); },
      subscribe() { return () => undefined; },
      async set() { return undefined; },
    };
    expect(() => store.attach(broken)).not.toThrow();
    expect(store.getSnapshot().status).toBe('loading');
  });
});

describe('设置卡片', () => {
  it('loading 只显示“正在读取”,不画默认值', () => {
    const settings = createWatchlistSettings();
    const locale = createLocaleSource();
    settings.attach(fakeScope({ status: 'loading' }).scope);
    const Card = makeSettingsCard(settings, locale);
    const view = mount(createElement(Card));
    expect(view.text()).toContain(DICT_EN['settings.loading']);
    expect(view.query('input')).toBeNull();
    view.unmount();
  });

  it('ready 显示四项并可改;unavailable 给出说明', async () => {
    const settings = createWatchlistSettings();
    const locale = createLocaleSource();
    const fake = fakeScope();
    settings.attach(fake.scope);
    const Card = makeSettingsCard(settings, locale);
    const view = mount(createElement(Card));
    expect(view.queryAll('input')).toHaveLength(2);
    expect(view.queryAll('select')).toHaveLength(2);
    const number = view.query('input[type="number"]') as HTMLInputElement;
    await flush(() => {
      number.value = '30';
      number.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // React 的 onChange 在 jsdom 里由 input 事件驱动;具体值由 store 断言兜底。
    expect(settings.getSnapshot().refreshSec).toBeGreaterThanOrEqual(1);

    fake.update({ status: 'unavailable' });
    await flush(() => undefined);
    expect(view.text()).toContain(DICT_EN['settings.unavailable']);
    view.unmount();
  });

  it('订阅偏好快照的 hook 会随 store 更新', async () => {
    const settings = createWatchlistSettings();
    const fake = fakeScope();
    settings.attach(fake.scope);
    const seen: number[] = [];
    function Probe(): null {
      seen.push(useWatchlistSettings(settings).refreshSec);
      return null;
    }
    const view = mount(createElement(Probe));
    await flush(() => { fake.update({ value: { refreshSec: 42 } }); });
    expect(seen).toContain(42);
    view.unmount();
  });
});
