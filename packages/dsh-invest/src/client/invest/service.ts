// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件宿主:三个注册表 + 每个作用域一份窗口状态。
 *
 * ## 这个文件要守住的东西
 *
 * 1. **注册表的一切交给共享原语**(`shared/registry.ts`):同 id 抛错、disposer 身份检查、
 *    通知逐 listener 隔离。三条都是既有实现用真实事故换来的,不该在这里重写一遍。
 * 2. **窗口的"显示哪个标的"是派生值,不是字段。** 见 {@link displayedInstrument} ——
 *    这是窗口管理器最容易做错的一处(做错的表现是"改了一个图其它图不跟",或者反过来
 *    "改了一个图全跟了")。
 * 3. **快照对象只在变更时换新**。`useSyncExternalStore` 靠引用相等判断"有没有变",
 *    每次读都新建一个对象会让 React 永远认为在变(无限重渲染)。
 * 4. **无操作不提交**。重复聚焦已经置顶的窗口、把活动标的设成同一个值,都不该自增版本 ——
 *    否则一次点击会引发全工作台重渲染。
 *
 * @module dsh-invest/client/invest/service
 */

import { describeError } from '../../shared/errors.ts';
import { createRegistry, type Registry } from '../../shared/registry.ts';
import type { ProviderConfigPanelRegistry } from '../../shared/provider-config.ts';
import type { InvestHistoryApi } from '../history/api.ts';
import { reportToHost } from '../diagnostics.ts';
import { chartProviderRegistry } from '../chart/provider-registry.ts';
import { chartContributionRegistry } from '../chart/contributions/registry.ts';
import type { InvestDataApi } from '../data-api.ts';
import type { InvestPortfoliosApi } from '../portfolios-api.ts';
import type { InvestWatchlistDocumentApi } from '../watchlist-document-api.ts';
import type { ChartInstrument } from '../../shared/document.ts';
import type { InstrumentDetailFace } from '../instrument/types.ts';
import { cascadeGeometry } from './geometry.ts';
import { createInvestNav } from './nav.ts';
import { createPages, type InvestPagesApi } from './pages.ts';
import { createInvestPreferences, type InvestPreferencesApi } from './preferences.ts';
import { createOnboardingRequest, type OnboardingRequest } from '../onboarding-request.ts';
import { scopeKey, type InvestScope } from './scope.ts';
import { createWatchlistRegistry } from './watchlist.ts';
import type {
  DataViewDescriptor,
  InvestWindow,
  InvestWorkbenchServiceLike,
  WindowGeometry,
  WindowPatch,
  WindowSeed,
  WindowTypeDescriptor,
  WidgetDescriptor,
  WorkbenchSnapshot,
} from './types.ts';

/**
 * 服务面版本。
 *
 * ⚠️ 它**只用于诊断**。子插件探测能力一律用 `features`,不许比较版本号 ——
 * 版本号比较在"只增不减"的能力面上下场是错的(见 06 §4)。
 */
export const INVEST_SERVICE_VERSION = '0.1.0';

/**
 * 单调不减的能力清单。
 *
 * 契约:只增不减。真要删一个能力,必须同时在注释与迁移文档里写明
 * "不要再 gate 它了"(既有实现里唯一一次删除就是这么做并留下记录的)。
 */
