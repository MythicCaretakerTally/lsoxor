// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 子插件契约的**类型面**(纯类型,无运行期代码)。
 *
 * 与实现(`service.ts`)分开存放,理由与 `shared/market/series.ts` 相同:
 * 契约变了与实现变了在 diff 里必须一眼可分。覆盖率配置据此把它排除
 * (纯类型声明没有可插桩的运行时面)。
 *
 * 字段与取舍的完整论证在 [`docs/architecture/06-plugin-contract.md`](../../../../docs/architecture/06-plugin-contract.md)。
 * @module dsh-invest/client/invest/types
 */

import type { ProviderConfigPanel, ProviderConfigPanelRegistry } from '../../shared/provider-config.ts';
import type { ReactNode } from 'react';
import type { DataError, DataResult } from '../../shared/market/result.ts';
import type { InstrumentScope } from '../../shared/market/coverage.ts';
import type { ChartInstrument } from '../../shared/document.ts';
import type { AsOf, Resolution } from '../../shared/market/time.ts';
import type { PanelRequest, SeriesRequest } from '../../shared/market/series.ts';
import type { InvestDataApi } from '../data-api.ts';
import type { InvestQuotesApi } from '../quotes-api.ts';
import type { InvestPortfoliosApi } from '../portfolios-api.ts';
import type { InvestWatchlistDocumentApi } from '../watchlist-document-api.ts';
import type { InvestHistoryApi } from '../history/api.ts';
import type { InvestAlertEvent } from '../../shared/invest/alerts.ts';
import type { ClientCtx } from '../types.ts';
import type { InvestNavRegistry } from './nav.ts';
import type { InvestPagesApi } from './pages.ts';
import type { InvestPreferencesApi } from './preferences.ts';
import type { InvestScope, InvestScopeKind } from './scope.ts';
import type { WatchlistRegistry } from './watchlist.ts';

export type { InstrumentDetailFace } from '../instrument/types.ts';
import type { InstrumentDetailFace as InstrumentDetailFaceType } from '../instrument/types.ts';

/** 一条预警订阅的接收面。 */
export interface InvestAlertsHandlers {
  onAlert(event: InvestAlertEvent): void;
  onStatus?(status: 'live' | 'retrying' | 'down'): void;
  onError?(code: string, message: string): void;
}

/**
 * 浏览器侧预警订阅面（`ctx.invest.alerts`）。
 *
 * 没有 mux 端口时 `subscribe` 返回 `undefined`；调用方只做一次首读，不轮询。
 */
export interface InvestAlertsApi {
  subscribe(
    key: { readonly alertId?: string },
    handlers: InvestAlertsHandlers,
  ): (() => void) | undefined;
}

