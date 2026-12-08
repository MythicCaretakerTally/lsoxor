// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口：服务到达时序、导航页注册、语言注册与清理。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { InvestDataApi, InvestNavEntry } from 'dsh-invest/client/service';
import { apply, MARKET_NAV_ID, name } from '../../src/client/index.tsx';
import type { LocaleFace } from '../../src/client/types.ts';
import { flush, mount } from './helpers/kit.ts';

/*
 * 组件树在按需 chunk 里。这里把 chunk 边界换成同步导出，测的是 apply 注册出来的
 * 页面行为，不是 DSH 的 chunk 路由；chunk 的产物形状由 scripts/verify.mjs 守。
 */
vi.mock('../../src/client/chunk.ts', async () => {
  const { MarketSurface } = await import('../../src/client/components/market-surface.tsx');
  return { loadClientChunk: async () => ({ MarketSurface }), CHUNK_REV: 'test' };
});

afterEach(() => {
  document.head.innerHTML = '';
});

/** 一个可手动执行注入回调的宿主替身。 */
function makeHost(options: {
  omitInvest?: boolean;
  omitDatasets?: boolean;
  omitLocale?: boolean;
  withDetail?: boolean;
  withPages?: boolean;
  /** 模拟旧核心：`pages` 在，但没有「两个席位都承载整页」的 retainSeat。 */
  legacyPages?: boolean;
} = {}) {
  const navEntries: InvestNavEntry[] = [];
  const localeRegistrations: Array<{ namespace: string; dicts: Record<string, Record<string, string>> }> = [];
  const injections: Array<{ deps: readonly string[]; run: () => void; disposed: boolean }> = [];
  const cleanups: Array<() => void> = [];
  const navRegister = vi.fn((entry: InvestNavEntry) => {
    navEntries.push(entry);
    return () => {
      const at = navEntries.indexOf(entry);
      if (at >= 0) navEntries.splice(at, 1);
    };
  });

  /** 只给「点开一张卡」够用的一帧；其余 dataset 一律空载荷。 */
  const frames: Record<string, unknown> = {
    // 默认落在「全球」：点的是九格指数里的恒生。
    'market:world-indices': {
      quotes: [{
        id: 'hsi', price: 22410.8, previousClose: 22841.6,
        open: null, high: null, low: null, change: -430.8, changePct: -1.89,
      }],
      unavailable: [],
    },
    'tencent:index-quotes': {
      marketStatus: 'trading',
      quotes: [{
        id: 'sse', ticker: 'sh000001', price: 3587.83, previousClose: 3584.58,
        open: 3590, high: 3600, low: 3560, change: 3.25, changePct: 0.09,
        amount: 650231688071, marketTime: '2026-11-18 15:00:00',
      }],
      unavailable: ['szse', 'chinext', 'star50'],
    },
    'market:intraday-trends': {
      series: [{
        id: 'sse', previousClose: 3584.58,
        points: [
          { time: '2026-11-18 09:30', price: 3596.55, averagePrice: 3596.49 },
          { time: '2026-11-18 09:31', price: 3582.44, averagePrice: 3587.468 },
        ],
      }],
      unavailable: [],
    },
  };
  const subscribe = (
    id: string,
    _params: unknown,
    onData: (frame: unknown) => void,
    _onError?: unknown,
    onStatus?: (status: string) => void,
  ) => {
    onStatus?.('live');
    onData({ data: frames[id] ?? null, asOf: Date.now() });
    return () => {};
  };
  const data = {
    subscribe,
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
    scene: { subscribe, refresh: vi.fn(), peek: () => undefined },
  } as unknown as InvestDataApi;

  const locale: LocaleFace | undefined = options.omitLocale === true ? undefined : {
    register(namespace, dicts) {
      localeRegistrations.push({ namespace, dicts });
      return () => {
        const at = localeRegistrations.findIndex((one) => one.namespace === namespace);
        if (at >= 0) localeRegistrations.splice(at, 1);
      };
    },
    bind: () => (key: string) => key,
    getSnapshot: () => ({ active: 'en' }),
    subscribe: () => () => undefined,
  };

  const registerTab = vi.fn((_tab: unknown) => () => {});
  const registerTabFilter = vi.fn((_filter: unknown) => () => {});
  const registerTemplate = vi.fn((_template: unknown) => () => {});
  const detailOpen = vi.fn(async () => ({ ok: true, instanceId: 'detail:1', template: 'index' }));
  const detail = options.withDetail === true
    ? {
      open: detailOpen,
      slots: { registerTab, registerTabFilter },
      templates: { register: registerTemplate },
    }
    : undefined;
  const pagesRegister = vi.fn((_page: unknown) => () => {});
  const pagesOpen = vi.fn((_args: unknown) => 'page:1');
  const pages = options.withPages === true
    ? {
      register: pagesRegister,
      open: pagesOpen,
      ...(options.legacyPages === true ? {} : { retainSeat: () => () => undefined }),
    }
    : undefined;
  const invest = options.omitInvest === true ? undefined : {
    features: [
      ...(options.omitDatasets === true ? ['nav'] : ['nav', 'datasets', 'scenes']),
      ...(detail === undefined ? [] : ['instrumentDetail', 'instrumentDetailSlots']),
    ],
    data,
    nav: { register: navRegister },
    ...(detail === undefined ? {} : { instrumentDetail: detail }),
    ...(pages === undefined ? {} : { pages }),
  };

  const services: Record<string, unknown> = {};
  if (invest !== undefined) services['invest'] = invest;
  if (locale !== undefined) services['locale'] = locale;

  const ctx = {
    effect(fn: () => (() => void) | void) {
      const off = fn();
      if (typeof off === 'function') cleanups.push(off);
    },
    inject(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => (() => void) | void) {
      const item = {
        deps,
        disposed: false,
        run() {
          if (item.disposed) return;
          fn({ get: (dep: string) => services[dep] });
        },
      };
      injections.push(item);
      return {
        dispose: () => {
          item.disposed = true;
        },
      };
    },
  };

  return {
    ctx,
    navEntries,
    localeRegistrations,
    injections,
    navRegister,
    registerTab,
    registerTabFilter,
    registerTemplate,
    detailOpen,
    pagesRegister,
    pagesOpen,
    runAll() {
      for (const injection of injections) injection.run();
    },
    cleanup() {
      for (const off of cleanups.reverse()) off();
    },
  };
}

