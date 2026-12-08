// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的详情的公共契约：实例、模板、插槽、工厂。
 *
 * 这里是**下游插件唯一需要的类型面**（经 `dsh-invest/client/service` 出口）。
 * 运行期实现分别在 `registry.ts` / `controller.ts` / `instance.tsx`；本文件
 * 不 import 任何 React 组件，也不 import Vela。
 *
 * @module dsh-invest/client/instrument/types
 */

import type { ComponentType, ReactNode } from 'react';
import type { ChartInstrument } from '../../shared/document.ts';
import type { AssetClass } from '../../shared/market/ids.ts';
import type { MarketFamily, MarketIdentity } from '../../shared/invest/identity.ts';
import type { DetailSection } from '../../shared/detail.ts';
import type { MarketApi } from '../../shared/chart-contributions/types.ts';
import type { DetailSectionState } from '../detail-model.ts';
import type { Translate } from '../i18n.ts';
import type { DetailApi } from '../detail-api.ts';
import type { DetailStream } from '../detail-stream.ts';

/** 一个标的的身份；venue/ticker/market 就是全部字段。 */
export interface InstrumentDetailTarget {
  /** 行情 venue；已知就填。 */
  readonly venue?: string;
  /** 源侧 ticker（不含 venue / 市场段）；必填。 */
  readonly ticker: string;
  /** 已知类别；不给就由模板判定链去判。 */
  readonly assetClass?: AssetClass;
  /** 规范市场键（`spot` / `linear-usdt` / …）。 */
  readonly market?: string;
  /** 市场家族；与 `market` 同源，详情 provider 只读它。 */
  readonly family?: MarketFamily;
  /** 行情来源 id；与 venue 可能不同。 */
  readonly provider?: string;
  readonly name?: string;
  readonly code?: string;
}

/** 详情上下文里的目标；身份就是 `venue` / `ticker` / `market` 三个字段。 */
export type DetailTarget = InstrumentDetailTarget;

/** 主表已经拿到的价格：首屏不必等 ticker。不是身份，ticker 到了就让位。 */
export interface QuoteHint {
  readonly price?: number;
  readonly changePct?: number;
}

/** header 的报价投影；来自单标的的 `ticker`，source 不可用时退回 quoteHint。 */
export interface DetailQuote {
  readonly price?: number;
  readonly changePct?: number;
  readonly change?: number;
  readonly prevClose?: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly volume?: number;
  readonly amount?: number;
  readonly asOf?: number;
}

/** 打开全局实例的入参。`{}` 表示恢复最后一只标的。 */
export interface InstrumentDetailOpenInput extends Partial<InstrumentDetailTarget> {
  /** 可横向切换的序列；不给就只有单只。 */
  readonly symbols?: readonly InstrumentDetailTarget[];
  readonly quoteHint?: QuoteHint;
  /** 显式模板 id；未注册时 warn 并继续走判定。 */
  readonly template?: string;
  /** 初始 tab；不给就用模板默认。 */
  readonly tab?: string;
  /** tab 记忆的命名空间；全局实例用 `global`。 */
  readonly persistKey?: string;
}

/** 三种落点：整页 / 分栏 / Vela dock。 */
export type InstrumentDetailVariant = 'page' | 'pane' | 'dock';

/**
 * 详情自身的 chrome 开关。`chart` 关掉时连详情自带的 Vela 图也不挂载 ——
 * 主图已经可见的宽屏分栏里，省掉一块只有 300px 宽、还要另起一个图表的区域。
 */
export interface InstrumentDetailChrome {
  readonly back: boolean;
  /**
   * back 的语义：`back` 是返回上一页（箭头），`close` 是关闭分栏（X）。
   * 窄屏整页是返回；宽屏分栏里同一按钮是退出详情栏。
   */
  readonly backStyle?: 'back' | 'close';
  readonly search: boolean;
  readonly pager: boolean;
  readonly chart: boolean;
}

