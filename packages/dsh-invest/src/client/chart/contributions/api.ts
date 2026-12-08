// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 贡献回调拿到的 api 对象。
 *
 * 三条规矩：
 * 1. **字段是 getter**，读完立刻反映当前图（Vela 自己的 `WidgetContext` 也是这个
 *    规矩：字段是 live 的，不许缓存进长生命周期状态）。
 * 2. **不暴露 `chart`**：调用方只能通过这些方法驱动图，拿不到 Vela 实例。
 * 3. 对象按调用现场构造，构造本身不产生副作用。
 *
 * @module dsh-invest/client/chart/contributions/api
 */

import type { ChartInstrument } from '../../../shared/document.ts';
import type {
  ActionApi,
  ChartApi,
  ChartDialogApi,
  ChartIndicatorsApi,
  ChartSurface,
  ContributionPointer,
  MarketApi,
  MarksApi,
  PanelApi,
  SymbolSearchContext,
} from '../../../shared/chart-contributions/types.ts';

export { createMarketApi } from './market.ts';
export type { HostProviderLike } from './market.ts';

/** 当前图的可变视图（Vela 的 `WidgetContext` 里我们用到的那几个成员）。 */
export interface ChartViewLike {
  readonly symbol: string;
  readonly timeframe: string;
  readonly priceStyle: string;
  readonly live: boolean;
  readonly session?: string;
  setTimeframe(timeframe: string): void;
  setPriceStyle(style: string): void;
  openSymbolSearch(query?: string, context?: SymbolSearchContext): void;
  togglePanel(id: string, open?: boolean): void;
  toast(message: string, kind?: 'info' | 'success' | 'error'): void;
  /** 把元素停到面板底部的 strip（Vela 的 `WidgetContext.dockStrip`）。 */
  dockStrip?(element: HTMLElement): () => void;
}

/** api 的非视图依赖。 */
export interface ApiDeps {
  readonly locale: () => 'zh' | 'en';
  readonly surface: ChartSurface;
  readonly indicators: ChartIndicatorsApi;
  readonly dialog: ChartDialogApi;
  readonly market: MarketApi;
  readonly marks: MarksApi;
  /** 换标的/周期的订阅（由总控提供）。 */
  readonly marketChanges: { subscribe(listener: () => void): () => void };
  /** 当前活动 cell 的结构化标的。 */
  readonly instrument: () => ChartInstrument | undefined;
  /** 结构化换标的。 */
  readonly setInstrument: (instrument: ChartInstrument) => void;
}

/** 面板多出来的那几项。 */
export interface PanelExtra {
  readonly headerSlot?: HTMLElement;
  dockStrip(element: HTMLElement): () => void;
  setMaximized(maximized: boolean): void;
}

/** 把 view 的 session 收成封闭集合。 */
function sessionOf(view: ChartViewLike): 'regular' | 'extended' | undefined {
  return view.session === 'regular' || view.session === 'extended' ? view.session : undefined;
}

/**
 * 把公共字段装到一个目标对象上（getter）。
 * @param target - 目标对象。
 * @param id - 注册者 id。
 * @param view - 当前图视图。
 * @param deps - 非视图依赖。
 */
function defineBase(target: object, id: string, view: ChartViewLike, deps: ApiDeps): void {
  Object.defineProperties(target, {
    id: { value: id, enumerable: true },
    locale: { get: () => deps.locale(), enumerable: true },
    surface: { get: () => deps.surface, enumerable: true },
    indicators: { get: () => deps.indicators, enumerable: true },
    dialog: { get: () => deps.dialog, enumerable: true },
    symbol: { get: () => view.symbol, enumerable: true },
    timeframe: { get: () => view.timeframe, enumerable: true },
    priceStyle: { get: () => view.priceStyle, enumerable: true },
    live: { get: () => view.live, enumerable: true },
    session: { get: () => sessionOf(view), enumerable: true },
    market: { get: () => deps.market, enumerable: true },
    marks: { get: () => deps.marks, enumerable: true },
    instrument: { get: () => deps.instrument(), enumerable: true },
  });
  Object.assign(target, {
    setSymbolWithInstrument: (instrument: ChartInstrument) => { deps.setInstrument(instrument); },
    setTimeframe: (timeframe: string) => { view.setTimeframe(timeframe); },
    setPriceStyle: (style: string) => { view.setPriceStyle(style); },
    openSymbolSearch: (query?: string, context?: SymbolSearchContext) => { view.openSymbolSearch(query, context); },
    togglePanel: (panelId: string, open?: boolean) => { view.togglePanel(panelId, open); },
    toast: (message: string, kind?: 'info' | 'success' | 'error') => { view.toast(message, kind); },
    onMarketChange: (listener: () => void) => deps.marketChanges.subscribe(listener),
  });
}

/**
 * 造一个基础 api。
 * @param id - 注册者 id。
 * @param view - 当前图视图。
 * @param deps - 非视图依赖。
 * @returns `ChartApi`。
 */
export function chartApiOf(id: string, view: ChartViewLike, deps: ApiDeps): ChartApi {
  const api = {};
  defineBase(api, id, view, deps);
  return api as ChartApi;
}

/**
 * 造一个面板 api。
 * @param id - 注册者 id。
 * @param view - 当前图视图。
 * @param deps - 非视图依赖。
 * @param extra - 面板专属能力。
 * @returns `PanelApi`。
 */
export function panelApiOf(
  id: string,
  view: ChartViewLike,
  deps: ApiDeps,
  extra: PanelExtra,
): PanelApi {
  const api = {};
  defineBase(api, id, view, deps);
  Object.defineProperties(api, {
    headerSlot: { get: () => extra.headerSlot, enumerable: true },
    dockStrip: { value: (element: HTMLElement) => extra.dockStrip(element) },
    setMaximized: { value: (maximized: boolean) => { extra.setMaximized(maximized); } },
  });
  return api as PanelApi;
}

/**
 * 造一个动作 api。
 * @param id - 注册者 id。
 * @param view - 当前图视图。
 * @param deps - 非视图依赖。
 * @param pointer - 右键落点（只有 context 目标有）。
 * @returns `ActionApi`。
 */
export function actionApiOf(
  id: string,
  view: ChartViewLike,
  deps: ApiDeps,
  pointer?: ContributionPointer,
): ActionApi {
  const api = {};
  defineBase(api, id, view, deps);
  Object.defineProperty(api, 'pointer', { value: pointer, enumerable: true });
  return api as ActionApi;
}