export const INVEST_FEATURES = [
  /** `registerWindowType`。 */
  'windowType',
  /** `registerWidget`。 */
  'widget',
  /** `registerDataView`。 */
  'dataView',
  /** 窗口几何可读写(`updateWindow` 的 `geometry`)。 */
  'windowGeometry',
  /** 联动位(活动标的 + 每窗口 `link`)。 */
  'linkInstrument',
  /** 全局作用域(`scope.kind === 'global'`)。 */
  'scopeGlobal',
  /** `ctx.invest.update`:插件更新检查/安装面（首页按钮与关于页共用）。 */
  'update',
  /** `ctx.invest.watchlist`:自选列/行动作/详情页扩展面。 */
  'watchlist',
  /** `ctx.invest.quotes.subscribeRows`:按可见行列字段订阅。 */
  'quoteFields',
  /** `ctx.invest.portfolios.subscribe`:组合视图订阅。 */
  'portfolios',
  /** `ctx.invest.alerts.subscribe`:价格预警命中/状态推送。 */
  'alerts',
  /** `ctx.invest.watchlistDocument.subscribe`:自选文档变更推送。 */
  'watchlistDocument',
  /** `ctx.invest.history`:spark / trends 的线序列历史库。 */
  'history',
  /** mux 的 `delta: true` 订阅与增量帧（文档/行情/组合）。 */
  'tableDelta',
  /** `ctx.invest.nav`:一级页面（左侧/底部导航组）注册面。 */
  'nav',
  /** 核心自带的标的详情页（窄屏整页 / 宽屏右栏）。 */
  'instrumentDetail',
  /** `ctx.invest.instrumentDetail.create()`：工厂实例。 */
  'instrumentDetailFactory',
  /** `ctx.invest.instrumentDetail.templates`：模板注册面。 */
  'instrumentDetailTemplate',
  /** `ctx.invest.instrumentDetail.slots`：插槽注册面。 */
  'instrumentDetailSlots',
  /** `ctx.invest.instrumentDetail.open/close`：全局实例。 */
  'instrumentDetailGlobal',
  /** `ctx.invest.charts`:浏览器直连 provider 与 ticker 映射。 */
  'chartProvider',
  /** `ctx.invest.chart.panel`：侧栏面板（核心代 mount）。 */
  'chartPanel',
  /** `ctx.invest.chart.action`：顶栏 / 右键动作。 */
  'chartAction',
  /** `ctx.invest.chart.icon`：图标。 */
  'chartIcon',
  /** `ctx.invest.chart.rank`：标的排序。 */
  'symbolRanking',
  /** `ctx.invest.chart.state`：插件状态落进 workspace 的 ext 袋。 */
  'chartState',
  /** `ctx.invest.chart.chartType`：图表类型（价格样式）。 */
  'chartType',
  /** `ctx.invest.chart.nativeIndicator`：原生指标。 */
  'nativeIndicator',
  /** `ctx.invest.chart.layer`：渲染层（纯绘制，无 api）。 */
  'rendererLayer',
  /** `ctx.invest.chart.layout`：布局预设。 */
  'layout',
  /** `ctx.invest.chart.legendAction`：图例动作。 */
  'legendAction',
  /** `ctx.invest.chart.legendCallout`：图例气泡。 */
  'legendCallout',
  /** `ctx.invest.chart.defaultEngine`：某种语言的默认脚本引擎。 */
  'defaultEngine',
  /** `ctx.invest.chart.attachment`：挂进工作区的附件。 */
  'attachment',
  /** `ctx.invest.chart.keybinding`：键盘快捷键。 */
  'keybinding',
  /** `ChartApi.marks`：时间轴标记。 */
  'marks',
  /** `ctx.invest.onboarding`：请求重新打开首次引导。 */
  'onboarding',
  /** `ctx.invest.preferences.open()`：从任意页面打开偏好对话框。 */
  'preferences',
  /** `ctx.invest.data`：WS 推送的 dataset 订阅面（**没有 `read`**）。 */
  'datasets',
  /** `ctx.invest.data.scene`：同一份推送面上的场景订阅面。 */
  'scenes',
  /** `ctx.invest.pages`：宿主页面栈（插件注册/打开整页）。 */
  'pages',
] as const;

/** 窗口的默认几何。 */
const DEFAULT_GEOMETRY: WindowGeometry = { x: 48, y: 48, w: 560, h: 380 };

