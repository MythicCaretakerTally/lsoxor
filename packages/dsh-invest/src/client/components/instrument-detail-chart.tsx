// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的详情页中间的 Vela K 线。
 *
 * ## 为什么是 VelaWorkspace，而不是 bare Vela
 *
 * 图表 tab 的画线、撤销/重做、风格、指标、截图、警报和状态持久化都长在
 * VelaWorkspace 这层壳上。详情页只取**单 cell**（`layout:false`），去掉
 * symbol/layout 两个顶栏入口和 statusline/bottombar，保留 Vela 自己的周期条；
 * 交易面板、布局对话框和插件贡献槽不在详情页出现。
 *
 * ## 周期
 *
 * 周期预设由 venue 的 `/sources` 投影决定（`venueTimeframesOf`），只把支持的档位
 * 交给顶栏，并把它们全部 pin 成 favorite chips。读不到列表就 fail open 到全部档位，
 * 最多等 1.2s，不能让一个顶栏列表把整张图卡在 loading。
 *
 * ## 状态
 *
 * 详情图不走 chart.json：`<workspace>/.dsh/invest/detail-chart.sqlite` 按
 * `venue:ticker` 存 VelaWorkspace.getState()。切标的先保存旧图、再读新图的状态；
 * 建图时先套 state，再把市场钉回当前标的/周期。
 *
 * ## 数据与颜色
 *
 * 历史走宿主 `/router/history`（或插件直连 provider），形成中的 bar 复用页面唯一的
 * sharedMarketStream；Vela 仍是动态 import，第一次真的画图才执行。涨跌色由自选表
 * 传入具体色值（canvas 读不到 CSS 变量）。
 *
 * @module dsh-invest/client/components/instrument-detail-chart
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import type { DataProvider, NativeIndicatorInfo, OHLCV, VelaTheme } from '@luxalgo/vela';
import { registerIcon, registerWidgetAction, widgetActions, type WidgetContext } from '@luxalgo/vela/plugin';
import { describeError } from '../../shared/errors.ts';
import { venueClockOf, venueStreamChannelsOf, venueTimeframesOf } from '../chart/venue-timeframes.ts';
import { setIntradayContext, setIntradaySupport } from '../chart/intraday-entry.ts';
import type { IntradaySubject } from '../../shared/invest/intraday.ts';
import type { VenueClock } from '../../shared/venue-clock.ts';
import type { StreamChannel } from '../../shared/invest/stream.ts';
import type { InstrumentDetailTarget } from '../instrument/types.ts';
import { sharedMarketStream } from '../chart/market-stream.ts';
import { marketOfTicker } from '../instrument/market.ts';
import { readDocumentTheme, type VelaThemeName } from '../chart/theme.ts';
import { currentColorScheme, subscribeColorScheme, upDownColorsOf } from '../color-scheme.ts';
import { stripWorkspaceThemeEchoes } from '../chart/config-theme.ts';
import { ensureVelaLocales, velaLocaleOf } from '../chart/vela-locale.ts';
import { chartApiOf, type ChartViewLike } from '../chart/contributions/api.ts';
import { createNativeIndicatorsApi, type NativeChartLike } from '../chart/indicators-port.ts';
import { nativeInputsOf } from '../chart/native-detail.ts';
import { createChartDialog } from '../chart/chart-dialog.ts';
import { hasChartPicker, openChartPicker, subscribeContributions } from '../chart/contributions/registry.ts';
import { domIdOf } from '../../shared/chart-contributions/ids.ts';
import { rememberSurfaceApi, surfaceApiOf } from '../chart/surface-api.ts';
import type { ChartApi } from '../../shared/chart-contributions/types.ts';
import type { ContractSpec, MarketFamily } from '../../shared/invest/identity.ts';
import { timeframeOfVela } from '../../shared/invest/timeframe.ts';
import { DETAIL_BARS, loadDetailBars } from '../detail-bars.ts';
import { preloadDepthFor, visibleBarsBetween } from '../detail-preload.ts';
import { createDetailChartStateApi, type DetailChartStateApi } from '../detail-chart-state.ts';
import type { ChartInstrument } from '../../shared/document.ts';
import { velaSymbolOf } from '../../shared/invest/identity.ts';
import type { DetailChartPort } from '../instrument/types.ts';

/** 向左拖到已加载历史边缘时，一次补多少根。 */
const DETAIL_BARS_STEP = 480;
/** 详情图最多加载的历史深度，防止无底洞。 */
const DETAIL_BARS_MAX = 20_000;

/** 每张详情图一个独立的 settings action id,避免全局 context 落到别的图。 */
let detailSettingsSequence = 0;

/** 一张详情图的小端口；测试用一个只记录参数的替身。 */
export interface DetailChartHandle {
  setTheme(theme: VelaThemeName): void;
  /** 跟随宿主切换 Vela 界面语言;不重建图。 */
  setLocale?(locale: 'zh' | 'en'): void;
  destroy(): void;
  /** 同一个图切市场（不销毁实例，指标/设置都保留）。 */
  setMarket?(symbol: string, timeframe: string): Promise<void>;
  /** 涨跌色变化:直接改渲染配置,不重建图。 */
  setColors?(upColor?: string, downColor?: string): void;
  /** 读取失败后在原图上重试。 */
  retry?(): Promise<void>;
  /** 容器尺寸变化后重排(分裂条拖动、窄栏/整页切换)。 */
  resize?(): void;
  /** 整份 VelaWorkspace 状态(指标/画线/图表设置/可视窗口)。 */
  getState?(): unknown;
  /** 恢复一份 VelaWorkspace 状态(同一布局原地应用)。 */
  applyState?(state: unknown): void;
  /** 当前实际周期(Vela 写法)。 */
  getTimeframe?(): string | undefined;
  /** 只换周期,不换标的(详情页 chart.* 动作用)。 */
  setTimeframe?(timeframe: string): Promise<void>;
  /** 隐藏时退订 forming bar;显示时重订。 */
  setPaused?(paused: boolean): void;
  /** 当前图 PNG data URL。 */
  screenshot?(): string | null;
  /** 打开 Vela 自带的图表设置对话框（Canvas / Scales and lines / …）。 */
  openSettings?(): void;
  /** Vela 已注册的原生指标目录。 */
  availableIndicators?(): Promise<readonly NativeIndicatorInfo[]>;
  /** 往图上加一个原生指标（SMA / EMA / BOLL / RSI / MACD …）。 */
  addIndicator?(type: string): void;
  /** 把「这个 workspace host 支不支持分时」写进入口表并刷新动作。 */
  setIntradaySupport?(supported: boolean): void;
  /** 分时的 subject/clock：动作取昨收/状态行/交互锁用，不解析符号串。 */
  setIntradayContext?(context: {
    readonly subject: IntradaySubject;
    readonly clock?: VenueClock;
    readonly setStatuslineOhlc?: (visible: boolean) => void;
    readonly setInteractionLock?: (locked: boolean) => void;
  }): void;
  /** 分时里隐藏/恢复原生 OHLC 状态行。 */
  setStatuslineOhlc?(visible: boolean): void;
  /** 分时里锁住/恢复平移、缩放与触摸滑动。 */
  setInteractionLock?(locked: boolean): void;
  /** Vela workspace 的根元素（分时事件的源）；没有时 undefined。 */
  workspaceHost?(): HTMLElement | undefined;
}