describe('apply', () => {
  it('名字与页面 id 稳定', () => {
    expect(name).toBe('dsh-invest-market');
    expect(MARKET_NAV_ID).toBe('market');
  });

  it('locale 与 invest 都到达后注册导航页与字典', () => {
    const host = makeHost();
    apply(host.ctx as never);
    expect(host.navEntries).toHaveLength(0);
    host.runAll();

    expect(host.navEntries).toHaveLength(1);
    const entry = host.navEntries[0]!;
    expect(entry.id).toBe('market');
    expect(entry.order).toBe(10);
    expect(typeof entry.component).toBe('function');
    const title = typeof entry.title === 'function' ? entry.title() : entry.title;
    expect(title).toBe('Market');
    expect(host.localeRegistrations.map((one) => one.namespace)).toEqual(['dsh-invest-market']);
    expect(document.getElementById('dsh-invest-market-styles')).not.toBeNull();
  });

  it('清理时撤销导航页与语言字典', () => {
    const host = makeHost();
    apply(host.ctx as never);
    host.runAll();
    expect(host.navEntries).toHaveLength(1);
    expect(host.localeRegistrations).toHaveLength(1);

    host.cleanup();
    expect(host.navEntries).toHaveLength(0);
    expect(host.localeRegistrations).toHaveLength(0);
  });

  it('缺 invest / 缺 datasets 时不注册页面', () => {
    for (const options of [{ omitInvest: true }, { omitDatasets: true }]) {
      const host = makeHost(options);
      apply(host.ctx as never);
      host.runAll();
      expect(host.navEntries).toHaveLength(0);
    }
  });

  it('有详情插槽时注册成分股 tab，并藏掉指数模板的核心 tab', () => {
    const host = makeHost({ withDetail: true });
    apply(host.ctx as never);
    host.runAll();

    expect(host.registerTab).toHaveBeenCalledTimes(13);
    type Tab = {
      id: string;
      templates: readonly string[];
      when: (ctx: { target: { venue?: string; ticker: string; market?: string } }) => boolean;
      order?: number;
      hide?: unknown;
      title: string | (() => string);
    };
    const all = host.registerTab.mock.calls.map((call) => call[0] as Tab);
    const tab = all.find((one) => one.id === 'market:constituents')!;
    expect(tab.templates).toEqual(['index', 'market:board']);
    expect(tab.when({ target: { venue: 'tencent', ticker: 'sh000001' } })).toBe(true);
    expect(tab.when({ target: { venue: 'eastmoney.index', ticker: '000300' } })).toBe(true);
    expect(tab.when({ target: { venue: 'eastmoney.board', ticker: 'BK0475' } })).toBe(true);
    expect(tab.when({ target: { venue: 'tencent', ticker: '600519' } })).toBe(false);
    expect(typeof tab.title === 'function' ? tab.title() : tab.title).toBe('Constituents');

    // 可见性只看 target 的结构化字段（venue + 源侧 ticker），不再拆 instrumentId。
    const sectors = all.find((one) => one.id === 'market:sectors')!;
    expect(sectors.templates).toEqual(['stock', 'etf', 'market:etf']);
    expect(sectors.when({ target: { venue: 'tencent', ticker: '600519' } })).toBe(true);
    expect(sectors.when({ target: { venue: 'eastmoney.sh.etf', ticker: '510050' } })).toBe(true);
    expect(sectors.when({ target: { venue: 'eastmoney.index', ticker: '000300' } })).toBe(false);
    expect(typeof sectors.title === 'function' ? sectors.title() : sectors.title).toBe('Sectors');

    const flow = all.find((one) => one.id === 'market:fund-flow')!;
    expect(flow.templates).toEqual(['stock', 'etf', 'market:etf']);
    expect(flow.when({ target: { venue: 'tencent', ticker: '600519' } })).toBe(true);
    expect(flow.when({ target: { venue: 'eastmoney.index', ticker: '000300' } })).toBe(false);

    const research = all.find((one) => one.id === 'market:research')!;
    expect(research.templates).toEqual(['stock']);
    expect(research.when({ target: { venue: 'tencent', ticker: '600519' } })).toBe(true);
    // ETF 由 templates 挡掉；when 只回答「是不是可识别的 A 股代码」。
    expect(research.when({ target: { venue: 'eastmoney.sh.etf', ticker: '510050' } })).toBe(true);

    const ownership = all.find((one) => one.id === 'market:ownership')!;
    expect(ownership.templates).toEqual(['stock']);
    expect(ownership.when({ target: { venue: 'tencent', ticker: '600519' } })).toBe(true);

    const etf = all.find((one) => one.id === 'market:etf-holdings')!;
    expect(etf.templates).toEqual(['etf']);
    expect(etf.when({ target: { venue: 'eastmoney.sh.etf', ticker: '510050' } })).toBe(true);
    expect(etf.when({ target: { venue: 'fmp', ticker: 'SPY' } })).toBe(true);

    // 行情页自己的 ETF 模板把持仓放在第一位（order 11）。
    const etfView = all.find((one) => one.id === 'market:etf-holdings-view')!;
    expect(etfView.templates).toEqual(['market:etf']);
    expect(etfView.order).toBe(11);

    const fundamentals = all.find((one) => one.id === 'market:fundamentals')!;
    expect(fundamentals.templates).toEqual(['stock']);
    expect(fundamentals.when({ target: { venue: 'tencent', ticker: '600519' } })).toBe(true);
    expect(fundamentals.when({ target: { venue: 'longbridge', ticker: '700.HK' } })).toBe(true);
    expect(fundamentals.when({ target: { venue: 'fmp', ticker: 'AAPL', market: 'stock' } })).toBe(true);
    expect(fundamentals.when({ target: { venue: 'eastmoney.index', ticker: '000300' } })).toBe(false);
    expect(typeof fundamentals.title === 'function' ? fundamentals.title() : fundamentals.title)
      .toBe('Fundamentals');

    const valuation = all.find((one) => one.id === 'market:index-valuation')!;
    expect(valuation.templates).toEqual(['index']);
    expect(valuation.when({ target: { venue: 'eastmoney.index', ticker: '000300' } })).toBe(true);
    expect(valuation.when({ target: { venue: 'tencent', ticker: '600519' } })).toBe(false);

    const global = all.find((one) => one.id === 'market:global-quote')!;
    expect(global.templates).toEqual(['market:quote']);
    expect(global.when({ target: { venue: 'sina-global', ticker: 'kospi' } })).toBe(true);

    const related = all.find((one) => one.id === 'market:related-etfs')!;
    expect(related.templates).toEqual(['index']);
    expect(related.when({ target: { venue: 'eastmoney.index', ticker: '000300' } })).toBe(true);
    expect(related.when({ target: { venue: 'tencent', ticker: '600519' } })).toBe(false);

    const options = all.find((one) => one.id === 'market:options')!;
    expect(options.templates).toEqual(['etf', 'market:etf']);
    expect(options.when({ target: { venue: 'eastmoney.sh.etf', ticker: '510050' } })).toBe(true);
    expect(options.when({ target: { venue: 'eastmoney.sh.etf', ticker: '159915' } })).toBe(false);

    expect(host.registerTabFilter).toHaveBeenCalledTimes(1);
    const filter = host.registerTabFilter.mock.calls[0]?.[0] as {
      hide: (tab: { source: string }) => boolean;
    };
    expect(filter.hide({ source: 'core' })).toBe(true);
    expect(filter.hide({ source: 'plugin' })).toBe(false);

    expect(host.registerTemplate).toHaveBeenCalledTimes(5);
    const templateIds = host.registerTemplate.mock.calls.map((call) => (call[0] as { id: string }).id);
    expect(templateIds).toEqual(['market:board', 'market:quote', 'market:index', 'market:bond', 'market:etf']);
  });

  it('有页面栈时点卡片压进核心页面栈（两个席位同一条路），而不是窗口级浮层', async () => {
    const host = makeHost({ withDetail: true, withPages: true });
    apply(host.ctx as never);
    host.runAll();

    expect(host.pagesRegister).toHaveBeenCalledTimes(1);
    const page = host.pagesRegister.mock.calls[0]?.[0] as { kind: string };
    expect(page.kind).toBe('market:instrument');

    const entry = host.navEntries[0]!;
    const view = mount(createElement(entry.component as never, { t: (key: string) => key, locale: 'en' }));
    await flush();
    const card = view.query('[data-quote-id="hsi"].dsh-invest-market-quote-item.is-clickable') as HTMLElement | null;
    expect(card).not.toBeNull();
    await flush(() => { card?.click(); });

    expect(host.pagesOpen).toHaveBeenCalledTimes(1);
    expect(host.pagesOpen.mock.calls[0]?.[0]).toEqual(expect.objectContaining({
      kind: 'market:instrument',
      title: 'Hang Seng',
      params: expect.objectContaining({
        venue: 'tencent.index.world',
        ticker: 'hkHSI',
        template: 'market:index',
        price: 22410.8,
      }),
    }));
    expect(host.detailOpen).not.toHaveBeenCalled();
    view.unmount();
  });

  it('新核心里全局面板席位也压页面栈', async () => {
    const host = makeHost({ withDetail: true, withPages: true });
    apply(host.ctx as never);
    host.runAll();

    const entry = host.navEntries[0]!;
    const view = mount(createElement(entry.component as never, { t: (key: string) => key, locale: 'en', seat: 'main' }));
    await flush();
    const card = view.query('[data-quote-id="hsi"].dsh-invest-market-quote-item.is-clickable') as HTMLElement | null;
    await flush(() => { card?.click(); });

    expect(host.pagesOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: 'market:instrument' }));
    expect(host.detailOpen).not.toHaveBeenCalled();
    view.unmount();
  });

  it('旧核心（没有 retainSeat）在全局面板席位仍退回窗口级浮层', async () => {
    const host = makeHost({ withDetail: true, withPages: true, legacyPages: true });
    apply(host.ctx as never);
    host.runAll();

    const entry = host.navEntries[0]!;
    const view = mount(createElement(entry.component as never, { t: (key: string) => key, locale: 'en', seat: 'main' }));
    await flush();
    const card = view.query('[data-quote-id="hsi"].dsh-invest-market-quote-item.is-clickable') as HTMLElement | null;
    await flush(() => { card?.click(); });

    expect(host.pagesOpen).not.toHaveBeenCalled();
    expect(host.detailOpen).toHaveBeenCalledWith(expect.objectContaining({ venue: 'tencent.index.world', ticker: 'hkHSI' }));
    view.unmount();
  });

  it('缺 locale 时仍注册页面（先用默认语言）', () => {
    const host = makeHost({ omitLocale: true });
    apply(host.ctx as never);
    host.runAll();
    expect(host.navEntries).toHaveLength(1);
    expect(host.navEntries[0]?.id).toBe('market');
  });
});