/** 一个作用域的运行时状态。 */
interface ScopeState {
  activeInstrument: ChartInstrument | null;
  /** 数组序 = 层叠序(末位最上)。 */
  windows: readonly InvestWindow[];
  snapshot: WorkbenchSnapshot;
  /** 下一个窗口实例序号。 */
  nextId: number;
  /** 下一个层序号。 */
  nextZ: number;
}

/** 构造参数。 */
export interface InvestWorkbenchOptions {
  /** 诊断出口。 */
  readonly warn: (message: string) => void;
  /** 覆盖服务面版本(测试用)。 */
  readonly version?: string;
  /** 标的详情服务面（核心必带；老测试用 fake face）。 */
  readonly instrumentDetail: InstrumentDetailFace;
  /**
   * 浏览器侧 dataset 订阅面。
   *
   * 可选:老调用方(测试、嵌套装配)不传仍然工作 —— 只是 `service.data` 缺席,
   * `features` 里的 `datasets` 是能力宣告,不是「这一次一定装配了推送面」的承诺。
   */
  readonly data?: InvestDataApi;
  /** 引导请求面；测试可注入同一份以断言。 */
  readonly onboarding?: OnboardingRequest;
  /** 页面栈；不传时自建一份（老测试/嵌套装配仍工作）。 */
  readonly pages?: InvestPagesApi;
  /** 插件更新面；不传时 `ctx.invest.update` 缺席（老测试/嵌套装配仍工作）。 */
  readonly update?: import('../update/types.ts').InvestUpdateFace;
  /** 报价订阅面；不传时 `ctx.invest.quotes` 缺席（子插件回退自己的轮询）。 */
  readonly quotes?: import('../quotes-api.ts').InvestQuotesApi;
  /** 组合视图订阅面；不传时 `ctx.invest.portfolios` 缺席（资产页显示订阅不可用）。 */
  readonly portfolios?: InvestPortfoliosApi;
  /** 预警事件订阅面；不传时 `ctx.invest.alerts` 缺席（价格预警回退轮询）。 */
  readonly alerts?: import('./types.ts').InvestAlertsApi;
  /** 自选文档订阅面；不传时 `ctx.invest.watchlistDocument` 缺席（自选回退轮询）。 */
  readonly watchlistDocument?: InvestWatchlistDocumentApi;
  /**
   * 只有标的符号、没有 venue 时，按目录解析成可打开的标的。
   *
   * 首页排行榜的行只有代码/币种符号；由目录回答它落在哪个场上，调用方不再按
   * 代码段或 `USDT` 后缀猜。缺席时退回「按原串直接打开」的旧行为。
   */
  /** 解析失败（目录里找不到）：调用方据此提示「未覆盖」。 */
  /** 行情历史面；不传时 `ctx.invest.history` 缺席（子插件保留自己的载荷缓存）。 */
  readonly history?: InvestHistoryApi;
  /** 偏好对话框请求面；不传时自建一份（对话框宿主总有一条可用的入口）。 */
  readonly preferences?: InvestPreferencesApi;
  /** 页面请求身份；由客户端入口注入。 */
  readonly session?: {
    withHeaders(headers?: Record<string, string>): Record<string, string>;
    workspace(): string | undefined;
    sessionId(): string | undefined;
  };
}

/** 注册表的内容总览(命令面板、诊断、测试用)。 */
export interface Registrations {
  readonly windowTypes: readonly WindowTypeDescriptor[];
  readonly widgets: readonly WidgetDescriptor[];
  readonly dataViews: readonly DataViewDescriptor[];
}

/** 完整的服务面。 */
export interface InvestWorkbenchService extends InvestWorkbenchServiceLike {
  /** 看当前注册了什么。 */
  registrations(): Registrations;
}

/** 取标题的当前字符串(描述符允许写成 thunk 以跟随语言)。 */
function titleOf(title: string | (() => string)): string {
  return typeof title === 'function' ? title() : title;
}

