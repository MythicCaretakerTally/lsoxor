/**
 * 浏览器半入口:服务到达时序、导航页/窗口注册、二次挂载守卫与清理。
 */

import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { apply } from '../../src/client/index.tsx';
import { ASSET_NAV_ID, ASSET_WINDOW_ID, SETTINGS_SLOT } from '../../src/client/constants.ts';
import { DEFAULT_PREFS } from '../../src/shared/prefs.ts';
import type { LocaleFace, SettingsScopeLike } from '../../src/client/types.ts';
import { flush, mount, settle } from './helpers/kit.ts';

/** 一个够真的宿主替身。 */
function makeHost(options: { omit?: readonly string[]; investPatch?: Record<string, unknown> } = {}) {
  const omit = new Set(options.omit ?? []);
  const services: Record<string, unknown> = {};
  const cleanups: Array<() => void> = [];
  const injections: Array<() => void> = [];
  const navEntries: Array<Record<string, unknown>> = [];
  const windows: Array<Record<string, unknown>> = [];
  const registrations: Array<{ name: string; spec: Record<string, unknown>; component: unknown }> = [];
  const locales: Array<{ namespace: string; dicts: Record<string, Record<string, string>> }> = [];
  const commands: Array<Record<string, unknown>> = [];
  const shortcuts: Array<Record<string, unknown>> = [];
  const notices: Array<Record<string, unknown>> = [];
  const provided: Array<{ name: string; value: unknown }> = [];
  const openRightbar = vi.fn();
  const show = vi.fn(() => true);

  const settingsScope: SettingsScopeLike = {
    getSnapshot: () => ({ status: 'ready', writable: true, value: { ...DEFAULT_PREFS } }),
    subscribe: () => () => undefined,
    set: async () => undefined,
  };

  const slots = {
    inject(_name: string, fn: () => (() => void) | void) {
      const off = fn();
      return () => { if (typeof off === 'function') off(); };
    },
    register(spec: Record<string, unknown>, component: unknown) {
      const entry = { name: String(spec['name']), spec, component };
      registrations.push(entry);
      return () => {
        const at = registrations.indexOf(entry);
        if (at >= 0) registrations.splice(at, 1);
      };
    },
    entries: () => [],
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
    show,
    attachHost: () => () => undefined,
  };

  const invest = {
    version: '0.1.0',
    features: ['windowType', 'nav'],
    nav,
    charts: {},
    chart: {},
    watchlist: {},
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
  };

  if (options.investPatch !== undefined) Object.assign(invest, options.investPatch);

  const locale: LocaleFace = {
    register(namespace, dicts) {
      locales.push({ namespace, dicts });
      return () => undefined;
    },
    bind: () => (key: string) => key,
    getSnapshot: () => ({ active: 'en' }),
    subscribe: () => () => undefined,
  };

  if (!omit.has('invest')) services['invest'] = invest;
  if (!omit.has('locale')) services['locale'] = locale;
  if (!omit.has('configForms')) {
    services['configForms'] = {
      get: () => settingsScope,
      whileServed: (_namespaces: readonly string[], register: () => () => void) => register(),
    };
  }
  if (!omit.has('layout')) services['layout'] = { openRightbar: openRightbar, closeRightbar: vi.fn() };
  if (!omit.has('notifications')) services['notifications'] = { notify: (notice: Record<string, unknown>) => { notices.push(notice); return undefined; } };
  if (!omit.has('commandUi')) services['commandUi'] = { register: (command: Record<string, unknown>) => { commands.push(command); return () => undefined; } };
  if (!omit.has('commands')) services['commands'] = { register: (command: Record<string, unknown>) => { commands.push(command); return () => undefined; } };
  if (!omit.has('shortcuts')) services['shortcuts'] = { register: (shortcut: Record<string, unknown>) => { shortcuts.push(shortcut); return () => undefined; } };

  const ctx = {
    slots,
    provide(name: string, value: unknown) {
      provided.push({ name, value });
    },
    effect(fn: () => (() => void) | void) {
      const off = fn();
      if (typeof off === 'function') cleanups.push(off);
    },
    inject(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => (() => void) | void) {
      if (!deps.every((dep) => dep in services)) return;
      const off = fn({ get: (name: string) => services[name] });
      if (typeof off === 'function') injections.push(off);
    },
  };

  return {
    ctx,
    navEntries,
    windows,
    registrations,
    locales,
    commands,
    shortcuts,
    notices,
    provided,
    openRightbar,
    navShow: show,
    disposeAll() {
      for (const off of [...injections].reverse()) off();
      for (const off of [...cleanups].reverse()) off();
    },
  };
}

