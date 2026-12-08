// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 一个够真的浏览器宿主替身:slots / tabs / locale / configForms / invest /
 * commands / shortcuts / notifications 都能按需出现或失踪。
 *
 * 它照 cordis 的语义实现静态之外的两件事:
 *  · `inject(deps, fn)` 只有**依赖都在**时才跑回调;
 *  · `effect(fn)` 立即执行并收集返回的 disposer。
 *
 * 这样「服务缺席时降级」与「卸载后无残留」才是被真的走了一遍。
 * @module tests/client/helpers/host
 */

import { vi } from 'vitest';
import { interpolate } from '../../../src/client/i18n.ts';
import { DICT_ZH } from '../../../src/client/i18nZh.ts';
import type { SettingsScopeLike } from '../../../src/client/types.ts';

/** 一个注册。 */
interface Registration<T> {
  readonly key: string;
  readonly value: T;
  readonly spec?: Record<string, unknown>;
  readonly dispose: () => void;
}

/** 宿主替身。 */
export interface FakeHost {
  readonly ctx: Record<string, unknown>;
  readonly tabs: Array<Record<string, unknown>>;
  readonly bodies: Map<string, Array<Registration<(props?: unknown) => unknown>>>;
  readonly titles: Map<string, Array<Registration<() => unknown>>>;
  readonly others: Map<string, Array<Registration<unknown>>>;
  readonly windows: Array<Record<string, unknown>>;
  readonly columns: Array<{ id: string }>;
  readonly commands: Array<Record<string, unknown>>;
  readonly commandUiCommands: Array<Record<string, unknown>>;
  readonly shortcuts: Array<Record<string, unknown>>;
  /** 注册进核心导航组的页面。 */
  readonly navEntries: Array<Record<string, unknown>>;
  readonly notices: Array<Record<string, unknown>>;
  readonly settingsScope: SettingsScopeLike & { readonly writes: Array<{ field: string; value: unknown }> };
  readonly cleanups: Array<() => void>;
  readonly invest: Record<string, unknown>;
  readonly services: Record<string, unknown>;
  readonly effects: Array<() => void>;
  /** 清掉全部 effect(模拟卸载)。 */
  disposeAll(): void;
}

/**
 * 造一个宿主替身。
 * @param options - 要提供哪些服务(默认全给)。
 * @returns 替身。
 */
