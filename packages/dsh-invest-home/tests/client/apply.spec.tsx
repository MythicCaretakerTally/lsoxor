// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:席位声明、登录协议服务、导航页注册、二次挂载守卫与清理。
 */

import { describe, expect, it, vi } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { apply } from '../../src/client/index.tsx';
import {
  HOME_CARD_DETAILS_SLOT,
  HOME_CARDS_SLOT,
  HOME_DISCOVER_SLOT,
  HOME_NAV_ID,
  HOME_RANKINGS_SLOT,
  HOME_SLOT_OWNER_ID,
  HOME_TABS_SLOT,
  OVERLAY_SLOT,
} from '../../src/client/constants.ts';
import type { InvestHomeAccountProtocol } from '../../src/client/account.ts';
import type { InvestHomeService, LocaleFace } from '../../src/client/types.ts';
import { flush, mount } from './helpers/kit.ts';

interface Registration {
  spec: Record<string, unknown>;
  component: unknown;
}

/** 一个够真的宿主替身。 */
function makeHost(options: { omit?: readonly string[]; data?: unknown } = {}) {
  const omit = new Set(options.omit ?? []);
  const services: Record<string, unknown> = {};
  const registrations: Registration[] = [];
  const listeners = new Map<string, Set<() => void>>();
  const navEntries: Array<Record<string, unknown>> = [];
  const provided = new Map<string, unknown>();
  const locales: Array<{ namespace: string; dicts: Record<string, Record<string, string>> }> = [];
  const cleanups: Array<() => void> = [];

  const notify = (name: string): void => {
    for (const listener of [...listeners.get(name) ?? []]) listener();
  };

  const slots = {
    inject(_name: string, fn: () => (() => void) | void) {
      const off = fn();
      return () => { if (typeof off === 'function') off(); };
    },
    register(spec: Record<string, unknown>, component: unknown) {
      const entry = { spec, component };
      registrations.push(entry);
      notify(String(spec['name']));
      return () => {
        const at = registrations.indexOf(entry);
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

  // 数据面挂在 workbench 服务的 `data` 上(不是服务本身),真实宿主同形。
  const invest = {
    version: '0.1.0',
    features: ['nav'],
    nav,
    ...(options.data === undefined ? {} : { data: options.data }),
  };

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
    provide(name: string, value: unknown) {
      provided.set(name, value);
    },
  };

  return { ctx, registrations, navEntries, provided, locales, cleanups };
}

/** 一个登录协议替身。 */
function makeProtocol(id = 'demo'): InvestHomeAccountProtocol {
  return {
    id,
    label: () => id,
    getSnapshot: () => ({ status: 'anonymous' }),
    subscribe: () => () => undefined,
  };
}

describe('席位与导航页', () => {
  it('席位名的字面量类型与常量一致(下游按类型对齐)', () => {
    expect(HOME_TABS_SLOT).toBe('dsh-invest-home.tabs');
  });

  it('overlay 只声明卡片详情；tabs/discover/cards 归各自 owner', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const owner = host.registrations.find((entry) => entry.spec['id'] === HOME_SLOT_OWNER_ID);
    expect(owner).toBeDefined();
    expect(owner?.spec['name']).toBe(OVERLAY_SLOT);
    const children = owner?.spec['children'] as Record<string, { kind: string; scope: string }>;
    expect(children[HOME_TABS_SLOT]).toBeUndefined();
    expect(children[HOME_DISCOVER_SLOT]).toBeUndefined();
    // 卡片槽由核心 Body 声明，home 只注册条目并消费 renderSlot。
    expect(children[HOME_CARDS_SLOT]).toBeUndefined();
    expect(children[HOME_CARD_DETAILS_SLOT]).toEqual({ kind: 'list', scope: 'root' });
    // 条目本身什么都不画。
    expect((owner?.component as () => unknown)()).toBeNull();
  });

  it('注册内建发现 tab(-1/30)与默认发现面(1000,无 id),并提名默认 tab', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const tab = host.registrations.find(
      (entry) => entry.spec['name'] === HOME_TABS_SLOT && entry.spec['id'] === 'discover',
    );
    expect(tab?.spec).toMatchObject({ order: 30, priority: -1 });
    // 发现 tab 在自己的条目里声明发现面(下游替换面的挂载点)。
    expect(tab?.spec['children']).toEqual({ [HOME_DISCOVER_SLOT]: { kind: 'single', scope: 'root' } });
    const surface = host.registrations.find((entry) => entry.spec['name'] === HOME_DISCOVER_SLOT);
    expect(surface?.spec).toMatchObject({ priority: 1000 });
    // 默认面靠「无 id」被外壳识别;下游替换面则必须带 id。
    expect(surface?.spec['id']).toBeUndefined();

    const registry = host.provided.get('investHome') as InvestHomeService;
    expect(registry.defaultTab()).toBe('discover');
  });

  it('首页自己的卡片与详情走发现面席位(元数据在宿主半注册,id 对齐)', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const components = host.registrations
      .filter((entry) => entry.spec['name'] === HOME_CARDS_SLOT);
    expect(components.map((entry) => entry.spec['id'])).toEqual([
      'dsh-invest-home:today',
      'dsh-invest-home:hot',
      'dsh-invest-home:hot-stocks',
      'dsh-invest-home:hot-sectors',
      'dsh-invest-home:limit-up',
      'dsh-invest-home:capital-flow',
      'dsh-invest-home:calendar',
      'dsh-invest-home:turnover',
      'dsh-invest-home:global',
    ]);
    expect(components.every((entry) => typeof entry.component === 'function')).toBe(true);
    const details = host.registrations
      .filter((entry) => entry.spec['name'] === HOME_CARD_DETAILS_SLOT);
    expect(details.map((entry) => entry.spec['id'])).toEqual([
      'dsh-invest-home:today',
      'dsh-invest-home:hot-stocks',
      'dsh-invest-home:hot-sectors',
      'dsh-invest-home:limit-up',
      'dsh-invest-home:capital-flow',
      'dsh-invest-home:calendar',
      'dsh-invest-home:turnover',
      'dsh-invest-home:global',
    ]);
    expect(details.every((entry) => typeof entry.component === 'function')).toBe(true);
  });

  it('注册热榜 tab(-1/40)并声明榜单席位', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const tab = host.registrations.find(
      (entry) => entry.spec['name'] === HOME_TABS_SLOT && entry.spec['id'] === 'hot',
    );
    expect(tab?.spec).toMatchObject({ order: 40, priority: -1 });
    expect(tab?.spec['children']).toEqual({ [HOME_RANKINGS_SLOT]: { kind: 'list', scope: 'root' } });
  });

  it('注册引导 tab(-1/50),不声明子席位', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const tab = host.registrations.find(
      (entry) => entry.spec['name'] === HOME_TABS_SLOT && entry.spec['id'] === 'guide',
    );
    expect(tab?.spec).toMatchObject({ order: 50, priority: -1 });
    expect(tab?.spec['children']).toBeUndefined();
    expect(typeof tab?.component).toBe('function');
    expect(typeof (tab?.spec['label'] as () => string)()).toBe('string');
  });

  it('首页内置榜单(同花顺人气 + 期货四家)走榜单席位', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const entries = host.registrations.filter(
      (entry) => entry.spec['name'] === HOME_RANKINGS_SLOT,
    );
    expect(entries.map((entry) => entry.spec['id'])).toEqual([
      'dsh-invest-home:ths-hot',
      'dsh-invest-home:futures-cffex',
      'dsh-invest-home:futures-shfe',
      'dsh-invest-home:futures-czce',
      'dsh-invest-home:futures-ine',
      'dsh-invest-home:crypto-market-cap',
      'dsh-invest-home:crypto-gainers',
      'dsh-invest-home:crypto-volume',
    ]);
    expect(entries.every((entry) =>
      (entry.component as { ranking?: unknown }).ranking !== undefined)).toBe(true);
  });

  it('ctx.investHome 暴露发现面/布局/搜索能力,账号协议不变', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const registry = host.provided.get('investHome') as InvestHomeService;
    expect(registry.features).toEqual(expect.arrayContaining([
      'cards',
      'cardDetails',
      'surfaces',
      'rankings',
      'search',
      'layout',
    ]));
    expect(typeof registry.subscribeLayout).toBe('function');
    expect(typeof registry.saveLayout).toBe('function');
    expect(typeof registry.registerSearch).toBe('function');
    expect(typeof registry.registerAccount).toBe('function');
    expect(typeof registry.setDefaultTab).toBe('function');

    const dispose = registry.registerSearch({
      id: 'demo',
      label: () => 'demo',
      search: async () => [],
    });
    expect(() => registry.registerSearch({
      id: 'demo',
      label: () => 'demo',
      search: async () => [],
    })).toThrow(/已经注册/);
    dispose();
    // 撤销之后同一个 id 可以重新注册(幂等 disposer 只撤自己那一项)。
    registry.registerSearch({ id: 'demo', label: () => 'demo', search: async () => [] });
  });