describe('apply', () => {
  it('把「资产」注册成一级页面,并注册窗口类型', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const entry = host.navEntries.find((one) => one['id'] === ASSET_NAV_ID);
    expect(entry).toBeDefined();
    expect((entry?.['title'] as () => string)()).toBeTruthy();
    expect(entry?.['order']).toBe(25);
    expect(host.windows.map((win) => win['id'])).toContain(ASSET_WINDOW_ID);
  });

  it('注册语言字典与设置卡片席位', () => {
    const host = makeHost();
    apply(host.ctx as never);
    expect(host.locales.map((one) => one.namespace)).toContain('dsh-invest-asset');
    expect(host.registrations.map((one) => one.name)).toContain(SETTINGS_SLOT);
  });

  it('把 investAsset 提供给自选页读持仓', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const entry = host.provided.find((one) => one.name === 'investAsset');
    expect(entry).toBeDefined();
    expect(typeof (entry?.value as { subscribe?: unknown }).subscribe).toBe('function');
  });

  it('注册 /assets 命令与快捷键', () => {
    const host = makeHost();
    apply(host.ctx as never);
    expect(host.commands.some((one) => one['name'] === 'assets')).toBe(true);
    expect(host.shortcuts.some((one) => one['id'] === 'dsh-invest-asset.open')).toBe(true);
  });

  it('快捷键不声明默认键位', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const shortcut = host.shortcuts.find((one) => one['id'] === 'dsh-invest-asset.open');
    expect(shortcut?.['defaults']).toEqual({});
  });

  it('命令走导航组:先展开右侧栏,再切页', async () => {
    vi.useFakeTimers();
    try {
      const host = makeHost();
      apply(host.ctx as never);
      const command = host.commands.find((one) => one['name'] === 'assets');
      (command?.['ui'] as { run(): void }).run();
      expect(host.openRightbar).toHaveBeenCalledWith(true, false);
      expect(host.navShow).not.toHaveBeenCalled();
      vi.advanceTimersByTime(60);
      expect(host.navShow).toHaveBeenCalledWith('assets');
    } finally {
      vi.useRealTimers();
    }
  });

  it('缺少 invest 服务时只少页面/窗口,不抛错也不留半份注册', () => {
    const host = makeHost({ omit: ['invest'] });
    expect(() => apply(host.ctx as never)).not.toThrow();
    expect(host.navEntries).toEqual([]);
    expect(host.windows).toEqual([]);
  });

  it('同一页第二次挂载被挡住(席位去重不会跨挂载生效)', () => {
    const host = makeHost();
    apply(host.ctx as never);
    apply(host.ctx as never);
    expect(host.navEntries.filter((one) => one['id'] === 'assets')).toHaveLength(1);
    expect(host.windows.filter((one) => one['id'] === ASSET_WINDOW_ID)).toHaveLength(1);
  });

  it('卸载后可以重新挂载', () => {
    const host = makeHost();
    apply(host.ctx as never);
    host.disposeAll();
    expect(host.navEntries).toEqual([]);
    expect(host.windows).toEqual([]);
    apply(host.ctx as never);
    expect(host.navEntries.filter((one) => one['id'] === 'assets')).toHaveLength(1);
    // 窗口类型也要回来:它的注册跟着上一轮的 disposer 一起撤掉了。
    expect(host.windows.filter((one) => one['id'] === ASSET_WINDOW_ID)).toHaveLength(1);
  });

  it('核心只宣告 nav 时,缺窗口方法也照样挂资产页', () => {
    const host = makeHost({
      investPatch: {
        features: ['nav'],
        registerWindowType: undefined,
        openWindow: undefined,
        setActiveInstrument: undefined,
      },
    });
    apply(host.ctx as never);
    expect(host.navEntries.map((one) => one['id'])).toEqual([ASSET_NAV_ID]);
    expect(host.windows).toEqual([]);
  });

  it('宣告了 windowType 却没有那把方法时,按形状不符降级', () => {
    const host = makeHost({
      investPatch: { features: ['windowType', 'nav'], registerWindowType: undefined },
    });
    apply(host.ctx as never);
    expect(host.navEntries).toEqual([]);
    expect(host.windows).toEqual([]);
  });
});

/*
 * 资产页右上角的「连接交易账户」不是自己画对话框:它把请求交给核心的偏好请求面,
 * 对话框由核心的宿主统一画。老核心没有这一面时按钮就不该出现。
 */
describe('连接交易账户', () => {
  it('页头按钮请求打开偏好对话框的交易账户页', async () => {
    const open = vi.fn();
    const host = makeHost({
      investPatch: {
        features: ['windowType', 'nav', 'preferences'],
        preferences: {
          open,
          close: vi.fn(),
          getSnapshot: () => ({ open: false, tab: 'general' }),
          subscribe: () => () => undefined,
        },
      },
    });
    apply(host.ctx as never);
    const entry = host.navEntries.find((one) => one['id'] === ASSET_NAV_ID);
    expect(entry).toBeDefined();

    const view = mount(createElement(entry!['component'] as never, { t: (key: string) => key, seat: 'main' }));
    const button = view.query('[data-testid="asset-connect-account"]') as HTMLElement | null;
    expect(button).not.toBeNull();

    await flush(() => { button?.click(); });
    expect(open).toHaveBeenCalledWith('trading', 'main');
    await settle();
    view.unmount();
  });

  it('核心没有偏好请求面时不画按钮', async () => {
    const host = makeHost();
    apply(host.ctx as never);
    const entry = host.navEntries.find((one) => one['id'] === ASSET_NAV_ID);
    const view = mount(createElement(entry!['component'] as never, { t: (key: string) => key }));
    await settle();
    expect(view.query('[data-testid="asset-connect-account"]')).toBeNull();
    view.unmount();
  });
});
