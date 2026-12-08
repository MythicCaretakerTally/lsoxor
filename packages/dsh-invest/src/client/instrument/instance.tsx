// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 实例工厂：把 controller 组装成一个 React `View`，也支持命令式 `mount`。
 *
 * View 读快照、通过插槽渲染模板、把用户意图交回 controller；除语言/可见性外，
 * 它只持有 header 的 ticker 订阅（`useDataNeed`），不与 controller 的 section 混。
 *
 * @module dsh-invest/client/instrument/instance
 */

import { detailTargetOf } from './target.ts';
import {
  createElement,
  Fragment,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { ArrowLeft, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives';
import { InvestErrorBoundary } from '../components/error-boundary.tsx';
import { observePanelVisibility } from '../panel-visibility.ts';
import { copy, detailIdentityOf } from '../detail-model.ts';
import { formatPercent, formatPrice } from '../detail-format.ts';
import { DockLayout } from './builtin/dock.tsx';
import { DetailSplitter } from './builtin/splitter.tsx';
import { createInstrumentDetailController } from './controller.ts';
import { createDetailMarketApi, marketOfTicker } from './market.ts';
import { detailQuoteOf } from './quote.ts';
import { createDetailQuoteSlot, DetailQuoteSource, useDetailQuote } from './quote-source.tsx';
import { adjacentTabIds, DETAIL_TAB_WARM_DELAY_MS } from './preload.ts';
import type { Need } from '../mux/needs.ts';
import { reportDetailTab } from './telemetry.ts';
import { reportToHost } from '../diagnostics.ts';
import { detailSymbolOf } from './target.ts';
import {
  contributionMatchesTemplate,
  type DetailChartContribution,
  type DetailContributionBase,
  type DetailChartOverlayContribution,
  type DetailChartToolbarContribution,
  type DetailContext,
  type DetailFactContribution,
  type DetailHeaderActionContribution,
  type DetailHeaderContribution,
  type DetailHeaderParts,
  type DetailTabContribution,
  type InstrumentDetailChrome,
  type InstrumentDetailCreateOptions,
  type InstrumentDetailInstance,
  type InstrumentDetailInstanceDeps,
  type InstrumentDetailSnapshot,
  type InstrumentDetailTemplateSlots,
  type InstrumentDetailVariant,
} from './types.ts';

function identityTranslate(key: string): string {
  return key;
}

const EMPTY_SUBSCRIBE = (): (() => void) => () => undefined;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** header 里那一行紧凑报价；只订阅报价槽，不带动整棵树。 */
function HeaderQuote({ ctx }: { readonly ctx: DetailContext }): ReactNode {
  const quote = useDetailQuote(ctx);
  const price = quote?.price;
  const changePct = quote?.changePct;
  return createElement('span', {
    className: `dsh-invest-instrument-header-quote ${changePct === undefined ? '' : changePct >= 0 ? 'is-up' : 'is-down'}`,
    'data-testid': 'instrument-detail-header-quote',
  },
  createElement('strong', null, price === undefined ? '—' : formatPrice(price)),
  createElement('span', null, formatPercent(changePct)));
}

/**
 * 造一个实例。
 * @param deps - 数据、模板、插槽、语言与诊断端口。
 * @param options - 这个实例的落点、初始标的与宿主回调。
 * @returns 实例（controller + View + mount + dispose）。
 */
export function createInstrumentDetailInstance(
  deps: InstrumentDetailInstanceDeps,
  options: InstrumentDetailCreateOptions = {},
): InstrumentDetailInstance {
  const id = deps.nextId();
  const translate = deps.translate ?? identityTranslate;
  const warn = deps.warn ?? (() => { /* 没有诊断出口时静默 */ });
  const market = deps.market ?? createDetailMarketApi();
  const variant: InstrumentDetailVariant = options.variant ?? 'page';
  const controller = createInstrumentDetailController({
    id,
    api: deps.api,
    ...(deps.stream === undefined ? {} : { stream: deps.stream }),
    locale: deps.locale,
    templates: deps.templates,
    slots: deps.slots,
    ...(deps.persistence === undefined ? {} : { persistence: deps.persistence }),
    ...(options.persistKey === undefined ? {} : { persistKey: options.persistKey }),
    ...(options.initialTab === undefined ? {} : { initialTab: options.initialTab }),
    variant,
    market,
    ...(options.chrome === undefined ? {} : { chrome: options.chrome }),
    ...(deps.now === undefined ? {} : { now: deps.now }),
    ...(deps.onToast === undefined ? {} : { onToast: deps.onToast }),
    ...(deps.warn === undefined ? {} : { warn: deps.warn }),
    ...(options.onBack === undefined ? {} : { onBack: options.onBack }),
    ...(options.onSearch === undefined ? {} : { onSearch: options.onSearch }),
    ...(options.onSelect === undefined ? {} : { onSelect: options.onSelect }),
    ...(options.onFocus === undefined ? {} : { onFocus: options.onFocus }),
    ...(options.upColor === undefined ? {} : { upColor: options.upColor }),
    ...(options.downColor === undefined ? {} : { downColor: options.downColor }),
  });
  if (options.template !== undefined) controller.setTemplate(options.template);
  if (options.target !== undefined) controller.setTarget(options.target, options.symbols);
  if (options.quoteHint !== undefined) controller.setQuoteHint(options.quoteHint);
  if (options.visible === true) controller.setVisible(true);

  const initialChrome: InstrumentDetailChrome = {
    back: options.chrome?.back ?? options.onBack !== undefined,
    ...(options.chrome?.backStyle === undefined ? {} : { backStyle: options.chrome.backStyle }),
    search: options.chrome?.search ?? options.onSearch !== undefined,
    pager: options.chrome?.pager ?? true,
    chart: options.chrome?.chart ?? true,
  };

  /*
   * 报价走槽，不进快照：ticker 帧改快照会让 View 连同当前 tab 的正文一起重渲染
   * （盘口 60 行、简况十几段）。槽只通知订阅它的 header 价与报价块。
   */
  const quoteSlot = createDetailQuoteSlot(detailQuoteOf(undefined, options.quoteHint));

  const View: ComponentType<{ readonly className?: string }> = memo(function InstrumentDetailView({ className }): ReactNode {
    const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
    const locale = useSyncExternalStore(deps.subscribeLocale ?? EMPTY_SUBSCRIBE, deps.locale);
    const dialogRef = useRef<HTMLDivElement | null>(null);
    useModalLayer(dialogRef, options.modal === true && state.visible, () => { controller.back(); });

    useEffect(() => {
      if (options.visibilityRoot === undefined) return undefined;
      const visibility = observePanelVisibility(() => options.visibilityRoot?.() ?? null);
      const off = visibility.subscribe((visible) => { controller.setEnvironmentVisible(visible); });
      return () => { off(); visibility.dispose(); };
    }, []);

    /*
     * 预热：当前 tab 稳定下来之后再挂左右两个相邻 tab 的正文，插件 tab 的数据
     * 订阅（以及核心 section 的 prefetch）就在用户点过去之前跑起来。
     *
     * 预热正文挂在一个离屏宿主里而不是页面 DOM：这些 tab 的正文会渲染出和当前
     * tab 同名的测试 id / 交互元素，放进页面会让选择器命中两份，也会被读屏念到。
     */
    const [warm, setWarm] = useState<readonly string[]>([]);
    const [enter, setEnter] = useState<{ readonly tab: string; readonly direction: 'forward' | 'backward' } | undefined>(undefined);
    const previousTab = useRef(state.tab);
    const warmHost = useRef<HTMLDivElement | null>(null);
    if (warmHost.current === null && typeof document !== 'undefined') warmHost.current = document.createElement('div');

    /*
     * 切 tab 的方向动画：在 layout effect 里定方向，React 会在绘制前把这一次
     * 更新冲刷掉，正文第一帧就带着动画，不会先闪一下再从头滑。
     */
    useLayoutEffect(() => {
      const departed = previousTab.current;
      if (departed === state.tab) return;
      previousTab.current = state.tab;
      const from = state.tabs.findIndex((tab) => tab.id === departed);
      const to = state.tabs.findIndex((tab) => tab.id === state.tab);
      if (from >= 0 && to >= 0 && from !== to) {
        setEnter({ tab: state.tab, direction: to < from ? 'backward' : 'forward' });
      }
    }, [state.tab, state.tabs]);

    useEffect(() => {
      if (!state.visible || state.template.status !== 'ready') return undefined;
      const timer = setTimeout(() => {
        const adjacent = adjacentTabIds(state.tabs, state.tab);
        setWarm(adjacent);
        controller.prefetchTabs(adjacent);
      }, DETAIL_TAB_WARM_DELAY_MS);
      return () => { clearTimeout(timer); };
    }, [
      state.tab,
      state.tabs,
      state.visible,
      state.template.status,
      state.target.venue,
      state.target.ticker,
      state.target.market,
      controller,
    ]);

    const parsed = detailIdentityOf(state.target);
    const tickerMarket = marketOfTicker(parsed.ticker, state.target.market, parsed.venue);
    const tickerNeed = useMemo<Need | undefined>(
      () => parsed.venue === '' || tickerMarket.ticker === ''
        ? undefined
        : {
          kind: 'ticker',
          venue: parsed.venue,
          symbol: tickerMarket.ticker,
          ...(tickerMarket.family === undefined ? {} : { family: tickerMarket.family }),
          ...(tickerMarket.contract === undefined ? {} : { contract: tickerMarket.contract }),
        },
      [parsed.venue, tickerMarket.ticker, tickerMarket.family, tickerMarket.contract],
    );

    const chrome: InstrumentDetailChrome = { ...initialChrome, ...(state.chrome ?? {}) };
    const ctx: DetailContext = {
      locale,
      target: detailTargetOf(state.target),
      symbols: state.symbols,
      ...(state.quoteHint === undefined ? {} : { quoteHint: state.quoteHint }),
      get quote() { return quoteSlot.getSnapshot(); },
      subscribeQuote: quoteSlot.subscribe,
      chrome,
      colors: state.colors ?? {},
      template: state.template.id,
      variant,
      visible: state.visible,
      tab: state.tab,
      sections: state.sections,
      market,
      ...(options.headerSlot === undefined ? {} : { headerSlot: options.headerSlot }),
      setTab: (tabId) => { controller.setTab(tabId); },
      openSymbol: (target) => {
        controller.setTarget(target);
      },
      refresh: () => { controller.refresh(); },
      back: () => { controller.back(); },
      search: () => { controller.search(); },
      pager: (delta) => { controller.pager(delta); },
      loadMore: () => { void controller.loadMore(); },
      attachChart: (port) => { controller.attachChart(port); },
      toast: (message, kind) => {
        if (deps.onToast !== undefined) deps.onToast(message, kind);
        else warn(message);
      },
    };

    const safe = (key: string, node: ReactNode): ReactNode => createElement(InvestErrorBoundary, { t: translate, key }, node);
    const inlineError = (key: string, error: unknown): ReactNode => createElement('div', {
      className: 'dsh-invest-instrument-contribution-error',
      role: 'alert',
      'data-testid': `detail-contribution-error-${key}`,
    }, errorMessage(error));

    const allowed = (contribution: DetailContributionBase): boolean => {
      if (!contributionMatchesTemplate(contribution, state.template.id)) return false;
      try {
        return contribution.when?.(ctx) !== false;
      } catch (error) {
        warn(`详情贡献 '${contribution.id}' 的 when 抛错,已隐藏(${errorMessage(error)})`);
        return false;
      }
    };

    function list<T extends DetailContributionBase>(items: readonly T[], render: (item: T) => ReactNode): ReactNode[] {
      const out: ReactNode[] = [];
      for (const item of items) {
        if (!allowed(item)) continue;
        try {
          const node = render(item);
          if (node === null || node === undefined || node === false) continue;
          out.push(safe(item.id, node));
        } catch (error) {
          out.push(inlineError(item.id, error));
        }
      }
      return out;
    }

    function chain<T extends DetailContributionBase>(items: readonly T[], render: (item: T) => ReactNode | null): ReactNode {
      for (const item of items) {
        if (!allowed(item)) continue;
        try {
          const node = render(item);
          if (node === null || node === undefined) continue;
          if (node === false) return null;
          return safe(item.id, node);
        } catch (error) {
          return inlineError(item.id, error);
        }
      }
      return null;
    }

    const headerActions = (): ReactNode => list(
      deps.slots.snapshot().headerActions,
      (action: DetailHeaderActionContribution) => {
        const label = typeof action.label === 'function' ? action.label() : action.label;
        return createElement('button', {
          type: 'button',
          className: 'dsh-invest-instrument-icon-button',
          title: label,
          'aria-label': label,
          'data-testid': `detail-action-${action.id}`,
          onClick: () => {
            try {
              const result = action.run(ctx);
              if (result instanceof Promise) result.catch((error: unknown) => { warn(`详情动作 '${action.id}' 失败(${errorMessage(error)})`); });
            } catch (error) {
              warn(`详情动作 '${action.id}' 失败(${errorMessage(error)})`);
            }
          },
        }, action.icon(18));
      },
    );

    const identity = (): ReactNode => createElement('div', {
      className: 'dsh-invest-instrument-identity',
      'data-testid': 'instrument-detail-identity',
    },
    createElement('strong', { className: 'dsh-invest-instrument-name' }, state.target.name ?? state.target.code ?? detailSymbolOf(state.target)),
    createElement('span', { className: 'dsh-invest-instrument-meta' },
      createElement('span', { className: 'dsh-invest-instrument-code' }, state.target.code ?? detailSymbolOf(state.target))));

    const pagerButton = (side: 'prev' | 'next'): ReactNode => createElement('button', {
      type: 'button',
      className: 'dsh-invest-instrument-arrow',
      'data-testid': `instrument-detail-${side}`,
      'aria-label': side === 'prev' ? translate('detail.prev') : translate('detail.next'),
      title: side === 'prev' ? translate('detail.prev') : translate('detail.next'),
      disabled: state.symbols.length < 2,
      onClick: () => {
        reportToHost('ui.instrument.pager', { direction: side, from: detailSymbolOf(state.target) });
        controller.pager(side === 'prev' ? -1 : 1);
      },
    }, createElement(side === 'prev' ? ChevronLeft : ChevronRight, { size: 18, strokeWidth: 1.8, 'aria-hidden': true }));

    const parts: DetailHeaderParts = {
      back: () => {
        const close = chrome.backStyle === 'close';
        const label = translate(close ? 'detail.close' : 'detail.back');
        return createElement('button', {
          type: 'button',
          className: 'dsh-invest-instrument-icon-button',
          'data-testid': 'instrument-detail-back',
          'data-back-style': close ? 'close' : 'back',
          'aria-label': label,
          title: label,
          ...(options.modal === true ? { 'data-modal-autofocus': true } : {}),
          onClick: () => { controller.back(); },
        }, createElement(close ? X : ArrowLeft, { size: 18, strokeWidth: 1.8, 'aria-hidden': true }));
      },
      identity,
      price: () => createElement(HeaderQuote, { ctx }),
      pager: pagerButton,
      search: () => createElement('button', {
        type: 'button',
        className: 'dsh-invest-instrument-icon-button',
        'data-testid': 'instrument-detail-search',
        'aria-label': translate('detail.search'),
        title: translate('detail.search'),
        onClick: () => { controller.search(); },
      }, createElement(Search, { size: 18, strokeWidth: 1.8, 'aria-hidden': true })),
      actions: headerActions,
    };

    const tabLabel = (tabId: string, fallback: string): string => {
      const contribution = deps.slots.snapshot().tabs.find((tab) => tab.id === tabId);
      if (contribution === undefined) return fallback;
      try {
        return typeof contribution.title === 'function' ? contribution.title() : contribution.title;
      } catch {
        return fallback;
      }
    };

    const warmSet = new Set(warm.filter((id) => id !== state.tab));

    const tabs = (): ReactNode => createElement('div', {
      className: 'dsh-invest-instrument-tabs',
      role: 'tablist',
      'aria-label': copy(locale, '标的详情', 'Instrument details'),
      'data-testid': 'instrument-detail-tabs',
      onKeyDown: (event: { key: string; preventDefault(): void }) => {
        const at = state.tabs.findIndex((tab) => tab.id === state.tab);
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          const next = event.key === 'Home' ? state.tabs[0] : state.tabs.at(-1);
          if (next !== undefined) {
            reportDetailTab(state.target, state.tab, next.id);
            controller.setTab(next.id);
          }
          return;
        }
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        const delta = event.key === 'ArrowRight' ? 1 : -1;
        const next = state.tabs[(at + delta + state.tabs.length) % state.tabs.length];
        if (next !== undefined) {
          reportDetailTab(state.target, state.tab, next.id);
          controller.setTab(next.id);
        }
      },
    }, state.tabs.map((tab) => createElement('button', {
      key: tab.id,
      type: 'button',
      role: 'tab',
      id: `dsh-invest-instrument-tab-${tab.id}`,
      className: 'dsh-invest-instrument-tab',
      'data-testid': `instrument-detail-tab-${tab.id}`,
      'aria-selected': tab.id === state.tab ? 'true' : 'false',
      'aria-controls': `dsh-invest-instrument-panel-${tab.id}`,
      tabIndex: tab.id === state.tab ? 0 : -1,
      ...(warmSet.has(tab.id) ? { 'data-warm': '1' } : {}),
      onClick: () => {
        reportDetailTab(state.target, state.tab, tab.id);
        controller.setTab(tab.id);
      },
    }, tabLabel(tab.id, tab.title))));

    const contributionOf = (tabId: string): DetailTabContribution | undefined =>
      deps.slots.snapshot().tabs.find((tab) => tab.id === tabId);

    const bodyOf = (contribution: DetailTabContribution, bodyCtx: DetailContext): ReactNode => {
      try {
        const node = contribution.render(bodyCtx);
        return node === null || node === undefined ? null : safe(contribution.id, node);
      } catch (error) {
        return inlineError(contribution.id, error);
      }
    };

    const tabBody = (tabId?: string): ReactNode => {
      if (tabId !== undefined) {
        const contribution = contributionOf(tabId);
        if (contribution === undefined || !allowed(contribution)) return null;
        return bodyOf(contribution, ctx);
      }
      const active = contributionOf(state.tab);
      const panel = active === undefined || !allowed(active) ? null : createElement('div', {
        key: active.id,
        className: 'dsh-invest-instrument-tabpanel',
        role: 'tabpanel',
        id: `dsh-invest-instrument-panel-${active.id}`,
        'aria-labelledby': `dsh-invest-instrument-tab-${active.id}`,
        'data-testid': `instrument-detail-panel-${active.id}`,
        'data-tab': active.id,
        'data-active': '1',
        ...(enter?.tab === active.id ? { 'data-enter': enter.direction } : {}),
      }, bodyOf(active, ctx));

      const host = warmHost.current;
      if (host === null) return panel;
      const warmCtx: DetailContext = { ...ctx, warm: true };
      const hidden: ReactNode[] = [];
      for (const id of warm) {
        if (id === state.tab) continue;
        const contribution = contributionOf(id);
        if (contribution === undefined || !allowed(contribution)) continue;
        hidden.push(createElement('div', {
          key: id,
          className: 'dsh-invest-instrument-tabpanel',
          'data-tab': id,
          'data-warm': '1',
        }, bodyOf(contribution, warmCtx)));
      }
      return createElement(Fragment, null,
        panel,
        hidden.length === 0 ? null : createPortal(hidden, host));
    };

    const chartOverlay = (): ReactNode => list(
      deps.slots.snapshot().chartOverlays,
      (overlay: DetailChartOverlayContribution) => createElement('div', {
        className: 'dsh-invest-instrument-chart-overlay-item',
        style: { pointerEvents: overlay.interactive === true ? 'auto' : 'none' },
      }, overlay.render(ctx)),
    );

    const chartToolbar = (): ReactNode => list(
      deps.slots.snapshot().chartToolbars,
      (action: DetailChartToolbarContribution) => {
        const label = typeof action.label === 'function' ? action.label() : action.label;
        return createElement('button', {
          type: 'button',
          className: 'dsh-invest-instrument-chart-action',
          title: label,
          'aria-label': label,
          'data-active': action.active?.(ctx) === true ? '1' : '0',
          'data-testid': `detail-chart-action-${action.id}`,
          onClick: () => {
            try {
              const result = action.run(ctx);
              if (result instanceof Promise) result.catch((error: unknown) => { warn(`详情图表动作 '${action.id}' 失败(${errorMessage(error)})`); });
            } catch (error) {
              warn(`详情图表动作 '${action.id}' 失败(${errorMessage(error)})`);
            }
          },
        }, action.icon(16));
      },
    );

    const slotApi: InstrumentDetailTemplateSlots = {
      header: () => chain(deps.slots.snapshot().headers, (header: DetailHeaderContribution) => header.render(ctx, parts)),
      headerActions,
      facts: () => list(deps.slots.snapshot().facts, (fact: DetailFactContribution) => fact.render(ctx)),
      chart: () => chain(deps.slots.snapshot().charts, (chart: DetailChartContribution) => chart.render(ctx)),
      chartOverlay,
      chartToolbar,
      splitter: () => createElement(DetailSplitter, { ctx }),
      tabs,
      tabBody,
    };

    const template = deps.templates.get(state.template.id) ?? deps.templates.get('default');
    let content: ReactNode;
    if (state.template.status !== 'ready') {
      content = createElement('section', {
        className: `dsh-invest-instrument-detail is-${variant}`,
        'data-testid': 'instrument-detail-skeleton',
      },
      createElement('header', { className: 'dsh-invest-instrument-header' }),
      createElement('div', { className: 'dsh-invest-instrument-scroll' },
        createElement('div', { className: 'dsh-invest-instrument-quote' }),
        createElement('div', { className: 'dsh-invest-instrument-chart-block' }),
        createElement('div', { className: 'dsh-invest-instrument-tabs' }),
        createElement('div', { className: 'dsh-invest-instrument-body' })));
    } else if (template === undefined) {
      content = inlineError('template', new Error(`详情模板 '${state.template.id}' 没有注册`));
    } else {
      try {
        /*
         * dock 是变体不是模板：布局固定为 DockLayout，tab 集合与默认 tab 仍按
         * 解析出来的标的模板算（插件按 templates 注册的 tab 才不会被滤掉）。
         */
        const layout = variant === 'dock' ? DockLayout : template.render;
        content = layout({ ctx, state, controller, slots: slotApi });
      } catch (error) {
        content = inlineError('template', error);
      }
    }

    return createElement('div', {
      ref: dialogRef,
      className: className === undefined ? 'dsh-invest-instrument-dialog' : `dsh-invest-instrument-dialog ${className}`,
      'data-testid': 'instrument-detail-dialog',
      ...(options.modal === true ? { role: 'dialog', 'aria-modal': 'true' } : {}),
      onPointerDown: () => { controller.focus(); },
      onFocusCapture: () => { controller.focus(); },
    },
    createElement(DetailQuoteSource, {
      need: tickerNeed,
      active: state.visible,
      slot: quoteSlot,
      ...(state.quoteHint === undefined ? {} : { hint: state.quoteHint }),
    }),
    createElement(InvestErrorBoundary, { t: translate }, content));
  });

  let root: Root | undefined;
  let container: HTMLElement | undefined;
  let disposed = false;

  return {
    id,
    controller,
    View,
    mount(target) {
      if (disposed) return () => undefined;
      container = target;
      root = createRoot(target);
      root.render(createElement(View));
      let unmounted = false;
      return () => {
        if (unmounted) return;
        unmounted = true;
        root?.unmount();
        root = undefined;
        container?.replaceChildren();
        container = undefined;
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root?.unmount();
      root = undefined;
      container?.replaceChildren();
      container = undefined;
      controller.dispose();
    },
  };
}
