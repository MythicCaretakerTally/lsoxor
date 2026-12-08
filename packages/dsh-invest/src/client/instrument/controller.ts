/**
 * 标的详情的无头实例：身份、模板、活动 tab、可见性、三段 section 与 chart port。
 *
 * 这里不 import React、不 import Vela。View 只读 `getSnapshot()`；所有对外
 * 副作用（订阅 / abort / chart pause）都由这一层收口，宿主只负责「显示/隐藏」。
 *
 * @module dsh-invest/client/instrument/controller
 */

import type { DetailResponse, DetailSection, NewsFeed, ProfileDocument } from '../../shared/detail.ts';
import type { MarketApi } from '../../shared/chart-contributions/types.ts';
import { DetailClientError, type DetailApi } from '../detail-api.ts';
import type { DetailStream } from '../detail-stream.ts';
import { detailTargetOf, sameDetailTarget } from './target.ts';
import { initialDetailState, detailIdentityOf, type DetailSectionState } from '../detail-model.ts';
import {
  contributionMatchesTemplate,
  type DetailChartPort,
  type DetailContext,
  type DetailTabContribution,
  type DetailTabView,
  type InstrumentDetailChrome,
  type InstrumentDetailController,
  type InstrumentDetailPersistence,
  type InstrumentDetailSnapshot,
  type InstrumentDetailSlotRegistry,
  type InstrumentDetailTarget,
  type InstrumentDetailTemplateRegistry,
  type DetailTarget,
  type InstrumentDetailVariant,
  type QuoteHint,
  type TemplateResolution,
} from './types.ts';

/** controller 的构造参数。 */
export interface InstrumentDetailControllerDeps {
  readonly id: string;
  readonly api: DetailApi;
  readonly stream?: DetailStream;
  readonly locale: () => 'zh' | 'en';
  readonly templates: InstrumentDetailTemplateRegistry;
  readonly slots: InstrumentDetailSlotRegistry;
  readonly persistence?: InstrumentDetailPersistence;
  readonly persistKey?: string;
  readonly initialTab?: string;
  readonly variant?: InstrumentDetailVariant;
  readonly market?: MarketApi;
  readonly chrome?: Partial<InstrumentDetailChrome>;
  readonly upColor?: string;
  readonly downColor?: string;
  readonly now?: () => number;
  readonly onFocus?: () => void;
  readonly onSelect?: (target: DetailTarget) => void;
  readonly onBack?: () => void;
  readonly onSearch?: () => void;
  readonly onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void;
  readonly warn?: (message: string) => void;
}

const CORE_TAB_PREFIX = 'core:';
const DEFAULT_TAB = 'core:depth';
const TTL: Readonly<Record<DetailSection, number>> = {
  news: 60_000,
  announcements: 300_000,
  profile: 600_000,
};

/** 一个 tab id 是否是核心 section tab。 */
function sectionOfTab(tabId: string): DetailSection | undefined {
  if (!tabId.startsWith(CORE_TAB_PREFIX)) return undefined;
  const section = tabId.slice(CORE_TAB_PREFIX.length);
  return section === 'news' || section === 'announcements' || section === 'profile'
    ? section
    : undefined;
}

function normalizeTarget(target: InstrumentDetailTarget): DetailTarget {
  return detailTargetOf(target);
}

/** 没有注入行情端口时的空实现；插件 tab 的 `when` 不应依赖它。 */
const EMPTY_MARKET: MarketApi = {
  bars: async () => [],
  symbols: async () => [],
  symbolInfo: async () => undefined,
  capabilities: async () => ({ enumerate: false, stream: false, symbolInfo: false }),
  subscribe: () => () => undefined,
};

function titleOf(tab: DetailTabContribution): string {
  try {
    return typeof tab.title === 'function' ? tab.title() : tab.title;
  } catch {
    return tab.id;
  }
}

/**
 * 造一个无头实例。
 * @param deps - 数据、模板、插槽与诊断端口。
 * @returns controller。
 */