/** 建图入参。 */
export interface DetailChartOptions {
  readonly symbol: string;
  /** 结构化身份；缺省时从 `symbol` 兜底解析。 */
  readonly venue?: string;
  readonly ticker?: string;
  readonly market?: string;
  readonly timeframe: string;
  readonly theme: VelaThemeName;
  /** 界面语言;缺省英文。Vela 的菜单/设置/指标目录按它翻译。 */
  readonly locale?: 'zh' | 'en';
  readonly upColor?: string;
  readonly downColor?: string;
  /** 触屏/整页落点:设置对话框走 Vela 的 mobile 呈现(全屏)。 */
  readonly mobile?: boolean;
  /** 数据面的状态回调（加载/就绪/空/失败）。 */
  readonly onStatus?: (status: 'loading' | 'ready' | 'empty' | 'error', message?: string) => void;
  /** 该 venue 支持的周期（Vela 写法）；空/缺省用 Vela 缺省。 */
  readonly timeframes?: readonly string[];
  /** 要 pin 在顶部周期条里的周期；默认与 timeframes 相同。 */
  readonly favoriteTimeframes?: readonly string[];
  /** 数据库里恢复的 VelaWorkspace 状态。 */
  readonly initialState?: unknown;
  /** 持久化:图表状态变化时上报整份 state。 */
  readonly onStateChange?: (state: unknown) => void;
  /** 顶栏换周期时上报当前周期。 */
  readonly onTimeframeChange?: (timeframe: string) => void;
}

/** 详情图组件的 props。 */
export interface InstrumentDetailChartProps {
  /** 换标的时同步页面选择器；图表本身也会 setMarket。 */
  readonly onSymbolChange?: (instrument: ChartInstrument) => Promise<void>;
  /** 把图句柄交给实例；卸载时收到 undefined。 */
  readonly onPort?: (port: DetailChartPort | undefined) => void;
  /** 实例可见性；隐藏时暂停 forming bar。 */
  readonly visible?: boolean;
  /** `venue:ticker`。 */
  readonly symbol: string;
  readonly locale: 'zh' | 'en';
  /** 具体色值（不是 CSS 变量）：Vela 在 canvas 里画。 */
  readonly upColor?: string;
  readonly downColor?: string;
  /** 触屏/整页落点:设置对话框走 Vela 的 mobile 呈现(全屏)。 */
  readonly mobile?: boolean;
  /**
   * 该标的所属 venue 支持的周期(Vela 写法);缺省按 `/sources` 的 venue 投影读。
   * 只用于过滤周期条:过滤后为空时保留全部档位(fail open)。
   */
  readonly supportedTimeframes?: readonly string[];
  /** 结构化身份；分时用它建 subject，不解析 symbol。 */
  readonly target: InstrumentDetailTarget;
  /** 详情图表状态数据库客户端；缺省自建。 */
  readonly stateApi?: DetailChartStateApi;
  /** chart.* 动作换标的:由页面把 id/ticker 映射到自己的选择器。 */
  /** 测试注入口；缺省动态 import Vela。 */
  readonly createChart?: (
    container: HTMLElement,
    options: DetailChartOptions,
  ) => DetailChartHandle | Promise<DetailChartHandle>;
}

/** 周期。id 是 Vela 周期写法，label 只用于这个条。 */
const PERIODS = [
  { id: '15', zh: '15分', en: '15m' },
  { id: '60', zh: '1小时', en: '1h' },
  { id: '240', zh: '4小时', en: '4h' },
  { id: 'D', zh: '日线', en: '1D' },
  { id: 'W', zh: '周线', en: '1W' },
] as const;

const DEFAULT_PERIOD = 'D';