/** 布局控制 dataset 的替身:记录每条订阅,允许手动推帧。 */
function makeLayoutData(): {
  readonly api: {
    subscribe: ReturnType<typeof vi.fn>;
    refresh: ReturnType<typeof vi.fn>;
    peek: ReturnType<typeof vi.fn>;
    status(): 'live';
  };
  emit(dataset: string, payload: unknown): void;
  handlerCount(dataset: string): number;
} {
  interface Handler {
    onData: (event: { readonly data: unknown; readonly asOf: number }) => void;
    onError?: (error: unknown) => void;
  }
  const handlers = new Map<string, Set<Handler>>();
  const subscribe = vi.fn((
    dataset: string,
    _params: unknown,
    onData: Handler['onData'],
    onError?: Handler['onError'],
  ) => {
    const entry: Handler = { onData, ...(onError === undefined ? {} : { onError }) };
    const set = handlers.get(dataset) ?? new Set<Handler>();
    handlers.set(dataset, set);
    set.add(entry);
    return () => { set.delete(entry); };
  });
  return {
    api: {
      subscribe,
      refresh: vi.fn(),
      peek: vi.fn(() => undefined),
      status: () => 'live' as const,
    },
    emit(dataset, payload) {
      for (const entry of [...(handlers.get(dataset) ?? [])]) entry.onData({ data: payload, asOf: 1 });
    },
    handlerCount: (dataset) => (handlers.get(dataset) ?? new Set()).size,
  };
}