export function createInstrumentDetailController(deps: InstrumentDetailControllerDeps): InstrumentDetailController {
  const now = deps.now ?? Date.now;
  const warn = deps.warn ?? (() => { /* 没有诊断出口时静默 */ });
  const listeners = new Set<() => void>();
  const flights = new Map<DetailSection, AbortController>();
  const subs = new Map<DetailSection, () => void>();
  let moreFlight: AbortController | undefined;

  let disposed = false;
  let generation = 0;
  let templateSeq = 0;
  let hostVisible = false;
  let environmentVisible = true;
  let visible = false;
  let explicitTemplate: string | undefined;
  let appliedTemplate: string | undefined;
  let chartPort: DetailChartPort | undefined;
  let self: InstrumentDetailController;
  const market = deps.market ?? EMPTY_MARKET;
  const chrome: InstrumentDetailChrome = {
    back: deps.chrome?.back ?? deps.onBack !== undefined,
    ...(deps.chrome?.backStyle === undefined ? {} : { backStyle: deps.chrome.backStyle }),
    search: deps.chrome?.search ?? deps.onSearch !== undefined,
    pager: deps.chrome?.pager ?? true,
    chart: deps.chrome?.chart ?? true,
  };
  const colors = {
    ...(deps.upColor === undefined ? {} : { up: deps.upColor }),
    ...(deps.downColor === undefined ? {} : { down: deps.downColor }),
  };
  let snapshot: InstrumentDetailSnapshot = {
    id: deps.id,
    target: { ticker: '' },
    symbols: [],
    template: { id: 'default', resolvedBy: 'default', status: 'pending' },
    tab: DEFAULT_TAB,
    tabs: [],
    visible: false,
    sections: initialDetailState(),
    chrome: { ...chrome },
    version: 0,
  };

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        warn(`详情实例: 订阅者抛错,已隔离(${String(error)})`);
      }
    }
  };

  const commit = (patch: Partial<InstrumentDetailSnapshot>): void => {
    snapshot = { ...snapshot, ...patch, version: snapshot.version + 1 };
    notify();
  };

  const sectionState = (section: DetailSection, state: DetailSectionState): void => {
    commit({ sections: { ...snapshot.sections, [section]: state } });
  };

  const isVisible = (): boolean => visible;

  const desiredSections = (): readonly DetailSection[] => {
    if (!visible) return [];
    const active = sectionOfTab(snapshot.tab);
    return active === undefined ? [] : [active];
  };

  const unsubscribeAll = (): void => {
    for (const off of subs.values()) {
      try { off(); } catch { /* 连接已断:退订尽力而为 */ }
    }
    subs.clear();
  };

  const abortAll = (): void => {
    for (const controller of flights.values()) controller.abort();
    flights.clear();
    moreFlight?.abort();
    moreFlight = undefined;
  };

  /**
   * 流帧只带第一页；用户点过「加载更多」后，不能被这一页覆盖回 20 条。
   * 按 id 去掉重复项，保留已加载的旧页与当前游标。
   */
  const mergeNews = (current: unknown, incoming: NewsFeed): NewsFeed => {
    if (current === undefined) return incoming;
    const previous = current as NewsFeed;
    if (previous.items.length <= incoming.items.length) return incoming;
    const seen = new Set(incoming.items.map((item) => item.id));
    return {
      items: [...incoming.items, ...previous.items.filter((item) => !seen.has(item.id))],
      ...(previous.nextCursor === undefined ? {} : { nextCursor: previous.nextCursor }),
    };
  };

  const applySuccess = (section: DetailSection, response: Extract<DetailResponse<unknown>, { ok: true }>): void => {
    const data = section === 'news'
      ? mergeNews(snapshot.sections.news.data, response.data as NewsFeed)
      : response.data;
    sectionState(section, {
      status: 'ready',
      data,
      source: response.source,
      asOf: response.asOf,
      fetchedAt: now(),
      ...(response.stale === true ? { stale: true } : {}),
      ...(section === 'news' && (data as NewsFeed).nextCursor !== undefined
        ? { nextCursor: (data as NewsFeed).nextCursor }
        : {}),
    });
    if (section === 'profile') {
      const title = (response.data as ProfileDocument).title;
      if (title !== '' && title !== snapshot.target.name) {
        commit({ target: { ...snapshot.target, name: title } });
      }
    }
  };

  const applyFailure = (section: DetailSection, code: string, message: string, retryable: boolean): void => {
    sectionState(section, code === 'not-covered'
      ? { status: 'empty', message }
      : { status: 'error', code, message, retryable });
  };

  const due = (section: DetailSection): boolean => {
    const state = snapshot.sections[section];
    if (state.fetchedAt === undefined) return true;
    return now() - state.fetchedAt > TTL[section];
  };

  const loadSection = async (section: DetailSection, quiet = false): Promise<void> => {
    if (disposed || !visible) return;
    if (flights.has(section)) return;
    const generationAtStart = generation;
    const { venue, ticker } = detailIdentityOf(snapshot.target);
    if (venue === '' || ticker === '') {
      sectionState(section, { status: 'empty', message: '无法解析标的。' });
      return;
    }
    const controller = new AbortController();
    flights.set(section, controller);
    if (!quiet) sectionState(section, { status: 'loading' });
    const query = {
      venue,
      ticker,
      ...(snapshot.target.assetClass === undefined ? {} : { assetClass: snapshot.target.assetClass }),
      ...(snapshot.target.market === undefined ? {} : { market: snapshot.target.market }),
      ...(snapshot.target.family === undefined ? {} : { family: snapshot.target.family }),
      locale: deps.locale(),
      signal: controller.signal,
    };
    try {
      const response = section === 'news'
        ? await deps.api.news({ ...query, limit: 20 })
        : section === 'announcements'
          ? await deps.api.announcements({ ...query, limit: 20 })
          : await deps.api.profile(query);
      if (controller.signal.aborted || disposed || generationAtStart !== generation) return;
      if (response.ok === true) applySuccess(section, response);
      else applyFailure(section, response.code, response.message, response.retryable);
    } catch (error) {
      if (controller.signal.aborted || disposed || generationAtStart !== generation) return;
      const code = error instanceof DetailClientError ? error.code : 'upstream-error';
      const retryable = error instanceof DetailClientError ? error.retryable : true;
      applyFailure(section, code, error instanceof Error ? error.message : String(error), retryable);
    } finally {
      if (flights.get(section) === controller) flights.delete(section);
    }
  };

  const syncSubscriptions = (): void => {
    const { venue, ticker } = detailIdentityOf(snapshot.target);
    const wanted = new Set(desiredSections());
    for (const [section, off] of [...subs.entries()]) {
      if (wanted.has(section)) continue;
      try { off(); } catch { /* 连接已断 */ }
      subs.delete(section);
    }
    if (deps.stream === undefined) return;
    if (venue === '' || ticker === '') return;
    for (const section of wanted) {
      if (subs.has(section)) continue;
      const off = deps.stream.subscribe(
        {
          venue,
          ticker,
          section,
          locale: deps.locale(),
          ...(snapshot.target.assetClass === undefined ? {} : { assetClass: snapshot.target.assetClass }),
          ...(snapshot.target.market === undefined ? {} : { market: snapshot.target.market }),
          ...(snapshot.target.family === undefined ? {} : { family: snapshot.target.family }),
        },
        (response) => {
          if (disposed || !isVisible()) return;
          if (response.ok === true) applySuccess(section, response);
          else applyFailure(section, response.code, response.message, response.retryable);
        },
        (code, message) => {
          if (disposed || !isVisible()) return;
          applyFailure(section, code, message, true);
        },
      );
      subs.set(section, off);
    }
  };

  const ensureData = (): void => {
    if (disposed || !visible || snapshot.template.status !== 'ready') return;
    syncSubscriptions();
    const active = sectionOfTab(snapshot.tab);
    if (active !== undefined && due(active)) void loadSection(active);
  };

  const tabViewOf = (tab: DetailTabContribution): DetailTabView => ({
    id: tab.id,
    title: titleOf(tab),
    order: tab.order ?? 100,
    source: tab.core === true ? 'core' : 'plugin',
  });

  const context = (): DetailContext => ({
    locale: deps.locale(),
    target: detailTargetOf(snapshot.target),
    symbols: snapshot.symbols,
    ...(snapshot.quoteHint === undefined ? {} : { quoteHint: snapshot.quoteHint }),
    chrome,
    colors,
    template: snapshot.template.id,
    variant: deps.variant ?? 'page',
    visible: snapshot.visible,
    tab: snapshot.tab,
    sections: snapshot.sections,
    market,
    setTab: (id) => { self.setTab(id); },
    openSymbol: (target) => {
      self.setTarget(target);
    },
    refresh: () => { self.refresh(); },
    back: () => { self.back(); },
    search: () => { self.search(); },
    pager: (delta) => { self.pager(delta); },
    loadMore: () => { void self.loadMore(); },
    attachChart: (port) => { self.attachChart(port); },
    toast: (message, kind) => {
      if (deps.onToast !== undefined) deps.onToast(message, kind);
      else warn(message);
    },
  });

  const resolveTabs = (templateId: string): DetailTabView[] => {
    const template = deps.templates.get(templateId);
    const defaults = new Set(template?.defaults.tabs ?? []);
    const snapshotSlots = deps.slots.snapshot();
    const ctx = context();
    const tabs = snapshotSlots.tabs.filter((tab) => {
      if (tab.core === true && !defaults.has(tab.id)) return false;
      if (!contributionMatchesTemplate(tab, templateId)) return false;
      try {
        if (tab.when?.(ctx) === false) return false;
      } catch (error) {
        warn(`详情 tab '${tab.id}' 的 when 抛错,按隐藏处理(${String(error)})`);
        return false;
      }
      for (const filter of snapshotSlots.filters) {
        try {
          if (filter.when?.(ctx) === false) continue;
          if (filter.hide(tabViewOf(tab), ctx)) return false;
        } catch (error) {
          warn(`详情 tab filter '${filter.id}' 抛错,已忽略(${String(error)})`);
        }
      }
      return true;
    });
    return tabs.map(tabViewOf).sort((left, right) => left.order - right.order);
  };

  const applyTabs = (templateId: string, preferPersisted: boolean, first = false): void => {
    const tabs = resolveTabs(templateId);
    const valid = new Set(tabs.map((tab) => tab.id));
    const persisted = deps.persistence !== undefined && deps.persistKey !== undefined
      ? deps.persistence.readTab(deps.persistKey, templateId)
      : undefined;
    let tab = snapshot.tab;
    if (!valid.has(tab) || preferPersisted) {
      if (persisted !== undefined && valid.has(persisted)) tab = persisted;
      else if (first && deps.initialTab !== undefined && valid.has(deps.initialTab)) tab = deps.initialTab;
      else if (!valid.has(tab)) tab = tabs[0]?.id ?? DEFAULT_TAB;
    }
    commit({ tabs, ...(tab === snapshot.tab ? {} : { tab }) });
  };

  const applyTemplate = (resolution: TemplateResolution): void => {
    const first = appliedTemplate === undefined;
    const preferPersisted = first || appliedTemplate !== resolution.id;
    appliedTemplate = resolution.id;
    commit({
      ...(resolution.assetClass === undefined || snapshot.target.assetClass !== undefined
        ? {}
        : { target: { ...snapshot.target, assetClass: resolution.assetClass } }),
      template: { id: resolution.id, resolvedBy: resolution.resolvedBy, status: 'ready' },
    });
    applyTabs(resolution.id, preferPersisted, first);
    ensureData();
  };

  const offSlots = deps.slots.subscribe(() => {
    if (disposed || snapshot.template.status !== 'ready') return;
    applyTabs(snapshot.template.id, false);
    if (visible) ensureData();
  });

  const resolveFor = (target: InstrumentDetailTarget): void => {
    const seq = ++templateSeq;
    const generationAtStart = generation;
    commit({ template: { ...snapshot.template, status: 'pending' } });
    void deps.templates.resolve(target, explicitTemplate)
      .then((resolution: TemplateResolution) => {
        if (disposed || seq !== templateSeq || generationAtStart !== generation) return;
        applyTemplate(resolution);
      })
      .catch((error: unknown) => {
        if (disposed || seq !== templateSeq || generationAtStart !== generation) return;
        warn(`详情实例: 模板判定失败,落 default(${String(error)})`);
        applyTemplate({ id: 'default', resolvedBy: 'default' });
      });
  };

  const applyVisibility = (): void => {
    const next = hostVisible && environmentVisible && !disposed;
    if (next === visible) return;
    visible = next;
    commit({ visible: next });
    if (next) {
      chartPort?.setPaused(false);
      chartPort?.resize();
      ensureData();
    } else {
      chartPort?.setPaused(true);
      abortAll();
      unsubscribeAll();
    }
  };

  const loadMore = async (tabId?: string): Promise<void> => {
    if (disposed || !visible) return;
    const section = sectionOfTab(tabId ?? snapshot.tab);
    if (section !== 'news' || moreFlight !== undefined) return;
    const state = snapshot.sections.news;
    const cursor = state.nextCursor;
    if (cursor === undefined) return;
    const { venue, ticker } = detailIdentityOf(snapshot.target);
    if (venue === '' || ticker === '') return;
    const controller = new AbortController();
    moreFlight = controller;
    try {
      const response = await deps.api.news({
        venue,
        ticker,
        ...(snapshot.target.assetClass === undefined ? {} : { assetClass: snapshot.target.assetClass }),
        ...(snapshot.target.market === undefined ? {} : { market: snapshot.target.market }),
        ...(snapshot.target.family === undefined ? {} : { family: snapshot.target.family }),
        locale: deps.locale(), limit: 20, cursor, signal: controller.signal,
      });
      if (controller.signal.aborted || disposed) return;
      if (response.ok !== true) {
        applyFailure('news', response.code, response.message, response.retryable);
        return;
      }
      const previous = snapshot.sections.news.data as NewsFeed | undefined;
      if (previous === undefined) return;
      sectionState('news', {
        ...snapshot.sections.news,
        data: {
          items: [...previous.items, ...response.data.items],
          ...(response.data.nextCursor === undefined ? {} : { nextCursor: response.data.nextCursor }),
        },
        ...(response.data.nextCursor === undefined
          ? { nextCursor: undefined }
          : { nextCursor: response.data.nextCursor }),
        fetchedAt: now(),
      });
    } catch (error) {
      if (controller.signal.aborted || disposed) return;
      const code = error instanceof DetailClientError ? error.code : 'upstream-error';
      const retryable = error instanceof DetailClientError ? error.retryable : true;
      applyFailure('news', code, error instanceof Error ? error.message : String(error), retryable);
    } finally {
      if (moreFlight === controller) moreFlight = undefined;
    }
  };

  const sectionOfActive = (): DetailSection | undefined => sectionOfTab(snapshot.tab);

  const controller: InstrumentDetailController = {
    id: deps.id,
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setTarget(target, symbols) {
      if (disposed) return;
      const next = normalizeTarget(target);
      const same = sameDetailTarget(next, snapshot.target);
      if (same) {
        commit({
          target: { ...snapshot.target, ...next },
          ...(symbols === undefined ? {} : { symbols: symbols.map(normalizeTarget) }),
        });
        return;
      }
      generation += 1;
      abortAll();
      unsubscribeAll();
      const previousTab = snapshot.tab;
      commit({
        target: next,
        symbols: (symbols ?? []).map(normalizeTarget),
        tab: previousTab.startsWith(CORE_TAB_PREFIX) ? previousTab : DEFAULT_TAB,
        quoteHint: undefined,
        sections: initialDetailState(),
        template: { ...snapshot.template, status: 'pending' },
      });
      resolveFor(next);
    },
    setQuoteHint(hint) {
      if (disposed) return;
      commit({ quoteHint: hint });
    },
    setTab(tabId) {
      if (disposed || tabId === '' || tabId === snapshot.tab) return false;
      if (!snapshot.tabs.some((tab) => tab.id === tabId)) return false;
      const old = sectionOfActive();
      if (old !== undefined) {
        flights.get(old)?.abort();
        flights.delete(old);
      }
      commit({ tab: tabId });
      if (deps.persistence !== undefined && deps.persistKey !== undefined) {
        deps.persistence.writeTab(deps.persistKey, snapshot.template.id, tabId);
      }
      if (visible) ensureData();
      return true;
    },
    prefetchTabs(tabIds) {
      if (disposed || !visible || snapshot.template.status !== 'ready') return;
      const active = sectionOfActive();
      for (const tabId of tabIds) {
        const section = sectionOfTab(tabId);
        if (section === undefined || section === active) continue;
        if (!due(section) || flights.has(section)) continue;
        /*
         * quiet:预取不能把用户当前看的画面换掉；相邻 tab 里已有旧数据时也保留到
         * 新数据到达，切过去不会先闪一帧骨架再换内容。
         */
        void loadSection(section, true);
      }
    },
    back() {
      if (!disposed) deps.onBack?.();
    },
    search() {
      if (!disposed) deps.onSearch?.();
    },
    pager(delta) {
      if (disposed || snapshot.symbols.length < 2) return;
      const index = snapshot.symbols.findIndex((one) => sameDetailTarget(one, snapshot.target));
      const from = index < 0 ? 0 : index;
      const next = snapshot.symbols[(from + delta + snapshot.symbols.length) % snapshot.symbols.length];
      if (next === undefined) return;
      self.setTarget(next, snapshot.symbols);
      deps.onSelect?.(next);
    },
    loadMore(tabId) {
      return loadMore(tabId);
    },
    setTemplate(templateId) {
      if (disposed) return;
      explicitTemplate = templateId;
      if (snapshot.target.ticker !== '') resolveFor(snapshot.target);
    },
    setVisible(next) {
      if (disposed) return;
      hostVisible = next;
      applyVisibility();
    },
    setEnvironmentVisible(next) {
      if (disposed) return;
      environmentVisible = next;
      applyVisibility();
    },
    refresh(tabId) {
      if (disposed) return;
      const targetTab = tabId === undefined ? snapshot.tab : tabId;
      const section = sectionOfTab(targetTab);
      if (section !== undefined) {
        flights.get(section)?.abort();
        flights.delete(section);
        if (visible) void loadSection(section);
      }
      syncSubscriptions();
    },
    focus() {
      if (!disposed) deps.onFocus?.();
    },
    attachChart(port) {
      if (disposed) return;
      chartPort?.setPaused(true);
      chartPort = port;
      chartPort?.setPaused(!visible);
    },
    setColors(up, down) {
      if (disposed) return;
      commit({ colors: {
        ...(up === undefined ? {} : { up }),
        ...(down === undefined ? {} : { down }),
      } });
    },
    setChrome(patch) {
      if (disposed) return;
      const next: InstrumentDetailChrome = {
        back: patch.back ?? chrome.back,
        backStyle: patch.backStyle ?? chrome.backStyle,
        search: patch.search ?? chrome.search,
        pager: patch.pager ?? chrome.pager,
        chart: patch.chart ?? chrome.chart,
      };
      if (next.back === chrome.back && next.backStyle === chrome.backStyle
        && next.search === chrome.search && next.pager === chrome.pager && next.chart === chrome.chart) return;
      Object.assign(chrome, next);
      commit({ chrome: { ...chrome } });
    },
    getChartPort: () => chartPort,
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      offSlots();
      abortAll();
      unsubscribeAll();
      chartPort?.setPaused(true);
      chartPort = undefined;
      listeners.clear();
    },
  };
  self = controller;
  return controller;
}