/**
 * 一个窗口**当前显示哪个标的**。
 *
 * 规则只有两条:
 *
 * - `link === true`  ⇒ 跟随作用域的活动标的(**不看自己那个**);
 * - `link === false` ⇒ 有自己绑定的就用它,否则退回活动标的。
 *
 * 两种错法都值得记住:**把标的复制进每个窗口**会让"我点哪只票所有图跟着走"失效;
 * **没有 `link` 开关**会让"这一格钉死在 600519"做不到。
 * @param win - 窗口。
 * @param activeInstrument - 作用域的活动标的。
 * @returns 该窗口此刻显示的标的;两者都没有时为 `null`。
 */
export function displayedInstrument(
  win: InvestWindow,
  activeInstrument: ChartInstrument | null,
): ChartInstrument | null {
  return win.link ? activeInstrument : win.instrument ?? activeInstrument;
}

/** 两个活动标的是不是同一只(venue + market + ticker)。 */
function sameInstrument(left: ChartInstrument | null, right: ChartInstrument | null): boolean {
  if (left === null || right === null) return left === right;
  return left.venue === right.venue
    && left.ticker === right.ticker
    && (left.market ?? '') === (right.market ?? '');
}

/**
 * 造一个工作空间服务。
 * @param options - 构造参数。
 * @returns 服务面。
 */