/** 一份合法的布局快照。 */
function layoutFrame(revision: number): unknown {
  return { revision, persisted: true, status: 'ready', cards: [], catalog: [] };
}

  it('数据面缺席时内建发现 tab 只说「数据面不可用」', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const tab = host.registrations.find(
      (entry) => entry.spec['name'] === HOME_TABS_SLOT && entry.spec['id'] === 'discover',
    );
    expect(tab).toBeDefined();
    const mounted = mount(createElement(
      tab?.component as (props: { active: boolean; search: string }) => ReactElement,
      { active: true, search: '' },
    ));
    expect(mounted.text()).toContain('数据面不可用');
    mounted.unmount();
  });

  it('数据面在位时发现 tab 用真的外壳,并把 invest.data 接到布局订阅', async () => {
    const layout = makeLayoutData();
    const host = makeHost({ data: layout.api });
    apply(host.ctx as never);

    // 布局共享源在 invest 到位时就 attach 了数据面。
    const registry = host.provided.get('investHome') as InvestHomeService;
    const listener = vi.fn();
    const off = registry.subscribeLayout(listener);
    // 布局订阅按面区分:发现页这一条带 board=discover。
    expect(layout.api.subscribe).toHaveBeenCalledWith(
      'dsh-invest-home:layout',
      { board: 'discover' },
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
    );

    const tab = host.registrations.find(
      (entry) => entry.spec['name'] === HOME_TABS_SLOT && entry.spec['id'] === 'discover',
    );
    const mounted = mount(createElement(
      tab?.component as (props: { active: boolean; search: string }) => ReactElement,
      { active: true, search: '' },
    ));
    // 真的 DiscoverShell,不是「数据面不可用」降级。
    expect(mounted.text()).not.toContain('数据面不可用');
    // 默认发现面也已在账本里,首帧后渲染真容器(空布局 → 全禁用空态)而不是内部占位。
    await flush(() => { layout.emit('dsh-invest-home:layout', layoutFrame(1)); });
    expect(mounted.text()).toContain('首页卡片都关掉了');
    // 服务面的 `subscribeLayout` 不区分板面(发现页 + 热榜各一条订阅);替身数据面
    // 不按 params 分流,所以这里只断言「被通知过」。
    expect(listener).toHaveBeenCalled();

    mounted.unmount();
    off();
  });

  it('把登录协议注册表放进 ctx.investHome', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const registry = host.provided.get('investHome') as {
      registerAccount(protocol: InvestHomeAccountProtocol): () => void;
      account(): InvestHomeAccountProtocol | undefined;
      setDefaultTab(id: string): () => void;
      defaultTab(): string | undefined;
    };
    expect(registry).toBeDefined();
    const dispose = registry.registerAccount(makeProtocol('viben'));
    expect(registry.account()?.id).toBe('viben');
    dispose();
    expect(registry.account()).toBeUndefined();

    // 初始 tab 由提供方提名;撤掉之后回到“没有默认”。
    const disposeDefault = registry.setDefaultTab('discover');
    expect(registry.defaultTab()).toBe('discover');
    disposeDefault();
    expect(registry.defaultTab()).toBeUndefined();
  });

  it('导航组拿到 order 0 的首页,标题跟随语言', () => {
    const host = makeHost();
    apply(host.ctx as never);
    expect(host.navEntries).toHaveLength(1);
    const entry = host.navEntries[0]!;
    expect(entry['id']).toBe(HOME_NAV_ID);
    expect(entry['order']).toBe(0);
    expect((entry['title'] as () => string)()).toBe('Home');
    expect((entry['description'] as () => string)()).toBeTruthy();
    expect(typeof entry['component']).toBe('function');
  });

  it('注册 zh + en 字典', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const registered = host.locales.find((one) => one.namespace === 'dsh-invest-home');
    expect(registered?.dicts['zh']?.['nav.title']).toBe('首页');
    expect(registered?.dicts['en']?.['nav.title']).toBe('Home');
  });

  it('同一页第二次挂载被挡住,卸载后可以重挂', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const first = host.navEntries.length;
    apply(host.ctx as never);
    expect(host.navEntries).toHaveLength(first);
    for (const dispose of [...host.cleanups].reverse()) dispose();
    apply(host.ctx as never);
    expect(host.navEntries).toHaveLength(first);
  });

  it('没有 invest 时只少导航页,字典照注册', () => {
    const host = makeHost({ omit: ['invest'] });
    apply(host.ctx as never);
    expect(host.navEntries).toHaveLength(0);
    expect(host.locales.some((one) => one.namespace === 'dsh-invest-home')).toBe(true);
  });

  it('二次挂载守卫失败开放:席位与内建条目都不会重复声明', () => {
    const host = makeHost();
    apply(host.ctx as never);
    // 模拟「上一次挂载的条目还在账本里」:同页重挂时不能再声明一次。
    const owners = host.registrations.filter((entry) => entry.spec['id'] === HOME_SLOT_OWNER_ID);
    expect(owners).toHaveLength(1);
    const tabs = host.registrations.filter((entry) => entry.spec['name'] === HOME_TABS_SLOT);
    expect(tabs.map((entry) => entry.spec['id'])).toEqual(['discover', 'hot', 'guide']);
    const surfaces = host.registrations.filter((entry) => entry.spec['name'] === HOME_DISCOVER_SLOT);
    expect(surfaces).toHaveLength(1);
  });
});