/** 工厂入参。 */
export interface InstrumentDetailCreateOptions {
  readonly target?: InstrumentDetailTarget;
  readonly symbols?: readonly InstrumentDetailTarget[];
  readonly quoteHint?: QuoteHint;
  readonly template?: string;
  readonly variant?: InstrumentDetailVariant;
  /** tab 记忆的命名空间；不给就不记忆。 */
  readonly persistKey?: string;
  /** 第一次解析模板且没有持久化 tab 时的首选 tab（dock 用 news）。 */
  readonly initialTab?: string;
  readonly visible?: boolean;
  /** 是否启用模态键盘层（全局浮层为 true；嵌入分栏为 false）。 */
  readonly modal?: boolean;
  readonly chrome?: Partial<InstrumentDetailChrome>;
  readonly onBack?: () => void;
  readonly onSearch?: () => void;
  readonly onSelect?: (target: DetailTarget) => void;
  /** 用户在这个实例里交互时通知宿主（face 用来维护聚焦实例）。 */
  readonly onFocus?: () => void;
  /** 涨跌色；Vela 在 canvas 里读不到 CSS 变量，所以传具体色值。 */
  readonly upColor?: string;
  readonly downColor?: string;
  /** 嵌入页把「容器在不在视口」交给 observePanelVisibility 用。 */
  readonly visibilityRoot?: () => HTMLElement | null;
  /** dock 变体：tab 条 portal 到这个宿主（Vela panel header）。 */
  readonly headerSlot?: HTMLElement;
}

/** 解析后的一个 tab（View 只读这个）。 */
export interface DetailTabView {
  readonly id: string;
  readonly title: string;
  readonly order: number;
  readonly source: 'core' | 'plugin';
}

/** 模板是怎么定下来的（诊断/测试可读）。 */
export type TemplateResolvedBy = 'explicit' | 'match' | 'assetClass' | 'venue' | 'default';

/** 一次模板判定结果。 */
export interface TemplateResolution {
  readonly id: string;
  readonly resolvedBy: TemplateResolvedBy;
  /** 判定时读到的品种类别；controller 会补进 target，供盘口/展示消费。 */
  readonly assetClass?: AssetClass;
}

/** 实例快照。同一实例在两次变更之间返回同一引用（喂 useSyncExternalStore）。 */
export interface InstrumentDetailSnapshot {
  readonly id: string;
  readonly target: DetailTarget;
  readonly symbols: readonly DetailTarget[];
  readonly quoteHint?: QuoteHint;
  readonly template: {
    readonly id: string;
    readonly resolvedBy: TemplateResolvedBy;
    readonly status: 'pending' | 'ready';
  };
  readonly tab: string;
  readonly tabs: readonly DetailTabView[];
  readonly visible: boolean;
  readonly sections: Readonly<Record<DetailSection, DetailSectionState>>;
  readonly colors?: { readonly up?: string; readonly down?: string };
  /**
   * 运行期可改的 chrome；缺席时退回创建实例时的值。做成可选项是为了让
   * 测试里的手写快照不必逐字段补齐。
   */
  readonly chrome?: Partial<InstrumentDetailChrome>;
  readonly version: number;
}

/** 核心图表交给 controller 的端口。 */
export interface DetailChartPort {
  getState(): unknown;
  screenshot(): string | null;
  getTimeframe(): string | undefined;
  setTimeframe(timeframe: string): Promise<void>;
  setSymbol?(instrument: ChartInstrument): Promise<void>;
  resize(): void;
  /** 隐藏时退订形成中的 bar；显示时重订。**不要**在这里调 setMarket。 */
  setPaused(paused: boolean): void;
  openSettings?(): void;
}

