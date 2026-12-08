// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 本插件的界面偏好(浏览器半)。
 *
 * 真源是 host 半的 `Config`,由 `ctx.configForms` 的 `dsh-invest-watchlist`
 * 命名空间承载。这里只做:形状再证 + 失败开放(读不懂就默认值)+ 可观察 store +
 * 「先本地回显、写失败回滚」。
 *
 * **没有**刷新频率档位:只有 `refreshSec` 一个数字(默认 5)。
 *
 * @module dsh-invest-watchlist/client/settings
 */

import { useSyncExternalStore } from 'react';
import { asRecord } from './services.ts';
import type { SettingsScopeLike } from './types.ts';

import { DEFAULT_PREFS, PREF_FIELDS, type WatchlistPrefs } from '../shared/prefs.ts';

export { DEFAULT_PREFS, PREF_FIELDS, type WatchlistPrefs };

/** 界面读到的快照。 */
export interface WatchlistSettings extends WatchlistPrefs {
  readonly status: 'loading' | 'ready' | 'unavailable';
  readonly writable: boolean;
}

/** 偏好 store。 */
export interface WatchlistSettingsStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): WatchlistSettings;
  attach(scope: SettingsScopeLike): () => void;
  set(field: string, value: string | number): void;
}

/**
 * 从任意值里捡出**认识**的偏好;不认识的丢掉(退回默认)。
 * @param value - 宿主快照的 value。
 * @returns 认出的偏好。
 */
export function prefsOf(value: unknown): Partial<WatchlistPrefs> {
  const record = asRecord(value);
  if (record === null) return {};
  const refreshSec = record.refreshSec;
  const density = record.density;
  const colorScheme = record.colorScheme;
  const defaultGroup = record.defaultGroup;
  return {
    ...(typeof refreshSec === 'number' && Number.isFinite(refreshSec)
      ? { refreshSec: Math.min(300, Math.max(1, Math.round(refreshSec))) }
      : {}),
    ...(density === 'compact' || density === 'comfortable' ? { density } : {}),
    ...(colorScheme === 'cn' || colorScheme === 'intl' ? { colorScheme } : {}),
    ...(typeof defaultGroup === 'string' ? { defaultGroup } : {}),
  };
}

/**
 * 造一个偏好 store。
 * @returns store。
 */
export function createWatchlistSettings(): WatchlistSettingsStore {
  let state: WatchlistSettings = { ...DEFAULT_PREFS, status: 'loading', writable: false };
  let scope: SettingsScopeLike | undefined;
  const listeners = new Set<() => void>();

  const unchanged = (a: WatchlistSettings, b: WatchlistSettings): boolean =>
    a.status === b.status
    && a.writable === b.writable
    && PREF_FIELDS.every((field) => a[field] === b[field]);

  const publish = (next: WatchlistSettings): void => {
    if (unchanged(state, next)) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const sync = (bound: SettingsScopeLike): void => {
    let prefs: Partial<WatchlistPrefs> = {};
    let status: WatchlistSettings['status'] = 'loading';
    let writable = false;
    try {
      const snapshot = bound.getSnapshot();
      status = snapshot.status === 'ready' || snapshot.status === 'unavailable'
        ? snapshot.status
        : 'loading';
      writable = snapshot.writable;
      prefs = prefsOf(snapshot.value);
    } catch {
      /* 畸形快照:保留当前状态,不让它抛进 React */
    }
    publish({ ...state, ...prefs, status, writable });
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => state,
    attach(bound) {
      scope = bound;
      sync(bound);
      const unsubscribe = bound.subscribe(() => { sync(bound); });
      return () => {
        unsubscribe();
        if (scope === bound) scope = undefined;
      };
    },
    set(field, value) {
      publish({ ...state, ...prefsOf({ [field]: value }) });
      const bound = scope;
      if (bound === undefined) return;
      void Promise.resolve(bound.set(field, value)).catch(() => { sync(bound); });
    },
  };
}

/**
 * 订阅偏好。
 * @param store - 偏好 store。
 * @returns 当前快照。
 */
export function useWatchlistSettings(store: WatchlistSettingsStore): WatchlistSettings {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