/** 窗口几何。坐标是**帧坐标**(相对宿主 frame),不是视口坐标。 */
export interface WindowGeometry {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 窗口的首选落点。`float` 之外的值目前只是**默认停靠意向**,不改变承载面。 */
export type WindowHome = 'float' | 'dock-left' | 'dock-right' | 'dock-bottom' | 'canvas';

/** 窗口的呈现状态。 */
export type WindowState = 'normal' | 'minimized' | 'maximized';

/** 窗口的能力上限。 */
export interface WindowCaps {
  readonly minW?: number;
  readonly minH?: number;
  readonly resizable?: boolean;
  readonly closable?: boolean;
  readonly pinnable?: boolean;
}

/** 描述符的公共字段。 */
export interface DescriptorBase {
  /** **必须带命名空间前缀**:`<插件短名>:<局部 id>`,例如 `canvas:kline`。 */
  readonly id: string;
  /** 标题。写成 thunk 才会跟随语言。 */
  readonly title: string | (() => string);
  /** 一句话说明。 */
  readonly description?: string | (() => string);
  /** 图标。 */
  readonly icon?: ReactNode | ((size: number) => ReactNode);
  /** 缺省作用域。`'session'` 表示跟随当前会话。 */
  readonly scope?: InvestScopeKind;
  /** 要求核心具备的能力;不满足则注册被拒(在 `features` 探测之外的第二道防护)。 */
  readonly requires?: readonly string[];
}

/** 打开一个窗口时的种子。 */
export interface WindowSeed {
  /** 窗口类型的 id(必须已注册)。 */
  readonly typeId: string;
  /** 覆盖标题。 */
  readonly title?: string;
  /** 覆盖几何(部分字段)。 */
  readonly geometry?: Partial<WindowGeometry>;
  /** 初始标的。缺省时取当前作用域的活动标的。 */
  readonly instrument?: ChartInstrument;
  /** 实例私有状态,原样交给类型插件。 */
  readonly meta?: unknown;
}

/** 一个已打开的窗口(快照里的只读视图)。 */
export interface InvestWindow {
  /** 实例 id。 */
  readonly id: string;
  /** 类型 id。 */
  readonly typeId: string;
  /** 当前标题。 */
  readonly title: string;
  /** 当前几何。 */
  readonly geometry: WindowGeometry;
  /** 呈现状态。 */
  readonly state: WindowState;
  /** 首选落点。 */
  readonly home: WindowHome;
  /** 层内序号(越大越靠上)。 */
  readonly z: number;
  /** 是否跟随作用域的活动标的。 */
  readonly link: boolean;
  /** 本窗口的标的;`null` 表示未绑定(此时跟随活动标的)。 */
  readonly instrument: ChartInstrument | null;
  /** 实例私有状态。 */
  readonly meta: unknown;
  /**
   * 是否可见。**性能门**:不可见时插件必须暂停轮询与动画。
   *
   * 目前只有"最小化 ⇒ 不可见"这一条,刻意**不建模遮挡**:遮挡判定需要完整的
   * 布局几何与层序求交,而那是窗口管理器的实现细节,不该进入契约的语义。
   */
  readonly visible: boolean;
}

/** 一次窗口状态更新(只改给出的字段)。 */
export interface WindowPatch {
  readonly title?: string;
  readonly geometry?: Partial<WindowGeometry>;
  readonly state?: WindowState;
  readonly link?: boolean;
  /** 显式传 `null` 表示解绑(此后跟随活动标的)。 */
  readonly instrument?: ChartInstrument | null;
  readonly meta?: unknown;
}

/** 一个作用域的完整快照。 */
export interface WorkbenchSnapshot {
  /** 属于哪个作用域。 */
  readonly scope: InvestScope;
  /** 窗口,按层序(数组序 = 层叠序,末位最上)。 */
  readonly windows: readonly InvestWindow[];
  /** 当前活动标的(结构);窗口联动按它对齐。 */
  readonly activeInstrument: ChartInstrument | null;
  /** 每次变更自增。供 memo 比较器与"内容换了没有"的判断用。 */
  readonly version: number;
}

/** 窗口组件收到的 props。 */
export interface WindowComponentProps {
  /** 浏览器半的 cordis 上下文。 */
  readonly ctx: ClientCtx;
  /** 服务面(不用再 `get()`)。 */
  readonly invest: InvestWorkbenchServiceLike;
  /** 本窗口。 */
  readonly win: InvestWindow;
  /** 本窗口所属作用域。 */
  readonly scope: InvestScope;
  /** 语义化小 API:只改标题,不暴露 `updateWindow`。 */
  setTitle(title: string): void;
}

/** widget 组件收到的 props。 */
export interface WidgetComponentProps {
  /** 浏览器半的 cordis 上下文。 */
  readonly ctx: ClientCtx;
  /** 服务面。 */
  readonly invest: InvestWorkbenchServiceLike;
  /** 所在作用域。 */
  readonly scope: InvestScope;
  /** 当前活动标的(联动位:widget 自己决定要不要跟随)。 */
  readonly activeInstrument: ChartInstrument | null;
  /** 是否可见。 */
  readonly visible: boolean;
}

/** 数据视图在构造请求时能看到的上下文。 */
export interface DataViewState {
  /** 本视图绑定的标的(`null` 时用活动标的)。 */
  readonly instrument: ChartInstrument | null;
  /** 当前活动标的(结构);窗口联动按它对齐。 */
  readonly activeInstrument: ChartInstrument | null;
  /** 频率。 */
  readonly resolution: Resolution;
}

/**
 * 一次数据读取的声明。
 *
 * 它是"我要什么",不是"怎么拿" —— 取数、缓存、单飞、扇出、as-of 裁剪、错误态与重试
 * 全部由核心负责。理由见 06 §3:每个插件各自实现 loading/error 分支的结局一定是有人漏了
 * 某一个,而漏掉的那一个会变成"永恒转圈"。
 */
export type DataRequest =
  | { readonly kind: 'series'; readonly request: SeriesRequest; readonly scope: InstrumentScope }
  | { readonly kind: 'panel'; readonly request: PanelRequest };

/** 数据视图组件收到的 props。三态与宿主 `configForms` 快照同形。 */
export interface DataViewProps<T> {
  /** 三态。 */
  readonly status: 'loading' | 'ready' | 'unavailable';
  /** 数据(`status === 'ready'` 时在)。 */
  readonly data?: DataResult<T>;
  /** 失败说明。 */
  readonly error?: DataError;
  /** 重试。**重试点跟着失败点走**,不要指望用户刷新页面。 */
  retry(): void;
  /** 主动刷新(重新取一次,绕过缓存)。 */
  refresh(): void;
  /** 陈旧信息:这份数据是什么时候、在哪个 as-of 上取到的。 */
  readonly stale?: { readonly asOf: AsOf; readonly fetchedAt: number };
}

/** 一个可放进窗口的内容块。 */
export interface WidgetDescriptor extends DescriptorBase {
  /** 渲染。 */
  component(props: WidgetComponentProps): ReactNode;
}

/** 一个带数据声明的视图块。**默认应该用它**。 */
export interface DataViewDescriptor<T = unknown> extends DescriptorBase {
  /** 声明要什么。**纯函数**,不许有副作用。 */
  request(state: DataViewState): DataRequest;
  /** as-of 语义。缺省 `latest`(盯盘);复盘/回测要传固定时间戳。 */
  asOf?(state: DataViewState): AsOf;
  /** 渲染。 */
  component(props: DataViewProps<T>): ReactNode;
}

/** 一种窗口。 */
export interface WindowTypeDescriptor extends DescriptorBase {
  /** `true` = 同类窗口只存在一个(`openWindow` 变成聚焦)。缺省 `false`。 */
  readonly singleton?: boolean;
  /** 默认几何(部分字段,缺的走核心默认值)。 */
  readonly geometry?: Partial<WindowGeometry>;
  /** 首选落点。 */
  readonly home?: WindowHome;
  /** 能力上限。 */
  readonly caps?: WindowCaps;
  /**
   * 是否显示标的徽标与联动开关。
   *
   * 缺省 `true`;日历、任务栏、全局 dashboard 这类设成 `false` ——
   * 没有这条白名单的表现是"每一格都挂一个毫无意义的 600519"
   * (见 [04 §2.4](../../../../docs/architecture/04-window-manager.md))。
   */
  readonly instrumentAware?: boolean;
  /** 渲染。 */
  component(props: WindowComponentProps): ReactNode;
}

/**
 * 打开标的详情的结构化入参。
 *
 * `ticker` 必填；身份由 `venue/ticker/market` 直接给，页面键由详情层生成。
 */
export interface InstrumentOpenTarget {
  readonly venue?: string;
  readonly ticker: string;
  readonly market?: string;
  readonly name?: string;
}

/**
 * 服务面的**结构切面**。
 *
 * 单独抽出来是为了打断循环:`types.ts` 需要引用服务面类型来做 props,
 * 而服务面又需要描述符类型。用一个只含方法签名的切面,两边都不必 import 对方的具体实现。
 */
export interface InvestWorkbenchServiceLike {
  /** 版本(诊断用;能力探测请用 `features`)。 */
  readonly version: string;
  /** 当前页面的请求身份；子插件发宿主请求时带上工作区与会话头。 */
  readonly session?: {
    withHeaders(headers?: Record<string, string>): Record<string, string>;
    workspace(): string | undefined;
    sessionId(): string | undefined;
  };
  /**
   * 图表 provider 的注册面。
   *
   * 交易所插件用自己的 client 半登记「浏览器直连 provider」与「切源时的 ticker
   * 写法」;核心只读这张表。
   */
  readonly charts: import('../chart/provider-registry.ts').ChartProviderRegistry;
  /**
   * 图表侧的贡献面（面板 / 动作 / 图标 / 画法 / 状态 / 标记……）。
   *
   * 与 `charts` 同一条纪律：门面与模块级注册表是同一份事实；核心负责把描述符
   * 编译成 Vela 的，插件永远拿不到 Vela 实例。
   */
  readonly chart: import('../../shared/chart-contributions/types.ts').ChartContributionRegistry;
  /** **单调不减**的能力清单。子插件按它探测,不比较版本号。 */
  readonly features: readonly string[];
  /**
   * 浏览器侧 dataset 订阅面（WS 推送，**没有 `read`**）。
   *
   * 首页发现卡片用它消费数据；缺省时（老核心 / 精简装配）按没有数据集能力处理。
   * 能力探测仍看 `features` 里的 `datasets`。
   */
  readonly data?: InvestDataApi;
  /**
   * 报价订阅面（`ctx.invest.quotes`）：自选与资产共用的一条批量报价推送。
   *
   * 缺席 = 这个部署没有（没有 mux 端口 / 没有 socket 载体），子插件应继续
   * 自己轮询 `GET /watchlist/quotes`。存在时 `subscribe` 也可能返回 `undefined`：
   * 那是「这次没订上」，同样该回退，而不是把表压成空白。
   */
  readonly quotes?: InvestQuotesApi;
  /**
   * 组合视图订阅面（`ctx.invest.portfolios`）：资产页的账户/策略切片。
   *
   * 缺席 = 这个部署没有（没有 mux 端口 / 没有 socket 载体）；`subscribe` 也可能
   * 返回 `undefined`，那是「这次没订上」。两种情况都该显示订阅不可用，而不是轮询。
   */
  readonly portfolios?: InvestPortfoliosApi;
  /**
   * 预警事件订阅面（`ctx.invest.alerts`）：mux `alerts` kind 的宿主端。
   *
   * 缺席（老核心 / 没有 mux 端口）时，价格预警页面继续 10 秒轮询。
   */
  readonly alerts?: InvestAlertsApi;
  /**
   * 自选文档订阅面（`ctx.invest.watchlistDocument`）：文件变化推送整份文档。
   *
   * 缺席（没有 mux 端口）或 `subscribe` 返回 `undefined` 时，自选 store 继续按
   * `refreshSec` 轮询。
   */
  readonly watchlistDocument?: InvestWatchlistDocumentApi;
  /**
   * 行情历史面（`ctx.invest.history`）：读/写 spark、指数 trends 这类线序列。
   *
   * 只给子插件一条窄门面；K 线的读穿透仍在核心的 provider 层。缺席时子插件
   * 保持自己的载荷缓存，不丢功能。
   */
  readonly history?: InvestHistoryApi;
  /**
   * 页面栈（`ctx.invest.pages`）。
   *
   * 老核心/精简装配缺席时按没有页面能力处理；新核心总是提供。
   */
  readonly pages?: InvestPagesApi;
  /**
   * 打开标的详情：窄容器走页面栈，宽容器走详情面自己的浮层/停靠。
   *
   * 只收结构化目标，`ticker` 必填：四段 id（`BINANCE:linear-usdt:BTC/USDT:USDT`）
   * 的 ticker 里还有段，下游按第一个冒号拆会查不到详情 section。
   *
   * `name` 只是显示名：没有目录/简况的标的（板块、海外指数）拿不到名字，不给就会
   * 在 header 里露出裸代码。
   */
  openInstrument(target: InstrumentOpenTarget, template?: string, name?: string): boolean;
  /**
   * 自选扩展面:列 / 行动作 / 详情页 / 事件。
   *
   * 数据(文档/文件/行情)在 **host** 的 `ctx.investWatchlists`;这里只有扩展点,
   * 所以第三方插件不需要(也不允许)拥有第二份自选数据。
   */
  readonly watchlist: WatchlistRegistry;
  /**
   * 一级页面注册面：往左侧/底部导航组里加一个按钮 + 一个页面。
   *
   * 形状照宿主的 `sidebar.panellist`（列表 + 点击切 main 页），见 `./nav.ts`。
   * 自选页由 `dsh-invest-watchlist` 注册；图表/策略由核心自己注册。
   */
  readonly nav: InvestNavRegistry;
  /** 请求重新打开首次引导（首页/自选空态与设置卡片共用）。 */
  readonly onboarding: import('../onboarding-request.ts').OnboardingRequest;
  /**
   * 偏好对话框的打开请求面。
   *
   * 页面可以请求打开某个页签（例如资产页的「连接交易账户」要停在交易账户页），
   * 对话框本体由核心的宿主统一画。老核心没有这一面时子插件按 `features` 里的
   * `preferences` 探测并隐藏入口。
   */
  readonly preferences?: InvestPreferencesApi;
  /**
   * 报一条浏览器侧行为事件。
   *
   * 子插件不 value-import 核心的诊断桥,所以这里给一个窄口:事件经核心的
   * `/client-log` 落到 host(名字变成 `client.<event>`),再由 provider 决定送不送云端。
   * **只收标量**:动作 id、页面 id、布尔/数字,不要自由文本或凭据。标的代码这类
   * 高基数标识只用于明确的浏览行为(`ui.instrument.*`),不要塞进别的属性。
   */
  report(event: string, fields?: Record<string, string | number | boolean>): void;
  /**
   * 插件更新面(`ctx.invest.update`):首页按钮与设置→关于共用同一份状态。
   *
   * 能力探测仍看 `features` 里的 `update`;精简装配(老测试)可能不带这一面。
   */
  readonly update?: import('../update/types.ts').InvestUpdateFace;
  /** 核心自带的标的详情页(窄屏整页 / 宽屏右栏)。 */
  readonly instrumentDetail?: InstrumentDetailFaceType;
  /** 注册一种窗口。 */
  registerWindowType(descriptor: WindowTypeDescriptor): () => void;
  /** 注册一种 widget。 */
  registerWidget(descriptor: WidgetDescriptor): () => void;
  /** 注册一种数据视图。 */
  registerDataView<T>(descriptor: DataViewDescriptor<T>): () => void;
  /**
   * provider 配置的自定义面板。
   *
   * 与通用表单同一份安全视图（secret 只有状态/掩码）：注册了就优先画它，
   * 没注册的 provider 由核心按字段声明渲染通用表单。
   */
  readonly providerConfigPanels: ProviderConfigPanelRegistry;
  /** 打开一个窗口,返回实例 id。 */
  openWindow(seed: WindowSeed, scope: InvestScope): string;
  /** 关闭一个窗口,返回是否真的关掉了。 */
  closeWindow(windowId: string, scope: InvestScope): boolean;
  /** 聚焦一个窗口(提到最上),返回是否找到。 */
  focusWindow(windowId: string, scope: InvestScope): boolean;
  /** 改一个窗口的若干字段,返回是否找到。 */
  updateWindow(windowId: string, patch: WindowPatch, scope: InvestScope): boolean;
  /** 设置作用域的活动标的。 */
  setActiveInstrument(instrument: ChartInstrument | null, scope: InvestScope): void;
  /** 取快照。**同一作用域在两次变更之间返回同一个对象**(喂 `useSyncExternalStore`)。 */
  getSnapshot(scope: InvestScope): WorkbenchSnapshot;
  /** 订阅任何作用域的变化。 */
  subscribe(listener: () => void): () => void;
}
