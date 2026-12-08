/**
 * 界面偏好 store:形状收窄、失败开放与乐观回显。
 */

import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PREFS,
  createAssetSettings,
  prefsOf,
} from '../../src/client/settings.ts';
import type { SettingsScopeLike, SettingsSnapshot } from '../../src/client/types.ts';

/** 一个可缺省/可拒绝写入的设置作用域。 */
function scope(options: { readonly status?: SettingsSnapshot['status']; readonly writable?: boolean; readonly value?: unknown } = {}) {
  let snapshot: SettingsSnapshot = {
    status: options.status ?? 'ready',
    writable: options.writable ?? true,
    value: options.value ?? { ...DEFAULT_PREFS },
  };
  const listeners = new Set<() => void>();
  const writes: Array<{ field: string; value: unknown }> = [];
  const bound: SettingsScopeLike & { readonly writes: typeof writes; rejectNext: (error: Error) => void } = {
    writes,
    rejectNext: () => { /* 默认不拒绝 */ },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async set(field, value) {
      writes.push({ field, value });
      if (bound.rejectNext !== undefined && shouldReject) throw rejection;
      snapshot = { ...snapshot, value: { ...(snapshot.value as object), [field]: value } };
      for (const listener of listeners) listener();
      return snapshot.value;
    },
  };
  let shouldReject = false;
  let rejection = new Error('write failed');
  bound.rejectNext = (error) => { shouldReject = true; rejection = error; };
  return { bound, emit: (next: SettingsSnapshot) => { snapshot = next; for (const listener of listeners) listener(); } };
}

describe('prefsOf', () => {
  it('只捡认识的字段;非法值丢掉退回默认', () => {
    expect(prefsOf({ density: 'compact', defaultSlice: 'strategy', showReconciliation: false }))
      .toEqual({ density: 'compact', defaultSlice: 'strategy', showReconciliation: false });
    expect(prefsOf({ density: 'roomy', defaultSlice: 'x', showReconciliation: 'yes' })).toEqual({});
    expect(prefsOf(null)).toEqual({});
    expect(prefsOf('nope')).toEqual({});
  });
});

describe('createAssetSettings', () => {
  it('初始停在默认值 + loading(编辑面不把默认值画成当前设置)', () => {
    const store = createAssetSettings();
    const state = store.getSnapshot();
    expect(state).toMatchObject(DEFAULT_PREFS);
    expect(state.status).toBe('loading');
    expect(state.writable).toBe(false);
  });

  it('attach 后同步宿主快照并跟随变化', () => {
    const store = createAssetSettings();
    const { bound, emit } = scope({ value: { ...DEFAULT_PREFS, density: 'compact', defaultSlice: 'strategy' } });
    const off = store.attach(bound);
    expect(store.getSnapshot()).toMatchObject({ density: 'compact', defaultSlice: 'strategy', status: 'ready', writable: true });
    emit({ status: 'ready', writable: false, value: { ...DEFAULT_PREFS, defaultSlice: 'account' } });
    expect(store.getSnapshot()).toMatchObject({ density: 'comfortable', defaultSlice: 'account', writable: false });
    off();
  });

  it('读不懂的快照失败开放到默认值,状态仍如实上报', () => {
    const store = createAssetSettings();
    const { bound } = scope({ status: 'unavailable', value: 'nope' });
    store.attach(bound);
    expect(store.getSnapshot()).toMatchObject({ ...DEFAULT_PREFS, status: 'unavailable' });
  });

  it('写入先本地回显;宿主拒绝时回滚到快照', async () => {
    const store = createAssetSettings();
    const { bound } = scope();
    bound.rejectNext(new Error('read-only'));
    store.attach(bound);
    store.set('density', 'compact');
    expect(store.getSnapshot().density).toBe('compact');
    await vi.waitFor(() => { expect(store.getSnapshot().density).toBe('comfortable'); });
  });

  it('没有 attach 时写入只改本地(不抛)', () => {
    const store = createAssetSettings();
    store.set('density', 'compact');
    expect(store.getSnapshot().density).toBe('compact');
  });

  it('宿主 set 同步抛错时不把异常抛进事件处理,并回滚', async () => {
    const store = createAssetSettings();
    const { bound } = scope();
    const throwing: typeof bound = {
      ...bound,
      set() { throw new Error('sync boom'); },
    };
    store.attach(throwing);
    expect(() => store.set('density', 'compact')).not.toThrow();
    expect(store.getSnapshot().density).toBe('comfortable');
  });
});