export function createInvestWorkbenchService(
  options: InvestWorkbenchOptions,
): InvestWorkbenchService {
  const { warn } = options;
  const pages = options.pages ?? createPages({ warn });
  const windowTypes: Registry<WindowTypeDescriptor> = createRegistry('窗口类型', warn);
  const widgets: Registry<WidgetDescriptor> = createRegistry('widget', warn);
  const dataViews: Registry<DataViewDescriptor> = createRegistry('数据视图', warn);
  const providerConfigPanels: ProviderConfigPanelRegistry = createRegistry('provider config 面板', warn);
  /*
   * 自选扩展面与窗口注册表是两个生命周期:窗口的注册表变化会让所有快照换新
   * (见 `onRegistryChange`),而加一列自选不应该让所有窗口重渲染 —— 主表自己
   * 订阅 `watchlist.subscribe`。所以它**不**并进下面那三条订阅。
   */
  const watchlist = createWatchlistRegistry({ warn, coreDetailTabs: options.instrumentDetail.slots });
  /*
   * 导航组与窗口注册表也是两个生命周期：加一个按钮不该让所有窗口重渲染。
   * 页面壳自己订阅 `nav.subscribe`（见 InvestTab 的 ShellBody）。
   */
  const nav = createInvestNav(warn);
  const onboarding = options.onboarding ?? createOnboardingRequest();
  const preferences = options.preferences ?? createInvestPreferences();
  const listeners = new Set<() => void>();
  const scopes = new Map<string, ScopeState>();

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        warn(`工作空间: 订阅者抛错,已隔离(${describeError(error)})`);
      }
    }
  };

  /** 取(必要时建立)作用域状态。**读一个还没碰过的作用域是合法的** —— 它就是一个空工作台。 */
  const stateOf = (scope: InvestScope): ScopeState => {
    const key = scopeKey(scope);
    const existing = scopes.get(key);
    if (existing !== undefined) return existing;
    const created: ScopeState = {
      activeInstrument: null,
      windows: [],
      snapshot: { scope, windows: [], activeInstrument: null, version: 0 },
      nextId: 1,
      nextZ: 1,
    };
    scopes.set(key, created);
    return created;
  };

  /** 提交一次变更:重建快照(新引用)、版本 +1、通知。 */
  const commit = (state: ScopeState): void => {
    const scope = state.snapshot.scope;
    state.snapshot = {
      scope,
      windows: [...state.windows],
      activeInstrument: state.activeInstrument,
      version: state.snapshot.version + 1,
    };
    notify();
  };

  /**
   * 注册表变了 ⇒ 所有作用域的快照换新。
   *
   * 为什么必须有:**注销一个窗口类型**也要让界面重画 —— 否则那个窗口会一直按旧的
   * 描述符渲染,或者(更糟)在 memo 比较器眼里"什么都没变"而停在旧内容上。
   * 既有实现为此专门给 memo 加了一个 `registryVersion`;这里用同一招,
   * 但把它并进快照的 `version` —— 少一个需要被记住的字段。
   */
  const onRegistryChange = (): void => {
    for (const state of scopes.values()) commit(state);
  };
  windowTypes.subscribe(onRegistryChange);
  widgets.subscribe(onRegistryChange);
  dataViews.subscribe(onRegistryChange);

  const indexOf = (state: ScopeState, windowId: string): number => state.windows
    .findIndex((win) => win.id === windowId);

  /** 计算新窗口的几何:描述符默认 → 种子覆盖 → 否则级联。 */
  const geometryFor = (
    descriptor: WindowTypeDescriptor,
    seed: WindowSeed,
    count: number,
  ): WindowGeometry => {
    const base: WindowGeometry = { ...DEFAULT_GEOMETRY, ...descriptor.geometry };
    // 级联的数学在 `geometry.ts`(纯函数、可单独钉住);这里只决定什么时候用它。
    return seed.geometry === undefined
      ? cascadeGeometry(base, count)
      : { ...base, ...seed.geometry };
  };

  /** 描述符要求的、当前不具备的能力。 */
  const missingFeatures = (requires: readonly string[] | undefined): readonly string[] => {
    const available = INVEST_FEATURES as readonly string[];
    return (requires ?? []).filter((feature) => !available.includes(feature));
  };

  const applyPatch = (win: InvestWindow, patch: WindowPatch): InvestWindow => {    const state = patch.state ?? win.state;
    return {
      ...win,
      title: patch.title ?? win.title,
      geometry: patch.geometry === undefined ? win.geometry : { ...win.geometry, ...patch.geometry },
      state,
      link: patch.link ?? win.link,
      instrument: patch.instrument === undefined ? win.instrument : patch.instrument,
      meta: patch.meta === undefined ? win.meta : patch.meta,
      // 可见性目前只由呈现状态决定。刻意**不建模遮挡**:遮挡判定需要完整布局几何与
      // 层序求交,那是窗口管理器的实现细节,不该进入契约语义(见 types.ts 的 visible)。
      visible: state !== 'minimized',
    };
  };

  const focusWindow = (windowId: string, scope: InvestScope): boolean => {    const state = stateOf(scope);
    const index = indexOf(state, windowId);
    if (index < 0) return false;
    // 已经在最上层:无操作,**也不提交** —— 否则一次点击会让整个工作台重渲染。
    if (index === state.windows.length - 1) return true;
    const target = state.windows[index] as InvestWindow;
    state.windows = [
      ...state.windows.filter((win) => win.id !== windowId),
      { ...target, z: state.nextZ },
    ];
    state.nextZ += 1;
    commit(state);
    return true;
  };

  const openWindow = (seed: WindowSeed, scope: InvestScope): string => {
    const descriptor = windowTypes.get(seed.typeId);
    if (descriptor === undefined) {
      throw new Error(`窗口类型 '${seed.typeId}' 还没注册(先调用 registerWindowType)`);
    }
    const missing = missingFeatures(descriptor.requires);
    if (missing.length > 0) {
      throw new Error(`窗口类型 '${seed.typeId}' 需要核心能力 ${missing.join(',')},当前没有`);
    }
    const state = stateOf(scope);
    if (descriptor.singleton === true) {
      const existing = state.windows.find((win) => win.typeId === seed.typeId);
      if (existing !== undefined) {
        focusWindow(existing.id, scope);
        return existing.id;
      }
    }
    const id = `win:${state.nextId}`;
    state.nextId += 1;
    const win: InvestWindow = {
      id,
      typeId: seed.typeId,
      title: seed.title ?? titleOf(descriptor.title),
      geometry: geometryFor(descriptor, seed, state.windows.length),
      state: 'normal',
      home: descriptor.home ?? 'float',
      z: state.nextZ,
      // 默认联动:盯盘是主场景,"点哪只票所有图跟着走"是用户第一次打开时的预期。
      link: true,
      instrument: seed.instrument ?? state.activeInstrument,
      meta: seed.meta ?? null,
      visible: true,
    };
    state.nextZ += 1;
    state.windows = [...state.windows, win];
    commit(state);
    return id;
  };

  return {
    version: options.version ?? INVEST_SERVICE_VERSION,
    ...(options.session === undefined ? {} : { session: options.session }),
    features: INVEST_FEATURES,
    data: options.data,
    ...(options.quotes === undefined ? {} : { quotes: options.quotes }),
    ...(options.portfolios === undefined ? {} : { portfolios: options.portfolios }),
    ...(options.alerts === undefined ? {} : { alerts: options.alerts }),
    ...(options.watchlistDocument === undefined ? {} : { watchlistDocument: options.watchlistDocument }),
    ...(options.history === undefined ? {} : { history: options.history }),
    ...(options.update === undefined ? {} : { update: options.update }),
    pages,
    watchlist,
    nav,
    onboarding,
    preferences,
    report: (event, fields) => { reportToHost(event, fields ?? {}); },
    instrumentDetail: options.instrumentDetail,
    providerConfigPanels,
    charts: chartProviderRegistry,
    chart: chartContributionRegistry,
    openInstrument: (target, template, name) => {
      if (options.pages === undefined) return false;
      /*
       * 只收结构化目标。旧插件如果还传字符串，这里直接拒绝而不是让详情页拿到一个
       * 没有 ticker 的目标 —— 后者会让下游 provider 各写一份拆串兜底。
       */
      if (typeof target !== 'object' || target === null) {
        warn('打开标的失败：openInstrument 只接受结构化目标（ticker 必填）');
        return false;
      }
      const ticker = target.ticker.trim();
      const venue = target.venue?.trim() ?? '';
      if (ticker === '') {
        warn('打开标的失败：目标缺少 ticker');
        return false;
      }
      const displayName = target.name ?? name;
      try {
        options.pages!.open({
          kind: 'instrument',
          params: {
            ...(venue === '' ? {} : { venue }),
            ticker,
            ...(target.market === undefined ? {} : { market: target.market }),
            ...(template === undefined ? {} : { template }),
            ...(displayName === undefined ? {} : { name: displayName }),
          },
          title: displayName ?? ticker,
        });
        return true;
      } catch {
        return false;
      }
    },
    registerWindowType: (descriptor) => windowTypes.register(descriptor),
    registerWidget: (descriptor) => widgets.register(descriptor),
    registerDataView: (descriptor) => dataViews.register(descriptor),
    registrations: () => ({
      windowTypes: windowTypes.list(),
      widgets: widgets.list(),
      dataViews: dataViews.list(),
    }),
    openWindow,
    closeWindow: (windowId, scope) => {
      const state = stateOf(scope);
      if (indexOf(state, windowId) < 0) return false;
      state.windows = state.windows.filter((win) => win.id !== windowId);
      commit(state);
      return true;
    },
    focusWindow,
    updateWindow: (windowId, patch, scope) => {
      const state = stateOf(scope);
      const index = indexOf(state, windowId);
      if (index < 0) return false;
      state.windows = state.windows.map((win, at) => (at === index ? applyPatch(win, patch) : win));
      commit(state);
      return true;
    },
    setActiveInstrument: (instrument, scope) => {
      const state = stateOf(scope);
      if (sameInstrument(state.activeInstrument, instrument)) return;
      state.activeInstrument = instrument;
      commit(state);
    },
    getSnapshot: (scope) => stateOf(scope).snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