/** 无头实例。 */
export interface InstrumentDetailController {
  readonly id: string;
  getSnapshot(): InstrumentDetailSnapshot;
  subscribe(listener: () => void): () => void;
  setTarget(target: InstrumentDetailTarget, symbols?: readonly InstrumentDetailTarget[]): void;
  /** 主表已经拿到的价格；ticker 到了就让位。 */
  setQuoteHint(hint: QuoteHint | undefined): void;
  /** 未知 tab 返回 false，不改变状态。 */
  setTab(tabId: string): boolean;
  /**
   * 预取这些 tab 的数据（只有核心 section tab 有可预取的 HTTP 数据）。
   *
   * 不切 tab、不建立流订阅；正在飞或 TTL 内的 section 跳过。页面隐藏时无操作。
   */
  prefetchTabs(tabIds: readonly string[]): void;
  /** 返回（整页/浮层）；由宿主提供的 onBack 执行。 */
  back(): void;
  /** 搜索；由宿主提供的 onSearch 执行。 */
  search(): void;
  /** 在 symbols 序列里前后切一只（回绕）。 */
  pager(delta: number): void;
  /** 资讯的「加载更多」；其它 tab 忽略。 */
  loadMore(tabId?: string): Promise<void>;
  setTemplate(templateId: string): void;
  /** 宿主可见性（浮层开关 / 分栏选中 / dock 展开）。 */
  setVisible(visible: boolean): void;
  /** 环境可见性（IntersectionObserver / document.hidden）。 */
  setEnvironmentVisible(visible: boolean): void;
  refresh(tabId?: string): void;
  focus(): void;
  attachChart(port: DetailChartPort | undefined): void;
  /** 更新涨跌色（观察者的配色偏好可能晚到/在线改）。 */
  setColors(up?: string, down?: string): void;
  /** 改 chrome 开关（返回按钮、详情自带图表的显隐）。无变化时不通知。 */
  setChrome(patch: Partial<InstrumentDetailChrome>): void;
  /** 当前挂着的图表端口（agent 的 detail.chart.* 用）。 */
  getChartPort(): DetailChartPort | undefined;
  dispose(): void;
}

/** 一个可挂载的实例：React 宿主用 View，命令式宿主用 mount。 */
export interface InstrumentDetailInstance {
  readonly id: string;
  readonly controller: InstrumentDetailController;
  readonly View: ComponentType<{ readonly className?: string }>;
  /** 挂到容器；返回幂等卸载函数。 */
  mount(container: HTMLElement): () => void;
  dispose(): void;
}

/** `open()` 的结果。失败是返回值，不是异常。 */
export type InstrumentDetailOpenResult =
  | { readonly ok: true; readonly instanceId: string; readonly template: string }
  | {
    readonly ok: false;
    readonly code: 'ui-not-ready' | 'bad-args';
    readonly message: string;
  };

/** 服务面 `ctx.invest.instrumentDetail`。 */
export interface InstrumentDetailFace {
  /** 打开全局实例。`open()` 无参时恢复最后一只标的。 */
  open(input?: InstrumentDetailOpenInput): Promise<InstrumentDetailOpenResult>;
  close(): void;
  isOpen(): boolean;
  getSnapshot(): InstrumentDetailSnapshot | undefined;
  subscribe(listener: () => void): () => void;
  /** 工厂：给自选分栏 / dock / 其他页面开独立实例。 */
  create(options?: InstrumentDetailCreateOptions): InstrumentDetailInstance;
  readonly templates: InstrumentDetailTemplateRegistry;
  readonly slots: InstrumentDetailSlotRegistry;
  /** 用户最后一次交互的实例；agent 动作默认作用它。 */
  focused(): InstrumentDetailInstance | undefined;
  /** 全局浮层用的那个实例（还没打开时 undefined）。 */
  global(): InstrumentDetailInstance | undefined;
}