function copy(locale: 'zh' | 'en', zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

/**
 * 一张详情图自己的 DataProvider。
 *
 * `getBars` 走宿主（或插件直连）的历史接口；`subscribe` **复用页面唯一的**
 * `sharedMarketStream`（Router 那条 WebSocket），所以切标的只是换订阅，不会新开
 * 连接，也不会重建图表。推送失败不影响已经读到的 bars。
 * @param venue - 数据源 id。
 * @param onStatus - 数据面状态回调。
 * @returns 交给 Vela feed 的 provider。
 */
interface PausableDetailProvider {
  readonly provider: DataProvider;
  setPaused(paused: boolean): void;
}

function chartProviderOf(
  venue: string,
  market: string | undefined,
  onStatus?: (status: 'loading' | 'ready' | 'empty' | 'error', message?: string) => void,
): PausableDetailProvider {
  let paused = false;
  let live: (() => void) | undefined;
  let liveQuery: { ticker: string; timeframe: string; onBar: (bar: OHLCV) => void } | undefined;

  const stopLive = (): void => {
    live?.();
    live = undefined;
  };

  const startLive = (): void => {
    if (paused || live !== undefined || liveQuery === undefined) return;
    const { ticker, timeframe, onBar } = liveQuery;
    const identity = marketOfTicker(ticker, market, venue);
    // Hub 的 stream caps 用契约层周期（1d/1h），Vela 的 D/60 要先换算。
    const resolution = timeframeOfVela(timeframe) ?? timeframe;
    live = sharedMarketStream().subscribe({
      venue,
      ticker: identity.ticker,
      timeframe: resolution,
      ...(identity.family === undefined ? {} : { family: identity.family }),
      ...(identity.contract === undefined ? {} : { contract: identity.contract }),
    }, onBar, () => {
      // 实时推送失败时保留已有 bars;下一次重连会重新订阅。
    });
  };

  const provider: DataProvider = {
    info: () => ({
      name: venue,
      capabilities: { enumerate: false, stream: true, symbolInfo: false },
    }),
    async getBars(ticker, timeframe, range) {
      // 向左拖动补历史是后台请求:不能把整张图切回 loading/empty,也不能弹错误。
      const historyRequest = range.from !== undefined || range.to !== undefined;
      if (!historyRequest) onStatus?.('loading');
      try {
        const bars = await loadDetailBars({ venue, ticker, ...(market === undefined ? {} : { market }) }, timeframe, range);
        if (bars.length === 0) {
          if (!historyRequest) onStatus?.('empty');
          return [];
        }
        if (!historyRequest) onStatus?.('ready');
        return [...bars];
      } catch (error) {
        if (!historyRequest) onStatus?.('error', describeError(error));
        throw error;
      }
    },
    subscribe(ticker, timeframe, onBar) {
      liveQuery = { ticker, timeframe, onBar };
      startLive();
      return () => {
        stopLive();
        liveQuery = undefined;
      };
    },
  };

  return {
    provider,
    setPaused(next) {
      if (next === paused) return;
      paused = next;
      if (paused) stopLive();
      else startLive();
    },
  };
}

/**
 * 默认建图：Vela K 线 + 数据 Provider + 共享行情流。
 *
 * 实例只建一次；切标的/周期走 `chart.setMarket`，指标、设置、缩放都保留，也不会
 * 重建 canvas —— 这是「切换不卡顿」的关键。
 * @param container - 画布容器。
 * @param options - 标的/周期/主题/颜色/状态回调。
 * @returns 图句柄。
 */
async function createVelaChart(container: HTMLElement, options: DetailChartOptions): Promise<DetailChartHandle> {
  ensureVelaLocales();
  const [{ VelaWorkspace }, { resolveTheme, timeframeToMs }, { installVelaDrawToolsAction, installVelaSettingsAction, installVelaIntradayAction }] = await Promise.all([
    import('@luxalgo/vela/workspace'),
    import('@luxalgo/vela'),
    import('../chart/extensions.ts'),
  ]);
  /*
   * Vela 的 topbar 没有内置 settings id:注册一张图自己的 gear action 并 pin 住。
   * run 闭包绑定到这张图,不读全局 context —— 详情图与图表 tab 同时挂载时,全局
   * context 可能指向另一张图,设置窗会在不可见图上打开。
   */
  const settingsActionId = `dsh-invest.detail-settings-${(detailSettingsSequence += 1)}`;
  let openOwnSettings: (() => void) | undefined;
  const disposeSettings = installVelaSettingsAction({
    id: settingsActionId,
    run: () => { openOwnSettings?.(); },
  });
  // 详情图的顶栏 composition 也钉了 `dsh-invest.intraday`；动作注册是全局的。
  installVelaIntradayAction();
  /**
   * 画线工具栏 + 撤销/重做默认收起;右上角这个 action 用 Vela 自己的两个开关一起
   * 切换:`chart.drawings.showToolbar` 管左侧画线栏(含 gutter 的保留/释放),
   * `ctx.topbar.setVisible` 管顶栏按钮、移动端入口与快捷键 —— 不靠 CSS 显隐。
   * 不销毁工具栏:画线工具/按钮的状态保留,展开即用。
   */
  let drawingToolsVisible = false;
  let drawToolsButton: HTMLButtonElement | null = null;
  let applyDrawingTools: ((visible: boolean, ctx: WidgetContext) => void) | undefined;
  const drawToolsActionId = `dsh-invest.detail-draw-tools-${(detailSettingsSequence += 1)}`;
  const disposeDrawTools = installVelaDrawToolsAction({
    id: drawToolsActionId,
    run: (ctx) => {
      drawingToolsVisible = !drawingToolsVisible;
      applyDrawingTools?.(drawingToolsVisible, ctx);
      drawToolsButton?.setAttribute('data-active', drawingToolsVisible ? '1' : '0');
    },
  });
  let currentUp = options.upColor;
  let currentDown = options.downColor;
  /*
   * 只给 upColor/downColor 选项不够:当前价线、成交量等从 theme 取色。CN 红涨时
   * 这几处会仍按默认的绿涨画。所以把两个色值也盖进自定义主题。
   */
  const themed = (name: VelaThemeName): VelaTheme => ({
    ...resolveTheme(name),
    ...(currentUp === undefined ? {} : { upColor: currentUp }),
    ...(currentDown === undefined ? {} : { downColor: currentDown }),
  });
  let terminal: 'empty' | 'error' | undefined;
  const report = (status: 'loading' | 'ready' | 'empty' | 'error', message?: string): void => {
    if (status === 'empty' || status === 'error') terminal = status;
    options.onStatus?.(status, message);
  };
  const venue = options.venue ?? '';
  if (venue === '') throw new Error(`详情图缺少 venue:${options.symbol}`);
  const pausable = chartProviderOf(venue, options.market, (status, message) => { report(status, message); });
  let detailApiForAction: ChartApi | undefined;
  let disposeEarlyAction: (() => void) | undefined;
  const pickerActionId = domIdOf('dsh-invest-indicator:picker');
  {
    if (hasChartPicker() && !widgetActions('topbar').some((action) => (action as { id?: unknown }).id === pickerActionId)) {
      registerIcon('dsh-detail-indicators', '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 17l4-5 3 2 5-7 6 4"/></svg>');
      disposeEarlyAction = registerWidgetAction({
        id: pickerActionId,
        target: 'topbar',
        label: copy(options.locale ?? 'en', '指标', 'Indicators'),
        icon: 'dsh-detail-indicators',
        align: 'left',
        order: 20,
        mobile: 'bar',
        run: (ctx: unknown) => {
          const api = surfaceApiOf(ctx) ?? detailApiForAction;
          if (api !== undefined) openChartPicker(api);
        },
      });
    }
  }
  /*
   * VelaWorkspace 才是图表 tab 的完整壳:多 cell 内核、topbar、画线、回放、
   * 撤销/重做、警报、截图都在它这一侧。详情页只取**单 cell** 内核,把顶部
   * symbol/layout 藏掉,换成自己的 header + Vela 的周期条。
   */
  const workspace = new VelaWorkspace(container, {
    layout: false,
    drawingToolbar: false,
    // 详情图是固定高度嵌在页面里的,不走 Vela 的全屏 mobile chrome;否则顶栏周期条会退场。
    layoutMode: 'desktop',
    /*
     * 只隐藏 symbol 和 layout。actions/panels 是插件贡献槽:详情页明确不接
     * 交易面板/布局对话框/插件贡献,所以这两个槽也留空;style/indicators/
     * undo-redo/alerts/screenshot 都是 Vela 自带,保留。
     */
    topbar: {
      left: ['timeframes', 'dsh-invest.intraday', 'style', pickerActionId, 'undo-redo'],
      right: ['alerts', 'screenshot', drawToolsActionId, settingsActionId],
    },
    statusline: false,
    bottombar: false,
    persist: false,
    ...(options.timeframes === undefined || options.timeframes.length === 0
      ? {}
      : { timeframes: [...options.timeframes] }),
    symbol: options.symbol,
    timeframe: options.timeframe,
    theme: themed(options.theme),
    locale: velaLocaleOf(options.locale ?? 'en'),
    live: true,
    bars: DETAIL_BARS,
    priceStyle: 'candles',
    volume: true,
    providers: {
      [venue]: () => pausable.provider,
    },
    ...(currentUp === undefined ? {} : { upColor: currentUp }),
    ...(currentDown === undefined ? {} : { downColor: currentDown }),
  });
  const chart = workspace.chart;
  /*
   * 详情图只接一个指标选择器：动作 id 与图表页相同，topbar 组合显式列出这个 id。
   * 动作执行时用 surface-api 按 ctx 解析到这张图的 ChartApi。
   */
  const detailDialog = createChartDialog({
    begin: () => {
      try { chart.renderer.closeDialogs(); } catch { /* 旧渲染器 */ }
      return workspace.keymap.pushScope('dialog');
    },
  });
  const detailIndicators = createNativeIndicatorsApi({
    chart: chart as unknown as NativeChartLike,
    inputsOf: nativeInputsOf,
    addNative: (type, inputs) => {
      const context = workspace.context() as unknown as { addNativeIndicator?: (type: string, options?: { inputs?: Record<string, unknown> }) => void };
      if (context.addNativeIndicator !== undefined) {
        context.addNativeIndicator(type, inputs === undefined ? undefined : { inputs: inputs as never });
        return;
      }
      chart.addNativeIndicator(type, inputs === undefined ? undefined : { inputs: inputs as never });
    },
  });
  const detailView: ChartViewLike = {
    get symbol() { return chart.market.symbol ?? options.symbol; },
    get timeframe() { return chart.market.timeframe ?? options.timeframe; },
    get priceStyle() { return 'candles'; },
    live: true,
    setTimeframe: (value) => { void chart.setMarket({ symbol: chart.market.symbol ?? options.symbol, timeframe: value }); },
    setPriceStyle: () => {},
    openSymbolSearch: () => {},
    togglePanel: () => {},
    toast: (message, kind) => { try { workspace.context().toast(message, kind); } catch { /* 旧 workspace */ } },
  };
  const detailApi = chartApiOf('dsh-invest:detail-indicator-picker', detailView, {
    locale: () => options.locale ?? 'en',
    surface: 'detail',
    indicators: detailIndicators,
    dialog: detailDialog,
    market: {} as never,
    marks: { add: () => {}, set: () => {}, remove: () => {}, clear: () => {}, defineGroup: () => {} },
    marketChanges: { subscribe: () => () => {} },
    instrument: () => ({ venue, ticker: options.ticker ?? '', ...(options.market === undefined ? {} : { market: options.market }) }),
    setInstrument: () => {},
  });
  detailApiForAction = detailApi;
  const disposeChartSurface = rememberSurfaceApi(chart, detailApi);
  const disposeContextSurface = rememberSurfaceApi(workspace.context(), detailApi);
  const disposeSurface = () => { disposeContextSurface(); disposeChartSurface(); };
  setTimeout(() => { try { workspace.refreshActions(); } catch { /* 已销毁 */ } }, 0);
  let disposeDetailKey: (() => void) | undefined;
  let detailPickerSeated = false;
  const syncDetailPicker = (): void => {
    const wanted = hasChartPicker();
    if (wanted === detailPickerSeated) return;
    if (wanted) {
      disposeDetailKey = typeof workspace.keymap.register === 'function'
        ? workspace.keymap.register({
          id: 'dsh-invest-indicator:picker-key',
          label: copy(options.locale ?? 'en', '指标', 'Indicators'),
          keys: '/',
          run: () => { openChartPicker(detailApi); },
        })
        : () => {};
    } else {
      disposeDetailKey?.();
      disposeDetailKey = undefined;
    }
    detailPickerSeated = wanted;
  };
  syncDetailPicker();
  const unsubscribeDetailPicker = subscribeContributions(syncDetailPicker);
  // VelaWorkspace 的 theme 是 chrome；chart renderer 默认 DARK_THEME，必须一起设。
  chart.setTheme(themed(options.theme));
  openOwnSettings = () => { chart.renderer.openSettings(); };
  drawToolsButton = container.querySelector(`[data-action-id="${drawToolsActionId}"]`);
  applyDrawingTools = (visible, ctx) => {
    chart.drawings.showToolbar(visible);
    ctx.topbar.setVisible('undo-redo', visible);
  };
  // 默认收起:共享工具栏不建(drawingToolbar:false),单元的 Vela 画线栏关闭;
  // 撤销/重做用 workspace 的 topbar API 隐藏。
  chart.drawings.showToolbar(false);
  try { workspace.context().topbar.setVisible('undo-redo', false); } catch { /* 旧 workspace */ }
  /*
   * 设置对话框不能挂在这个固定高度的 stage 里:stage 是 overflow:hidden,弹窗下半截
   * 会被裁掉;它还会被页面 header/tab 条压住。Vela 的 `dialogHost` feature 正是为
   * 这种内嵌图准备的:把对话框 portal 到 body 上的固定层,层级高于页面。
   */
  const dialogHost = document.createElement('div');
  dialogHost.className = 'dsh-invest-instrument-chart-dialog-host';
  dialogHost.setAttribute('data-testid', 'instrument-detail-chart-dialog-host');
  document.body.appendChild(dialogHost);
  try { chart.renderer.set('dialogHost', dialogHost); } catch { /* 旧渲染器没有这个 feature */ }
  /**
   * 主题变量从图表 root 复制到 body 上的 dialogHost。Vela 的设置对话框样式大量
   * 读 --vela-*;host 在 root 之外时这些变量为空,面板背景会变成透明。
   */
  const syncDialogTokens = (): void => {
    const source = container.querySelector<HTMLElement>('.vela-workspace') ?? container.firstElementChild;
    if (!(source instanceof HTMLElement)) return;
    const computed = getComputedStyle(source);
    for (const name of computed) {
      if (!name.startsWith('--vela-')) continue;
      dialogHost.style.setProperty(name, computed.getPropertyValue(name));
    }
    // 主题变量复制后也把 Vela 的 body/对话框层背景显式钉成不透明。
    const surface = computed.getPropertyValue('--vela-surface').trim();
    if (surface !== '') dialogHost.style.setProperty('--vela-surface', surface);
  };
  /*
   * 顶栏周期条要 pin 住所有**该 venue 支持**的周期:默认的 favorite chips 是
   * 空的,只显示 dropdown;这里把 state 里的 timeframeFavorites 设成支持列表。
   * 先套数据库里的 state(指标/画线/图表设置/可视窗口),再覆盖 favorites。
   */
  try {
    if (options.initialState !== undefined) workspace.applyState(stripWorkspaceThemeEchoes(options.initialState));
  } catch { /* 坏 state 丢掉,图仍然能开 */ }
  const favorites = options.favoriteTimeframes ?? options.timeframes;
  if (favorites !== undefined && favorites.length > 0) {
    try {
      workspace.applyState({ ...workspace.getState(), timeframeFavorites: [...favorites] });
    } catch { /* 旧 workspace 没有这个字段 */ }
  }
  /*
   * 向左拖到已加载的历史边缘时加深:Vela 的 `setMarket({bars})` 是深度重配,
   * 会从最老一根向前 backfill。只把用户真的拖动过之后、且视口已经贴到最早
   * bar 时才触发,避免首屏 fit 就无限加深。
   */
  let historyDepth = DETAIL_BARS;
  let oldestTime = 0;
  let depthPending = false;
  let depthDone = false;
  let userTouched = false;
  let intervalMs = 86_400_000;
  try { intervalMs = timeframeToMs(options.timeframe); } catch { /* 非标准周期按日线兜底 */ }
  const visibleBarsOf = (): number | undefined => {
    try {
      const range = chart.getVisibleRange();
      if (range === null) return undefined;
      const timeframe = chart.market.timeframe ?? options.timeframe;
      return visibleBarsBetween(range.from, range.to, timeframeToMs(timeframe));
    } catch {
      return undefined;
    }
  };
  /**
   * 首屏/缩放到比已加载更宽时，把深度补到「可见根数 + 20%」。
   * 这是深度扩展，不换标的；Vela 只从最老一根向前 backfill。
   */
  const ensurePreloadDepth = (): void => {
    if (depthPending || depthDone) return;
    const target = preloadDepthFor(visibleBarsOf());
    if (target === undefined) return;
    const next = Math.min(DETAIL_BARS_MAX, target);
    if (next <= historyDepth) return;
    depthPending = true;
    const previous = historyDepth;
    historyDepth = next;
    void chart.setMarket({ bars: next }).catch(() => { historyDepth = previous; depthPending = false; });
  };
  /*
   * 用户真的动过这张图，才允许向左补更深的历史。触控板双指平移不会发
   * pointerdown，只发 wheel；漏掉它时往左拖到最早一根也不会再取历史。
   */
  const markTouched = (): void => { userTouched = true; };
  const touchedEvents = ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const;
  for (const type of touchedEvents) container.addEventListener(type, markTouched, { capture: true, passive: true });
  const offHistory = chart.on('history:complete', ({ reason, oldestTime: loadedOldest, barsLoaded }) => {
    oldestTime = loadedOldest;
    historyDepth = Math.max(historyDepth, barsLoaded);
    depthPending = false;
    if (reason === 'genesis') depthDone = true;
  });
  const deepenIfNeeded = (from: number): void => {
    if (!userTouched || depthPending || depthDone || oldestTime <= 0) return;
    if (from > oldestTime + Math.max(1, intervalMs * 0.25)) return;
    if (historyDepth >= DETAIL_BARS_MAX) { depthDone = true; return; }
    const visibleTarget = preloadDepthFor(visibleBarsOf());
    const next = Math.min(
      DETAIL_BARS_MAX,
      Math.max(historyDepth + DETAIL_BARS_STEP, visibleTarget ?? 0),
    );
    if (next <= historyDepth) { depthDone = true; return; }
    depthPending = true;
    const previous = historyDepth;
    historyDepth = next;
    void chart.setMarket({ bars: next }).catch(() => { historyDepth = previous; depthPending = false; });
  };
  const offViewport = chart.on('viewport:changed', ({ from }) => { deepenIfNeeded(from); });
  // state 可能恢复了另一个市场/周期;详情页的当前标的才是权威。
  try { await chart.setMarket({ symbol: options.symbol, timeframe: options.timeframe }); } catch { /* provider 会报 */ }
  // 首屏按实际可见根数补一次；`fitContent` 只显示 200 根时不会多取。
  ensurePreloadDepth();
  // 初始 history:complete 在极快的数据源上可能早于监听器;用当前视口兜底。
  if (oldestTime === 0) {
    try { oldestTime = chart.getVisibleRange()?.from ?? 0; } catch { /* 旧图表没有该 API */ }
  }
  const applyThemeBackground = (theme: VelaTheme): void => {
    try {
      chart.renderer.applyConfig({ layout: { background: theme.background } });
    } catch { /* 旧渲染器没有富配置 */ }
  };
  const initialTheme = themed(options.theme);
  applyThemeBackground(initialTheme);
  syncDialogTokens();
  try {
    chart.renderer.applyConfig({ margins: { top: 0, bottom: 0, right: 0 } });
    chart.renderer.set('gridlines', true);
  } catch { /* 旧渲染器没有富配置 */ }
  // 新图默认「MA20 + 布林带 + RSI」;用户已经加/删过指标(保存清单不是旧默认)就不再补。
  for (const type of defaultIndicatorsFor(options.initialState)) {
    try { chart.addNativeIndicator(type); } catch { /* 指标不可用时只画 K 线 */ }
  }
  void chart.ready().then(() => {
    if (terminal === undefined) report('ready');
  }).catch(() => { /* provider 已经报过 */ });
  const offState = workspace.on('state:changed', () => {
    options.onStateChange?.(stripWorkspaceThemeEchoes(workspace.getState()));
  });
  const offMarket = chart.on('market:changed', ({ timeframe }) => {
    options.onTimeframeChange?.(timeframe);
    historyDepth = DETAIL_BARS;
    oldestTime = 0;
    depthPending = false;
    depthDone = false;
    try { intervalMs = timeframeToMs(timeframe); } catch { intervalMs = 86_400_000; }
    // 切周期后 Vela 会重新 fit；按新周期的可见根数补深度。
    setTimeout(() => { ensurePreloadDepth(); }, 0);
  });
  let interactionLockCleanup: (() => void) | undefined;
  return {
    setTheme(theme) {
      const next = themed(theme);
      workspace.setTheme(next);
      chart.setTheme(next);
      applyThemeBackground(next);
      syncDialogTokens();
    },
    destroy() {
      offState?.();
      offMarket?.();
      offHistory?.();
      offViewport?.();
      for (const type of touchedEvents) container.removeEventListener(type, markTouched, true);
      unsubscribeDetailPicker();
      disposeEarlyAction?.();
      disposeSurface();
      disposeDetailKey?.();
      disposeSettings();
      disposeDrawTools();
      dialogHost.remove();
      workspace.destroy();
    },
    async setMarket(symbol, timeframe) {
      terminal = undefined;
      await chart.setMarket({ symbol, timeframe });
      if (terminal === undefined) report('ready');
    },
    setPaused(paused) {
      pausable.setPaused(paused);
    },
    setIntradaySupport(supported) {
      try {
        setIntradaySupport(workspace.context().host, supported);
        workspace.refreshActions();
      } catch {
        // 旧 workspace 没有 context()/refreshActions 时只少一个入口。
      }
    },
    setIntradayContext(context) {
      try {
        setIntradayContext(workspace.context().host, context);
        workspace.refreshActions();
      } catch {
        // 同上。
      }
    },
    setInteractionLock(locked) {
      interactionLockCleanup?.();
      interactionLockCleanup = undefined;
      try {
        chart.renderer.set('axisDrag', !locked);
        chart.renderer.set('keyboard', !locked);
        chart.renderer.set('crosshairOverride', locked ? { horizontal: false } : null);
      } catch {
        // 旧 renderer 没有这两个 feature 时只做事件拦截。
      }
      if (!locked) return;
      // 锁 canvas 的父层（plot），不锁整个 container（topbar 的 K 线按钮要能点）。
      const targets = new Set<Element>();
      for (const canvas of container.querySelectorAll('canvas')) {
        if (canvas.parentElement !== null) targets.add(canvas.parentElement);
      }
      const stop = (event: Event): void => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      const types = ['pointerdown', 'wheel', 'touchstart', 'touchmove', 'dblclick'] as const;
      for (const target of targets) {
        for (const type of types) target.addEventListener(type, stop, { capture: true, passive: false });
      }
      interactionLockCleanup = () => {
        for (const target of targets) {
          for (const type of types) target.removeEventListener(type, stop, true);
        }
      };
    },
    setStatuslineOhlc(visible) {
      try {
        const state = workspace.getState();
        const activeId = state.activeCellId ?? state.charts[0]?.id;
        const cell = state.charts.find((entry) => entry.id === activeId);
        const current = cell?.statuslineParts ?? {};
        if (cell === undefined || ((current.ohlc ?? true) === visible && (current.change ?? true) === visible)) return;
        workspace.applyState({
          ...state,
          charts: state.charts.map((entry) => entry.id === activeId
            ? { ...entry, statuslineParts: { ...(entry.statuslineParts ?? {}), ohlc: visible, change: visible } }
            : entry),
        });
      } catch {
        // 旧 workspace 没有 applyState 时保留原生状态行。
      }
    },
    workspaceHost() {
      try {
        return workspace.context().host;
      } catch {
        return undefined;
      }
    },
    setColors(up, down) {
      currentUp = up;
      currentDown = down;
      const next = themed(readDocumentTheme());
      workspace.setTheme(next);
      applyThemeBackground(next);
      syncDialogTokens();
    },
    setLocale(locale) {
      workspace.setLocale(velaLocaleOf(locale));
    },
    resize() { workspace.resize(); },
    async retry() {
      const market = chart.market;
      terminal = undefined;
      await chart.setMarket({ data: [] });
      if (market.symbol === undefined || market.timeframe === undefined) return;
      await chart.setMarket({ symbol: market.symbol, timeframe: market.timeframe });
      if (terminal === undefined) report('ready');
    },
    openSettings() { chart.renderer.openSettings(); },
    availableIndicators() { return chart.availableNativeIndicators(); },
    addIndicator(type) { chart.addNativeIndicator(type); },
    getState() { return workspace.getState(); },
    applyState(state) { workspace.applyState(state); },
    getTimeframe() { return chart.market.timeframe; },
    async setTimeframe(timeframe) {
      const symbol = chart.market.symbol ?? options.symbol;
      await chart.setMarket({ symbol, timeframe });
    },
    screenshot() { return workspace.screenshot(); },
  };
}
/**
 * 保存的状态里显式列出的指标清单。
 *
 * `undefined` 表示这份状态没有指标清单（老文档/空状态），与「显式空数组」不同：
 * 后者是用户把指标全删了，不能再补默认。
 * @param state - VelaWorkspace.getState() 的文档。
 * @returns 原生指标 type + 脚本指标 id；没有清单时 undefined。
 */
function savedIndicatorsOf(state: unknown): {
  readonly natives: readonly string[];
  readonly manifest: readonly string[];
} | undefined {
  if (typeof state !== 'object' || state === null || Array.isArray(state)) return undefined;
  const charts = (state as { charts?: unknown }).charts;
  if (!Array.isArray(charts) || charts.length === 0) return undefined;
  const first = charts[0];
  if (typeof first !== 'object' || first === null) return undefined;
  const indicators = (first as { indicators?: unknown }).indicators;
  if (typeof indicators !== 'object' || indicators === null) return undefined;
  const raw = indicators as { natives?: unknown; manifest?: unknown };
  if (!Array.isArray(raw.natives)) return undefined;
  const texts = (list: unknown): readonly string[] => (Array.isArray(list)
    ? list.filter((one): one is string => typeof one === 'string' && one !== '')
    : []);
  return { natives: texts(raw.natives), manifest: texts(raw.manifest) };
}

/**
 * 建图时要补的默认指标。
 *
 * 只在「没有保存清单」或「保存的还是旧默认 MA20（没有脚本指标）」时补；用户自己的
 * 组合（哪怕只剩一个布林带、或加了 Pine 脚本）不动，避免每次打开都把删掉的加回来。
 * @param state - 数据库里的状态。
 * @returns 要调 `addNativeIndicator` 的 type 列表。
 */
export function defaultIndicatorsFor(state: unknown): readonly string[] {
  const saved = savedIndicatorsOf(state);
  if (saved === undefined) return ['moving-average', 'bollinger-bands', 'rsi'];
  if (saved.manifest.length === 0 && saved.natives.length === 1 && saved.natives[0] === 'moving-average') {
    return ['bollinger-bands', 'rsi'];
  }
  return [];
}

/** 从 VelaWorkspace state 里取第一张图的周期;不在支持列表里就丢弃。 */
function savedTimeframeOf(state: unknown, available: readonly string[]): string | undefined {
  if (typeof state !== 'object' || state === null || Array.isArray(state)) return undefined;
  const charts = (state as { charts?: unknown }).charts;
  if (!Array.isArray(charts)) return undefined;
  for (const entry of charts) {
    if (typeof entry !== 'object' || entry === null) continue;
    const timeframe = (entry as { timeframe?: unknown }).timeframe;
    if (typeof timeframe === 'string' && available.includes(timeframe)) return timeframe;
  }
  return undefined;
}

/** 状态。`ready` 之外都在画布上盖一层有文本的说明。 */
type ChartStatus = 'loading' | 'ready' | 'empty' | 'error';

/**
 * 详情页的 K 线块：标题 + 周期条 + 画布。
 * @param props - 见 {@link InstrumentDetailChartProps}。
 * @returns K 线块。
 */
export function InstrumentDetailChart(props: InstrumentDetailChartProps): ReactElement {
  const { symbol, locale } = props;
  const [status, setStatus] = useState<ChartStatus>('loading');
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | undefined>(undefined);
  const [fetchedTimeframes, setFetchedTimeframes] = useState<readonly string[] | undefined>(undefined);
  const [timeframesReady, setTimeframesReady] = useState(props.supportedTimeframes !== undefined);
  const [currentTimeframe, setCurrentTimeframe] = useState<string>(DEFAULT_PERIOD);
  const [intradayMeta, setIntradayMeta] = useState<{
    readonly clock?: VenueClock;
    readonly supported: boolean;
  }>({ supported: false });
  const intradaySupportedRef = useRef(false);
  const [savedState, setSavedState] = useState<unknown>(undefined);
  const [stateReady, setStateReady] = useState(false);
  const stateApi = useMemo(() => props.stateApi ?? createDetailChartStateApi(), [props.stateApi]);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<DetailChartHandle | undefined>(undefined);
  const mountedRef = useRef(true);
  const localeRef = useRef(locale);
  localeRef.current = locale;
  /*
   * 没显式给颜色时跟随页级涨跌配色。显式颜色来自主图(自选/图表 tab 里用户
   * 也能在 Vela 设置里改蜡烛色),那条路径优先 —— 详情页不该覆盖一张已经上过色
   * 的图。
   */
  const scheme = useSyncExternalStore(subscribeColorScheme, currentColorScheme, currentColorScheme);
  const schemeColors = upDownColorsOf(scheme);
  const upColor = props.upColor ?? schemeColors.up;
  const downColor = props.downColor ?? schemeColors.down;

  const target = props.target;
  const venue = target.venue ?? '';
  const ticker = target.ticker;
  const intradaySubject: IntradaySubject = {
    venue,
    ticker,
    ...(target.market === undefined ? {} : { market: target.market }),
    ...(target.assetClass === undefined ? {} : { type: target.assetClass }),
  };

  // 分时的 venue 元数据：时钟/通道/1m 支持；写进入口表。
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      venueClockOf(venue, locale),
      venueTimeframesOf(venue, locale),
    ]).then(([clock, timeframes]) => {
      if (cancelled) return;
      const supported = clock !== undefined && timeframes?.includes('1') === true;
      intradaySupportedRef.current = supported;
      setIntradayMeta({
        ...(clock === undefined ? {} : { clock }),
        supported,
      });
      chartRef.current?.setIntradaySupport?.(supported);
      chartRef.current?.setIntradayContext?.({
        subject: intradaySubject,
        ...(clock === undefined ? {} : { clock }),
        setStatuslineOhlc: (visible) => { chartRef.current?.setStatuslineOhlc?.(visible); },
        setInteractionLock: (locked) => { chartRef.current?.setInteractionLock?.(locked); },
      });
    });
    return () => { cancelled = true; };
  }, [venue, locale]);

  // 详情图表状态:每个 `venue:ticker` 一行;失败/没有都不挡图,走默认状态。
  useEffect(() => {
    let cancelled = false;
    setStateReady(false);
    setSavedState(undefined);
    void stateApi.load(venue, ticker, target.market).then((state) => {
      if (!cancelled) setSavedState(state);
    }).catch(() => {
      if (!cancelled) setSavedState(undefined);
    }).finally(() => {
      if (!cancelled) setStateReady(true);
    });
    return () => { cancelled = true; };
  }, [venue, ticker, target.market, stateApi]);

  // 周期列表:注入优先;否则按 venue 的 `/sources` 投影读一次。**读不到就放全部**,
  // 但只有真正读完了才建图 —— 否则 topbar 会先用 5 档占位、随后换一份支持列表。
  useEffect(() => {
    if (props.supportedTimeframes !== undefined) {
      setTimeframesReady(true);
      return undefined;
    }
    let cancelled = false;
    setTimeframesReady(false);
    /*
     * `/sources` 可能挂住(尤其桌面壳刚起、设置面还没到)。周期表只是顶栏的
     * chips,不能让它挡住整张图:最多等 1.2s,先按全档位建图;列表晚到再按
     * timeframesKey 重建一次。
     */
    const fallback = setTimeout(() => { if (!cancelled) setTimeframesReady(true); }, 1_200);
    void venueTimeframesOf(venue, locale).then((list) => {
      if (!cancelled) setFetchedTimeframes(list);
    }).catch(() => {
      if (!cancelled) setFetchedTimeframes(undefined);
    }).finally(() => {
      if (!cancelled) {
        clearTimeout(fallback);
        setTimeframesReady(true);
      }
    });
    return () => { cancelled = true; clearTimeout(fallback); };
  }, [symbol, venue, locale, props.supportedTimeframes]);

  const availableTimeframes = (() => {
    const list = props.supportedTimeframes ?? fetchedTimeframes;
    if (list !== undefined && list.length > 0) return [...list];
    return PERIODS.map((one) => one.id);
  })();
  const initialTimeframe = availableTimeframes.includes(DEFAULT_PERIOD)
    ? DEFAULT_PERIOD
    : availableTimeframes[0]!;
  const timeframesKey = availableTimeframes.join(',');

  // 卸载/换标的/换支持列表都重建:VelaWorkspace 的 topbar 周期预设是构造期选项。
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const onStatus = useCallback((next: 'loading' | 'ready' | 'empty' | 'error', nextMessage?: string): void => {
    if (!mountedRef.current) return;
    if (next === 'loading') {
      if (chartRef.current === undefined) setStatus('loading');
      else setSwitching(true);
      return;
    }
    if (next === 'ready') {
      setStatus('ready');
      setMessage(undefined);
      setSwitching(false);
      setSwitchError(undefined);
      return;
    }
    if (next === 'empty') {
      setStatus('empty');
      setMessage(nextMessage ?? copy(localeRef.current, '这个标的还没有 K 线。', 'No candles for this instrument yet.'));
      setSwitching(false);
      return;
    }
    setSwitching(false);
    if (chartRef.current === undefined) {
      setStatus('error');
      setMessage(nextMessage ?? copy(localeRef.current, 'K 线读取失败。', 'Could not load candles.'));
    } else {
      setSwitchError(nextMessage ?? copy(localeRef.current, 'K 线读取失败。', 'Could not load candles.'));
    }
  }, []);

  useEffect(() => {
    if (!timeframesReady || !stateReady) return undefined;
    const container = hostRef.current;
    if (container === null) return undefined;
    let disposed = false;
    chartRef.current?.destroy();
    chartRef.current = undefined;
    container.replaceChildren();
    setStatus('loading');
    setMessage(undefined);
    setSwitchError(undefined);
    const timeframe = savedTimeframeOf(savedState, availableTimeframes)
      ?? (availableTimeframes.includes(DEFAULT_PERIOD) ? DEFAULT_PERIOD : initialTimeframe);
    const create = props.createChart ?? createVelaChart;
    void (async () => {
      try {
        const chart = await create(container, {
          symbol,
          venue,
          ticker,
          ...(target.market === undefined ? {} : { market: target.market }),
          timeframe,
          timeframes: availableTimeframes,
          favoriteTimeframes: availableTimeframes,
          ...(savedState === undefined ? {} : { initialState: savedState }),
          theme: readDocumentTheme(),
          locale: localeRef.current,
          upColor,
          downColor,
          mobile: props.mobile === true,
          onStatus,
          onTimeframeChange: (next) => {
            if (!disposed) setCurrentTimeframe(next);
          },
          onStateChange: (state) => {
            if (disposed) return;
            void stateApi.save(venue, ticker, target.market, state).catch(() => { /* 持久化失败不挡图 */ });
          },
        });
        if (disposed || !mountedRef.current) {
          chart.destroy();
          return;
        }
        chartRef.current = chart;
        chart.setIntradaySupport?.(intradaySupportedRef.current);
        setCurrentTimeframe(chart.getTimeframe?.() ?? timeframe);
      } catch (error) {
        if (!mountedRef.current) return;
        setStatus('error');
        setMessage(describeError(error));
      } finally {
      }
    })();
    return () => {
      disposed = true;
      const current = chartRef.current;
      const state = current?.getState?.();
      if (state !== undefined) {
        void stateApi.save(venue, ticker, target.market, state).catch(() => { /* 持久化失败不挡图 */ });
      }
      current?.destroy();
      chartRef.current = undefined;
      container.replaceChildren();
    };
    // currentTimeframe 只作为初始周期读一次;顶栏之后自己换周期,不触发重建。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, timeframesKey, timeframesReady, stateReady, savedState, attempt, props.mobile, props.createChart, onStatus, venue, ticker, target.market, stateApi]);

  /*
   * 实例的 chart port：挂载时交给 controller，卸载时收回。port 的每个方法都读
   * 当前 handle，所以建图前后都成立；controller 的 setPaused 只会作用在活的图上。
   */
  const onPortRef = useRef(props.onPort);
  onPortRef.current = props.onPort;
  const onSymbolChangeRef = useRef(props.onSymbolChange);
  onSymbolChangeRef.current = props.onSymbolChange;
  useEffect(() => {
    const onPort = onPortRef.current;
    if (onPort === undefined) return undefined;
    const port: DetailChartPort = {
      getState: () => chartRef.current?.getState?.() ?? null,
      screenshot: () => chartRef.current?.screenshot?.() ?? null,
      getTimeframe: () => chartRef.current?.getTimeframe?.(),
      async setTimeframe(timeframe) {
        await chartRef.current?.setTimeframe?.(timeframe);
      },
      async setSymbol(instrument) {
        const timeframe = chartRef.current?.getTimeframe?.();
        if (timeframe !== undefined) await chartRef.current?.setMarket?.(velaSymbolOf(instrument), timeframe);
        await onSymbolChangeRef.current?.(instrument);
      },
      resize: () => { chartRef.current?.resize?.(); },
      setPaused: (paused) => { chartRef.current?.setPaused?.(paused); },
      openSettings: () => { chartRef.current?.openSettings?.(); },
    };
    onPort(port);
    return () => { onPort(undefined); };
  }, []);

  /*
   * 实例隐藏/显示时暂停或恢复 forming bar；建图完成后也按当前可见性对齐一次。
   * 图可能在 `display:none` 的容器里建出来（全局详情浮层、Vela 侧栏），Vela 不会
   * 为 0 尺寸的容器发首屏 getBars；第一次真正可见时补一次历史请求。
   */
  const wasVisible = useRef(props.visible !== false);
  useEffect(() => {
    const visible = props.visible !== false;
    const becameVisible = visible && !wasVisible.current;
    wasVisible.current = visible;
    const chart = chartRef.current;
    chart?.setPaused?.(!visible);
    if (becameVisible && status === 'loading') void chart?.retry?.().catch(() => { /* 失败仍由状态行说明 */ });
  }, [props.visible, status]);

  // 颜色变化只改渲染配置,不重建图。
  useEffect(() => {
    chartRef.current?.setColors?.(upColor, downColor);
  }, [upColor, downColor]);

  useEffect(() => {
    chartRef.current?.setLocale?.(locale);
  }, [locale]);

  /*
   * 分栏拖动/详情页从窄栏切整页时,容器宽高会变,而窗口本身没 resize。
   * Vela 的 canvas 必须重新量一次,否则右轴/底部会停在旧尺寸。
   */
  useEffect(() => {
    const container = hostRef.current;
    if (container === null || typeof ResizeObserver === 'undefined') return undefined;
    let frame: number | undefined;
    const observer = new ResizeObserver(() => {
      if (typeof requestAnimationFrame !== 'function') {
        chartRef.current?.resize?.();
        return;
      }
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = undefined;
        chartRef.current?.resize?.();
      });
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, []);

  const retry = (): void => {
    if (chartRef.current?.retry !== undefined) {
      setSwitching(true);
      setSwitchError(undefined);
      void chartRef.current.retry().catch((error: unknown) => {
        if (!mountedRef.current) return;
        setSwitching(false);
        setSwitchError(describeError(error));
      });
      return;
    }
    setAttempt((value) => value + 1);
  };

  // 宿主明暗切换:图不重建,只换主题(指标/缩放都不受影响)。
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return undefined;
    const observer = new MutationObserver(() => {
      chartRef.current?.setTheme(readDocumentTheme());
    });
    const options = { attributes: true, attributeFilter: ['data-ds-dark-theme', 'data-theme', 'class'] };
    observer.observe(document.body, options);
    observer.observe(document.documentElement, options);
    const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : undefined;
    const onSystemTheme = (): void => { chartRef.current?.setTheme(readDocumentTheme()); };
    media?.addEventListener?.('change', onSystemTheme);
    return () => {
      observer.disconnect();
      media?.removeEventListener?.('change', onSystemTheme);
    };
  }, []);

  return (
    <div className="dsh-invest-instrument-chart-block" data-testid="instrument-detail-chart-block">
      <div className="dsh-invest-instrument-chart-stage">
        <div
          ref={hostRef}
          className="dsh-invest-instrument-chart-host"
          data-testid="instrument-detail-chart"
          data-period={currentTimeframe}
          data-status={status}
          data-switching={switching ? 'true' : undefined}
        />
        {status === 'ready' ? null : (
          <div
            className={`dsh-invest-instrument-chart-state is-${status}`}
            role={status === 'error' ? 'alert' : 'status'}
            data-testid={`instrument-detail-chart-${status}`}
          >
            <span>
              {status === 'loading'
                ? copy(locale, '正在读取 K 线…', 'Loading candles…')
                : message ?? ''}
            </span>
            {status === 'error' ? (
              <button
                type="button"
                className="dsh-invest-instrument-chart-retry"
                data-testid="instrument-detail-chart-retry"
                onClick={retry}
              >
                {copy(locale, '重试', 'Retry')}
              </button>
            ) : null}
          </div>
        )}
      </div>
      {switchError === undefined ? null : (
        <div className="dsh-invest-instrument-chart-switch-error" data-testid="instrument-detail-chart-switch-error" role="alert">
          <span>{switchError}</span>
          <button
            type="button"
            className="dsh-invest-instrument-chart-retry"
            onClick={retry}
          >
            {copy(locale, '重试', 'Retry')}
          </button>
        </div>
      )}
    </div>
  );
}