export function makeHost(options: {
  omit?: readonly string[];
  investFeatures?: readonly string[];
} = {}): FakeHost {
  const omit = new Set(options.omit ?? []);
  const has = (name: string): boolean => !omit.has(name);
  const tabs: Array<Record<string, unknown>> = [];
  const bodies = new Map<string, Array<Registration<(props?: unknown) => unknown>>>();
  const titles = new Map<string, Array<Registration<() => unknown>>>();
  const others = new Map<string, Array<Registration<unknown>>>();
  const windows: Array<Record<string, unknown>> = [];
  const columns: Array<{ id: string; [key: string]: unknown }> = [];
  const commands: Array<Record<string, unknown>> = [];
  const commandUiCommands: Array<Record<string, unknown>> = [];
  const shortcuts: Array<Record<string, unknown>> = [];
  const navEntries: Array<Record<string, unknown>> = [];
  const notices: Array<Record<string, unknown>> = [];
  const cleanups: Array<() => void> = [];
  const effects: Array<() => void> = [];
  const injections: Array<() => void> = [];
  const columnListeners = new Set<() => void>();
  const writes: Array<{ field: string; value: unknown }> = [];
  let settingsValue: Record<string, unknown> = {
    refreshSec: 5,
    density: 'comfortable',
    colorScheme: 'cn',
    defaultGroup: '',
  };
  const settingsListeners = new Set<() => void>();
  const settingsScope = {
    writes,
    getSnapshot: () => ({ status: 'ready' as const, value: settingsValue, writable: true }),
    subscribe(listener: () => void) {
      settingsListeners.add(listener);
      return () => { settingsListeners.delete(listener); };
    },
    async set(field: string, value: unknown) {
      writes.push({ field, value });
      settingsValue = { ...settingsValue, [field]: value };
      for (const listener of settingsListeners) listener();
      return { status: 'ready', value: settingsValue, writable: true };
    },
  };

  const nav = {
    register(entry: Record<string, unknown>) {
      navEntries.push(entry);
      return () => {
        const at = navEntries.indexOf(entry);
        if (at >= 0) navEntries.splice(at, 1);
      };
    },
    get: (id: string) => navEntries.find((entry) => entry['id'] === id),
    list: () => [...navEntries],
    has: (id: string) => navEntries.some((entry) => entry['id'] === id),
    subscribe: () => () => undefined,
    show: vi.fn(() => true),
    attachHost: () => () => undefined,
  };
  const invest = {
    version: '0.1.0',
    features: options.investFeatures ?? ['windowType', 'watchlist', 'nav', 'linkInstrument'],
    nav,
    registerWindowType(descriptor: Record<string, unknown>) {
      windows.push(descriptor);
      return () => {
        const at = windows.indexOf(descriptor);
        if (at >= 0) windows.splice(at, 1);
      };
    },
    registerWidget: () => () => undefined,
    registerDataView: () => () => undefined,
    openWindow: vi.fn(() => 'win:1'),
    closeWindow: vi.fn(() => true),
    focusWindow: vi.fn(() => true),
    updateWindow: vi.fn(() => true),
    setActiveInstrument: vi.fn(),
    getSnapshot: () => ({ scope: null, windows: [], activeInstrument: null, version: 0 }),
    subscribe: () => () => undefined,
    watchlist: {
      features: ['watchlist:columns'],
      registerColumn(column: { id: string }) {
        columns.push(column);
        for (const listener of columnListeners) listener();
        return () => {
          const at = columns.indexOf(column);
          if (at >= 0) columns.splice(at, 1);
          for (const listener of columnListeners) listener();
        };
      },
      registerRowAction: () => () => undefined,
      registerDetailTab: () => () => undefined,
      on: () => () => undefined,
      emit: () => undefined,
      snapshot: () => ({ columns: [...columns], rowActions: [], detailTabs: [] }),
      subscribe(listener: () => void) {
        columnListeners.add(listener);
        return () => { columnListeners.delete(listener); };
      },
    },
  };

  const slots = {
    inject(name: string, fn: () => (() => void) | void) {
      const off = fn();
      return () => { if (typeof off === 'function') off(); };
    },
    register(spec: Record<string, unknown>, component: unknown) {
      const key = String(spec['key'] ?? spec['id'] ?? '');
      const name = String(spec['name'] ?? '');
      const bucket = name === 'sidebar.right.pane.tab'
        ? bodies as Map<string, Array<Registration<unknown>>>
        : name === 'sidebar.right.pane.tab.title'
          ? titles as Map<string, Array<Registration<unknown>>>
          : others;
      const registration: Registration<unknown> & { name: string } = {
        name,
        key,
        value: component,
        spec,
        dispose: () => {
          const list = bucket.get(key);
          const at = list?.indexOf(registration) ?? -1;
          if (list !== undefined && at >= 0) list.splice(at, 1);
        },
      };
      const list = bucket.get(key) ?? [];
      list.push(registration);
      bucket.set(key, list);
      return registration.dispose;
    },
    entries(name: string) {
      const all = [...bodies.values(), ...titles.values(), ...others.values()].flat() as Array<Registration<unknown> & { name: string }>;
      return all.filter((entry) => entry.name === name).map((entry) => ({ options: { key: entry.key } }));
    },
  };

  const localeFace = {
    register(_namespace: string, dicts: Record<string, Record<string, string>>) {
      void dicts;
      return () => undefined;
    },
    bind() {
      return (key: string, params?: Record<string, string | number>) =>
        interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);
    },
    getSnapshot: () => ({ active: 'zh' }),
    subscribe: () => () => undefined,
  };

  const services: Record<string, unknown> = {
    slots,
    sidebarRightTabs: {
      register(definition: Record<string, unknown>) {
        tabs.push(definition);
        return () => {
          const at = tabs.indexOf(definition);
          if (at >= 0) tabs.splice(at, 1);
        };
      },
      openTab: vi.fn(),
    },
    locale: localeFace,
    layout: {
      openRightbar: vi.fn(),
      closeRightbar: vi.fn(),
    },
    configForms: {
      get: () => settingsScope,
      whileServed(_namespaces: readonly string[], register: () => () => void) {
        return register();
      },
    },
    invest,
    commandUi: {
      register(command: Record<string, unknown>) {
        commandUiCommands.push(command);
        return () => {
          const at = commandUiCommands.indexOf(command);
          if (at >= 0) commandUiCommands.splice(at, 1);
        };
      },
    },
    commands: {
      register(command: Record<string, unknown>) {
        commands.push(command);
        return () => {
          const at = commands.indexOf(command);
          if (at >= 0) commands.splice(at, 1);
        };
      },
    },
    shortcuts: {
      register(shortcut: Record<string, unknown>) {
        shortcuts.push(shortcut);
        return () => {
          const at = shortcuts.indexOf(shortcut);
          if (at >= 0) shortcuts.splice(at, 1);
        };
      },
    },
    notifications: {
      notify(input: Record<string, unknown>) {
        notices.push(input);
        return undefined;
      },
    },
  };
  for (const name of omit) delete services[name];

  const ctx = {
    effect(fn: () => (() => void) | void) {
      const off = fn();
      if (typeof off === 'function') {
        cleanups.push(off);
        effects.push(off);
      }
    },
    get: (name: string) => services[name],
    inject(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => (() => void) | void) {
      if (!deps.every((dep) => services[dep] !== undefined)) return { dispose() { /* 无 */ } };
      const off = fn({ get: (name: string) => services[name] });
      const dispose = (): void => { if (typeof off === 'function') off(); };
      injections.push(dispose);
      return { dispose };
    },
    slots,
  };

  return {
    ctx,
    tabs,
    bodies,
    titles,
    others,
    windows,
    columns,
    commands,
    commandUiCommands,
    shortcuts,
    navEntries,
    notices,
    settingsScope,
    cleanups,
    invest,
    services,
    effects,
    disposeAll() {
      for (const off of [...injections].reverse()) off();
      injections.length = 0;
      for (const off of [...cleanups].reverse()) off();
      cleanups.length = 0;
    },
  };
}