/** 贡献拿到的运行时上下文。 */
export interface DetailContext {
  readonly locale: 'zh' | 'en';
  readonly target: DetailTarget;
  readonly symbols: readonly InstrumentDetailTarget[];
  readonly quoteHint?: QuoteHint;
  /** 当前报价（ticker 投影）；未就绪时缺席，界面退回 quoteHint。 */
  readonly quote?: DetailQuote;
  /**
   * 订阅报价变化。`quote` 是读取时求值的，读它不会触发重渲染；要跟着 ticker
   * 更新必须用这条订阅（核心 header 价与报价块都这么做），正文不要订阅。
   */
  readonly subscribeQuote?: (listener: () => void) => () => void;
  readonly chrome: {
    readonly back: boolean;
    readonly search: boolean;
    readonly pager: boolean;
    /** 缺省 true（旧上下文没有这个字段时照常画图）。 */
    readonly chart?: boolean;
  };
  readonly colors: { readonly up?: string; readonly down?: string };
  readonly template: string;
  readonly variant: InstrumentDetailVariant;
  /** 当前可见性；隐藏时插件应暂停自己的订阅。 */
  readonly visible: boolean;
  /**
   * 这一块正文是为相邻 tab 预挂载的（不在页面上）。
   *
   * `visible` 仍表示实例可见：预热就是要取数，不能按不可见处理。只有「被看见才需要」
   * 的重活（批量报价、滚动测量、动画）才该按它停掉。
   */
  readonly warm?: boolean;
  readonly tab: string;
  readonly sections: Readonly<Record<DetailSection, DetailSectionState>>;
  /** 与图表贡献同一个只读行情端口；插件不必自己解析 venue。 */
  readonly market: MarketApi;
  /** dock 变体可把 tab 条 portal 到这个宿主。 */
  readonly headerSlot?: HTMLElement;
  setTab(id: string): void;
  /** 换标的：只收结构化目标。 */
  openSymbol(target: InstrumentDetailTarget): void;
  refresh(): void;
  back(): void;
  search(): void;
  pager(delta: number): void;
  loadMore(): void;
  /** 替换图表时把 port 交给实例；卸载时传 undefined。 */
  attachChart(port: DetailChartPort | undefined): void;
  toast(message: string, kind?: 'info' | 'success' | 'error'): void;
}

/** 所有贡献的公共字段。 */
export interface DetailContributionBase {
  /** `<plugin>:<local>`；核心用 `core:`. */
  readonly id: string;
  /** list 排序；升序，平手按注册顺序。 */
  readonly order?: number;
  /** `'*'` 或不给 = 所有模板；数组 = 只在列出的模板下出现。 */
  readonly templates?: readonly string[] | '*';
  /** 要求的能力；不满足时注册被拒。 */
  readonly requires?: readonly string[];
  /** 每次渲染求值；必须快、纯。 */
  when?(ctx: DetailContext): boolean;
}

/** 一个 tab。 */
export interface DetailTabContribution extends DetailContributionBase {
  /** 文案；写成 thunk 才会跟随语言。 */
  readonly title: string | (() => string);
  readonly icon?: (size: number) => ReactNode;
  /**
   * 核心保留：为 true 时 id 必须以 `core:` 开头，且只有在模板
   * `defaults.tabs` 列出的情况下才出现。插件不要设置。
   */
  readonly core?: true;
  render(ctx: DetailContext): ReactNode;
}

/** 按 tab 过滤：返回 true 表示隐藏。 */
export interface DetailTabFilter extends DetailContributionBase {
  hide(tab: DetailTabView, ctx: DetailContext): boolean;
}

/** header 的可复用部件；替换者可以只组合自己需要的。 */
export interface DetailHeaderParts {
  back(): ReactNode;
  identity(): ReactNode;
  /** header 里那一行紧凑价格；不是滚动区里的大报价块。 */
  price(): ReactNode;
  pager(side: 'prev' | 'next'): ReactNode;
  search(): ReactNode;
  actions(): ReactNode;
}

/** header（chain）。返回 null/undefined 弃权，false 否决。 */
export interface DetailHeaderContribution extends DetailContributionBase {
  readonly priority?: number;
  render(ctx: DetailContext, parts: DetailHeaderParts): ReactNode | null;
}

