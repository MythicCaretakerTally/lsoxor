// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:席位声明、首批条目、导航页与清理。
 */

import { describe, expect, it, vi } from 'vitest';
import { apply } from '../../src/client/index.tsx';
import {
  ME_ITEMS_SLOT,
  ME_NAV_ID,
  ME_NAV_ORDER,
  ME_PAGE_ABOUT,
  ME_PAGE_DIAGNOSTICS,
  ME_SLOT_OWNER_ID,
  OVERLAY_SLOT,
} from '../../src/client/constants.ts';
import type { InvestPagesApi, InvestUpdateFace } from 'dsh-invest/client/service';
import { meEntryOf, readMeStatus } from '../../src/entries.ts';

/** 一条席位注册。 */
interface Registration {
  spec: Record<string, unknown>;
  component: unknown;
}

/** 一个够真的宿主替身。 */
function makeHost(options: { omitNav?: boolean; omitPages?: boolean; omitPluginNavigation?: boolean; failPages?: readonly string[]; update?: InvestUpdateFace } = {}) {
  const registrations: Registration[] = [];
  const listeners = new Map<string, Set<() => void>>();
  const navEntries: Array<Record<string, unknown>> = [];
  const pageRegistrations = new Map<string, unknown>();
  const locales: Array<{ namespace: string; dicts: Record<string, Record<string, string>> }> = [];
  const cleanups: Array<() => void> = [];
  const opened = vi.fn();

  const notify = (name: string): void => {
    for (const listener of [...listeners.get(name) ?? []]) listener();
  };

  const slots = {
    inject(_name: string, fn: () => (() => void) | void) {
      const off = fn();
      return () => { if (typeof off === 'function') off(); };
    },
    register(spec: Record<string, unknown>, component: unknown) {
      registrations.push({ spec, component });
      notify(String(spec['name']));
      return () => {
        const at = registrations.findIndex((entry) => entry.spec === spec);
        if (at >= 0) registrations.splice(at, 1);
        notify(String(spec['name']));
      };
    },
    entries(name: string) {
      return registrations
        .filter((entry) => entry.spec['name'] === name)
        .map((entry) => ({ options: entry.spec, component: entry.component }));
    },
    subscribe(name: string, listener: () => void) {
      const set = listeners.get(name) ?? new Set<() => void>();
      listeners.set(name, set);
      set.add(listener);
      return () => { set.delete(listener); };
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

  const pages = {
    register(registration: { kind: string }) {
      if (options.failPages?.includes(registration.kind) === true) throw new Error(`page ${registration.kind} unavailable`);
      if (pageRegistrations.has(registration.kind)) throw new Error(`duplicate page ${registration.kind}`);
      pageRegistrations.set(registration.kind, registration);
      return () => { pageRegistrations.delete(registration.kind); };
    },
    open: opened,
    back: vi.fn(() => true),
    closeAll: vi.fn(),
    top: () => undefined,
    stack: () => [],
    subscribe: () => () => undefined,
    registration: (kind: string) => pageRegistrations.get(kind),
    retainSeat: () => () => undefined,
    setSeat: () => undefined,
    seat: () => 'tab' as const,
    hasSeat: () => true,
  };

  const locale = {
    register(namespace: string, dicts: Record<string, Record<string, string>>) {
      locales.push({ namespace, dicts });
      return () => undefined;
    },
    bind: () => (key: string) => key,
    getSnapshot: () => ({ active: 'en' }),
    subscribe: () => () => undefined,
  };

  const invest: Record<string, unknown> = {
    version: '0.1.0',
    features: ['nav', 'pages', 'update'],
    ...(options.omitNav === true ? {} : { nav }),
    ...(options.omitPages === true ? {} : { pages }),
    ...(options.update === undefined ? {} : { update: options.update }),
    report: vi.fn(),
  };

  const pluginNavigation = { openBundle: vi.fn() };

  const services: Record<string, unknown> = {
    invest,
    locale,
    ...(options.omitPluginNavigation === true ? {} : { pluginNavigation }),
  };

  const ctx = {
    slots,
    effect(fn: () => (() => void) | void) {
      const off = fn();
      if (typeof off === 'function') cleanups.push(off);
    },
    inject(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => (() => void) | void) {
      for (const dep of deps) {
        if (!(dep in services)) return undefined;
      }
      const off = fn({ get: (name: string) => services[name] });
      if (typeof off === 'function') cleanups.push(off);
      return undefined;
    },
    provide: vi.fn(),
  };

  return {
    ctx,
    registrations,
    navEntries,
    pageRegistrations,
    locales,
    cleanups,
    opened,
    pages,
    nav,
  };
}

/** 一个更新面替身。 */
function makeUpdate(): InvestUpdateFace {
  let state = {
    phase: 'available' as const,
    allowed: true,
    channel: 'latest' as const,
    channelWritable: true,
    channelSwitching: false,
    check: {
      check: {
        state: 'available' as const,
        bundle: { name: 'dsh-invest-workbench', installed: '0.2.0' },
        latest: '0.2.1',
      },
      channel: 'latest' as const,
      checkedAt: 0,
      cached: false,
    },
  };
  return {
    subscribe: () => () => undefined,
    getSnapshot: () => state,
    check: async () => undefined,
    start: async () => undefined,
    setChannel: async () => undefined,
    dismiss: () => undefined,
    setAllowed: () => undefined,
    dispose: () => { state = { ...state }; },
  };
}

describe('浏览器半入口', () => {
  it('声明条目席位(挂在 shell.overlay 的空条目上)', () => {
    const host = makeHost();
    apply(host.ctx);
    const owner = host.registrations.find((entry) => entry.spec['id'] === ME_SLOT_OWNER_ID);
    expect(owner?.spec['name']).toBe(OVERLAY_SLOT);
    expect(owner?.spec['children']).toEqual({ [ME_ITEMS_SLOT]: { kind: 'list', scope: 'root' } });
  });

  it('导航组里注册「我的」,排在策略之后', () => {
    const host = makeHost();
    apply(host.ctx);
    expect(host.navEntries.map((entry) => entry['id'])).toEqual([ME_NAV_ID]);
    const entry = host.navEntries[0]!;
    expect(entry['order']).toBe(ME_NAV_ORDER);
    expect((entry['title'] as () => string)()).toBe('Me');
    expect(typeof entry['component']).toBe('function');
  });

  it('首批三条条目走公开席位路径,priority 1000 让所属插件接管', () => {
    const host = makeHost();
    apply(host.ctx);
    const items = host.registrations.filter((entry) => entry.spec['name'] === ME_ITEMS_SLOT);
    expect(items.map((entry) => entry.spec['id'])).toEqual([
      'settings', 'about', 'diagnostics',
    ]);
    for (const item of items) expect(item.spec['priority']).toBe(1000);
    for (const item of items) expect(meEntryOf(item.component)?.section).toBe('builtin');
    const settings = items.find((item) => item.spec['id'] === 'settings');
    expect(meEntryOf(settings?.component)?.target).toEqual({ kind: 'plugin', packageName: 'dsh-invest-workbench' });
  });

  it('两个自带二级页注册进核心页面栈', () => {
    const host = makeHost();
    apply(host.ctx);
    expect([...host.pageRegistrations.keys()].sort()).toEqual([
      ME_PAGE_ABOUT, ME_PAGE_DIAGNOSTICS,
    ].sort());
  });

  it('更新面到位后「更新与关于」的状态源可读', () => {
    const host = makeHost({ update: makeUpdate() });
    apply(host.ctx);
    const about = host.registrations.find((entry) => entry.spec['id'] === 'about');
    const descriptor = meEntryOf(about?.component);
    expect(readMeStatus(descriptor?.status)).toEqual({ text: 'New version v0.2.1', tone: 'alert' });
  });

  it('注入 locale 时注册双语字典', () => {
    const host = makeHost();
    apply(host.ctx);
    expect(host.locales.map((entry) => entry.namespace)).toContain('dsh-invest-me');
    const dicts = host.locales[0]!.dicts;
    expect(dicts['zh']?.['nav.title']).toBe('我的');
    expect(dicts['en']?.['nav.title']).toBe('Me');
  });

  it('同页重复 apply 不重复注册', () => {
    const host = makeHost();
    apply(host.ctx);
    const navCount = host.navEntries.length;
    const itemCount = host.registrations.filter((entry) => entry.spec['name'] === ME_ITEMS_SLOT).length;
    apply(host.ctx);
    expect(host.navEntries).toHaveLength(navCount);
    expect(host.registrations.filter((entry) => entry.spec['name'] === ME_ITEMS_SLOT)).toHaveLength(itemCount);
  });

  it('缺少 nav 只降级;缺少 pages 时只留下插件详情条目', () => {
    const host = makeHost({ omitNav: true, omitPages: true });
    apply(host.ctx);
    expect(host.navEntries).toHaveLength(0);
    expect(host.pageRegistrations.size).toBe(0);
    expect(host.registrations.filter((entry) => entry.spec['name'] === ME_ITEMS_SLOT).map((entry) => entry.spec['id'])).toEqual(['settings']);
  });

  it('插件详情导航缺席时不注册「设置」条目', () => {
    const host = makeHost({ omitPluginNavigation: true });
    apply(host.ctx);
    expect(host.registrations.filter((entry) => entry.spec['name'] === ME_ITEMS_SLOT).map((entry) => entry.spec['id'])).toEqual([
      'about', 'diagnostics',
    ]);
  });

  it('页面 kind 没注册成功时,对应条目不出现', () => {
    const host = makeHost({ failPages: [ME_PAGE_ABOUT] });
    apply(host.ctx);
    expect(host.pageRegistrations.has(ME_PAGE_ABOUT)).toBe(false);
    expect(host.registrations.filter((entry) => entry.spec['name'] === ME_ITEMS_SLOT).map((entry) => entry.spec['id'])).toEqual([
      'settings', 'diagnostics',
    ]);
  });

  it('卸载时撤掉导航页、条目与二级页', () => {
    const host = makeHost();
    apply(host.ctx);
    expect(host.navEntries).toHaveLength(1);
    for (const cleanup of host.cleanups.splice(0).reverse()) cleanup();
    expect(host.navEntries).toHaveLength(0);
    expect(host.registrations.filter((entry) => entry.spec['name'] === ME_ITEMS_SLOT)).toHaveLength(0);
    expect(host.pageRegistrations.size).toBe(0);
  });
});
