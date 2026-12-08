// free signals: https://194-242-56-10.sslip.io/m/gh
// @vitest-environment jsdom
/**
 * 插件页上的三块投资贡献:头部动作、workbench 无卡片总览、provider 行页。
 *
 * 这一支钉住四件事:
 *  1. 按钮只在该去的时候画(subject 含内核行、包已启用、真的有 layout 能力);
 *  2. 16 个 provider × 两种宿主组合的行页 key 都登记了,没有配置后端的源也有页;
 *  3. 总览是一行摘要 + 七个分组行,没有卡片;读取失败有可重试说明;
 *  4. 行页只画这个包的配置视图;没有字段的源给覆盖 / 状态 / 文档,而不是空页。
 * @module tests/client/plugin-page
 */

import { createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import {
  OpenInvestAction,
  ProviderRowPage,
  PluginSummary,
  WORKBENCH_BUNDLE,
  createOpenInvest,
  installPluginPage,
  type OpenInvestSeat,
  type PluginPageBindings,
} from '../../src/client/plugin-page.tsx';
import {
  ALL_PROVIDER_PACKAGES,
  CONFIGURABLE_PROVIDERS,
  PROVIDER_CATALOG,
  WORKBENCH_COMPONENTS,
} from '../../src/client/provider-catalog.ts';
import { ProviderBadges, ProviderDetailSection } from '../../src/client/plugin-detail.tsx';
import type { RowToggleSeat } from '../../src/client/row-toggle.ts';
import { createLocaleSource, type LocaleSource } from '../../src/client/locale-source.ts';
import { createInvestSettings, type InvestSettingsStore } from '../../src/client/settings.ts';
import { DICT_EN, interpolate } from '../../src/client/i18n.ts';
import type { ProviderConfigApi, ProviderConfigList } from '../../src/client/provider-config-api.ts';
import type { ProviderStatusApi } from '../../src/client/provider-status-api.ts';
import type { ProviderStatusList } from '../../src/shared/provider-status.ts';
import type { ProviderConfigView } from '../../src/shared/provider-config.ts';
import type { ClientCtx } from '../../src/client/types.ts';
import type { WebSocketLike } from '../../src/client/channel/client.ts';
import { mountShell, type FetchLike } from '../../src/client/shell.ts';
import { setSessionId } from '../../src/client/session.ts';
import { PATH_STORAGE_KEY, pathStorageKey, readLastPath, writeLastPath } from '../../src/client/path-storage.ts';
import { DEFAULT_PREFS } from '../../src/shared/prefs.ts';
import { TestCtx, TestLocale } from './helpers/harness.ts';
import { flush, mount, type Mounted } from './helpers/kit.ts';

const PROVIDER = 'dsh-invest-provider-binance';
const NO_CONFIG = 'dsh-invest-provider-sse';

/** 英文文案(TestLocale 默认 en);按字典 key 取,改文案不用改断言。 */
const copy = (key: keyof typeof DICT_EN, params?: Record<string, string | number>): string =>
  interpolate(DICT_EN[key], params);

afterEach(() => {
  document.body.innerHTML = '';
  setSessionId(undefined);
  localStorage.clear();
});

/** 语言面:真 TestLocale,只用来给 `t` 一个来源。 */
function localeOf(): LocaleSource {
  const source = createLocaleSource();
  source.set(new TestLocale());
  return source;
}

/** 可观察的「能不能打开」座位。 */
function seatOf(initial = true): OpenInvestSeat & { openCalls: number; set(next: boolean): void } {
  let open = initial;
  const listeners = new Set<() => void>();
  const seat = {
    openCalls: 0,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => open,
    open() { seat.openCalls += 1; },
    set(next: boolean) {
      open = next;
      for (const listener of [...listeners]) listener();
    },
  };
  return seat;
}

/** 一份 provider 视图。 */
function viewOf(id: string, plugin: string, overrides: Partial<ProviderConfigView> = {}): ProviderConfigView {
  return {
    id,
    label: { zh: id, en: id },
    plugin,
    fields: [
      { key: 'apiKey', label: { zh: 'API Key', en: 'API Key' }, kind: 'secret', env: 'DEMO_KEY' },
    ],
    values: {},
    secrets: { apiKey: { configured: false } },
    configured: false,
    writable: true,
    ...overrides,
  };
}

/** provider 配置客户端替身。 */
function apiOf(views: readonly ProviderConfigView[], failure?: string): ProviderConfigApi & { writes: unknown[] } {
  const writes: unknown[] = [];
  const state = [...views];
  return {
    writes,
    list: async (): Promise<ProviderConfigList> => {
      if (failure !== undefined) throw new Error(failure);
      return { providers: [...state], errors: [] };
    },
    read: async (id: string) => {
      const found = state.find((entry) => entry.id === id);
      if (found === undefined) throw new Error('missing');
      return found;
    },
    write: async (id, values) => {
      writes.push({ id, values });
      const index = state.findIndex((entry) => entry.id === id);
      const found = index >= 0 ? state[index]! : viewOf(id, 'x');
      const next: ProviderConfigView = {
        ...found,
        configured: true,
        secrets: { ...found.secrets, apiKey: { configured: true, masked: '••••test' } },
      };
      if (index >= 0) state[index] = next;
      return next;
    },
  };
}

/** provider 状态客户端替身。 */
function statusOf(list: ProviderStatusList): ProviderStatusApi {
  return { list: async () => list };
}

/** 一份状态表条目。 */
function entryOf(
  packageName: string,
  options: {
    configured?: boolean;
    configs?: readonly string[];
    venues?: readonly string[];
    datasets?: readonly string[];
    charts?: number;
    watchlist?: number;
    health?: ProviderStatusList['providers'][number]['health'];
  } = {},
): ProviderStatusList['providers'][number] {
  return {
    package: packageName,
    venues: [...(options.venues ?? ['binance'])],
    configs: [...(options.configs ?? ['binance'])],
    datasets: [...(options.datasets ?? [])],
    configured: options.configured ?? true,
    writable: true,
    inUse: { charts: options.charts ?? 0, watchlist: options.watchlist ?? 0 },
    ...(options.health === undefined ? {} : { health: options.health }),
  };
}

/** 只有一份条目的状态表。 */
function statusWith(
  packageName: string,
  venues: readonly string[],
  options: { configured?: boolean; configs?: readonly string[]; datasets?: readonly string[]; charts?: number; watchlist?: number; health?: ProviderStatusList['providers'][number]['health'] } = {},
): ProviderStatusList {
  return {
    revision: 1,
    providers: [entryOf(packageName, { ...options, venues, configs: options.configs ?? ['x'] })],
    errors: [],
  };
}

/** 组件需要的绑定。 */
function bindingsOf(overrides: Partial<PluginPageBindings> = {}): PluginPageBindings {
  return {
    localeSource: localeOf(),
    settings: createInvestSettings(),
    open: seatOf(),
    // 场景段有自己的用例；这里给一个空替身，避免插件页测试去发真实请求。
    scenes: { list: async () => ({ scenes: [], mode: 'auto' }), setExcluded: async () => {}, setPinned: async () => {} },
    ...overrides,
  };
}

/** 只改一项偏好的设置 store。 */
function settingsWith(patch: { pinToSidebar?: boolean }): InvestSettingsStore {
  return {
    subscribe: () => () => { /* 本用例不改偏好 */ },
    getSnapshot: () => ({ ...DEFAULT_PREFS, status: 'ready', writable: true, ...patch }),
    attach: () => () => { /* 不接宿主 */ },
    set: async () => { /* 不写 */ },
  };
}

/** 静默 socket:这一页不开数据流,只需要壳能建起来。 */
class SilentSocket implements WebSocketLike {
  private readonly listeners = new Map<string, Array<(event: unknown) => void>>();

  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  send(): void { /* 本用例不上行 */ }

  close(): void { /* 同上 */ }
}

/** 挂一个壳(它的单例会被 `createOpenInvest` 读到)。 */
function withShell(): ReturnType<typeof mountShell> {
  const fetchImpl: FetchLike = async () => ({
    ok: true,
    status: 200,
    json: async () => ({}),
    text: async () => '{}',
  });
  return mountShell(new TestCtx(), {
    WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
    fetchImpl,
    log: { name: 'test', warn: () => { /* 断言行为,不断言日志 */ }, info: () => { /* 同上 */ }, error: () => { /* 同上 */ }, debug: () => { /* 同上 */ } },
  });
}

/** 一次性把组件挂起来并卸载。 */
function withView(element: ReactElement, check: (view: Mounted) => void | Promise<void>): void | Promise<void> {
  const view = mount(element);
  try {
    const result = check(view);
    if (result instanceof Promise) return result.finally(() => { view.unmount(); });
    view.unmount();
    return undefined;
  } catch (error) {
    view.unmount();
    throw error;
  }
}

/** 一个含内核行的 bundle subject。 */
function subjectOf(options: { enabled?: boolean; rows?: readonly { rowId: string; moduleName: string }[] } = {}): unknown {
  return {
    kind: 'bundle',
    pkg: {
      name: WORKBENCH_BUNDLE,
      enabled: options.enabled ?? true,
      rows: options.rows ?? [
        { rowId: 'dsh-invest', moduleName: 'dsh-invest' },
        { rowId: PROVIDER, moduleName: PROVIDER },
      ],
    },
  };
}

describe('打开投资按钮', () => {
  test('含内核行、已启用、能打开时出现', async () => {
    const bindings = bindingsOf();
    await withView(createElement(OpenInvestAction, { subject: subjectOf(), bindings }), (view) => {
      expect(view.query('button')).not.toBeNull();
      expect(view.text()).toContain(copy('pluginPage.openInvest'));
      (view.query('button') as HTMLButtonElement).click();
    });
  });

  test('没启用 / 不含内核行 / 打不开 都不画', async () => {
    const seat = seatOf();
    const bindings = bindingsOf({ open: seat });
    const cases: unknown[] = [
      subjectOf({ enabled: false }),
      subjectOf({ rows: [{ rowId: PROVIDER, moduleName: PROVIDER }] }),
      { kind: 'row', pkg: { name: WORKBENCH_BUNDLE, enabled: true, rows: [] } },
      undefined,
    ];
    for (const subject of cases) {
      await withView(createElement(OpenInvestAction, { subject, bindings }), (view) => {
        expect(view.query('button')).toBeNull();
      });
    }
    // 能力撤回:同一个组件重渲染后按钮消失。
    const view = mount(createElement(OpenInvestAction, { subject: subjectOf(), bindings }));
    expect(view.query('button')).not.toBeNull();
    await flush(() => { seat.set(false); });
    expect(view.query('button')).toBeNull();
    view.unmount();
  });

  test('点击走座位,不是自己发明导航', async () => {
    const seat = seatOf();
    await withView(createElement(OpenInvestAction, { subject: subjectOf(), bindings: bindingsOf({ open: seat }) }), (view) => {
      (view.query('button') as HTMLButtonElement).click();
    });
    expect(seat.openCalls).toBe(1);
  });
});

describe('插件详情页：徽章与注册内容', () => {
  /** 一个 provider 行的 subject（row id === 包名）。 */
  const rowOf = (packageName: string): unknown => ({
    kind: 'row',
    pkg: { name: WORKBENCH_BUNDLE, enabled: true, rows: [{ rowId: packageName, moduleName: packageName }] },
    row: { rowId: packageName, moduleName: packageName, enabled: true },
  });

  test('bundle 页：源数 / 运行数 / 需配置数', async () => {
    const bindings = bindingsOf({
      providerStatus: statusOf({
        revision: 1,
        providers: [
          entryOf('dsh-invest-provider-fmp', { configured: false, configs: ['fmp'] }),
          entryOf('dsh-invest-provider-sse', { configs: [], venues: ['sse'] }),
          entryOf('dsh-invest-provider-tushare', { configured: true, configs: ['tushare'], datasets: ['tushare:daily-basic'] }),
        ],
        errors: [],
      }),
    });
    await withView(createElement(ProviderBadges, { subject: subjectOf(), bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('pluginBadge.sources', { count: 61 }));
      // 3 个在状态表里 + Viben（只做首页，永远不在状态表里，但它是装好且在用的）。
      expect(view.text()).toContain(copy('pluginBadge.running', { count: 4 }));
      expect(view.text()).toContain(copy('pluginBadge.needConfig', { count: 1 }));
    });
  });

  test('provider 行页：已配置 + 行情源数 + 数据面数', async () => {
    const bindings = bindingsOf({
      providerStatus: statusOf({
        revision: 1,
        providers: [
          entryOf('dsh-invest-provider-tushare', {
            configured: true,
            configs: ['tushare'],
            venues: ['tushare.sh.stock', 'tushare.sz.stock', 'tushare.bj.stock'],
            datasets: ['tushare:daily-basic', 'tushare:financials'],
          }),
        ],
        errors: [],
      }),
    });
    await withView(createElement(ProviderBadges, { subject: rowOf('dsh-invest-provider-tushare'), bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('providerPage.statusConfigured'));
      expect(view.text()).toContain(copy('providerPage.statusVenues', { count: 3 }));
      expect(view.text()).toContain(copy('providerPage.statusDatasets', { count: 2 }));
    });
  });

  test('只有数据面的源：只数数据面，不画一行 0 个行情源', async () => {
    const bindings = bindingsOf({
      providerStatus: statusOf({
        revision: 1,
        providers: [
          entryOf('dsh-invest-provider-cnindex', { configs: [], venues: [], datasets: ['cnindex:csi-constituents', 'cnindex:cni-constituents', 'cnindex:index-valuation'] }),
        ],
        errors: [],
      }),
    });
    await withView(createElement(ProviderBadges, { subject: rowOf('dsh-invest-provider-cnindex'), bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('providerPage.statusDatasets', { count: 3 }));
      expect(view.text()).not.toContain(copy('providerPage.statusVenues', { count: 0 }));
      // 没有配置项就不该说「已配置/未配置」。
      expect(view.text()).not.toContain(copy('providerPage.statusNotConfigured'));
    });
  });

  test('状态表里没有这个包：说「未注册」，不画 0 个源', async () => {
    const bindings = bindingsOf({ providerStatus: statusOf({ revision: 1, providers: [], errors: [] }) });
    await withView(createElement(ProviderBadges, { subject: rowOf('dsh-invest-provider-fmp'), bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('pluginBadge.unregistered'));
      expect(view.text()).not.toContain(copy('pluginBadge.sources', { count: 26 }));
    });
  });

  test('只做首页的包（Viben）：说「首页应用」，不说「未注册」', async () => {
    // Viben 有账号登录与三个首页 tab，但**不注册** invest 数据面 —— 那是设计，不是「停了」。
    const bindings = bindingsOf({ providerStatus: statusOf({ revision: 1, providers: [], errors: [] }) });
    await withView(createElement(ProviderBadges, { subject: rowOf('dsh-invest-provider-viben'), bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('pluginBadge.appOnly'));
      expect(view.text()).not.toContain(copy('pluginBadge.unregistered'));
    });
  });

  test('不认领别人的 subject：官方插件页 / 别的 bundle / 非 provider 行', async () => {
    const bindings = bindingsOf();
    const strangers: unknown[] = [
      { kind: 'item', id: 'someone-else' },
      { kind: 'bundle', pkg: { name: 'dsh-invest-home' } },
      { kind: 'row', pkg: { name: 'dsh-invest-home' }, row: { rowId: 'dsh-invest-home', moduleName: 'x' } },
      undefined,
      {},
    ];
    for (const subject of strangers) {
      await withView(createElement(ProviderBadges, { subject, bindings }), (view) => {
        expect(view.text()).toBe('');
        expect(view.query('*')).toBeNull();
      });
      await withView(createElement(ProviderDetailSection, { subject, bindings }), (view) => {
        expect(view.text()).toBe('');
        expect(view.query('*')).toBeNull();
      });
    }
  });

  test('分区：把注册的 venue / dataset id 摊出来，并带最近失败', async () => {
    const bindings = bindingsOf({
      providerStatus: statusOf({
        revision: 1,
        providers: [
          entryOf('dsh-invest-provider-tushare', {
            venues: ['tushare.sh.stock'],
            datasets: ['tushare:daily-basic'],
            health: { lastError: { at: 1, venue: 'tushare.sh.stock', message: 'rate limited' } },
          }),
        ],
        errors: [],
      }),
    });
    await withView(createElement(ProviderDetailSection, { subject: rowOf('dsh-invest-provider-tushare'), bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('pluginSection.title'));
      expect(view.text()).toContain('tushare.sh.stock');
      expect(view.text()).toContain('tushare:daily-basic');
      expect(view.text()).toContain('rate limited');
    });
  });

  test('分区：bundle 页不重复总览（返回空）', async () => {
    const bindings = bindingsOf();
    await withView(createElement(ProviderDetailSection, { subject: subjectOf(), bindings }), (view) => {
      expect(view.text()).toBe('');
      expect(view.query('*')).toBeNull();
    });
  });
});

describe('安装', () => {
  test('登记头部动作、workbench 总览与 61 个 provider × 2 种组合的行页', () => {
    const ctx = new TestCtx();
    installPluginPage(ctx as unknown as ClientCtx, {
      localeSource: localeOf(),
      settings: createInvestSettings(),
      warn: () => { /* 诊断在这一层不断言 */ },
    });
    expect(ctx.slots.optionsOf('plugins.detail.actions')?.id).toBe('dsh-invest/open-invest');
    // 详情页的另外两个 list 席位：徽章与「注册内容」分区（每个源各按自己的情况画）。
    expect(ctx.slots.optionsOf('plugins.detail.badge')?.id).toBe('dsh-invest/provider-badges');
    expect(ctx.slots.optionsOf('plugins.detail.section')?.id).toBe('dsh-invest/provider-section');
    expect(ctx.slots.optionsOfKey('plugins.bundle.config', WORKBENCH_BUNDLE)?.key).toBe(WORKBENCH_BUNDLE);
    expect(ctx.slots.keysOf('plugins.row.config').sort()).toEqual(
      ALL_PROVIDER_PACKAGES.flatMap((name) => [`${WORKBENCH_BUNDLE}#${name}`, `${name}#${name}`]).sort(),
    );
    // 没有配置后端的源也有页：覆盖 / 状态 / 文档，而不是空页。
    expect(ctx.slots.keysOf('plugins.row.config')).toContain(`${WORKBENCH_BUNDLE}#${NO_CONFIG}`);
  });

  test('二次安装不重复登记', () => {
    const ctx = new TestCtx();
    const deps = {
      localeSource: localeOf(),
      settings: createInvestSettings(),
      warn: () => { /* 探测失败只报警 */ },
    };
    installPluginPage(ctx as unknown as ClientCtx, deps);
    installPluginPage(ctx as unknown as ClientCtx, deps);
    expect(ctx.slots.countOf('plugins.detail.actions')).toBe(1);
    expect(ctx.slots.keysOf('plugins.row.config')).toHaveLength(ALL_PROVIDER_PACKAGES.length * 2);
    ctx.disposeAll();
    expect(ctx.slots.countOf('plugins.detail.actions')).toBe(0);
  });

  test('layout 到达前不提供打开能力,到达后才提供', () => {
    withShell();
    const ctx = new TestCtx();
    const seat = createOpenInvest(ctx as unknown as ClientCtx, createInvestSettings(), () => { /* 不断言日志 */ });
    expect(seat.getSnapshot()).toBe(false);
    ctx.provide('layout', { selectPanel: () => { /* 记录在别的用例 */ } });
    expect(seat.getSnapshot()).toBe(true);
  });

  test('pinToSidebar 开着时切左栏面板,不导航', () => {
    withShell();
    const calls: Array<string | null> = [];
    const ctx = new TestCtx();
    const seat = createOpenInvest(ctx as unknown as ClientCtx, createInvestSettings(), () => { /* 同上 */ });
    ctx.provide('layout', { selectPanel: (id: string | null) => { calls.push(id); } });
    seat.open();
    expect(calls).toEqual(['dsh-invest']);
  });

  test('pinToSidebar 关着时回对话,并导航到当前会话上次那页', () => {
    const shell = withShell();
    const calls: Array<string | null> = [];
    const ctx = new TestCtx();
    const settings = settingsWith({ pinToSidebar: false });
    const seat = createOpenInvest(ctx as unknown as ClientCtx, settings, () => { /* 同上 */ });
    ctx.provide('layout', { selectPanel: (id: string | null) => { calls.push(id); } });
    shell.setPage('home', (() => null) as never);
    setSessionId('agent-a');
    writeLastPath('home', 'agent-a');
    seat.open();
    expect(calls).toEqual([null]);
    expect(shell.getSnapshot().path).toBe('home');
  });

  test('切 agent session 后打开投资,读的是新会话自己的页面', () => {
    const shell = withShell();
    const calls: Array<string | null> = [];
    const ctx = new TestCtx();
    const settings = settingsWith({ pinToSidebar: false });
    const seat = createOpenInvest(ctx as unknown as ClientCtx, settings, () => { /* 同上 */ });
    ctx.provide('layout', { selectPanel: (id: string | null) => { calls.push(id); } });
    shell.setPage('home', (() => null) as never);
    shell.setPage('strategy', (() => null) as never);
    writeLastPath('home', 'agent-a');
    writeLastPath('strategy', 'agent-b');

    setSessionId('agent-a');
    seat.open();
    expect(shell.getSnapshot().path).toBe('home');

    // 宿主切到工作区 B 的会话 b：插件页没有 tab 正文，模块级持有者会被更新。
    setSessionId('agent-b');
    seat.open();
    expect(calls).toEqual([null, null]);
    expect(shell.getSnapshot().path).toBe('strategy');
    // a 的记录不受影响，切回去仍然是 a 自己的页面。
    expect(readLastPath('agent-a')).toBe('home');
    expect(pathStorageKey('agent-a')).toBe(`${PATH_STORAGE_KEY}:agent-a`);
  });
});

describe('workbench 总览', () => {
  test('一行摘要 + 七个分组,没有卡片', async () => {
    const bindings = bindingsOf({
      providerStatus: statusOf({
        revision: 1,
        providers: [
          entryOf('dsh-invest-provider-binance', { configured: true, charts: 2 }),
          entryOf('dsh-invest-provider-fmp', { configured: false, configs: ['fmp'] }),
          entryOf('dsh-invest-provider-sse', { configured: true, configs: [] }),
          entryOf('dsh-invest-provider-ccxt', {
            configured: true,
            health: { lastSuccess: 100, lastError: { at: 200, message: '429', venue: 'ccxt' } },
          }),
        ],
        errors: [],
      }),
    });
    await withView(createElement(PluginSummary, { view: 'page', bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.query('.dsh-invest-board')).not.toBeNull();
      expect(view.text()).toContain(copy('pluginPage.boardTitle'));
      expect(view.text()).toContain(copy('pluginPage.boardLede'));
      expect(view.text()).toContain(copy('pluginPage.openInvest'));
      // 无卡片:不再出现设置卡片的容器类。
      expect(view.query('.dsh-invest-settings-group')).toBeNull();
      // 摘要:61 个源,4 个已注册 + Viben(只做首页),1 个需配置,1 个失败。
      expect(view.text()).toContain(copy('pluginPage.summarySources', { count: 61 }));
      expect(view.text()).toContain(copy('pluginPage.summaryRunning', { count: 5 }));
      expect(view.text()).toContain(copy('pluginPage.summaryNeedsConfig', { count: 1 }));
      expect(view.text()).toContain(copy('pluginPage.summaryFailed', { count: 1 }));
      // 七组都有标题;A 股组 8 个,加密组 3 个。
      for (const key of ['pluginGroup.aShare', 'pluginGroup.globalEquity', 'pluginGroup.crypto', 'pluginGroup.prediction', 'pluginGroup.news', 'pluginGroup.macro', 'pluginGroup.futures', 'pluginGroup.discovery', 'pluginGroup.workbench'] as const) {
        expect(view.text()).toContain(copy(key));
      }
      const shares = view.query('[data-group="a-share"]');
      expect(shares?.textContent).toContain(copy('pluginPage.groupEnabled', { on: 1, total: 13 }));
      const crypto = view.query('[data-group="crypto"]');
      expect(crypto?.textContent).toContain(copy('pluginPage.groupEnabled', { on: 2, total: 7 }));
      // 组件组只有总数（状态表不覆盖组件），且不列逐个组件。
      expect(view.query('[data-group="workbench"]')?.textContent).toContain(copy('pluginPage.componentsRowMeta'));
      expect(view.text()).toContain(copy('pluginPage.componentsRowTitle'));
      expect(view.text()).toContain(copy('pluginPage.groupCount', { count: 6 }));
    });
  });

  test('只做首页的包（Viben）在总览里是「首页应用」，不是「已关闭」', async () => {
    const bindings = bindingsOf({
      providerStatus: statusOf({ revision: 1, providers: [entryOf('dsh-invest-provider-fmp')], errors: [] }),
    });
    await withView(createElement(PluginSummary, { view: 'page', bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      const viben = view.query('[data-source="dsh-invest-provider-viben"]');
      expect(viben).not.toBeNull();
      expect(viben?.textContent).toContain(copy('pluginPage.stateAppOnly'));
      expect(viben?.textContent).not.toContain(copy('pluginPage.stateOff'));
      // 「发现 · 社区」组把它算作已启用（1/2），而不是 0/2。
      expect(view.query('[data-group="discovery"]')?.textContent)
        .toContain(copy('pluginPage.groupEnabled', { on: 1, total: 2 }));
    });
  });

  test('每个分组列出源行：状态、齿轮与开关', async () => {
    const seat = seatOf();
    const calls: Array<[string, boolean]> = [];
    const toggles: RowToggleSeat = {
      subscribe: () => () => { /* 本用例不改可用性 */ },
      getSnapshot: () => true,
      set: async (pkg, enabled) => { calls.push([pkg, enabled]); return { application: 'applied' }; },
    };
    const bindings = bindingsOf({
      open: seat,
      rowToggles: toggles,
      providerConfigs: apiOf([viewOf('mine', 'dsh-invest-provider-fmp')]),
      providerStatus: statusOf({
        revision: 1,
        providers: [
          entryOf('dsh-invest-provider-fmp', { configured: false, configs: ['fmp'] }),
          entryOf('dsh-invest-provider-sse', { configured: true, configs: [] }),
        ],
        errors: [],
      }),
    });
    await withView(createElement(PluginSummary, { view: 'page', bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      // 61 个源都画成行。
      expect(view.queryAll('[data-source]')).toHaveLength(61);
      expect(view.text()).toContain('FMP US equities');
      expect(view.text()).toContain(copy('pluginPage.stateNeedsConfig'));
      expect(view.text()).toContain(copy('pluginPage.stateRunning'));
      // 开关按行状态勾选；点一下写 false。
      const sw = view.query('[role="switch"][aria-label="FMP US equities / FX"]') as HTMLElement | null;
      expect(sw).not.toBeNull();
      expect(sw?.getAttribute('aria-checked')).toBe('true');
      await flush(() => { sw?.click(); });
      expect(calls).toEqual([['dsh-invest-provider-fmp', false]]);
      // 只有可配置的源有齿轮；点开是弹窗，不是空页。
      const gear = view.query('[aria-label="' + copy('pluginPage.configureSource', { source: 'FMP US equities / FX' }) + '"]') as HTMLButtonElement | null;
      expect(gear).not.toBeNull();
      expect(view.query('[aria-label="' + copy('pluginPage.configureSource', { source: 'SSE ETFs' }) + '"]')).toBeNull();
      // 齿轮打开宿主 Modal：状态/覆盖 + 同一份配置编辑器。
      await flush(() => { gear?.click(); });
      await flush(async () => { await Promise.resolve(); });
      const dialog = document.querySelector('[role="dialog"]');
      expect(dialog).not.toBeNull();
      expect(dialog?.textContent).toContain('API Key');
      expect(dialog?.textContent).toContain(copy('providerPage.coverage'));
    });
  });

  test('读取失败给可重试说明,重试后再读', async () => {
    let attempts = 0;
    const bindings = bindingsOf({
      providerStatus: {
        list: async () => {
          attempts += 1;
          if (attempts === 1) throw new Error('boom');
          return { revision: 1, providers: [entryOf(PROVIDER)], errors: [] };
        },
      },
    });
    await withView(createElement(PluginSummary, { view: 'page', bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('pluginPage.providersFailed', { message: 'boom' }));
      const retries = view.queryAll('button').filter((one) => one.textContent === copy('pluginPage.retry'));
      expect(retries.length).toBe(1);
      await flush(() => { (retries[0] as HTMLButtonElement).click(); });
      // 1 个在状态表里 + Viben（只做首页，不计状态表但算在跑）。
      expect(view.text()).toContain(copy('pluginPage.summaryRunning', { count: 2 }));
    });
  });

  test('还没读到状态时只画总数,不假装运行数', async () => {
    const bindings = bindingsOf({ providerStatus: { list: () => new Promise(() => { /* 永不落地 */ }) } });
    await withView(createElement(PluginSummary, { view: 'page', bindings }), (view) => {
      expect(view.text()).toContain(copy('pluginPage.summaryLoading'));
      expect(view.query('[data-group="crypto"]')?.textContent).toContain(copy('pluginPage.groupCount', { count: 7 }));
      expect(view.text()).not.toContain(copy('pluginPage.groupRunning', { count: 0 }));
    });
  });

  test('view 不是 page 时返回空', async () => {
    const bindings = bindingsOf();
    await withView(createElement(PluginSummary, { view: 'summary', bindings }), (view) => {
      expect(view.text()).toBe('');
    });
  });
});

describe('provider 行页', () => {
  test('有配置的源:只画这个包的视图,并给覆盖/能力/文档', async () => {
    const bindings = bindingsOf({
      providerConfigs: apiOf([
        viewOf('mine', PROVIDER, {
          configured: true,
          secrets: { apiKey: { configured: true, masked: '••••wxyz' } },
        }),
        viewOf('theirs', 'other', {}),
      ]),
      providerStatus: statusOf(statusWith(PROVIDER, ['binance', 'binance-testnet'], { charts: 2, watchlist: 3 })),
    });
    await withView(createElement(ProviderRowPage, { view: 'page', packageName: PROVIDER, bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.query('[data-provider="mine"]')).not.toBeNull();
      expect(view.query('[data-provider="theirs"]')).toBeNull();
      expect(view.text()).toContain('API Key');
      // 状态行:已配置 + 掩码(不出现完整值)。
      expect(view.text()).toContain(copy('providerPage.configuredMasked', { masked: '••••wxyz' }));
      // 归属与用量:两个 venue,两张图在用。
      expect(view.text()).toContain(copy('providerPage.statusVenues', { count: 2 }));
      expect(view.text()).toContain(copy('providerPage.statusInUseCharts', { count: 2 }));
      expect(view.text()).toContain(copy('providerPage.statusInUseWatchlist', { count: 3 }));
      // 覆盖 / chips / 文档。
      const catalog = PROVIDER_CATALOG.find((entry) => entry.package === PROVIDER)!;
      expect(view.text()).toContain(copy('providerPage.coverage'));
      expect(view.text()).toContain(copy('providerPage.configSection'));
      expect(view.text()).toContain(catalog.coverage.en);
      expect(view.text()).toContain(copy('chip.quote'));
      const docs = view.query('a');
      expect(docs?.getAttribute('href')).toBe(catalog.docs);
      expect(view.text()).toContain(copy('providerPage.docs'));
    });
  });

  test('没有配置的源:给覆盖/状态/文档,不说空页', async () => {
    const bindings = bindingsOf({
      providerConfigs: apiOf([viewOf('other', 'other')]),
      providerStatus: statusOf(statusWith(NO_CONFIG, ['sse'], { configs: [] })),
    });
    await withView(createElement(ProviderRowPage, { view: 'page', packageName: NO_CONFIG, bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('providerPage.noFields'));
      expect(view.text()).not.toContain(copy('providerPage.empty'));
      expect(view.text()).toContain(copy('providerPage.statusVenues', { count: 1 }));
      // 没有配置项就不该说「未配置」。
      expect(view.text()).not.toContain(copy('providerPage.statusNotConfigured'));
      expect(view.text()).toContain(copy('chip.catalog'));
      // 没有字段就没有保存按钮。
      expect(view.queryAll('button').some((one) => one.textContent === copy('prefs.providers.save'))).toBe(false);
    });
  });

  test('只做首页的包（Viben）行页:给一句说明，不说「未注册」', async () => {
    const bindings = bindingsOf({
      providerStatus: statusOf({ revision: 1, providers: [], errors: [] }),
    });
    await withView(createElement(ProviderRowPage, { view: 'page', packageName: 'dsh-invest-provider-viben', bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('providerPage.appOnlyNote'));
      expect(view.text()).not.toContain(copy('providerPage.statusMissing'));
      // 覆盖与文档照旧在（这一页仍然回答「它是什么」）。
      expect(view.text()).toContain(copy('providerPage.coverage'));
      expect(view.text()).toContain(copy('providerPage.docs'));
    });
  });

  test('只有数据面的源:状态行说「N 个数据面」,不是一条空行', async () => {
    /*
     * 榜单 / 快照 / 指数成分这类源没有 venue（目录与 K 线都不在它这），只注册 dataset。
     * 状态行如果只数 venue，这些源在插件页里就是一句空白 —— 「装了但它到底在跑什么」
     * 答不出来。所以 datasets 也要计入。
     */
    const bindings = bindingsOf({
      providerStatus: statusOf({
        revision: 1,
        providers: [entryOf('dsh-invest-provider-cnindex', { venues: [], configs: [], datasets: ['cnindex:csi-constituents'] })],
        errors: [],
      }),
    });
    await withView(createElement(ProviderRowPage, { view: 'page', packageName: 'dsh-invest-provider-cnindex', bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('providerPage.statusDatasets', { count: 1 }));
      expect(view.text()).not.toContain(copy('providerPage.statusVenues', { count: 0 }));
      // 数据面源也有自己的分类行与覆盖说明。
      expect(view.text()).toContain(copy('chip.index'));
      const catalog = PROVIDER_CATALOG.find((entry) => entry.package === 'dsh-invest-provider-cnindex')!;
      expect(view.text()).toContain(catalog.coverage.en);
    });
  });

  test('没有配置的源不因配置接口失败而报错', async () => {
    const bindings = bindingsOf({
      providerConfigs: apiOf([], 'config down'),
      providerStatus: statusOf(statusWith(NO_CONFIG, ['sse'], { configs: [] })),
    });
    await withView(createElement(ProviderRowPage, { view: 'page', packageName: NO_CONFIG, bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('providerPage.noFields'));
      expect(view.text()).not.toContain('config down');
    });
  });

  test('有配置后端但这个包没有视图时,也明说没有字段(而不是空页)', async () => {
    const bindings = bindingsOf({ providerConfigs: apiOf([viewOf('other', 'other')]) });
    await withView(createElement(ProviderRowPage, { view: 'page', packageName: PROVIDER, bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('providerPage.noFields'));
    });
  });

  test('保存走同一份编辑器:secret 留空不改', async () => {
    const view = viewOf('mine', PROVIDER);
    const api = apiOf([view]);
    await withView(createElement(ProviderRowPage, { view: 'page', packageName: PROVIDER, bindings: bindingsOf({ providerConfigs: api }) }), async (container) => {
      await flush(async () => { await Promise.resolve(); });
      // 未配置时只给状态，不解释从哪读。
      expect(container.text()).toContain(copy('providerPage.notConfigured'));
      const save = container.queryAll('button').find((one) => one.textContent === copy('prefs.providers.save'));
      expect(save).toBeDefined();
      await flush(() => { (save as HTMLButtonElement).click(); });
      // secret 没填 ⇒ 不写这个字段;写请求仍然发出(空的 values)。
      expect(api.writes).toEqual([{ id: 'mine', values: {} }]);
      expect(container.text()).toContain(copy('prefs.providers.saved'));
      // 保存返回的新视图立刻进状态行与 secret 高亮，不必手动刷新页面。
      await flush(async () => { await Promise.resolve(); });
      expect(container.text()).toContain(copy('providerPage.configuredMasked', { masked: '••••test' }));
      expect(container.query('[data-testid="plugin-provider-mine-apiKey-configured"]')).not.toBeNull();
      expect(container.query('[data-testid="plugin-provider-mine-apiKey"]')?.getAttribute('data-configured')).toBe('true');
    });
  });

  test('最近失败比成功更新时显示失败原因;只有成功时只显示时间', async () => {
    const failing = bindingsOf({
      providerConfigs: apiOf([viewOf('mine', PROVIDER)]),
      providerStatus: statusOf(statusWith(PROVIDER, ['binance'], {
        health: { lastSuccess: 100, lastError: { at: 200, message: 'upstream 429', venue: 'binance' } },
      })),
    });
    await withView(createElement(ProviderRowPage, { view: 'page', packageName: PROVIDER, bindings: failing }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      const line = view.query('[data-testid="plugin-provider-last-error"]');
      expect(line).not.toBeNull();
      expect(line?.textContent).toContain('upstream 429');
      expect(line?.textContent).toContain('binance');
    });

    const healthy = bindingsOf({
      providerConfigs: apiOf([viewOf('mine', PROVIDER)]),
      providerStatus: statusOf(statusWith(PROVIDER, ['binance'], { health: { lastSuccess: 1 } })),
    });
    await withView(createElement(ProviderRowPage, { view: 'page', packageName: PROVIDER, bindings: healthy }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.query('[data-testid="plugin-provider-last-error"]')).toBeNull();
      const prefix = copy('providerPage.statusLastSuccess', { time: '00:00' }).replace('00:00', '');
      expect(view.text()).toContain(prefix);
    });
  });

  test('运行状态读失败时说明并给重试,配置表单仍然可用', async () => {
    const statusApi: ProviderStatusApi = { list: async () => { throw new Error('status down'); } };
    const bindings = bindingsOf({
      providerConfigs: apiOf([viewOf('mine', PROVIDER)]),
      providerStatus: statusApi,
    });
    await withView(createElement(ProviderRowPage, { view: 'page', packageName: PROVIDER, bindings }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain(copy('providerPage.statusFailed', { message: 'status down' }));
      // 状态是补充信息:它坏了不该带走 API Key 与 Save。
      expect(view.text()).toContain('API Key');
      expect(view.queryAll('button').some((one) => one.textContent === copy('prefs.providers.save'))).toBe(true);
    });
  });

  test('读取失败给重试,不在原地转圈', async () => {
    const api = apiOf([], 'network down');
    await withView(createElement(ProviderRowPage, { view: 'page', packageName: PROVIDER, bindings: bindingsOf({ providerConfigs: api }) }), async (view) => {
      await flush(async () => { await Promise.resolve(); });
      expect(view.text()).toContain('network down');
      expect(view.queryAll('button').some((one) => one.textContent === copy('pluginPage.retry'))).toBe(true);
    });
  });

  test('分类表覆盖全部 61 个 provider,并给每个组至少一个成员', () => {
    expect(ALL_PROVIDER_PACKAGES).toHaveLength(61);
    expect(new Set(ALL_PROVIDER_PACKAGES).size).toBe(61);
    expect(new Set(PROVIDER_CATALOG.map((entry) => entry.group))).toEqual(
      new Set(['a-share', 'global-equity', 'crypto', 'prediction', 'news', 'macro', 'futures', 'discovery']),
    );
    expect(WORKBENCH_COMPONENTS).toHaveLength(6);
    expect(CONFIGURABLE_PROVIDERS).toHaveLength(11);
  });
});