/** 整块图表（chain）。返回 null/undefined 弃权，false 否决。 */
export interface DetailChartContribution extends DetailContributionBase {
  readonly priority?: number;
  render(ctx: DetailContext): ReactNode | null;
}

/** 画在 canvas 之上的叠加层（list）。 */
export interface DetailChartOverlayContribution extends DetailContributionBase {
  /** 默认 false：不吃指针事件，避免挡住 Vela 的拖动/缩放。 */
  readonly interactive?: boolean;
  render(ctx: DetailContext): ReactNode;
}

/** 报价旁的一条额外 facts（list）。 */
export interface DetailFactContribution extends DetailContributionBase {
  render(ctx: DetailContext): ReactNode;
}

/** header 上的一个动作（list）。 */
export interface DetailHeaderActionContribution extends DetailContributionBase {
  readonly icon: (size: number) => ReactNode;
  readonly label: string | (() => string);
  run(ctx: DetailContext): void | Promise<void>;
}

/** 图表与 tab 条之间的一个动作（list）。 */
export interface DetailChartToolbarContribution extends DetailContributionBase {
  readonly icon: (size: number) => ReactNode;
  readonly label: string | (() => string);
  active?(ctx: DetailContext): boolean;
  run(ctx: DetailContext): void | Promise<void>;
}

/** 模板默认值。 */
export interface InstrumentDetailDefaults {
  /** 核心 tab 的包含集合；排序仍由 tab 的 order 决定。 */
  readonly tabs: readonly string[];
  readonly chart?: {
    readonly timeframe?: string;
    readonly priceStyle?: 'candle' | 'line' | 'area';
    readonly indicators?: readonly string[];
  };
  readonly chrome?: {
    readonly pager?: boolean;
    readonly search?: boolean;
    readonly back?: boolean;
  };
}

/** 一个布局模板。 */
export interface InstrumentDetailTemplate {
  /** `stock` 等内置 id，或 `<plugin>:<local>`。 */
  readonly id: string;
  readonly title: string | (() => string);
  readonly order?: number;
  readonly requires?: readonly string[];
  readonly match?: {
    readonly priority?: number;
    readonly assetClasses?: readonly AssetClass[];
    readonly families?: readonly string[];
    readonly venues?: readonly string[];
    test?(target: InstrumentDetailTarget): boolean | undefined;
  };
  readonly defaults: InstrumentDetailDefaults;
  render(props: InstrumentDetailTemplateProps): ReactNode;
}

/** 模板 render 拿到的插槽渲染器。 */
export interface InstrumentDetailTemplateSlots {
  header(): ReactNode;
  headerActions(): ReactNode;
  facts(): ReactNode;
  chart(): ReactNode;
  chartOverlay(): ReactNode;
  chartToolbar(): ReactNode;
  /**
   * 宽屏两栏之间的分隔条；模板把它放在图表之后、tab 条之前。
   *
   * 组件自己读写滚动容器的 `--dsh-detail-chart-share`，模板不必持有拖拽状态。
   * 窄档由样式表隐藏，模板无需判断宽度。
   */
  splitter(): ReactNode;
  tabs(): ReactNode;
  /**
   * 当前 tab 的正文；无参时还会把相邻 tab 的正文预挂到离屏宿主里（不会进页面
   * DOM，所以正文里的测试 id 不会重复）。
   *
   * 传了 tabId 就只渲染那一个（旧模板的用法），不做预热。
   */
  tabBody(tabId?: string): ReactNode;
}

/** 模板 render 的入参。 */
export interface InstrumentDetailTemplateProps {
  readonly ctx: DetailContext;
  readonly state: InstrumentDetailSnapshot;
  readonly controller: InstrumentDetailController;
  readonly slots: InstrumentDetailTemplateSlots;
}

/** venue 投影端口（`/sources`）。 */
export interface VenueInfo {
  readonly assetClass?: AssetClass;
  readonly marketType?: string;
  readonly markets?: readonly MarketIdentity[];
}

