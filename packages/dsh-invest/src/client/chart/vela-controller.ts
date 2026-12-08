// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表控制器的**唯一** Vela 实现 —— 端口之外的每一个 Vela 符号都关在这个文件里。
 *
 * 为什么值得一层:`ChartController` 的调用点(五个动作、画线同步、`ChartPage`)
 * 都只认识端口,于是 jsdom 里可以用假实现把「提交顺序」「防抖」测完,而「Vela 到底
 * 怎么被装配」只剩这里一份需要证明。Vela 一升级,改动面就是这一个文件。
 *
 * ## 为什么没有把构造放进 `createVelaController`
 *
 * 端口规定 `mount(element)` 才拿到容器。构造 Vela 需要容器尺寸(它自己做
 * `ResizeObserver` 与首帧布局),所以「造控制器」与「挂控制器」必须分开:页面在
 * effect 里先拿到组件自己渲染出来的 `<div>`,再调 `mount`。这样也顺带让
 * 「重复 mount」成为一个可抛错的错误,而不是静默地画两棵。
 *
 * ## bars 从哪来
 *
 * 不另取一份数据:Vela 的共享 bar 缓存(`sharedBarStore`)就是图上正在画的那一份,
 * 键是 `(provider, ticker, timeframe)`。`getState()` 读它,于是「跑脚本用的数据」
 * 与「屏幕上的数据」不可能分叉。
 *
 * ⚠️ 这个键里的 provider/ticker **不是**从原始标的字符串拆出来的:
 * `VelaWorkspace` 装的是 `MultiProviderFeed`(Vela 0.10.8),它的 `load()` 先做符号解析,再把
 * `provider:TICKER` 规范化后交给 `CachingDataFeed` —— 后者的 `cacheKey` 才拼出
 * 缓存键(Vela 0.10.8 的 `MultiProviderFeed` 的 `load`/`canonical`
 * 与 `CachingDataFeed` 的 `cacheKey`)。所以裸标的 `ETHUSDT` 在默认
 * 数据源上写的是 `binance|ETHUSDT|60`,不是 `|ETHUSDT|60`。这就是为什么这里用
 * `chart.data.resolve()` 的结果拼键:`DataControl.resolve` 走的正是
 * `MultiProviderFeed.resolveSymbol`(同一个 `registry.resolve`),它与 `load`
 * 用同一份默认 provider、同一套 ticker 归一化。
 *
 * 拼错了不会报错,只会读到 `undefined` —— 表现为「图上有数据、脚本却拿到空 bars」。
 * `resolve() === null`(provider 前缀根本没人认领)时才承认「没有数据」,不去猜键。
 *
 * @module dsh-invest/client/chart/vela-controller
 */

import { instrumentOfVelaSymbol } from './vela-symbol.ts';
import { DARK_THEME, LIGHT_THEME, sharedBarStore, type VelaTheme } from '@luxalgo/vela';
import { createLogger, type InvestLogger } from '../../shared/log.ts';
import type {
  DataProvider,
  DrawingTypeKey,
  SerializedDrawing,
  ScriptingEngine,
} from '@luxalgo/vela';
import { timeframeLabel } from '@luxalgo/vela/widget';
import { VelaWorkspace, registerLayout } from '@luxalgo/vela/workspace';
import type { ChartCell, LayoutDefinition } from '@luxalgo/vela/workspace';
import { DEFAULT_LOCALE, type LocaleId } from '../../shared/locale.ts';
import type { ChartInstrument, Drawing, Study } from '../../shared/document.ts';
import { velaProviderOfSymbol, velaSymbolOf } from '../../shared/invest/identity.ts';
import type { IndicatorBar, IndicatorOutput, IndicatorEngine } from '../../shared/indicator/engine.ts';
import { describeError } from '../../shared/errors.ts';
import { reportToHost } from '../diagnostics.ts';
import { actionError } from './actions.ts';
import {
  clientChartProviderOf,
  clientChartProviders,
  type ClientChartProvider,
} from './provider-registry.ts';
import type { ChartController, ChartState, ChartStatus } from './controller.ts';
import {
  createHostProvider,
  hostVenueIsPrediction,
  hostVenueSupportsExecution,
  subscribeHostVenues,
  type HostProvider,
} from './host-provider.ts';
import { defaultChartTimezone } from './timezone.ts';
import { venueOfChartSymbol } from './prediction.ts';
import { loadPredictionRows } from './prediction-data.ts';
import { loadPredictionProfile } from './prediction-meta.ts';
import { lastPriceOf, PREDICTION_MAX_OUTCOMES, predictionGroupOf, tickerOfChartSymbol } from './prediction-view.ts';
import { timeframeMs } from '../../shared/timeframe.ts';
import { PREDICTION_PANEL_ID, predictionPanelAction } from './prediction-panel.ts';
import {
  clearPredictionOverlayData,
  PREDICTION_OUTCOME_COLORS,
  PREDICTION_OVERLAY_TYPE,
  isPredictionOverlayEnabled,
  predictionOverlayData,
  subscribePredictionOverlayEnabled,
  setPredictionOverlayData,
  type PredictionOverlaySeries,
} from './prediction-overlay.ts';
import { mountPredictionLegend, renderPredictionLegend, type PredictionLegendModel } from './prediction-legend.ts';
import { clearPredictionSymbol, renderPredictionSymbol } from './prediction-symbol.ts';
import {
  installVelaDrawToolsAction,
  installVelaExtensions,
  installVelaMoreAction,
  openVelaTopbarMoreMenu,
  currentVelaExtensionsBridge,
  setVelaPanelVisible,
  VELA_PANELS,
} from './extensions.ts';
import { startChartContributions } from './contributions/install.ts';
import { velaSeams } from './contributions/seams.ts';
import { actionApiOf, createMarketApi, panelApiOf, type ChartViewLike } from './contributions/api.ts';
import type { HostProviderLike } from './contributions/market.ts';
import type { ChartApi, ContributionBar, ContributionPointer, SymbolSearchContext } from '../../shared/chart-contributions/types.ts';
import { createMarksApi } from './contributions/marks.ts';
import { createNativeIndicatorsApi, type NativeChartLike } from './indicators-port.ts';
import { nativeInputsOf } from './native-detail.ts';
import { surfaceApiOf } from './surface-api.ts';
import { createChartDialog } from './chart-dialog.ts';
import { readDocumentTheme, type VelaThemeName } from './theme.ts';
import { ensureVelaLocales, velaLocaleOf } from './vela-locale.ts';
import { createLiveGate, gateProvider, type LiveGate } from './live-gate.ts';
import { observePanelVisibility } from '../panel-visibility.ts';
import { createSymbolLabels, type SymbolLabels } from './symbol-labels.ts';
import { publishChartAlert } from '../outbox/publish.ts';
import { bareTickerOf } from './venue-market.ts';
import { createChartSymbolSearchPanel, type ChartSymbolSearchPanelHandle, type ChartSymbolSearchPick } from './symbol-search/panel.ts';
import { chartContributionRegistry } from './contributions/registry.ts';
import { fallbackTranslate, type Translate } from '../i18n.ts';
import {
  stripThemeEchoes,
  stripWorkspaceThemeEchoes,
  workspaceThemeNeutralJson,
} from './config-theme.ts';
import { subscribeColorScheme, upDownColorsOf } from '../color-scheme.ts';
import { barsHistory } from '../history/bars-store.ts';
import { historyKeyOf, historyTimeframeMs } from '../history/types.ts';
import { withHistory } from '../history/provider.ts';

// 兼容既有调用点(chart-page 通过 `vela.readDocumentTheme()` 取主题)。
export { readDocumentTheme, type VelaThemeName } from './theme.ts';

/** 单图模式的单元身份(`layout: false` 时第一个槽位就是 `c1`)。 */
const CELL_ID = 'c1';

/** 图表容器窄于这个宽度时,标的搜索弹窗走铺满档。 */
const COMPACT_WIDTH = 640;

/**
 * 每个控制器一份 topbar action id。
 *
 * Vela 的 action 注册表是**全局**的,而详情图也注册同一种「画线工具」按钮:同一个 id
 * 会被后来的注册替换,点击就落到另一张图上。所以每造一张图就换一个 id,销毁时撤掉。
 */
let drawToolsSequence = 0;
let moreSequence = 0;

/**
 * 首屏深度(Vela 的 `bars`;不传时它的缺省是 500)。
 *
 * 一个请求最多拿到 venue 自己的单页上限(Binance 1000 / Coinbase 300),所以再大
 * 也只是把同一个上限拆成多次请求;取 1000 与 Vela 设置面板里 `Bars to fetch` 的
 * 缺省档一致,同时比 500 多给一屏历史。
 */
const INITIAL_BARS = 1_000;
/**
 * 预测市场的首屏与叠加历史深度。
 *
 * 120 个 1h 点就是 5 天；原型画的是 30 天，这里取 720（30 天 × 24 小时），
 * 对上 CLOB 的两个 15 天窗口。再多只会把公共端点的节流窗口占满。
 */
const PREDICTION_INITIAL_BARS = 720;
const PREDICTION_HISTORY_DAYS = 30;
const PREDICTION_OVERLAY_INITIAL_DAYS = 15;
/** 30 天/15 天对应的根数；未知周期退回 720。 */
function predictionBarsForDays(timeframe: string, days: number): number {
  const ms = timeframeMs(timeframe);
  if (!Number.isFinite(ms) || ms <= 0) return 720;
  return Math.max(1, Math.floor((days * 86_400_000) / ms));
}

/**
 * 距最老一根不到这么多根时,把深度翻倍再往左拉一段。
 *
 * Vela 0.10.8 **不会**因为用户平移就自己去取历史:深度是构造时定的,要更深只能再下发
 * 一次 `setMarket({ bars })`。所以"往左翻"这件事必须由这一层接住。
 */
const DEEPEN_MARGIN_BARS = 30;

/** 深度上限:与 Vela 设置面板里 `Bars to fetch` 的最大档一致。 */
const MAX_DEPTH_BARS = 100_000;

/**
 * 一次加深的等待上限。
 *
 * `historyComplete()` 在失败/被取代时也会落定,这个超时只兜住它没落定的情况 ——
 * 否则那条市场会被永久锁在"加深中",往左翻再也不触发。
 */
const DEEPEN_TIMEOUT_MS = 20_000;

/**
 * 「可浏览」源的延迟登记窗口。
 *
 * 这些源不在当前图上取数，只服务标的搜索。立即登记会让 Vela 为每个源建标的索引
 * （一次目录请求）；几十个源同时打上游会占满宿主的出站并发，把当前图的 history
 * 挤到好几秒后（实测 9.6s → 0.8s）。先让首屏 bar 落地，再让目录预取进场。
 */

/** 画线没有颜色时的落笔色。与宿主主色接近,但不依赖主题令牌(画在 canvas 里)。 */
const DEFAULT_DRAWING_COLOR = '#2962ff';

/**
 * 存储适配器的返回值可能是同步的(内存/localStorage)也可能是 Promise(chart.json)。
 *
 * 包装层必须保持同步性:Vela 只在 `get()` **同步**返回字符串时才在首帧前恢复,
 * 一律改成 Promise 会让它先画一帧默认图再跳变。
 * @param value - 可能是 Promise 的值。
 * @returns 是不是 Promise(或其它 thenable)。
 */
function isThenable<T>(value: T | Promise<T>): value is Promise<T> {
  return typeof (value as { then?: unknown } | null | undefined)?.then === 'function';
}

/**
 * 宿主适配器的**唯一实例**表(按 provider id)。
 *
 * 必须是模块级单例:`lastAsOf()` 是实例上的记忆(最近一次成功响应的 `asOf`),
 * 每次给 Vela 一个新实例就等于每次都把「宿主缓存有多新」重置成"不知道"。状态行
 * 与 Vela 拿到的是同一个对象,这个值才有意义。
 *
 * 键是任意 provider id(设置里的内置/自定义源、`/sources` 的插件 venue),不预设
 * 名单 —— 客户端不认识具体交易所,同一个 id 就只该有一个实例。
 */
const HOST_PROVIDERS = new Map<string, HostProvider>();

/**
 * 取某个 provider 的宿主适配器(没有就造一个并记住)。
 * @param providerId - provider id(小写)。
 * @returns 该 provider 的唯一适配器。
 */
export function hostProviderFor(providerId: string): HostProvider {
  /*
   * **原样用**这个 id:不转小写/大写。
   *
   * id 是设置里的那个字符串,标的前缀也是它;我们改一次大小写,同一个源就会变成
   * 两个 key(两份实例、两份 lastAsOf),而界面上又会显示第三种写法。Vela 匹配
   * provider 段本身是大小写不敏感的,老文档里的 `BINANCE:` 仍然能认领到同名源。
   */
  let provider = HOST_PROVIDERS.get(providerId);
  if (provider === undefined) {
    provider = createHostProvider(providerId, undefined, { router: true });
    HOST_PROVIDERS.set(providerId, provider);
  }
  return provider;
}

/**
 * 某个 provider 最近一次成功响应的 `asOf`。
 *
 * 只读**已存在**的适配器:状态行问的是一个可能没人认领的 venue(文档里手写的
 * `KRAKEN:BTCUSD`),为它凭空造一个实例只会让「从没成功过」变成一次分配的
 * 副作用。认不出就是 undefined。
 * @param providerId - 标的里的 venue。
 * @returns asOf;没有这个 provider 或还没成功过时 undefined。
 */
export function lastAsOfOf(providerId: string): number | undefined {
  return HOST_PROVIDERS.get(providerId)?.lastAsOf();
}

/**
 * 一个 provider id 该用哪个 Vela 工厂：注册表里的 `create` 优先，没有才回退宿主
 * `/data` 适配器。
 *
 * 为什么允许 `create` 再次优先：注册面（`ctx.invest.charts.register`）是插件声明
 * 「这个源由我直接喂给 Vela」的地方。核心不自带任何交易所，也就不该再替插件决定
 * 数据从哪来；只有插件没给 `create` 的源才落到宿主路由（代理 / 行情湖 / 计量都在
 * 那一侧）。
 * @param providerId - 源 id（大小写不敏感地匹配注册项）。
 * @param creates - 注册项的 create 表；缺省读**当下**的模块级注册表（注册可能比建表晚）。
 * @returns 工厂；`create` 缺席时是宿主适配器（模块级单例）。
 */