/** 读取 venue 投影；失败返回 undefined。 */
export interface VenueInfoPort {
  info(venue: string): Promise<VenueInfo | undefined>;
}

/** catalog 的单标的信息（`/catalog/symbol`）。 */
export interface CatalogSymbolInfo {
  readonly assetClass?: AssetClass;
  readonly market?: string;
  /** 目录里的展示名；调用方拿它显示标的名称，没有时继续用代码。 */
  readonly name?: string;
}

/** 读取 per-symbol 类别；失败返回 undefined。 */
export interface CatalogPort {
  /** 单标的信息；`market` 是多市场 venue 的身份轴（宿主按它消歧）。 */
  symbol(venue: string, ticker: string, market?: string): Promise<CatalogSymbolInfo | undefined>;
}

/** 模板注册表。 */
export interface InstrumentDetailTemplateRegistry {
  register(template: InstrumentDetailTemplate): () => void;
  get(id: string): InstrumentDetailTemplate | undefined;
  list(): readonly InstrumentDetailTemplate[];
  subscribe(listener: () => void): () => void;
  resolve(target: InstrumentDetailTarget, explicit?: string): Promise<TemplateResolution>;
}

/** 插槽快照。 */
export interface InstrumentDetailSlotSnapshot {
  readonly tabs: readonly DetailTabContribution[];
  readonly filters: readonly DetailTabFilter[];
  readonly headers: readonly DetailHeaderContribution[];
  readonly headerActions: readonly DetailHeaderActionContribution[];
  readonly facts: readonly DetailFactContribution[];
  readonly charts: readonly DetailChartContribution[];
  readonly chartOverlays: readonly DetailChartOverlayContribution[];
  readonly chartToolbars: readonly DetailChartToolbarContribution[];
}

/** 插槽注册表。 */
export interface InstrumentDetailSlotRegistry {
  registerTab(tab: DetailTabContribution): () => void;
  registerTabFilter(filter: DetailTabFilter): () => void;
  registerHeader(header: DetailHeaderContribution): () => void;
  registerHeaderAction(action: DetailHeaderActionContribution): () => void;
  registerFact(fact: DetailFactContribution): () => void;
  registerChart(chart: DetailChartContribution): () => void;
  registerChartOverlay(overlay: DetailChartOverlayContribution): () => void;
  registerChartToolbar(action: DetailChartToolbarContribution): () => void;
  snapshot(): InstrumentDetailSlotSnapshot;
  subscribe(listener: () => void): () => void;
}

/** tab / 最后标的的持久化面。 */
export interface InstrumentDetailPersistence {
  readTab(persistKey: string, templateId: string): string | undefined;
  writeTab(persistKey: string, templateId: string, tabId: string): void;
  readLast(): InstrumentDetailTarget | undefined;
  writeLast(target: InstrumentDetailTarget): void;
}

/** 工厂依赖：宿主在 index.ts 里绑一次。 */
export interface InstrumentDetailInstanceDeps {
  readonly api: DetailApi;
  readonly stream?: DetailStream;
  readonly locale: () => 'zh' | 'en';
  readonly templates: InstrumentDetailTemplateRegistry;
  readonly slots: InstrumentDetailSlotRegistry;
  readonly persistence?: InstrumentDetailPersistence;
  /** 每个实例一个稳定 id（`detail:1`）。 */
  readonly nextId: () => string;
  /** 字典 key → 当前语言；错误边界与内置 tab 标题用它。 */
  readonly translate?: Translate;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
  readonly now?: () => number;
  readonly market?: MarketApi;
  /** 语言服务到达/切换；View 用它重渲染。 */
  readonly subscribeLocale?: (listener: () => void) => () => void;
  readonly onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

/** 贡献是否适用于某个模板。 */
export function contributionMatchesTemplate(
  contribution: DetailContributionBase,
  templateId: string,
): boolean {
  const templates = contribution.templates;
  if (templates === undefined || templates === '*') return true;
  return templates.includes(templateId);
}