function providerFactoryOf(
  providerId: string,
  creates?: ReadonlyMap<string, (() => unknown) | undefined>,
): () => DataProvider {
  const create = creates === undefined
    ? clientChartProviderOf(providerId)?.create
    : creates.get(providerId.trim().toLowerCase());
  return create === undefined ? () => hostProviderFor(providerId) : () => create() as DataProvider;
}

/**
 * Vela 的数据源表:注册表里的直连 provider 优先,其余交给宿主适配器。
 *
 * 每个启用的源**只有一个** key:裸 id(`binance` / `coinbase` / 自定义 id …)。
 * 同一个源不能给两个 key:Vela 按 key 建索引,会索引两遍。
 * @param providerIds - 要进表的源 id;缺省空表（客户端不再自带任何 venue）。
 * @param registered - 插件注册的图表 provider;缺省读模块级注册表。
 * @returns provider 工厂表(交给 `VelaWorkspace` 的 `providers` 选项)。
 */
export function createVelaProviders(
  providerIds: readonly string[] = [],
  registered: readonly ClientChartProvider[] = clientChartProviders(),
): Record<string, () => DataProvider> {
  const creates = new Map<string, (() => unknown) | undefined>();
  for (const entry of registered) creates.set(entry.id.trim().toLowerCase(), entry.create);
  const providers: Record<string, () => DataProvider> = {};
  for (const providerId of providerIds) {
    // 原样作 key:注册名、标的前缀、设置里的 id 是同一个字符串。
    const key = providerId.trim();
    if (key === '') continue;
    providers[key] = providerFactoryOf(key, creates);
  }
  return providers;
}

/**
 * 共享 bar 缓存的键。
 *
 * 与 Vela 内部的 `seriesKey` 同格式:`provider|ticker|timeframe`。
 * @param provider - provider id(小写)。
 * @param ticker - ticker。
 * @param timeframe - 周期。
 * @returns 缓存键。
 */
export function seriesKey(provider: string, ticker: string, timeframe: string): string {
  return `${provider}|${ticker}|${timeframe}`;
}

function cacheProviders(
  providers: Record<string, () => DataProvider>,
  gate?: LiveGate,
): Record<string, () => DataProvider> {
  return Object.fromEntries(Object.entries(providers).map(([name, factory]) => [
    name,
    () => {
      const provider = gate === undefined ? factory() : gateProvider(factory(), gate);
      const resolveIdentity = (provider as { resolveIdentity?: (ticker: string) => { readonly ticker: string; readonly market?: string } }).resolveIdentity;
      return withHistory(name, provider, resolveIdentity === undefined
        ? {}
        : { identityOf: resolveIdentity.bind(provider) });
    },
  ]));
}

/**
 * 共享 bar 缓存的候选键。
 *
 * Vela 的缓存键和 `data.resolve` 的 ticker 不一定一致:带市场段的标的
 * (`binance:spot:BTC/USDT`)在缓存里可能带 `spot:`、也可能被 resolve 成 `BTC/USDT`。
 * 两个都试,谁先命中用谁。
 * @param symbol - 图表当前的标的串。
 * @param timeframe - 周期。
 * @param resolve - 图表数据面的 `resolve`。
 * @returns 去重后的键;标的解析不出来时为空。
 */
function barKeysFor(
  symbol: string,
  timeframe: string,
  resolve: (symbol: string) => { provider: string; ticker: string } | null,
): string[] {
  const resolved = resolve(symbol);
  if (resolved === null) return [];
  const keys: string[] = [];
  const venue = velaProviderOfSymbol(symbol);
  if (venue !== symbol) {
    keys.push(seriesKey(venue.toLowerCase(), symbol.slice(venue.length + 1), timeframe));
  }
  keys.push(seriesKey(resolved.provider, resolved.ticker, timeframe));
  return [...new Set(keys)];
}

/**
 * 页面历史库的候选键。
 *
 * 与 {@link barKeysFor} 同源，但键是 history 库的 `venue|ticker|timeframe[|session]`。
 * 会话轴在控制器这一层不可见，所以两种都试：默认（regular）与 extended。
 * @param symbol - 图表当前的标的串。
 * @param timeframe - 周期。
 * @param resolve - 图表数据面的 `resolve`。
 * @returns 去重后的历史键。
 */
function historyKeysFor(
  symbol: string,
  timeframe: string,
  resolve: (symbol: string) => { provider: string; ticker: string } | null,
  instrumentOf: (symbol: string) => ChartInstrument | undefined,
): string[] {
  const resolved = resolve(symbol);
  if (resolved === null) return [];
  const venues: Array<{ venue: string; ticker: string; market?: string }> = [];
  const instrument = instrumentOf(symbol);
  if (instrument !== undefined) {
    venues.push({
      venue: instrument.venue,
      ticker: instrument.ticker,
      ...(instrument.market === undefined ? {} : { market: instrument.market }),
    });
  }
  venues.push({ venue: resolved.provider, ticker: resolved.ticker });
  const keys: string[] = [];
  for (const one of venues) {
    for (const session of [undefined, 'extended'] as const) {
      const key = historyKeyOf({ ...one, timeframe, ...(session === undefined ? {} : { session }) });
      if (key !== undefined) keys.push(key);
    }
  }
  return [...new Set(keys)];
}

/** 从页面历史库同步读一条已加载的序列；没有时 undefined。 */
function barsFromHistory(
  symbol: string,
  timeframe: string,
  resolve: (symbol: string) => { provider: string; ticker: string } | null,
  instrumentOf: (symbol: string) => ChartInstrument | undefined,
): readonly IndicatorBar[] | undefined {
  const store = barsHistory();
  for (const key of historyKeysFor(symbol, timeframe, resolve, instrumentOf)) {
    const bars = store.get(key);
    if (bars !== undefined) return bars;
  }
  return undefined;
}

/**
 * 历史库可能比这张图更深（上次翻到过很久以前）。快照与脚本要的是**图上那一段**，
 * 所以按 Vela 当前的深度截尾，避免「屏幕 1000 根、脚本跑 2 万根」。
 */
function depthBars(
  bars: readonly IndicatorBar[],
  depth: number | undefined,
): readonly IndicatorBar[] {
  const count = depth ?? INITIAL_BARS;
  return bars.length > count ? bars.slice(-count) : bars;
}

/**
 * 这次解析失败是不是活动标的自己的。
 *
 * 只比 venue 与 ticker:市场段一处有一处没有(文档里 `tencent:600580`、工作区里
 * `tencent:stock:600580`)时它们仍是同一只票。写法认不出来时按"是"处理 ——
 * 宁可多给一次说明,也不要把实际失败吞掉。
 * @param failed - 解析失败的那个串。
 * @param active - 活动标的的串。
 * @returns 属于活动标的时为 true。
 */
function isActiveSymbolFailure(
  failed: string,
  active: string,
  instrumentOf: (symbol: string) => ChartInstrument | undefined,
): boolean {
  const a = instrumentOf(failed);
  const b = instrumentOf(active);
  if (a === undefined || b === undefined) return true;
  return a.venue.trim().toLowerCase() === b.venue.trim().toLowerCase()
    && a.ticker.trim().toUpperCase() === b.ticker.trim().toUpperCase();
}

/** 标注的默认排版;`text.value` 是我们唯一映射的字段。 */
function textOf(value: string): SerializedDrawing['text'] {
  return { value, size: 'normal', hAlign: 'left', vAlign: 'top' };
}

/**
 * 文档画线 → Vela 的可序列化画线。
 *
 * 只搬我们有语义的字段(锚点、线色、标注);`paneId` 固定价格主图,`locked` /
 * `visible` / `zIndex` 取中性值 —— 这些是 Vela 的显示面,不是我们的文档模型。
 * @param drawing - 文档里的一条画线。
 * @returns Vela 的 `SerializedDrawing`。
 */
export function toVela(drawing: Drawing): SerializedDrawing {
  return {
    id: drawing.id,
    // 文档的 `type` 是开放的字符串(将来可能存插件自定义图形);Vela 的联合类型
    // 不认识的那一类会在 `fromJSON` 里被它自己丢掉 —— 所以这里只做形状搬运。
    type: drawing.type as DrawingTypeKey,
    // Vela 的主图 pane id 是 `price`;写成别的照样能加载,但永远不会被画出来。
    paneId: 'price',
    anchors: drawing.points.map((point) => ({ time: point.time, price: point.price })),
    style: {
      lineColor: drawing.style?.color ?? DEFAULT_DRAWING_COLOR,
      lineWidth: 1,
      lineStyle: 'solid',
    },
    ...(drawing.label === undefined ? {} : { text: textOf(drawing.label) }),
    locked: false,
    visible: true,
    zIndex: 0,
    createdAt: 0,
  };
}

/**
 * Vela 的画线 → 文档画线。
 *
 * 标签缺席时**不**补空字符串:`label?: string` 的「没有标注」与「标注是空串」在
 * 文档里应该能区分开,补一个空串会让每次读图都凭空多出一个字段。
 * @param serialized - Vela 的可序列化画线。
 * @returns 文档里的一条画线。
 */
export function fromVela(serialized: SerializedDrawing): Drawing {
  return {
    id: serialized.id,
    type: serialized.type,
    style: { color: serialized.style.lineColor },
    points: serialized.anchors.map((anchor) => ({ time: anchor.time, price: anchor.price })),
    ...(serialized.text === undefined ? {} : { label: serialized.text.value }),
  };
}

/** 只需要 Vela `TopbarItems.setVisible` 这一面;版本差异由调用处的 try/catch 兜住。 */
type TopbarVisibility = { setVisible(id: 'undo-redo', visible: boolean): void };

/** `createVelaController` 的入参。 */
export interface VelaControllerOptions {
  /** 观测层 logger;省略时退回 console 后备。 */
  readonly log?: InvestLogger;
  /** 初始主题;之后跟随 `document.body` 的深色属性。 */
  readonly theme: VelaThemeName;
  /**
   * 初始语言;之后由 {@link ChartController.setLocale} 跟随宿主切换。
   * 缺省英文 —— 与 `DEFAULT_LOCALE` 一致,测试替身不必逐个补。
   */
  readonly locale?: LocaleId;
  /**
   * 界面文案（标的搜索弹窗）。做成 getter 是因为语言会在不重建图的情况下切换；
   * 缺省 `fallbackTranslate`（英文回退）。
   */
  readonly translate?: () => Translate;
  /** provider 工厂表(见 {@link createVelaProviders})。 */
  readonly providers: Record<string, () => DataProvider>;
  /**
   * 本图挂载元素;给了就按它的可见性退订/重订实时订阅（见 `live-gate`）。
   * 缺省不观察 —— 测试与嵌入方不需要为一条看不见的图付观察器。
   */
  readonly visibilityRoot?: () => HTMLElement | null;
  /** 脚本引擎工厂表,key 是语言 id。 */
  readonly engines: Record<string, () => ScriptingEngine>;
  /** 初始标的（Vela 串）。 */
  readonly symbol: string;
  /** 初始标的的结构化身份；给了就不再从 `symbol` 拆。 */
  readonly instrument?: ChartInstrument;
  /**
   * 多 cell 的结构化标的（键是 Vela cell id）。`symbol` 只带 `venue:ticker`；
   * 市场轴在这里，恢复时不再从串里拆。
   */
  readonly workspaceInstruments?: Readonly<Record<string, ChartInstrument>>;
  /** 初始周期。 */
  readonly timeframe: string;
  /** 图表 slug；脚本提醒的 refs 用它回到这张图。 */
  readonly chartSlug?: string;
  /** 挂载时铺到图上的画线(刷新恢复)。 */
  readonly drawings?: Drawing[];
  /** 挂载时铺到图上的脚本指标(刷新恢复)。 */
  readonly studies?: readonly Study[];
  /** 初始图表类型(Vela priceStyle);旧文档没有时用 Vela 默认。 */
  readonly priceStyle?: string;
  /** 初始可视窗口(刷新恢复);0/0 表示不指定。 */
  readonly visibleRange?: { readonly from: number; readonly to: number };
  /** 图表外观配置(`chart.getConfig()` 的持久形态)。 */
  readonly config?: unknown;
  /** 平移/缩放后上报时间窗口。 */
  readonly onViewportChange?: (from: number, to: number) => void;
  /** Vela 设置面板提交外观配置后上报。 */
  readonly onConfigChange?: (config: unknown) => void;
  /** 回放状态变化时上报。 */
  readonly onReplayChange?: (state: import('./controller.ts').ReplayViewState) => void;
  /** 指标增删/输入变化时上报整份指标清单(用于写回文档)。 */
  readonly onStudiesChange?: (studies: Study[]) => void;
  /** 图表类型变化时上报新的 priceStyle。 */
  readonly onPriceStyleChange?: (priceStyle: string) => void;
  /** 初始布局;多 cell 模式默认 `'1'`(仍有布局选择器),单图测试可传 `false`。 */
  readonly initialLayout?: string | false;
  /** Vela 状态文档的存储适配器;页面把它接到 chart.json。 */
  readonly workspaceStorage?: {
    get(key: string): string | null | Promise<string | null>;
    set(key: string, value: string): void | Promise<void>;
  };
  /** 批引擎(`run_script` 用);缺席时 `runScript` 报 `engine-missing`。 */
  readonly engine?: IndicatorEngine;
  /** active cell 切换时上报(只更新 host header)。 */
  readonly onActiveCellChange?: (symbol: string, timeframe: string, instrument?: ChartInstrument, cellId?: string) => void;

  /** 布局/同步变化时上报。 */
  readonly onWorkspaceChange?: (info: import('./controller.ts').WorkspaceInfo) => void;

  /** 挂载前先注册的自定义布局(持久化恢复用)。 */
  readonly registerLayouts?: LayoutDefinition[];

  /**
   * 用户在**图表自己的工具栏**里换了标的/周期(Vela 的 `market:changed`)。
   * 没有它,顶栏切市场就只改了画布、没改文档 —— 刷新一次就丢。
   */
  readonly onMarketChange?: (symbol: string, timeframe: string, instrument?: ChartInstrument) => void;

  /**
   * 源不接受当前周期、宿主按 Vela 给的最近档位退档时上报。
   *
   * Vela 只发 `data:unavailable`，退档是宿主的事（见它的 `data:unavailable`
   * 文档：the chart never changes its timeframe by itself）。
   */
  readonly onTimeframeFallback?: (info: {
    readonly requested: string;
    readonly fallback: string;
    readonly requestedLabel: string;
    readonly fallbackLabel: string;
  }) => void;

}

/**
 * 造一个 Vela 控制器。
 *
 * 构造本身不碰 DOM:Vela 需要容器,而容器要等 `mount`。所以这里返回的是一个
 * 「还没挂载」的端口实现 —— 挂载前调任何读方法都是明确的错误,而不是一张空图。
 * @param _element - 预留的容器(端口在 `mount` 再收一次;这里只做签名对齐)。
 * @param options - 见 {@link VelaControllerOptions}。
 * @returns 端口实现。
 */
export function createVelaController(
  _element: HTMLElement,
  options: VelaControllerOptions,
): ChartController {
  const log = options.log ?? createLogger(undefined, 'dsh-invest/chart');
  /** 本图的可见性闸门;直接截在 provider 的订阅面上,所有 cell 共用。 */
  const liveGate = options.visibilityRoot === undefined
    ? undefined
    : createLiveGate(observePanelVisibility(options.visibilityRoot));
  /** 包装过的 provider 工厂:工作区和按需回退共用,拉到的 bars 都进页面唯一的历史库。 */
  const providersForCache = cacheProviders(options.providers, liveGate);
  let workspace: VelaWorkspace | undefined;
  let chartDialog: ReturnType<typeof createChartDialog> | undefined;
  /** 图表贡献的接线（workspace 建好后启动，销毁时撤）。 */
  let stopContributions: (() => void) | undefined;
  /** 插件标记的句柄（换市场后重铺）。 */
  let contributionMarks: ReturnType<typeof createMarksApi> | undefined;
  /** 重新应用贡献（语言变了:标题/文案要按新语言重算）。 */
  let refreshContributions: (() => void) | undefined;
  let cell: ChartCell | undefined;
  let intradayLockCleanup: (() => void) | undefined;
  /** prediction outcomes 面板是否已自动打开过。 */
  let predictionPanelOpened = false;
  /** 数据落地后再校准一次：目录元数据可能晚于首帧。 */
  let syncPredictionOnLoad: () => void = () => {};
  let predictionSyncTimer: ReturnType<typeof setTimeout> | undefined;
  let predictionOverlay: { remove(): void } | undefined;
  let predictionOverlayChart: unknown;
  let predictionOverlaySeq = 0;
  let predictionLegendRoot: HTMLElement | undefined;
  let predictionLegendModel: PredictionLegendModel | undefined;
  let unsubscribeOverlayEnabled: (() => void) | undefined;
  let predictionLoadEnded = false;
  let observer: MutationObserver | undefined;
  let unsubscribeStudies: (() => void) | undefined;
  let unsubscribePriceStyle: (() => void) | undefined;
  let unsubscribeViewport: (() => void) | undefined;
  let unsubscribeConfig: (() => void) | undefined;
  let unsubscribeReplay: (() => void) | undefined;
  let unsubscribeMarket: (() => void) | undefined;
  /** venue 元数据晚到 → 面板按钮重新求值。 */
  let unsubscribeHostVenues: (() => void) | undefined;
  let unsubscribeActive: (() => void) | undefined;
  let unsubscribeCreated: (() => void) | undefined;
  let unsubscribeWorkspace: (() => void) | undefined;
  /** 涨跌配色变化 → 重推主题;`destroy` 时撤掉。 */
  let unsubscribeColorScheme: (() => void) | undefined;
  /** 顶栏/状态栏的显示名适配器(没给解析器时 undefined)。 */
  let symbolLabels: SymbolLabels | undefined;
  /** 每个 cell 的脚本 alert 订阅，以及 cell 增删的接线。 */
  const alertCellOffs = new Map<string, () => void>();
  let offCellCreated: (() => void) | undefined;
  let offCellDestroyed: (() => void) | undefined;
  /** 标的搜索弹窗(首次打开时惰性创建)。 */
  let symbolSearch: ChartSymbolSearchPanelHandle | undefined;
  /** 弹窗压着的 `dialog` 键位作用域;关闭时弹出。 */
  let dialogScopeOff: (() => void) | undefined;
  /** 端口与贡献面共用的打开入口(挂载后才可用)。 */
  let symbolSearchOpen: ((query?: string, context?: SymbolSearchContext, pick?: ChartSymbolSearchPick) => void) | undefined;
  /** 最近一次打开搜索时带的 watchlist/onAdd;弹窗是单例,闭包里读它。 */
  let statusOff: (() => void) | undefined;
  let statusFallback: ReturnType<typeof setTimeout> | undefined;
  const statusListeners = new Set<(status: ChartStatus) => void>();
  let currentTheme: VelaThemeName = options.theme;
  /** Vela 只认 BCP 47 标签;宿主的语言 id 在 {@link velaLocaleOf} 里翻译。 */
  let currentLocale: LocaleId = options.locale ?? DEFAULT_LOCALE;
  let mounted = false;
  let destroyed = false;
  /** 画线工具(左侧画线栏 + 顶栏撤销/重做)当前是否显示;默认收起。 */
  let drawingToolsVisible = false;
  /** 这台控制器注册的「画线工具」topbar action(挂载时定,销毁时撤)。 */
  let drawToolsActionId: string | undefined;
  let disposeDrawTools: (() => void) | undefined;
  /** 窄档「面板」按钮;和画线工具一样,挂载时注册、销毁时撤。 */
  let moreActionId: string | undefined;
  let disposeMore: (() => void) | undefined;
  /** `data-layout` 观察者:手机↔桌面切换后重投影一次顶栏(动作带 `when` 门)。 */
  let layoutObserver: MutationObserver | undefined;
  /** 顶栏按钮所在的容器;只用于回写按下态。 */
  let root: HTMLElement | undefined;

  /** 把开关状态画到右上角按钮上(`data-active` 是 Vela 自带的按下态样式)。 */
  const syncDrawToolsPressed = (): void => {
    if (root === undefined || drawToolsActionId === undefined) return;
    const button = root.querySelector(`[data-action-id="${drawToolsActionId}"]`);
    if (button instanceof HTMLElement) button.setAttribute('data-active', drawingToolsVisible ? '1' : '0');
  };

  /**
   * 一起切换左侧画线栏与顶栏撤销/重做。
   *
   * 画线栏是**每个 cell 自己的**那一条(workspace 的共享栏在构造时关掉了),所以只给
   * active cell 展开 —— 其它 cell 跟着收起,把左侧 gutter 还回去;`showToolbar` 自己
   * 负责 gutter 的保留/释放,不需要样式表参与。顶栏走 `TopbarItems` 接口,按钮、
   * 移动端入口和快捷键一起跟着走。
   */
  const setDrawingToolsVisible = (visible: boolean, topbar?: TopbarVisibility): void => {
    drawingToolsVisible = visible;
    const active = workspace?.active;
    for (const each of workspace?.cells?.() ?? []) {
      try {
        each.chart.drawings.showToolbar(visible && each === active);
      } catch { /* 旧渲染器没有画线栏,不能让它挡住挂载 */ }
    }
    try {
      if (topbar !== undefined) topbar.setVisible('undo-redo', visible);
      else workspace?.context().topbar.setVisible('undo-redo', visible);
    } catch { /* 旧 workspace 没有这个接口 */ }
    syncDrawToolsPressed();
  };

  /** 已经交给 Vela 的 provider 键(小写);避免重复注册。 */
  const registeredProviders = new Set<string>();
  /** 把一个 provider 登记进 Vela(幂等;已销毁时是空操作)。 */
  const registerAll = (providerIds: readonly string[]): void => {
    /*
     * 设置是页面打开之后才到的(两条独立请求),所以自定义数据源可能在 workspace
     * 已经建好之后才出现。`data.registerProvider` 支持运行时登记,并且登记本身会
     * 解开「provider 还没到」而挂起的加载 —— 不需要重设标的。
     *
     * 已销毁就什么都不做:设置请求可能比页面卸载晚一拍,而那时 workspace 已经
     * 拆掉了(在拆掉的图上注册 provider 会碰到已释放的内部表)。
     */
    if (destroyed) return;
    for (const providerId of providerIds) {
      const key = providerId.trim();
      if (key === '' || registeredProviders.has(key)) continue;
      registeredProviders.add(key);
      // 与建表同一套取舍:注册表给了 create 就用它,否则走宿主适配器。
      currentCell().chart.data.registerProvider(key, providerFactoryOf(key)());
    }
  };

  /** 已知标的的结构化身份（键是 Vela 串 `venue:ticker`）。 */
  const knownInstruments = new Map<string, ChartInstrument>();
  /** 每个 Vela cell 的结构化身份（键是 cell id；换标的后仍然是同一格）。 */
  const cellInstruments = new Map<string, ChartInstrument>();

  /**
   * 字符串标的 → 结构化身份。
   *
   * **只给外部边界用**：Vela 的扩展面（自选侧栏、脚本、旧文档）只传字符串。
   * 图表自己的入口（搜索、动作、恢复）都直接带 `ChartInstrument`，不走这里。
   * @param symbol - `VENUE[:MARKET]:TICKER`。
   * @returns 结构化身份；写法不认识时 undefined。
   */
  /** Vela 串 → 结构：只读控制器/provider 的登记表，不拆串。 */
  const registeredInstrumentOf = (symbol: string): ChartInstrument | undefined => {
    const known = knownInstruments.get(symbol);
    if (known !== undefined) return known;
    for (const provider of HOST_PROVIDERS.values()) {
      const registered = provider.instrumentOfSymbol?.(symbol);
      if (registered !== undefined) {
        knownInstruments.set(symbol, registered);
        return registered;
      }
    }
    return undefined;
  };

  /**
   * 让 Vela 自己回答 provider/ticker，再向 provider 要市场/类型。
   *
   * `market:changed` / `data:unresolved` 只给字符串；这里不读那些串的语法，
   * 用 Vela 的 `data.resolve()` 拆 provider 段，把 ticker 交给 provider 自己的
   * 语法解释。
   */
  const resolvedInstrumentOf = (cell: ChartCell | undefined, symbol: string): ChartInstrument | undefined => {
    const registered = registeredInstrumentOf(symbol);
    if (registered !== undefined) return registered;
    if (cell === undefined) return undefined;
    try {
      const resolved = cell.chart.data.resolve(symbol);
      if (resolved === null) return undefined;
      const provider = hostProviderFor(resolved.provider);
      const registered = provider.instrumentOfSymbol?.(symbol);
      const identity = provider.resolveIdentity(resolved.ticker);
      const instrument: ChartInstrument = registered ?? {
        venue: resolved.provider,
        ticker: identity.ticker,
        ...(identity.market === undefined ? {} : { market: identity.market }),
      };
      knownInstruments.set(symbol, instrument);
      return instrument;
    } catch {
      return undefined;
    }
  };

  /**
   * 旧文档/外部字符串的最后一个解析入口。
   *
   * 新路径（目录、搜索、动作、工作区结构）都不经过它；只有文件里只有 `symbol`、
   * 没有 `instrument` / `workspaceInstruments` 时才需要。
   */
  const legacyInstrumentOf = (symbol: string): ChartInstrument | undefined => instrumentOfVelaSymbol(symbol);

  const instrumentOfText = (symbol: string): ChartInstrument | undefined =>
    registeredInstrumentOf(symbol) ?? legacyInstrumentOf(symbol);

  /** 把结构化标的登记给 provider（事实按 ticker 存，图标按完整 Vela 串存）。 */
  const seedInstrument = (
    instrument: ChartInstrument,
    symbol = velaSymbolOf(instrument),
    providerId = instrument.venue,
  ): string => {
    knownInstruments.set(symbol, instrument);
    const provider = hostProviderFor(providerId);
    provider.noteSymbolFacts(instrument.ticker, {
      ticker: instrument.ticker,
      ...(instrument.market === undefined ? {} : { market: instrument.market }),
      ...(instrument.type === undefined ? {} : { type: instrument.type }),
      ...(instrument.name === undefined ? {} : { name: instrument.name }),
    });
    provider.noteInstrument?.(symbol, instrument);
    return symbol;
  };

  /**
   * 把标的的结构化事实交给 provider。
   *
   * 市场轴来自 `instrument.market`，**不再**从 Vela 串里切。串里只有
   * `venue:ticker`，结构由这里显式告知。
   * @param instrument - 结构化身份。
   */
  const noteSymbolFacts = (instrument: ChartInstrument | undefined): void => {
    if (instrument === undefined) return;
    seedInstrument(instrument);
  };

  /**
   * 换标的的唯一入口:先把 venue 补进 Vela 的解析表。
   *
   * 图表挂载时只登记文档里用到的源(见 `chart-page` 的 `providerIdsOf`);从搜索
   * 里选一个还没登记的源时,直接 `cell.setSymbol` 会被 `resolve` 判成 null,
   * 图停在加载中。搜索的选中与控制器自己的换标的必须走同一条路。
   * @param instrument - 结构化身份；串只在交给 Vela 的那一步生成。
   */
  const applySymbol = (instrument: ChartInstrument): void => {
    const target = velaSymbolOf(instrument);
    knownInstruments.set(target, instrument);
    seedInstrument(instrument, target, instrument.venue);
    const active = currentCell();
    if (active?.id !== undefined) cellInstruments.set(active.id, instrument);
    registerAll([instrument.venue]);
    const enteringPrediction = hostVenueIsPrediction(instrument.venue)
      && !hostVenueIsPrediction(venueOfChartSymbol(active.symbol));
    if (enteringPrediction) {
      /*
       * 从普通标的切进预测市场时沿用同一个 cell，但 Vela 不会替我们清掉上一只票
       * 的指标；这里重置成干净的线图（与原型一致）。之后仍可按需叠加指标/成交量。
       */
      for (const handle of [...active.chart.indicators()]) {
        try { handle.remove(); } catch { /* 已随旧图销毁 */ }
      }
      active.setPriceStyle('line');
    }
    active.setSymbol(target);
    symbolLabels?.refresh();
  };

  /** 正在加深深度的市场(`cell|symbol|timeframe`),防止连续拖动重复下发。 */
  const deepening = new Set<string>();
  /** 已经确认"再往左也没有了"的市场;不记住就会在创世点反复打空请求。 */
  const exhausted = new Set<string>();

  /**
   * 某个单元已上屏的 bar。
   *
   * 读共享 bar 缓存而不是另取一份:缓存里就是图上正在画的那一份(文件头「bars 从
   * 哪来」),所以"往左还有多远"与用户看到的完全一致。键必须用 `resolve()` 的结果,
   * 理由同上。
   * @param active - 当前单元。
   * @returns bar 数组;解析不出标的或还没上屏时 undefined。
   */
  function cachedBarsOf(active: ChartCell): readonly ContributionBar[] | undefined {
    const resolved = (symbol: string): { provider: string; ticker: string } | null => active.chart.data.resolve(symbol);
    const fromHistory = barsFromHistory(active.symbol, active.timeframe, resolved, instrumentOfText);
    if (fromHistory !== undefined) return depthBars(fromHistory, active.chart.market.bars);
    for (const key of barKeysFor(active.symbol, active.timeframe, resolved)) {
      const bars = sharedBarStore.get(key);
      if (bars !== undefined) return bars;
    }
    return undefined;
  }

  /** 一个市场的加深账本键:换标的/周期就是另一个市场,账本自然分开。 */
  function depthKeyOf(active: ChartCell): string {
    return `${active.id}|${active.symbol}|${active.timeframe}`;
  }

  /**
   * 视图贴到最老一根时,把 Vela 的深度翻倍再拉一段(用户的"往左翻历史")。
   *
   * 只在**真的到边界**时触发,早了会在正常浏览时白白加深。`setMarket({bars})` 走
   * Vela 的 depth-only 路径:不重载市场、不重跑指标、视图保持,它内部的
   * `backfillHistory` 会把更老的数据按块 prepend 进来(每块最多一个 venue 单页)。
   *
   * 两次加深之间用 `deepening` 串起来:用户一次拖动会连发很多次 `viewport:changed`,
   * 不串行会把同一个深度重复下发成好几条并行的 backfill 循环。
   * @param active - 当前单元。
   * @param from - 视图左边界(epoch ms)。
   */
  function maybeDeepen(active: ChartCell, from: number): void {
    if (destroyed) return;
    // 回放时画布上是被截断的历史:这时候的"左边界"与真实深度不是一回事。
    if (workspace?.replay.state?.active === true) return;
    const key = depthKeyOf(active);
    if (deepening.has(key) || exhausted.has(key)) return;
    const bars = cachedBarsOf(active);
    if (bars === undefined || bars.length < 2) return;
    const oldest = bars[0]!.time;
    const newest = bars[bars.length - 1]!.time;
    // 一根的宽度用整段的平均:有空档(周末/停牌)时会偏大,而判断"接近左边界"时
    // 偏大是安全的那一侧(宁可早一点补,也不要在边界上卡住)。
    const step = (newest - oldest) / (bars.length - 1);
    if (!(step > 0)) return;
    if (from > oldest + step * DEEPEN_MARGIN_BARS) return;
    const current = active.chart.market.bars ?? INITIAL_BARS;
    if (current >= MAX_DEPTH_BARS) return;
    const next = Math.min(MAX_DEPTH_BARS, Math.max(current * 2, current + INITIAL_BARS));
    deepening.add(key);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const guard = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, DEEPEN_TIMEOUT_MS);
    });
    const settle = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const done = active.chart
      .setMarket({ bars: next })
      // 深度只加载到"第一屏"就落定,更老的还在背后补;`historyComplete()` 才是这一轮
      // 加深真的结束。等它,才谈得上判断"往左还有没有"。
      .then(() => active.chart.historyComplete());
    void Promise.race([done, guard]).then(
      () => {
        settle();
        deepening.delete(key);
        // 这一步可能是 20 秒后的兜底定时器:图已经拆了就不再碰它。
        if (destroyed) return;
        const after = cachedBarsOf(active);
        // 一根都没更老 = 已经到创世点(或这次加深没拿到数据)。记住它,别让用户每往
        // 左拖一次就再打一串必然为空的请求。
        if (after === undefined || after.length === 0 || (after[0]?.time ?? oldest) >= oldest) {
          exhausted.add(key);
        }
      },
      () => {
        // 失败(超时/上游拒了)不弹错:图上仍是上一段完整历史,再拖一次就重试。
        settle();
        deepening.delete(key);
      },
    );
  }

  /** 取当前单元;没挂载是调用点的错误,不是"空图"。 */
  function currentCell(): ChartCell {
    if (cell === undefined) throw new Error('ChartController 还没挂载(先调 mount)。');
    return cell;
  }

  /** 当前画线(映射成文档形状)。 */
  function drawingsOf(): Drawing[] {
    return currentCell().chart.drawings.toJSON().drawings.map(fromVela);
  }

  /** 把一份画线铺到图上;不触发变化订阅(它不是用户改动)。 */
  function applyDrawings(drawings: readonly Drawing[]): void {
    currentCell().chart.drawings.fromJSON({
      version: 1,
      drawings: drawings.map(toVela),
    });
  }

  /** 主题真的变了才推 workspace；但每个 cell 的 chart renderer 每次都要校准。 */
  function applyTheme(next: VelaThemeName): void {
    const theme = themeOf(next);
    const changed = next !== currentTheme;
    currentTheme = next;
    if (changed) workspace?.setTheme(theme);
    /*
     * `workspace.setTheme` 负责 chrome；cell 的 chart renderer 是独立的 theme
     * （Vela 原生 renderer 默认 DARK_THEME）。不显式 set，layer 拿到的是
     * workspace 的 light theme，而图表仍是 dark —— 左轴/数据窗文字就不可见。
     */
    for (const entry of workspace?.getState().charts ?? []) {
      workspace?.cell(entry.id)?.chart.setTheme(theme);
    }
  }

  /**
   * 宿主深浅色 + 用户选的涨跌色。
   *
   * 只给 `upColor/downColor` 选项不够:当前价线、成交量等仍从 theme 取色。
   * 把两个语义色盖进完整主题对象,一次 `setTheme` 让整张图(含图表钱与底栏
   * 的 `--vela-*` 令牌)一起跟随;明暗面仍由 Vela 的内置主题提供。
   * @param name - `dark` / `light`。
   * @returns 可交给 workspace 的主题对象。
   */
  function themeOf(name: VelaThemeName): VelaTheme {
    const colors = upDownColorsOf();
    return { ...(name === 'dark' ? DARK_THEME : LIGHT_THEME), upColor: colors.up, downColor: colors.down };
  }

  /** 跟随 `document.body` 的深色属性;disconnect 交给 `destroy`。 */
  function startThemeObserver(): void {
    observer = new MutationObserver(() => { applyTheme(readDocumentTheme()); });
    // body 的属性是宿主的深浅色真源;documentElement 的 `data-theme` 是旧部署兜底
    // (`readDocumentTheme` 两种都读,观察者也要两种都盯,否则兜底路径永远不触发)。
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-ds-dark-theme', 'data-theme'],
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }

  /** 订阅三个画线事件,合成一个退订。 */
  function watchDrawings(callback: (drawings: Drawing[]) => void): () => void {
    const chart = currentCell().chart;
    const notify = (): void => { callback(drawingsOf()); };
    const offs = [
      chart.on('drawing:created', notify),
      chart.on('drawing:edited', notify),
      chart.on('drawing:removed', notify),
    ];
    return () => { for (const off of offs) off(); };
  }

  /** 上一次发出去的状态;`ensureProviders` 用它判断"provider 晚到时要不要重拉"。 */
  let lastStatusKind: ChartStatus['kind'] | undefined;

  /** 给所有状态监听者发一份快照。 */
  function emitStatus(status: ChartStatus): void {
    lastStatusKind = status.kind;
    for (const callback of [...statusListeners]) callback(status);
  }

  /** 只订阅 active cell 的状态;切 cell 时旧订阅必须拆掉。 */
  function attachStatus(): void {
    statusOff?.();
    statusOff = undefined;
    if (cell === undefined) return;
    const chart = cell.chart;
    const activeSymbol = cell.symbol;
    let hadBars = false;
    let lastBars = 0;
    const armFallback = (delay: number): void => {
      if (statusFallback !== undefined) clearTimeout(statusFallback);
      statusFallback = setTimeout(() => {
        statusFallback = undefined;
        emitStatus({ kind: 'ready', bars: 0 });
      }, delay);
    };
    const offs = [
      chart.on('load:start', () => {
        emitStatus({ kind: 'loading' });
        // 数据源缓存命中时 Vela 会在挂载订阅之前就把 load:end 发完;没有后续
        // 事件的"加载中"必须自己收口,否则状态行永远停在转圈。
        armFallback(5000);
      }),
      chart.on(
        'load:end',
        ({ bars }) => {
          if (statusFallback !== undefined) clearTimeout(statusFallback);
          statusFallback = undefined;
          predictionLoadEnded = true;
          syncPredictionOnLoad();
          if (bars > 0) {
            hadBars = true;
            lastBars = bars;
            emitStatus({ kind: 'ready', bars });
            return;
          }
          // 已经画出过 bars 之后的一次空 load:end 是 backfill/空范围，不是整页失败。
          emitStatus(hadBars
            ? { kind: 'ready', bars: lastBars }
            : { kind: 'unavailable', message: '数据源不可用', cause: 'data' });
        },
      ),
      chart.on('market:changed', () => { hadBars = false; lastBars = 0; }),
      chart.on('data:unresolved', ({ symbol }) => {
        if (statusFallback !== undefined) clearTimeout(statusFallback);
        statusFallback = undefined;
        /*
         * 图表的 feed 会把注册表里**任何**标的的解析失败转发过来(叠加 K 线、
         * 同一 workspace 的别的 cell)。状态行说的是活动标的:别的标的解析不了
         * 不该把整页按成"当前标的无法解析",而它自己会在所在的面板里说话。
         */
        const registered = (chart.data as unknown as {
          providers?(): readonly { readonly name?: string }[];
        }).providers?.() ?? [];
        reportToHost('chart.unresolved', {
          symbol,
          active: activeSymbol,
          providers: registered.map((one) => one.name ?? ''),
        });
        if (isActiveSymbolFailure(symbol, activeSymbol, instrumentOfText)) emitStatus({ kind: 'unresolved', symbol });
      }),
    ];
    // 首次挂载可能已经错过 load:end;给一个短兜底,不把页面钉在加载中。
    armFallback(1500);
    const statusCell = cell;
    offs.push(chart.on('data:unavailable', (event) => {
      if (event.reason !== 'timeframe') return;
      if (statusFallback !== undefined) clearTimeout(statusFallback);
      statusFallback = undefined;
      const fallback = event.default;
      if (fallback === undefined || fallback === '' || fallback === event.timeframe) {
        emitStatus({ kind: 'unavailable', message: event.timeframe, cause: 'timeframe' });
        return;
      }
      options.onTimeframeFallback?.({
        requested: event.timeframe,
        fallback,
        requestedLabel: timeframeLabel(event.timeframe),
        fallbackLabel: timeframeLabel(fallback),
      });
      try {
        statusCell.setTimeframe(fallback);
      } catch {
        emitStatus({ kind: 'unavailable', message: event.timeframe, cause: 'timeframe' });
      }
    }));
    statusOff = () => {
      if (statusFallback !== undefined) clearTimeout(statusFallback);
      statusFallback = undefined;
      for (const off of offs) off();
    };
  }

  /** 把文档里的一条指标铺回图上;原生指标与脚本指标走不同入口。 */
  function addStudyTo(chart: ReturnType<typeof currentCell>['chart'], study: Study): void {
    if (study.nativeType !== undefined && study.nativeType !== null && study.nativeType !== '') {
      chart.addNativeIndicator(study.nativeType);
      return;
    }
    if (study.source === undefined || study.source === null || study.source === '') {
      throw new Error(`指标 ${study.id} 既没有源码也没有原生类型`);
    }
    // 文档 id 就是画布 id:图例、对账、编辑器都靠它，不再拿标题/下标猜。
    chart.addIndicator(study.source, {
      language: study.language,
      id: study.id,
      ...(study.inputs === undefined ? {} : { inputs: study.inputs as never }),
    });
  }

  /** 当前图上的指标,折回文档形态。 */
  function studiesOf(): Study[] {
    return currentCell().chart.indicators().map((handle) => {
      // 运行时原生指标给的 `source` 是 null 而不是 undefined(类型写的是 undefined)。
      // 直接摊进 JSON 会变成 `source: null`,宿主校验会拒绝整次保存。
      const source = handle.source ?? '';
      const nativeType = handle.nativeType ?? undefined;
      return {
        id: handle.id,
        language: source === '' ? 'native' : 'pine',
        visible: handle.visible,
        title: handle.title,
        // 原生指标显式给空串:旧宿主把它当字符串收下,新宿主按「没有源码」处理。
        source,
        ...(nativeType === undefined ? {} : { nativeType }),
        inputs: handle.inputValues() as Record<string, unknown>,
      };
    });
  }

  /** 把 Vela 的回放状态折成页面面。 */
  function replayStateOf(): import('./controller.ts').ReplayViewState {
    const state = workspace?.replay.state;
    return state === undefined
      ? { active: false, playing: false, cursorTime: null, remaining: 0, nextTime: null, intervalMs: 1000 }
      : {
        active: state.active,
        playing: state.playing,
        cursorTime: state.cursorTime,
        remaining: state.remaining,
        nextTime: state.nextTime,
        intervalMs: state.intervalMs,
      };
  }

  let currentAgentApi: (() => ChartApi) | undefined;

  const controller: ChartController = {
    mount(element) {
      // 先判已销毁:destroy 会把 mounted 复位,只判 mounted 会让"销毁后再挂载"静默
      // 通过,而那时 workspace 已经被拆掉了。
      if (destroyed) throw new Error('ChartController 已销毁:不能重新挂载。');
      if (mounted) {
        // 两棵画布的清理会互相拆台:第二次 mount 的 destroy 会把第一次的订阅也拆掉。
        throw new Error('ChartController 已挂载:重复 mount 会丢前一次的订阅。');
      }
      installVelaExtensions({ scripts: options.engine !== undefined });
      // installVelaExtensions 只在首次调用时注册语言包;这里再调一次是幂等的,防的是
      // 「先建详情图、语言包还没注册」那条路径。
      ensureVelaLocales();
      for (const definition of options.registerLayouts ?? []) registerLayout(definition);
      /*
       * 画线工具的开关 action 必须在 `new VelaWorkspace` 之前注册:顶栏按构造时的
       * 组合表投影,晚注册的按钮只能等一次 `refreshActions`(页面不会替我们调)。
       */
      root = element;
      drawToolsActionId = `dsh-invest.chart-draw-tools-${(drawToolsSequence += 1)}`;
      disposeDrawTools = installVelaDrawToolsAction({
        id: drawToolsActionId,
        run: (ctx) => { setDrawingToolsVisible(!drawingToolsVisible, ctx.topbar); },
      });
      /*
       * 「面板」菜单同样在构造 workspace 之前注册:顶栏组合在构造时投影。它自己
       * 只在窄档可见(样式表的容器查询),菜单内容是打开时按 ctx 现算的。
       */
      moreActionId = `dsh-invest.chart-more-${(moreSequence += 1)}`;
      disposeMore = installVelaMoreAction({
        id: moreActionId,
        run: (ctx) => {
          openVelaTopbarMoreMenu(ctx, {
            screenshot: () => { workspace?.downloadScreenshot(); },
            toggleDrawTools: () => { setDrawingToolsVisible(!drawingToolsVisible, ctx.topbar); },
          });
        },
      });
      /*
       * 外观配置进出持久化时摘掉「主题快照」。
       *
       * Vela 的 `getConfig()` 把主题色解析成具体值再序列化,`applyConfig()` 又把它们
       * 当成用户选择 —— 于是一份亮色时期的完整配置会把深色宿主里的图钉成白底
       * (设置面板的 Theme 行仍是 dark,因为它读的是宿主表面色)。这一层不碰界面:
       * 只在 chart.json 的读写边界让这些字段回到「继承主题」。
       *
       * 必须保持同步性(见 {@link isThenable}):chart.json 是异步的,但测试/其它宿主
       * 可能传同步适配器,Vela 的首帧恢复依赖这一点。
       */
      const storageSource = options.workspaceStorage;
      const storage = storageSource === undefined
        ? undefined
        : {
          get(key: string): string | null | Promise<string | null> {
            const raw = storageSource.get(key);
            if (isThenable(raw)) {
              return raw.then((value) => (value === null ? null : workspaceThemeNeutralJson(value)));
            }
            return raw === null ? null : workspaceThemeNeutralJson(raw);
          },
          set(key: string, value: string): void | Promise<void> {
            return storageSource.set(key, workspaceThemeNeutralJson(value));
          },
        };
      /*
       * 先把结构化标的喂给 provider：Vela 在构造后立刻 load 每个 cell，市场轴若
       * 等 cell 事件再传就晚了一拍。种子来自文档的 `workspaceInstruments`（每个
       * cell 一份）与根文档的 `instrument`。
       */
      const rootInstrument = options.instrument ?? instrumentOfText(options.symbol);
      for (const instrument of Object.values(options.workspaceInstruments ?? {})) seedInstrument(instrument);
      const rootProvider = rootInstrument === undefined ? undefined : velaProviderOfSymbol(options.symbol);
      const initialSymbol = rootInstrument === undefined
        ? options.symbol
        : options.instrument !== undefined
          ? seedInstrument(rootInstrument)
          : seedInstrument(
            rootInstrument,
            `${rootProvider ?? rootInstrument.venue}:${rootInstrument.ticker}`,
            rootProvider ?? rootInstrument.venue,
          );
      workspace = new VelaWorkspace(element, {
        layout: options.initialLayout ?? '1',
        /*
         * 左侧画线栏不建共享的那一条:它常驻在网格左边缘、所有 cell 共用,而图表页
         * 默认收起画线(右上角铅笔才展开)。展开时用 active cell 自己的那条
         * (`chart.drawings.showToolbar`),gutter 由 Vela 自己保留/释放。
         */
        drawingToolbar: false,
        /*
         * 手机/窄栏切 Vela 的 mobile chrome:底栏替代 topbar,选择器全屏、菜单变
         * bottom drawer。这里曾经钉成 'desktop' 保住布局入口 —— 那条理由已被
         * 移动底栏自身覆盖:布局/回放动作标了 mobile:'bar',多 cell 布局与面板
         * 开关也都在 kebab 抽屉里。桌面侧栏默认 >640px,不受影响。
         */
        layoutMode: 'auto',
        // 内置 layout picker 只有 4×4 画布;宿主提供带 1/2/3/4/6/8/9/12/16
        // 预设的菜单,避免两个布局入口。
        topbar: {
          left: ['symbol', 'timeframes', 'dsh-invest.intraday', 'style', 'dsh-invest.layout', 'indicators', 'actions', 'dsh-invest.detail', 'undo-redo'],
          right: ['actions', 'dsh-invest.outbox', 'panels', 'screenshot', drawToolsActionId],
        },
        ...(storage === undefined
          ? {}
          : { persist: 'dsh-invest-workspace', storage }),
        symbol: initialSymbol,
        timeframe: options.timeframe,
        /*
         * 新图的默认时区跟随用户宿主/系统；已有 workspace 时 Vela 用持久化的
         * `boot.timezone` 覆盖这一项，所以不会改掉用户存过的选择。
         */
        timezone: defaultChartTimezone(),
        theme: themeOf(options.theme),
        // 界面文案/数字/日期/交易日历都按这个标签走;不传就是 Vela 的英文缺省。
        locale: velaLocaleOf(currentLocale),
        /*
         * `live` 在 Vela 里**缺省是 false**:不传就不订阅尾巴,形成中的那根永远停在
         * 首次加载的那一刻,指标也不会跟着 tick 重跑 —— 界面上就是"最新价是死的"。
         * 宿主适配器没有 `subscribe`,于是这一路是 Vela 每 3 秒拉一次 `limit: 2`;
         * 那条尾巴能真的变新,靠的是 host/feed 对"含形成中那根"的短 TTL。
         */
        live: true,
        bars: hostVenueIsPrediction(venueOfChartSymbol(options.symbol))
          ? PREDICTION_INITIAL_BARS
          : INITIAL_BARS,
        providers: providersForCache,
        engines: options.engines,
        ...(options.priceStyle === undefined ? {} : { priceStyle: options.priceStyle }),
        ...(options.visibleRange === undefined
          ? {}
          : { visibleRange: options.visibleRange }),
      });
      /*
       * 配色是页级偏好,图可以开很多张:每张图订阅同一条源,切一次色一起跟随。
       * 回调在 workspace 还没建好时也不会触发(订阅在构造之后才登记)。
       */
      unsubscribeColorScheme = subscribeColorScheme(() => { workspace?.setTheme(themeOf(currentTheme)); });
      /*
       * 「更多」在手机档不注册(`when` 让位给 Vela 自己的抽屉),而 Vela 切换尺寸档时
       * **不会**重投影顶栏动作 —— 从手机档回到桌面档会少一个按钮。这里盯 `data-layout`,
       * 变了就让 Vela 重新投影一次。
       */
      try {
        const hostEl = workspace.context().host;
        layoutObserver = new MutationObserver(() => { workspace?.refreshActions(); });
        layoutObserver.observe(hostEl, { attributes: true, attributeFilter: ['data-layout'] });
      } catch { /* 旧宿主没有 context() 时不影响挂载 */ }
      // 单图/多图都以 active cell 为端口的作用对象;`c1` 只是首个槽位的名字。
      cell = workspace.active ?? workspace.cell(CELL_ID)!;
      const activeInstrument = cellInstruments.get(cell.id)
        ?? rootInstrument
        ?? instrumentOfText(cell.symbol);
      if (activeInstrument !== undefined) {
        cellInstruments.set(cell.id, activeInstrument);
        knownInstruments.set(cell.symbol, activeInstrument);
        noteSymbolFacts(activeInstrument);
      }
      /*
       * 默认收起画线工具:共享栏没建(drawingToolbar:false),active cell 自己的画线栏
       * 与顶栏撤销/重做交给同一个开关,展开前把左侧 gutter 和顶栏按钮一起还回去。
       */
      setDrawingToolsVisible(false);
      /*
       * Vela 只把 ticker 写进顶栏/状态栏。名字是目录元数据:chart.data.symbolInfo
       * 解析到 provider 的 getSymbolInfo,而 load() 已经预取过同一份(缓存 10 分钟)。
       */
      symbolLabels = createSymbolLabels({
        root: () => element,
        symbol: () => cell?.symbol ?? initialSymbol,
        /*
         * 回退值用**结构化 ticker**，不要用 Vela 的 `resolve().ticker`：后者只按
         * 第一个冒号切，三段式文档（`binance:spot:BTC/USDT`）会把市场段留在 ticker
         * 里，显示名解析不到时顶栏就露出 `spot:`。
         */
        ticker: () => {
          const active = cell?.symbol ?? options.symbol;
          return (knownInstruments.get(active) ?? instrumentOfText(active))?.ticker;
        },
        enabled: () => !hostVenueIsPrediction(venueOfChartSymbol(cell?.symbol ?? options.symbol)),
        resolve: async (symbol) => {
          const description = (await currentCell().chart.data.symbolInfo(symbol))?.['description'];
          const name = typeof description === 'string' ? description.trim() : '';
          return name === '' ? undefined : name;
        },
      });
      symbolLabels.refresh();
      /*
       * 脚本 alert 进入 outbox：每个 cell 一条订阅，cell 增删时重挂。Vela 自带的
       * 顶栏铃铛只留详情图；主图页的「提醒」按钮由 outbox 接管，这一层保证换入口
       * 不丢脚本提醒。
       */
      const attachCellAlerts = (): void => {
        if (destroyed || workspace === undefined) return;
        const live = new Set(workspace.cells().map((each) => each.id));
        for (const [id, off] of alertCellOffs) {
          if (live.has(id)) continue;
          try { off(); } catch { /* cell 已随旧图销毁 */ }
          alertCellOffs.delete(id);
        }
        for (const each of workspace.cells()) {
          if (alertCellOffs.has(each.id)) continue;
          const off = each.chart.on('alert', (alert) => {
            const instrument = cellInstruments.get(each.id) ?? resolvedInstrumentOf(each, each.symbol);
            publishChartAlert({
              ...(alert.id === undefined ? {} : { id: alert.id }),
              message: alert.message,
              ...(alert.title === undefined ? {} : { title: alert.title }),
              ...(alert.indicator === undefined ? {} : { indicator: alert.indicator }),
              ...(instrument === undefined ? {} : { instrument }),
              symbol: each.symbol,
              timeframe: each.timeframe,
              ...(options.chartSlug === undefined ? {} : { chartSlug: options.chartSlug }),
              at: alert.time,
            });
          });
          alertCellOffs.set(each.id, off);
        }
      };
      attachCellAlerts();
      offCellCreated = workspace.on('cell:created', () => { attachCellAlerts(); });
      offCellDestroyed = workspace.on('cell:destroyed', () => { attachCellAlerts(); });
      mounted = true;
      /*
       * 插件贡献：注册表里的东西在这里接上 Vela，之后表变了就增量同步并重投影。
       * 失败只该让某一条缺席 —— adapter 内部已逐条隔离。
       */
      const warnContribution = (message: string): void => { log.warn(message); };
      const contributionMarket = createMarketApi(
        (venue) => hostProviderFor(venue) as unknown as HostProviderLike,
        warnContribution,
      );
      const marksApi = createMarksApi({
        apply: (marks) => { currentCell().chart.marks.set(marks as never[]); },
        defineGroup: (group) => { currentCell().chart.marks.defineGroup(group as never); },
      }, warnContribution);
      contributionMarks = marksApi;
      const contributionKeymap = workspace.keymap;
      /** 换标的/周期的订阅者（`api.onMarketChange`）。 */
      const marketListeners = new Set<() => void>();
      /** 面板可见性（`ChartPanelContribution.when`）的重算订阅者。 */
      const visibilityListeners = new Set<() => void>();
      /** 换标的 / 换活动 cell / venue 元数据晚到：让面板条件重新求值一次。 */
      const notifyVisibility = (): void => {
        for (const listener of [...visibilityListeners]) {
          try {
            listener();
          } catch (error) {
            warnContribution(`面板可见性: ${String(error)}`);
          }
        }
      };
      /*
       * 标的搜索:核心自己的弹窗,数据直接读 Vela 的共享索引(不新发请求)。
       * 弹窗在第一次打开时创建;销毁由端口对象的 destroy 负责。
       */
      const openSymbolSearch = (query?: string, context?: SymbolSearchContext, pick?: ChartSymbolSearchPick): void => {
        if (destroyed || workspace === undefined) return;
        symbolSearch ??= createChartSymbolSearchPanel({
          t: () => options.translate?.() ?? fallbackTranslate,
          ...(options.locale === undefined ? {} : { locale: options.locale }),
          onPick: (entry) => {
            // 候选自带 provider 与结构化身份;字符串只用来喂 Vela。
            registerAll([entry.provider]);
            applySymbol({
              venue: entry.venue,
              ...(entry.market === undefined ? {} : { market: entry.market }),
              ticker: entry.ticker,
              ...(entry.type === undefined ? {} : { type: entry.type }),
              ...(entry.sourceAssetClass === undefined ? {} : { assetClass: entry.sourceAssetClass }),
              ...(entry.region === undefined ? {} : { region: entry.region }),
              ...(entry.name === undefined ? {} : { name: entry.name }),
            });
          },
          onOpenChange: (open) => {
            // 与 Vela 的 picker 同一条不变量:打开时关掉每个 cell 的图内对话框,
            // 并压住图表自己的快捷键(否则 alt+T 之类会在模态背后生效)。
            if (open) {
              for (const each of workspace!.cells()) each.chart.renderer.closeDialogs();
              dialogScopeOff = workspace!.keymap.pushScope('dialog');
            } else {
              dialogScopeOff?.();
              dialogScopeOff = undefined;
            }
          },
        });
        symbolSearch.open(query, context, pick);
      };
      symbolSearchOpen = openSymbolSearch;
      /*
       * Vela 顶栏的 symbol 按钮只认它自己的 `symbolPicker` 实例：它直接调
       * `picker.open()`，不会经过 `api.openSymbolSearch`。把 `open` 接到核心弹窗，
       * 顶栏和时间轴/状态栏里的同一个入口才会共用 SymbolSearchPanel。
       */
      const velaPicker = (workspace as unknown as {
        symbolPicker?: { open(query?: string): void };
      }).symbolPicker;
      if (velaPicker !== undefined) {
        velaPicker.open = (query?: string): void => {
          openSymbolSearch(query);
        };
      }
      if (chartDialog === undefined) {
        chartDialog = createChartDialog({
          begin: () => {
            for (const each of workspace?.cells() ?? []) {
              try { each.chart.renderer.closeDialogs(); } catch { /* 旧渲染器 */ }
            }
            return workspace?.keymap.pushScope('dialog') ?? (() => {});
          },
        });
      }
      const buildApi = (id: string, ctx: unknown, header?: Parameters<NonNullable<Parameters<typeof startChartContributions>[0]['apiFor']>>[2]): ReturnType<NonNullable<Parameters<typeof startChartContributions>[0]['apiFor']>> => {
        const surface = surfaceApiOf(ctx);
        if (surface !== undefined) return surface as ReturnType<NonNullable<Parameters<typeof startChartContributions>[0]['apiFor']>>;
        const candidate = ctx as { symbol?: unknown } | undefined;
        /*
         * keymap 与 cell 作用域的状态回调拿到的 ctx 都不是 `WidgetContext`（一个没有
         * 参数、一个是 `CellStateContext`）。它们退回 workspace 的当前活动 cell —— 
         * 否则 api 的字段全是 undefined，插件的 when 会因为读不到字段而永远不触发。
         */
        const base = candidate !== undefined && typeof candidate.symbol === 'string'
          ? ctx
          : workspace!.context();
        const view = Object.create(base as object) as ChartViewLike;
        Object.defineProperties(view, {
          // 核心构造 workspace 时 `live: true`；回放期 Vela 自己闸住数据。
          live: { get: () => true, enumerable: true },
          session: { get: () => cell?.session, enumerable: true },
          dockStrip: {
            value: (element: HTMLElement) => (base as { dockStrip?(el: HTMLElement): () => void }).dockStrip?.(element) ?? (() => {}),
          },
        });
        // 接缝的 openSymbolSearch 改走核心自己的弹窗(而不是 Vela 内置的 picker)。
        // `api.ts` 调的是 `view.openSymbolSearch(...)`,自有属性会盖住原型链上的那个。
        Object.defineProperty(view, 'openSymbolSearch', {
          value: openSymbolSearch,
          enumerable: true,
          configurable: true,
        });
        const pointer = (ctx as { pointer?: ContributionPointer } | undefined)?.pointer;
        const deps = {
          locale: () => currentVelaExtensionsBridge()?.locale() ?? 'zh',
          market: contributionMarket,
          marks: marksApi,
          marketChanges: {
            subscribe: (listener: () => void) => {
              marketListeners.add(listener);
              return () => { marketListeners.delete(listener); };
            },
          },
          instrument: () => knownInstruments.get(view.symbol)
            ?? cellInstruments.get(cell?.id ?? '')
            ?? instrumentOfText(view.symbol),
          setInstrument: (instrument: ChartInstrument) => {
            applySymbol(instrument);
          },
          surface: 'chart' as const,
          indicators: createNativeIndicatorsApi({
            chart: ((candidate as { chart?: NativeChartLike } | undefined)?.chart
              ?? cell?.chart) as NativeChartLike | undefined,
            inputsOf: nativeInputsOf,
            allowScripts: true,
            addNative: (type, inputs) => {
              const shell = (candidate as { addNativeIndicator?: (type: string, options?: { inputs?: Record<string, unknown> }) => void } | undefined)
                ?? (workspace?.context() as unknown as { addNativeIndicator?: (type: string, options?: { inputs?: Record<string, unknown> }) => void });
              if (shell?.addNativeIndicator !== undefined) {
                shell.addNativeIndicator(type, inputs === undefined ? undefined : { inputs: inputs as never });
                return;
              }
              ((candidate as { chart?: NativeChartLike } | undefined)?.chart ?? cell?.chart)
                ?.addNativeIndicator(type, inputs === undefined ? undefined : { inputs: inputs as never });
            },
            addScript: (input) => {
              const shell = (candidate as { addIndicator?: (study: { id: string; name: string; script: string }) => void } | undefined)
                ?? (workspace?.context() as unknown as { addIndicator?: (study: { id: string; name: string; script: string }) => void });
              if (shell?.addIndicator === undefined) throw new Error('当前图表不支持脚本指标');
              shell.addIndicator({ id: input.id, name: input.title, script: input.script });
            },
          }),
          dialog: chartDialog!,
        };
        if (header === undefined) return actionApiOf(id, view, deps, pointer);
        return panelApiOf(id, view, deps, {
          ...(header.slot === undefined ? {} : { headerSlot: header.slot }),
          dockStrip: (element: HTMLElement) => (view.dockStrip === undefined ? () => {} : view.dockStrip(element)),
          setMaximized: (maximized: boolean) => { header.setMaximized(maximized); },
        });
      };
      const notifyMarketChange = (): void => {
        marksApi.reset();
        for (const listener of [...marketListeners]) {
          try {
            listener();
          } catch (error) {
            warnContribution(`换市场订阅者: ${String(error)}`);
          }
        }
      };
      currentAgentApi = () => buildApi('dsh-invest:agent', workspace!.context());
      const bootContributions = (): (() => void) => startChartContributions({
        seams: {
          ...velaSeams,
          keybinding: {
            register: (desc) => (typeof contributionKeymap.register === 'function'
              ? contributionKeymap.register(desc as Parameters<typeof contributionKeymap.register>[0])
              : () => {}),
          },
        },
        // `refreshActions` 会重建顶栏按钮:重建后把铅笔的按下态补回去。
        refresh: () => { workspace?.refreshActions(); syncDrawToolsPressed(); },
        subscribeVisibility: (listener) => {
          visibilityListeners.add(listener);
          return () => { visibilityListeners.delete(listener); };
        },
        warn: warnContribution,
        claimedLanguages: new Set<string>(),
        surface: 'chart',
        setBuiltinVisible: (id, visible) => {
          const topbar = (workspace?.context() as { topbar?: { setVisible(id: string, visible: boolean): void } } | undefined)?.topbar;
          topbar?.setVisible(id, visible);
        },
        apiFor: buildApi,
        keybindingApi: (id) => buildApi(id, undefined),
        symbolApiFor: (symbol) => {
          const context = workspace!.context() as unknown as Record<string, unknown>;
          const instrument = instrumentOfText(symbol);
          return {
            symbol,
            ...(instrument === undefined ? {} : { instrument }),
            timeframe: String(context['timeframe'] ?? ''),
            live: true,
            bars: () => [],
            pushData: () => {},
            pushPending: () => {},
            market: contributionMarket,
          };
        },
        engineApiFor: (host) => {
          const source = host as {
            symbol: string; timeframe: string; live: boolean; session?: string;
            bars?(): readonly { time: number; open: number; high: number; low: number; close: number; volume?: number }[];
            pushData?(data: unknown): void;
            pushPending?(ranges: ReadonlyArray<readonly [number, number]>): void;
          };
          const instrument = instrumentOfText(source.symbol);
          return {
            symbol: source.symbol,
            ...(instrument === undefined ? {} : { instrument }),
            timeframe: source.timeframe,
            live: source.live,
            ...(source.session === 'regular' || source.session === 'extended' ? { session: source.session } : {}),
            bars: () => (source.bars === undefined ? [] : source.bars()),
            pushData: (data: unknown) => { source.pushData?.(data); },
            pushPending: (ranges) => { source.pushPending?.(ranges); },
            market: contributionMarket,
          };
        },
        dockStripFor: (ctx) => (element) => {
          const strip = (ctx as { dockStrip?(el: HTMLElement): () => void }).dockStrip;
          return strip === undefined ? () => {} : strip.call(ctx, element);
        },
      });
      stopContributions = bootContributions();
      syncPanels();
      unsubscribeHostVenues = subscribeHostVenues(() => { syncPanels(); });
      refreshContributions = () => {
        stopContributions?.();
        stopContributions = bootContributions();
      };
      // 注册名原样入账(与 `ensureProviders` 同一个键):改大小写会让同一个源被登记两次。
      for (const key of Object.keys(options.providers)) registeredProviders.add(key);

      if (options.drawings !== undefined) applyDrawings(options.drawings);
      if (options.studies !== undefined) {
        // 与 `addStudy` 同一条纪律:语言来自文档,不是"最后注册的引擎"。
        for (const study of options.studies) addStudyTo(cell.chart, study);
      }
      // 根文档的 `config` 同样可能来自另一个主题;先摘快照再交给 Vela(见 storage)。
      if (options.config !== undefined) {
        cell.chart.renderer.applyConfig(stripThemeEchoes(options.config));
      }
      startThemeObserver();
      /*
       * 观察者只报**未来**变化。宿主可能在「页面读快照」与「观察者就位」之间完成
       * 一次切换(首次启动恢复偏好、桌面壳同步系统主题),那一次就会被漏掉 ——
       * 表现是宿主已经黑/白,图表还停在另一个。挂载后用当前值再校准一次。
       */
      applyTheme(readDocumentTheme());

      const reportActive = (): void => {
        if (cell === undefined) return;
        symbolLabels?.refresh();
        const instrument = knownInstruments.get(cell.symbol)
          ?? instrumentOfText(cell.symbol)
          ?? cellInstruments.get(cell.id);
        if (instrument !== undefined) cellInstruments.set(cell.id, instrument);
        noteSymbolFacts(instrument);
        options.onActiveCellChange?.(cell.symbol, cell.timeframe, instrument, cell.id);
        options.onMarketChange?.(cell.symbol, cell.timeframe, instrument);
      };
      if (typeof workspace.on === 'function') {
        unsubscribeActive = workspace.on('cell:active', ({ id }) => {
          cell = workspace?.cell(id) ?? cell;
          // 画线栏跟着 active cell 走:旧 cell 收起,新 cell 按当前开关决定。
          setDrawingToolsVisible(drawingToolsVisible);
          attachMarket();
              syncPanels();
          syncPredictionOverlay();
          attachViewport();
          attachStatus();
          emitStatus({ kind: 'loading' });
          reportActive();
        });
        unsubscribeCreated = workspace.on('cell:created', () => {
          // 新 cell 的 provider 已由共享 feed 提供;这里只让页面重新读 active 身份。
          reportActive();
        });
        const onLayout = (): void => { options.onWorkspaceChange?.(controller.workspaceInfo()); };
        const offs = [
          workspace.on('layout:changed', onLayout),
          workspace.on('state:changed', onLayout),
        ];
        unsubscribeWorkspace = () => { for (const off of offs) off(); };
      }

      /**
       * 活动 cell 的 venue。
       *
       * 优先读结构化身份（cell 登记过的 / Vela 的 provider 再证），都没有时才回退
       * 到标的串的 provider 段 —— 裸标的也能按默认源判断是不是预测市场。
       */
      function activeVenueOf(current: ChartCell): string {
        const instrument = cellInstruments.get(current.id)
          ?? resolvedInstrumentOf(current, current.symbol);
        return instrument?.venue ?? venueOfChartSymbol(current.symbol);
      }

      /** 活动 cell 是不是预测市场；面板与叠加层共用一条判据。 */
      function activeIsPrediction(current: ChartCell): boolean {
        const venue = activeVenueOf(current);
        return venue !== '' && hostVenueIsPrediction(venue);
      }

      /**
       * 重新求值所有「按当前标的决定显隐」的面板，然后处理预测面板的自动开关。
       *
       * 顺序是刻意的：贡献面板的 `when` 要先重算完，预测面板才会在 dock 里；否则
       * 第一次进入预测标的时 `togglePanel` 找不到它。
       */
      function syncPanels(): void {
        notifyVisibility();
        const current = cell;
        if (current === undefined) return;
        const venue = activeVenueOf(current);
        // 下单面板只在 venue 声明了 execution 切面时出现；纯行情源上的「订单」
        // 点开只能看到「没有执行器」。
        if (setVelaPanelVisible(VELA_PANELS.orders, hostVenueSupportsExecution(venue))) {
          workspace?.refreshActions();
        }
        const isPrediction = activeIsPrediction(current);
        const action = predictionPanelAction(isPrediction, predictionPanelOpened);
        if (action === 'none') return;
        predictionPanelOpened = action === 'open';
        try { workspace?.context().togglePanel(PREDICTION_PANEL_ID, action === 'open'); } catch { /* 面板还没注册 */ }
      }

      syncPredictionOnLoad = (): void => {
        syncPanels();
        syncPredictionOverlay();
      };

      function within<T>(promise: Promise<T>, ms = 45_000): Promise<T | undefined> {
        return Promise.race([
          promise,
          new Promise<undefined>((resolve) => { setTimeout(() => resolve(undefined), ms); }),
        ]);
      }

      function clearPredictionVisual(): void {
        try { currentCell().chart.marks.remove('resolution'); } catch { /* 旧图没有 marks */ }
        predictionLegendRoot?.remove();
        predictionLegendRoot = undefined;
        predictionLegendModel = undefined;
        clearPredictionSymbol(element);
        symbolLabels?.refresh();
      }

      function renderPredictionLegendFor(
        active: ChartCell,
        venue: string,
        group: NonNullable<ReturnType<typeof predictionGroupOf>>,
        series: readonly PredictionOverlaySeries[],
      ): void {
        const cellEl = element.closest<HTMLElement>('.vela-cell')
          ?? element.parentElement
          ?? element;
        if (predictionLegendRoot !== undefined && predictionLegendRoot.parentElement !== cellEl) {
          predictionLegendRoot.remove();
          predictionLegendRoot = undefined;
        }
        predictionLegendRoot ??= mountPredictionLegend(cellEl);
        const selectedTicker = tickerOfChartSymbol(active.symbol);
        const byTicker = new Map(series.map((one) => [one.ticker, one]));
        predictionLegendModel = {
          venue,
          ticker: selectedTicker,
          question: group.question,
          locale: currentLocale,
          outcomes: group.outcomes.slice(0, PREDICTION_MAX_OUTCOMES).map((outcome, index) => {
            const bars = byTicker.get(outcome.ticker)?.bars;
            const price = bars === undefined ? outcome.price : lastPriceOf(bars);
            return {
              ticker: outcome.ticker,
              label: outcome.label,
              ...(price === undefined ? {} : { price }),
              selected: outcome.selected,
              color: byTicker.get(outcome.ticker)?.color
                ?? PREDICTION_OUTCOME_COLORS[index % PREDICTION_OUTCOME_COLORS.length]
                ?? '#8b8f98',
            };
          }),
        };
        renderPredictionLegend(predictionLegendRoot, predictionLegendModel);
        predictionLegendRoot.dataset.series = String(series.length);
        const selectedIndex = group.outcomes.findIndex((one) => one.selected);
        const selected = group.outcomes[selectedIndex];
        renderPredictionSymbol(element, {
          question: group.question,
          outcome: selected?.label ?? selectedTicker,
          color: (selected === undefined ? undefined : series[selectedIndex]?.color)
            ?? PREDICTION_OUTCOME_COLORS[(selectedIndex < 0 ? 0 : selectedIndex) % PREDICTION_OUTCOME_COLORS.length]
            ?? '#8b8f98',
        });
      }

      /**
       * 读一条 outcome 的历史。选中 outcome 直接用图上已有的那一段，避免再打一次
       * 同一个 CLOB；切候选时同 key 的最近一次结果直接复用。
       */
      async function predictionHistoryOf(
        venue: string,
        ticker: string,
        timeframe: string,
        limit: number,
      ): Promise<readonly ContributionBar[]> {
        const identity = { venue, ticker, timeframe, session: 'prediction' };
        const key = historyKeyOf(identity);
        if (key !== undefined) {
          const record = await barsHistory().read(key);
          const newest = record?.bars.at(-1);
          if (record !== undefined && newest !== undefined
            && record.bars.length >= limit - 1
            && Date.now() - newest.time <= 2 * historyTimeframeMs(timeframe)) {
            return record.bars.slice(-limit);
          }
        }
        const bars = await contributionMarket.bars({ venue, ticker, timeframe, limit });
        await barsHistory().merge(identity, bars, { closedOnly: true, coveredFrom: bars[0]?.time });
        return bars;
      }

      let predictionDataKey: string | undefined;
      let predictionDataInFlight: string | undefined;

      /**
       * 预取一个预测市场的全部 outcome 历史，写进 store 后再挂 native。
       *
       * 这里不等 panel 打开：legend/面板/native 用的是同一份 store，谁先到谁画。
       */
      function prefetchPrediction(current: ChartCell, key: string): void {
        if (predictionDataInFlight === key) return;
        predictionDataInFlight = key;
        const seq = ++predictionOverlaySeq;
        const symbol = current.symbol;
        const timeframe = current.timeframe;
        const venue = venueOfChartSymbol(symbol);
        try { current.chart.marks.remove('resolution'); } catch { /* 旧图没有 marks */ }
        void (async () => {
          let group: NonNullable<ReturnType<typeof predictionGroupOf>> | undefined;
          try {
            const rows = await within(loadPredictionRows(venue, tickerOfChartSymbol(symbol)));
            if (rows === undefined || seq !== predictionOverlaySeq) return;
            group = predictionGroupOf(symbol, rows);
          } catch {
            group = undefined;
          }
          if (group === undefined || seq !== predictionOverlaySeq) {
            setPredictionOverlayData(symbol, timeframe, []);
            return;
          }
          // 目录价格已经够画 legend/面板；历史可以慢补，不要让它挡住第一屏。
          renderPredictionLegendFor(current, venue, group, []);
          const selectedTicker = tickerOfChartSymbol(symbol);
          void loadPredictionProfile(venue, selectedTicker).then((profile) => {
            const at = profile.meta?.endDate;
            if (at === undefined || seq !== predictionOverlaySeq) return;
            const bars = cachedBarsOf(current);
            if (bars === undefined || bars.length < 2) return;
            if (at < bars[0]!.time || at > bars[bars.length - 1]!.time) return;
            try {
              current.chart.marks.add({
                id: 'resolution',
                time: at,
                glyph: { shape: 'pin', color: '#b42318', letter: 'R' },
                title: 'Resolution',
                tooltip: group.question,
              });
            } catch { /* 旧图没有 marks */ }
          });
          const selectedBars = cachedBarsOf(current);
          // 事件可能有 128 个候选；画 8 条已经是一屏能读的上限，也避免把
          // 公共 CLOB 的节流窗口全吃掉。
          const outcomes = group.outcomes.slice(0, PREDICTION_MAX_OUTCOMES);
          const slots: Array<PredictionOverlaySeries | undefined> = new Array(outcomes.length);
          const publish = (): void => {
            if (seq !== predictionOverlaySeq || destroyed || cell?.chart !== current.chart) return;
            const series = slots.filter((one): one is PredictionOverlaySeries => one !== undefined);
            setPredictionOverlayData(symbol, timeframe, series);
            renderPredictionLegendFor(current, venue, group!, series);
            mountPredictionOverlay(current.chart);
          };
          const selectedIndex = outcomes.findIndex((outcome) => outcome.ticker === selectedTicker);
          const initialLimit = predictionBarsForDays(timeframe, PREDICTION_OVERLAY_INITIAL_DAYS);
          const fullLimit = predictionBarsForDays(timeframe, PREDICTION_HISTORY_DAYS);
          const put = (index: number, bars: readonly ContributionBar[]): void => {
            const outcome = outcomes[index]!;
            slots[index] = {
              ticker: outcome.ticker,
              label: outcome.label,
              bars,
              color: PREDICTION_OUTCOME_COLORS[index % PREDICTION_OUTCOME_COLORS.length],
            };
            publish();
          };
          if (selectedIndex >= 0 && selectedBars !== undefined && selectedBars.length >= 2) {
            // 选中项已经在图上；先把 legend/native 挂起来，sibling 到一条画一条。
            put(selectedIndex, selectedBars);
          }
          /*
           * 两段深度：先给所有 sibling 最近 15 天，第一屏叠加约 15 秒出来；
           * 再补 30 天。provider 会把最近那个 15 天窗口留在缓存里，第二段
           * 只多取更老的一片。
           */
          await Promise.all(outcomes.map(async (outcome, index) => {
            if (index === selectedIndex && selectedBars !== undefined && selectedBars.length >= 2) return;
            try {
              const bars = await within(predictionHistoryOf(
                venue, outcome.ticker, timeframe, initialLimit,
              ), 30_000);
              put(index, bars ?? []);
            } catch {
              // 单条失败不挡其它曲线；legend 仍用目录价格。
            }
          }));
          if (seq !== predictionOverlaySeq || destroyed || cell?.chart !== current.chart) return;
          await Promise.all(outcomes.map(async (outcome, index) => {
            if (index === selectedIndex && selectedBars !== undefined && selectedBars.length >= 2) return;
            if ((slots[index]?.bars.length ?? 0) >= fullLimit) return;
            try {
              const bars = await within(predictionHistoryOf(
                venue, outcome.ticker, timeframe, fullLimit,
              ), 30_000);
              put(index, bars ?? []);
            } catch {
              // 补历史失败时保留 15 天那一段。
            }
          }));
        })().catch(() => {
          setPredictionOverlayData(symbol, timeframe, []);
        }).finally(() => {
          if (predictionDataInFlight === key) predictionDataInFlight = undefined;
        });
      }

      function removePredictionOverlay(): void {
        if (predictionOverlay === undefined) return;
        try { predictionOverlay.remove(); } catch { /* 已随旧图销毁 */ }
        predictionOverlay = undefined;
        predictionOverlayChart = undefined;
      }

      function mountPredictionOverlay(chart: ChartCell['chart']): void {
        if (!isPredictionOverlayEnabled()) {
          removePredictionOverlay();
          return;
        }
        if (!predictionLoadEnded) return;
        if (predictionOverlay !== undefined && predictionOverlayChart === chart) return;
        removePredictionOverlay();
        try {
          predictionOverlay = chart.addNativeIndicator(PREDICTION_OVERLAY_TYPE);
          predictionOverlayChart = chart;
        } catch {
          predictionOverlay = undefined;
          predictionOverlayChart = undefined;
        }
      }

      function syncPredictionOverlay(): void {
        const current = cell;
        if (current === undefined) return;
        const isPrediction = activeIsPrediction(current);
        if (!isPrediction) {
          predictionOverlaySeq += 1;
          predictionDataInFlight = undefined;
          if (predictionDataKey !== undefined) {
            const [oldSymbol, oldTimeframe] = predictionDataKey.split('\u0000');
            if (oldSymbol !== undefined && oldTimeframe !== undefined) {
              clearPredictionOverlayData(oldSymbol, oldTimeframe);
            }
          }
          predictionDataKey = undefined;
          removePredictionOverlay();
          clearPredictionVisual();
          return;
        }
        const key = `${current.symbol}\u0000${current.timeframe}`;
        if (predictionDataKey !== key) {
          predictionDataKey = key;
          prefetchPrediction(current, key);
        } else if (predictionOverlayData(current.symbol, current.timeframe) !== undefined) {
          mountPredictionOverlay(current.chart);
        } else if (predictionDataInFlight !== key) {
          prefetchPrediction(current, key);
        }
        if (!isPredictionOverlayEnabled()) removePredictionOverlay();
      }

      function attachMarket(): void {
        if (cell === undefined) return;
        const activeCell = cell;
        unsubscribeMarket?.();
        predictionLoadEnded = false;
        unsubscribeMarket = activeCell.chart.on('market:changed', ({ symbol, timeframe }) => {
              syncPanels();
          // market:changed 在 setMarket 的 finally 之后；置位后走唯一的 sync 入口。
          predictionLoadEnded = true;
          syncPredictionOverlay();
          symbolLabels?.refresh();
          notifyMarketChange();
          const instrument = resolvedInstrumentOf(activeCell, symbol);
          if (instrument !== undefined) cellInstruments.set(activeCell.id, instrument);
          noteSymbolFacts(instrument);
          options.onMarketChange?.(symbol, timeframe, instrument);
        });
      }

      /**
       * 订阅 active cell 的视图变化:上报给页面,**并且**判断要不要往左补历史。
       *
       * 两件事共用一条订阅是刻意的:补历史只在"页面已经知道视图变了"的同一时刻有意义,
       * 分成两条只会让两边对"当前左边界"各记一份。切 cell 时必须重挂 —— 旧订阅挂在
       * 旧图表上,新单元的拖动它一个都收不到。
       */
      function attachViewport(): void {
        unsubscribeViewport?.();
        unsubscribeViewport = undefined;
        if (cell === undefined) return;
        const chart = cell.chart;
        unsubscribeViewport = chart.on('viewport:changed', ({ from, to }) => {
          options.onViewportChange?.(from, to);
          if (cell !== undefined) maybeDeepen(cell, from);
        });
      }
      attachMarket();
      attachViewport();
      if (statusListeners.size > 0) attachStatus();
      /*
       * `/sources` 的 venue 元数据可能比首帧晚到；它决定“是不是 prediction”。
       * 首次同步不中时继续试到 10 秒，中了就停（后续切换由 market:changed 接）。
       */
      const syncPredictionUntilKnown = (attempt: number): void => {
        if (destroyed) return;
        syncPredictionOnLoad();
        const current = cell;
        if (attempt >= 20 || current === undefined
          || hostVenueIsPrediction(venueOfChartSymbol(current.symbol))) return;
        predictionSyncTimer = setTimeout(() => syncPredictionUntilKnown(attempt + 1), 500);
      };
      syncPredictionUntilKnown(0);
      unsubscribeOverlayEnabled = subscribePredictionOverlayEnabled(() => {
        syncPredictionOverlay();
      });
      options.onActiveCellChange?.(cell.symbol, cell.timeframe, undefined, cell.id);
      options.onWorkspaceChange?.(controller.workspaceInfo());
      if (options.onStudiesChange !== undefined) {
        const report = options.onStudiesChange;
        const offs = [
          cell.chart.on('indicator:added', () => { report(studiesOf()); }),
          cell.chart.on('indicator:removed', () => { report(studiesOf()); }),
          cell.chart.on('indicator:inputs', () => { report(studiesOf()); }),
          cell.chart.on('indicator:visibility', () => { report(studiesOf()); }),
        ];
        unsubscribeStudies = () => { for (const off of offs) off(); };
      }
      if (options.onPriceStyleChange !== undefined) {
        const report = options.onPriceStyleChange;
        unsubscribePriceStyle = cell.chart.on('priceStyle:change', ({ to }) => { report(to); });
      }
      if (options.onConfigChange !== undefined) {
        const report = options.onConfigChange;
        unsubscribeConfig = cell.chart.renderer.onConfigChanged(() => {
          // 写进根文档的配置同样不能带上主题快照,否则下次打开又会盖掉宿主主题。
          report(stripThemeEchoes(cell!.chart.renderer.getConfig()));
        });
      }
      if (options.onReplayChange !== undefined) {
        const report = options.onReplayChange;
        const replay = workspace.replay;
        const offs = [
          replay.on('replay:start', () => { report(replayStateOf()); }),
          replay.on('replay:step', () => { report(replayStateOf()); }),
          replay.on('replay:tick', () => { report(replayStateOf()); }),
          replay.on('replay:play', () => { report(replayStateOf()); }),
          replay.on('replay:pause', () => { report(replayStateOf()); }),
          replay.on('replay:end', () => { report(replayStateOf()); }),
        ];
        unsubscribeReplay = () => { for (const off of offs) off(); };
      }
    },

    destroy() {
      // 幂等:错误边界可能让 cleanup 跑两次。
      if (destroyed) return;
      destroyed = true;
      mounted = false;
      predictionOverlaySeq += 1;
      unsubscribeOverlayEnabled?.();
      unsubscribeOverlayEnabled = undefined;
      if (cell !== undefined) clearPredictionOverlayData(cell.symbol, cell.timeframe);
      predictionLegendRoot?.remove();
      predictionLegendRoot = undefined;
      predictionLegendModel = undefined;
      if (predictionSyncTimer !== undefined) {
        clearTimeout(predictionSyncTimer);
        predictionSyncTimer = undefined;
      }
      if (predictionOverlay !== undefined) {
        try { predictionOverlay.remove(); } catch { /* 图已销毁 */ }
        predictionOverlay = undefined;
        predictionOverlayChart = undefined;
      }
      // 先拆弹窗:它的 close 会弹掉 `dialog` 键位作用域,此时 workspace 还活着。
      symbolSearch?.destroy();
      symbolSearch = undefined;
      symbolSearchOpen = undefined;
      dialogScopeOff = undefined;
      observer?.disconnect();
      observer = undefined;
      unsubscribeMarket?.();
      unsubscribeMarket = undefined;
      unsubscribeHostVenues?.();
      unsubscribeHostVenues = undefined;
      unsubscribeActive?.();
      unsubscribeActive = undefined;
      unsubscribeCreated?.();
      unsubscribeCreated = undefined;
      unsubscribeWorkspace?.();
      unsubscribeWorkspace = undefined;
      symbolLabels?.dispose();
      symbolLabels = undefined;
      statusOff?.();
      statusOff = undefined;
      statusListeners.clear();
      unsubscribeStudies?.();
      unsubscribeStudies = undefined;
      unsubscribePriceStyle?.();
      unsubscribePriceStyle = undefined;
      unsubscribeViewport?.();
      unsubscribeViewport = undefined;
      unsubscribeConfig?.();
      unsubscribeConfig = undefined;
      unsubscribeReplay?.();
      unsubscribeReplay = undefined;
      stopContributions?.();
      stopContributions = undefined;
      refreshContributions = undefined;
      contributionMarks = undefined;
      disposeDrawTools?.();
      disposeDrawTools = undefined;
      drawToolsActionId = undefined;
      disposeMore?.();
      disposeMore = undefined;
      moreActionId = undefined;
      layoutObserver?.disconnect();
      layoutObserver = undefined;
      root = undefined;
      unsubscribeColorScheme?.();
      unsubscribeColorScheme = undefined;
      offCellCreated?.();
      offCellCreated = undefined;
      offCellDestroyed?.();
      offCellDestroyed = undefined;
      for (const off of alertCellOffs.values()) {
        try { off(); } catch { /* 图已销毁 */ }
      }
      alertCellOffs.clear();
      workspace?.destroy();
      workspace = undefined;
      cell = undefined;
      liveGate?.dispose();
    },

    setLocale(locale) {
      currentLocale = locale;
      ensureVelaLocales();
      if (destroyed) return;
      // 未挂载时只记住:挂载会用 currentLocale 作为构造选项。
      workspace?.setLocale(velaLocaleOf(locale));
    },

    getState(): ChartState {
      const active = currentCell();
      const resolve = (symbol: string): { provider: string; ticker: string } | null => active.chart.data.resolve(symbol);
      let cached = barsFromHistory(active.symbol, active.timeframe, resolve, instrumentOfText);
      if (cached === undefined) {
        for (const key of barKeysFor(active.symbol, active.timeframe, resolve)) {
          cached = sharedBarStore.get(key);
          if (cached !== undefined) break;
        }
      }
      // 拷贝一层:快照交出去之后调用方改一根 bar,不该改到缓存里的下一次运行。
      const bars: IndicatorBar[] = cached === undefined
        ? []
        : depthBars(cached, active.chart.market.bars).map((bar) => ({ ...bar }));
      return {
        symbol: active.symbol,
        timeframe: active.timeframe,
        bars,
        drawings: drawingsOf(),
        studies: studiesOf(),
      };
    },

    async setSymbol(instrument) {
      applySymbol(instrument);
    },

    /**
     * 标的串 → 结构化身份。
     *
     * Vela 的扩展面（下单面板、脚本、侧栏）只拿到串；这里先查文档里登记过的
     * `knownInstruments`，没有再走规范解析器。它是本控制器**唯一**拆串的出口，
     * 下游拿到的是结构，不必各自再拆。
     * @param symbol - Vela 的标的串。
     * @returns 结构化身份；写法不认识时 undefined。
     */
    instrumentOf(symbol: string): ChartInstrument | undefined {
      return knownInstruments.get(symbol) ?? instrumentOfText(symbol);
    },

    openSymbolSearch(query?: string, context?: SymbolSearchContext, pick?: ChartSymbolSearchPick) {
      symbolSearchOpen?.(query, context, pick);
    },

    async setTimeframe(timeframe) {
      currentCell().setTimeframe(timeframe);
    },

    setPriceStyle(style) {
      currentCell().setPriceStyle(style);
    },

    setPriceAxisTicks(ticks) {
      currentCell().chart.renderer.set('priceAxisTicks', ticks as never);
    },

    fitVisibleRange() {
      currentCell().chart.setVisibleRangePreset('1D');
    },

    setStatuslineOhlc(visible) {
      const target = workspace;
      if (target === undefined) return;
      const state = target.getState();
      const activeId = state.activeCellId ?? state.charts[0]?.id;
      const cell = state.charts.find((entry) => entry.id === activeId);
      if (cell === undefined) return;
      const current = cell.statuslineParts ?? {};
      if ((current.ohlc ?? true) === visible && (current.change ?? true) === visible) return;
      target.applyState({
        ...state,
        charts: state.charts.map((entry) => entry.id === activeId
          ? { ...entry, statuslineParts: { ...(entry.statuslineParts ?? {}), ohlc: visible, change: visible } }
          : entry),
      });
    },

    setInteractionLock(locked) {
      intradayLockCleanup?.();
      intradayLockCleanup = undefined;
      const current = currentCell();
      try {
        current.chart.renderer.set('axisDrag', !locked);
        current.chart.renderer.set('keyboard', !locked);
        // 原生水平轴标签是价格；分时用 layer 的涨跌幅标签，隐藏原生的。
        current.chart.renderer.set('crosshairOverride', locked ? { horizontal: false } : null);
      } catch {
        // 旧 renderer 没有这两个 feature 时只做事件拦截。
      }
      if (!locked) return;
      /*
       * Vela 没有公开的 pan/zoom 开关；在 cell 的捕获阶段拦下按下/滚轮/触摸。
       * pointermove 不拦：十字线和数据窗还要跟着鼠标。
       */
      /*
       * 锁 canvas 的父层（图表 plot），不锁 canvas 自己：Vela 的 pointerdown 可能
       * 是 canvas 的捕获监听，注册得比我们早；父层捕获才一定先到。也不能锁 cell host，
       * 那会把 topbar 的「K线」按钮一起锁掉。
       */
      const targets = new Set<Element>();
      for (const canvas of current.host.querySelectorAll('canvas')) {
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
      intradayLockCleanup = () => {
        for (const target of targets) {
          for (const type of types) target.removeEventListener(type, stop, true);
        }
      };
    },

    refreshActions() {
      workspace?.refreshActions();
    },

    workspaceHost() {
      return workspace?.context().host;
    },

    ensureProviders(providerIds) {
      registerAll(providerIds);
      /*
       * provider 晚到:那次挂起加载的收尾已经随 `data:unresolved` 关掉(Vela 的
       * `endLoad` 在 `loadingUp` 已清时早返回),之后拿到数据也不会再有 load:end
       * —— 状态行会一直停在「无法解析」,而图上其实已经画出来了。重拉一次,让
       * 状态行走完整的 loading → ready。
       */
      if (lastStatusKind === 'unresolved') void currentCell().chart.setMarket({ data: [] });
    },

    refreshContributions() {
      refreshContributions?.();
    },

    async runScript(source, opts): Promise<IndicatorOutput> {
      const active = currentCell();
      // 空 bars 上跑脚本得到的是"所有线都是 null":那会把「数据还没到」伪装成一次
      // 成功的运行,而正确响应是等数据(ui-not-ready 可重试)。
      const resolve = (symbol: string): { provider: string; ticker: string } | null => active.chart.data.resolve(symbol);
      let cached = barsFromHistory(active.symbol, active.timeframe, resolve, instrumentOfText);
      if (cached === undefined) {
        for (const key of historyKeysFor(active.symbol, active.timeframe, resolve, instrumentOfText)) {
          const record = await barsHistory().read(key);
          if (record !== undefined) {
            cached = record.bars;
            break;
          }
        }
      }
      if (cached === undefined) {
        for (const key of barKeysFor(active.symbol, active.timeframe, resolve)) {
          cached = sharedBarStore.get(key);
          if (cached !== undefined) break;
        }
      }
      if (cached === undefined) {
        // Vela 的 store 可能是另一个模块实例(带市场段的标的尤其容易读空);
        // 直接问一次 provider,结果顺手进本地缓存。
        const resolved = active.chart.data.resolve(active.symbol);
        const factory = resolved === null
          ? undefined
          : (providersForCache[resolved.provider] ?? providersForCache[resolved.provider.toLowerCase()]);
        if (factory !== undefined && resolved !== null) {
          try {
            cached = await factory().getBars(resolved.ticker, active.timeframe, { limit: 500 });
          } catch {
            cached = undefined;
          }
        }
      }
      const bars: IndicatorBar[] = cached === undefined
        ? []
        : depthBars(cached, active.chart.market.bars).map((bar) => ({ ...bar }));
      if (options.engine === undefined) {
        throw actionError('engine-missing', '没有可用的指标引擎(安装 pine 引擎插件后重试)。');
      }
      if (bars.length === 0) throw actionError('ui-not-ready', '图上还没有数据(bars 为空)。');
      try {
        if (opts?.signal === undefined && opts?.inputs === undefined) {
          return await options.engine.run(source, bars);
        }
        return await options.engine.run(source, bars, {
          ...(opts?.inputs === undefined ? {} : { inputs: opts.inputs }),
          ...(opts?.signal === undefined ? {} : { signal: opts.signal }),
        });
      } catch (error) {
        throw actionError('script-error', describeError(error));
      }
    },

    activeCellId() {
      return cell?.id ?? null;
    },

    agentApi() {
      return currentAgentApi?.();
    },

    async addStudy(study) {
      // 语言决定用哪个引擎跑:文档里存的 language 是权威,不能让"最后一个注册的
      // 引擎"悄悄赢(装了两个引擎时那不是用户的意图)。
      addStudyTo(currentCell().chart, study);
    },

    async setStudyInputs(id, inputs) {
      const handle = currentCell().chart.indicators().find((one) => one.id === id);
      if (handle === undefined) return;
      handle.setInputs(inputs as never);
    },

    async updateStudySource(id, source) {
      const handle = currentCell().chart.indicators().find((one) => one.id === id);
      if (handle === undefined) return;
      await handle.updateCode(source);
    },

    async removeStudy(id) {
      const handle = currentCell().chart.indicators().find((one) => one.id === id);
      if (handle !== undefined) handle.remove();
    },

    onDrawingsChange(callback) {
      return watchDrawings(callback);
    },

    drawings(): Drawing[] {
      return drawingsOf();
    },

    setDrawings(drawings) {
      applyDrawings(drawings);
    },

    onStatus(callback) {
      statusListeners.add(callback);
      if (statusListeners.size === 1) attachStatus();
      return () => {
        statusListeners.delete(callback);
        if (statusListeners.size === 0) {
          statusOff?.();
          statusOff = undefined;
        }
      };
    },

    screenshot() {
      return workspace?.screenshot() ?? null;
    },

    replayBounds() {
      const bounds = workspace?.replay.bounds;
      return bounds === null || bounds === undefined ? null : { oldest: bounds.first, newest: bounds.last };
    },

    replayState() {
      return replayStateOf();
    },

    async replayStart() {
      const bounds = workspace?.replay.bounds;
      if (bounds === null || bounds === undefined) throw new Error('还没有可回放的历史数据');
      await workspace!.replay.start({ from: bounds.first });
    },

    replayStep() {
      workspace?.replay.step();
    },

    replayPlay(intervalMs) {
      workspace?.replay.play(intervalMs);
    },

    replayPause() {
      workspace?.replay.pause();
    },

    replayStop() {
      workspace?.replay.stop();
    },

    setReplayWatermark(visible) {
      (workspace?.active ?? cell)?.setReplayWatermarkVisible(visible);
    },

    getWorkspaceState() {
      const state = workspace?.getState();
      /*
       * 这个返回值有两条落盘路径:`storage.set`(被上面的包装层处理)与页面自己
       * 直接写文档(升级旧单图文档、切 tab 前的 flush)。两条都必须拿到摘过快照的
       * 状态,否则后一条会把旧主题的完整配置重新写回文件。
       */
      return state === undefined ? undefined : stripWorkspaceThemeEchoes(state);
    },

    workspaceInstruments() {
      const out: Record<string, ChartInstrument> = {};
      for (const each of workspace?.cells() ?? []) {
        const instrument = cellInstruments.get(each.id)
          ?? knownInstruments.get(each.symbol)
          ?? instrumentOfText(each.symbol);
        if (instrument !== undefined) out[each.id] = instrument;
      }
      return out;
    },

    workspaceInfo() {
      const definition = workspace?.layout;
      const sync = workspace?.sync.state() ?? {};
      return {
        id: definition?.id ?? '1',
        label: definition?.label ?? '1',
        rows: definition?.rows.length ?? 1,
        cols: definition?.cols.length ?? 1,
        cells: workspace?.cells().length ?? 1,
        sync: Object.fromEntries(
          Object.entries(sync).map(([key, value]) => [key, value === true]),
        ),
      };
    },

    setLayout(id) {
      workspace?.setLayout(id);
    },

    setLayoutDefinition(def: LayoutDefinition) {
      registerLayout(def);
      workspace?.setLayout(def);
    },

    applyWorkspaceState(state) {
      // 用方可能把自己刚 `getWorkspaceState()` 的结果传回来;入口同样要能接旧主题的
      // 完整配置。
      workspace?.applyState(
        stripWorkspaceThemeEchoes(state) as Parameters<NonNullable<typeof workspace>['applyState']>[0],
      );
    },

    setSync(kind, enabled) {
      workspace?.sync.set(kind, enabled);
    },

    retry() {
      const active = currentCell();
      /*
       * 传 `{ data: [] }` 而不是原来的 `{symbol, timeframe}`:Vela 的 `setMarket`
       * 只在**身份或数据**变化时才真的重载(`identityChanged` 包含 `next.data !==
       * void 0`);把同一个市场再传一遍会原地早返回,于是"重试"什么都不做。
       * 空数组让它走一次"离线数据 → 回 provider"的切换(数据为空,于是仍会去取),
       * 图表实例、画线与订阅都保留。这条依赖 Vela 的内部判定,升级时要复核。
       */
      void active.chart.setMarket({ data: [] });
    },
  };

  return controller;
}
