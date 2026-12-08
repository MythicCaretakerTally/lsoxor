// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 页面级外壳:连接、路径、ready 握手、动作分发与文档客户端。
 *
 * ## 为什么连接建在 `apply` 而不是 tab 组件里
 *
 * 「页面开着」与「tab 开着」是两件事。宿主需要在 tab 还没打开时也能导航过来
 * (`navigate` → 开 tab → 页面挂载 → ready),如果连接建在 tab 里,那么「tab 没开」
 * 就等价于「没有客户端」,导航永远送不到。所以连接与路由表放在页面级模块单例里,
 * `apply` 一跑就连上;tab 只是这张路由表的一个渲染面。
 *
 * ## ready 的时机
 *
 * 只有**真的页面组件**挂载并跑完 effect 之后才发 ready。占位(计划 04 还没填
 * `chart` 组件时)不算就绪:此时宿主下发动作只会得到 `ui-not-ready`,而不会对着
 * 一个还不存在的页面排队。页面卸载时发 `not-ready`,宿主据此清空 readyPath,
 * 下一次 `navigate` 才有意义。
 *
 * ## 一页一个壳(本任务的明确边界)
 *
 * 这里**仍然是页面级单例**:一个浏览器页面只有一个壳、一条连接、一份 ready。
 * 壳通过 {@link Shell.bindSession} 绑定到**当前**会话,在 ready 里报
 * `sessionId`/`workspace`。因此:
 *
 *  · 两个浏览器页面 = 两个壳 = 两条连接,各自绑定各自的会话,宿主按会话路由,
 *    互不干扰;
 *  · **同一个页面里**先后渲染两个会话的 tab(例如切会话但页面不整页刷新)是
 *    「后绑定者胜出」:壳只能有一条连接,绑定变了就重新自报,前一个会话在这个
 *    页面里不再有执行体。
 *  · 身份跟着 tab 正文**实例**活着:{@link Shell.releaseSession} 由实例在卸载时
 *    调用。不撤销就会留下一条永远自称属于旧会话的连接 —— 宿主把它排除出候选,
 *    于是那个会话连「请把面板打开」都发不过来。
 * 按会话拆壳仍是后续任务,不在 P0a 里做。
 *
 * ## 只读
 *
 * 收到 `superseded` 后本页不再提交任何 `mutable` 动作,`documents.commit` 也直接
 * 短路。这是客户端自觉;宿主还有一道 epoch 校验(见 `/chart` 的
 * `x-dsh-invest-epoch`),两边都不省 —— 旧页面可能绕过客户端守卫。
 *
 * @module dsh-invest/client/shell
 */

import {
  ENSURE_UI_ACTION,
  failure,
  isActionErrorCode,
  type ActionResult,
  type ViewRequest,
} from '../shared/actions.ts';
import {
  createActionRegistry,
  type ActionRegistry,
} from '../shared/actions/registry.ts';
import type { ChartDocument } from '../shared/document.ts';
import {
  createIndicatorEngineRegistry,
  type IndicatorEngineRegistry,
} from '../shared/indicator/registry.ts';
import { describeError } from '../shared/errors.ts';
import { createLogger, type InvestLogger } from '../shared/log.ts';
import { reportToHost } from './diagnostics.ts';
import {
  createClientChannel,
  type ClientChannel,
  type WebSocketLike,
} from './channel/client.ts';
import { TAB_ID } from './constants.ts';
import type { InvestNavRegistry } from './invest/nav.ts';
import { createRouter, type PageComponent, type Router } from './router.ts';
import { asRecord } from './services.ts';
import { errorCodeOf, errorMessageOf, jsonOf } from './wire.ts';
import { createChartsApi, type ChartsClient } from './charts-api.ts';
import { createSettingsApi, type SettingsApi } from './settings-api.ts';
import { createSourcesClient, seedSourceInfos, type SourcesClient } from './sources-store.ts';
import { createProviderConfigApi, type ProviderConfigApi } from './provider-config-api.ts';
import { createProviderStatusApi, type ProviderStatusApi } from './provider-status-api.ts';
import { createScenesApi, type ScenesApi } from './scenes-api.ts';
import { createTradingApi, type TradingApi } from './trading-api.ts';
import { requestIdentity, withSessionHeader } from './session.ts';
import { muxChannelLane, onMuxChannelLane } from './mux/lane.ts';
import { getOpenSession, setSidebarResourceFace } from './navigation.ts';
import { isDeclined, requestApproval, resetApproval } from './invest/approval.ts';
import type { PanelSwitch } from '../shared/prefs.ts';
import type { ChartsList } from '../shared/charts.ts';
import type { InvestSettings } from '../shared/settings.ts';
import type { PluginSourceInfo } from '../shared/sources.ts';
import type { ClientCtx } from './types.ts';

/*
 * 会话 id 的持有者与读写入口随 shell 一起导出:正文(tab)写它,HTTP 客户端读它。
 * 页面级单例的请求头必须在**调用时**读,所以这里是 re-export 而不是构造参数。
 */
export { getSessionId, setSessionId, subscribeSessionId } from './session.ts';

/** `documents.read()` 的结果。 */
export interface ReadResult {
  document: ChartDocument;
  revision: number;
  source: 'file' | 'backup' | 'default';
}

/** `GET /bootstrap` 的客户端投影：打开投资 tab 首帧要的只读数据。 */
export interface BootstrapData {
  /** 图库列表（含 capabilities）。 */
  readonly charts: ChartsList;
  /** 这份文档属于哪个 slug；缺省/不匹配时调用方回退自己的读。 */
  readonly chartSlug?: string;
  readonly document?: ChartDocument;
  readonly revision?: number;
  readonly source?: ReadResult['source'];
  readonly settings?: InvestSettings;
  readonly sources?: readonly PluginSourceInfo[];
  /** `/onboarding` 的原始响应体；由 onboarding 面解析。 */
  readonly onboarding?: unknown;
}

/** `documents.commit()` 的结果。失败是返回值,不是异常。 */
export type CommitResult =
  | { ok: true; revision: number }
  | { ok: false; code: 'stale-revision'; revision: number }
  | { ok: false; code: string; message: string };

/** 图表文档的 HTTP 客户端(计划 04 消费)。 */
export interface DocumentsClient {
  /** 读当前文档(文件/备份/默认)。 */
  read(): Promise<ReadResult>;
  /** 用 `/bootstrap` 带回的文档预热缓存（下一次 read 不再发请求）。 */
  seed(read: ReadResult): void;
  /** 带 revision 的提交;409 时带回当前 revision。 */
  commit(patch: Partial<ChartDocument>, baseRevision: number): Promise<CommitResult>;
}

/** 路径 store 的快照。字段变化时对象才变(useSyncExternalStore 的契约)。 */
export interface ShellSnapshot {
  /** 当前路径。 */
  readonly path: string;
  /** 真的页面组件是否已挂载并回报了 ready。 */
  readonly ready: boolean;
  /** 本页是否已被更新的连接接管。 */
  readonly readonly: boolean;
}

/** 壳当前绑定的会话;两个字段都可能缺席(旧宿主/没拿到会话)。 */
export interface ShellBinding {
  /** 本页所属的会话 id。 */
  readonly sessionId?: string;
  /** 该会话的工作区(`session.header.cwd`)。 */
  readonly workspace?: string;
}

/**
 * 把外来的绑定形状收窄成「非空字符串或没有」。
 * @param value - 宿主给的绑定(可能是旧形状或脏值)。
 * @returns 干净的绑定;两个字段都缺席时是 `{}`。
 */
export function normalizeBinding(value: ShellBinding): ShellBinding {
  const sessionId = typeof value.sessionId === 'string' && value.sessionId.trim() !== ''
    ? value.sessionId
    : undefined;
  const workspace = typeof value.workspace === 'string' && value.workspace.trim() !== ''
    ? value.workspace
    : undefined;
  return {
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(workspace === undefined ? {} : { workspace }),
  };
}

/**
 * 右侧栏服务面。
 *
 * 只声明本文件用到的成员,而且每个都**可选**(`openTab` 除外):宿主的
 * `ISidebarRight` 会演进,缺 `isExpanded`/`active` 时退回「总是打开一次」,
 * 而不是让整条打开流程失败。
 */
interface SidebarRightFace {
  /** 展开右侧栏,并把该 kind 的 tab 打开或切过去。 */
  openTab(kind: string, options?: Record<string, unknown>): void;
  /** 右侧栏当前是否展开。 */
  isExpanded?(): boolean;
  /** 当前活动 tab;没有 on-screen surface 时 undefined。 */
  active?(): { kind?: unknown } | undefined;
  /**
   * 窗口**此刻画着**的会话与它的 surface(宿主文档原话:*the on-screen Session*)
   * —— 与「哪条 ws 属于谁」是两件事,这一条才是用户眼前的事实。旧宿主没有它。
   */
  screen?(): { sessionId?: unknown } | undefined;
}

/** 页面级外壳。 */
export interface Shell {
  /** 客户端动作注册表(子插件/页面往里注册动作)。 */
  readonly actions: ActionRegistry;
  /** 客户端指标引擎注册表。 */
  readonly indicatorEngines: IndicatorEngineRegistry;
  /** 某张图的文档客户端（同一 slug 只有一个实例）。 */
  documentsFor(slug: string): DocumentsClient;
  /**
   * 首帧聚合读：图库 / 文档 / 设置 / 数据源 / 引导状态一次拿回。
   *
   * 单飞：tab、图表页与引导面同时挂载时共用同一次请求。失败返回 undefined，
   * 调用方回退各自的端点。
   */
  bootstrap(slug?: string): Promise<BootstrapData | undefined>;
  /** 图库客户端（列表/建图/改名/删除/当前 tab）。 */
  readonly charts: ChartsClient;
  /** 数据源设置与更新检查的 HTTP 客户端。 */
  readonly settings: SettingsApi;
  /** 数据源目录的只读面（清单/单条）；与设置面分开。 */
  readonly sources: SourcesClient;
  /** 交易账户/组合/Executor Session/订单的 HTTP 客户端。 */
  readonly trading: TradingApi;
  /** provider 配置（字段 + 后端）的 HTTP 客户端。 */
  readonly providerConfigs: ProviderConfigApi;
  /** provider 运行归属与配置状态的只读客户端。 */
  readonly providerStatus: ProviderStatusApi;
  /** 场景选择诊断与排除项。 */
  readonly scenes: ScenesApi;
  /** 路径路由表。 */
  readonly router: Router;
  /**
   * 一级页面（导航组）注册表；精简部署没有它时页面壳不画导航条。
   *
   * 页面组件仍然登记在 {@link Shell.router} 里（`nav` 的 `attachHost` 负责把
   * 插件注册的页面送进来），所以 `paths` / `ui.ensure` / ready 的语义没有第二套。
   */
  readonly nav: InvestNavRegistry | undefined;
  /** 本页的 epoch(重连之间稳定)。 */
  readonly epoch: number;
  /** 当前快照(同一引用直到真的变化)。 */
  getSnapshot(): ShellSnapshot;
  /** 当前绑定的会话/工作区(给不经过 React 的侧栏宿主用)。 */
  getBinding(): ShellBinding;
  /** 订阅路径/ready/只读的变化。 */
  subscribe(listener: () => void): () => void;
  /**
   * 订阅「宿主侧 `display` 动作已经落盘」。
   *
   * 宿主在动作成功后顺手推一个动作名过来;页面自己决定要不要跟(图表页会重读文档,
   * 把市场与脚本指标套上去)。这只是刷新建议:没页面、没订阅者都不影响动作本身。
   * @param listener - 收到的动作名(例如 `chart.set_symbol`)。
   * @returns 取消订阅。
   */
  onDisplayApplied(listener: (action: string) => void): () => void;
  /**
   * 订阅「宿主请本页自动展示一个视图」。
   *
   * 一条后台会话刚创建了执行会话时,宿主会推一个整页请求;页面栈据此把那一页
   * 压进来并播放入场动画。这是**建议**:订阅者抛错只记告警,帧本身也不影响动作。
   * 壳已经按绑定过滤过 —— 别的会话的视图请求不会交给这里。
   * @param listener - 要展示的视图。
   * @returns 取消订阅。
   */
  onViewRequested(listener: (view: ViewRequest) => void): () => void;
  /**
   * 绑定本页所属的会话/工作区;ready 会带上它。
   *
   * 在 tab 正文的**渲染期**调用(早于子组件的 effect,第一次 ready 就带上了绑定)。
   * 已经 ready 的页面换绑定时会重新自报一次:一个页面只有一个壳,不能同时服务
   * 两个会话,后绑定者胜出。
   *
   * 谁绑定谁负责**撤销**({@link releaseSession}):身份跟着 tab 正文实例活着,
   * 实例没了身份就该没了。
   */
  bindSession(binding: ShellBinding): void;
  /**
   * 撤销一次绑定:tab 正文实例卸载时调用。
   *
   * 只在**当前绑定就是这一次的会话**时才清,所以 A 的卸载不会把 B 刚写的抹掉
   * (同一页里后登记的实例胜出,先退出的那个只是让位)。
   *
   * 不清的后果是可观测的:面板关掉后这条 ws 仍然自称是某个会话,宿主于是把
   * 它算成「别的会话的页面」而排除在候选之外 —— 正好在需要自动打开面板的时候
   * 把唯一能开面板的页面排除掉。清掉之后它回到「还没自报」,宿主才会把
   * `ui.ensure` 发给它。
   */
  releaseSession(binding: ShellBinding): void;
  /** 装入/更新一个路径的页面组件(计划 04 用 `setPage('chart', ChartPage)`)。 */
  setPage(path: string, component: PageComponent): void;
  /** 取路径当前挂着的组件。 */
  resolvePage(path: string): PageComponent | undefined;
  /** 页面挂载完成:发 ready。 */
  pageReady(path: string): void;
  /** 页面卸载:发 not-ready。 */
  pageUnmounted(path: string): void;
  /** 宿主要求导航:命中路径则切路径并打开 invest tab。 */
  navigate(path: string): void;
  /**
   * 只切本页路径,**不**去开右侧栏 tab。
   *
   * 左侧栏的全局面板走这条:那一刻主列是面板自己,右侧栏没有在屏会话
   * (宿主的 `openTab` 会抛 `no session surface is mounted`),而页面之间的切换
   * 本来就不需要 tab。
   * @param path - 已登记的页面路径;未登记的不动(不谎报可选路径)。
   */
  setPath(path: string): void;
  /** 最后**在屏**的会话;全局面板借它解析工作区,从没在屏过就是 undefined。 */
  lastScreenSession(): string | undefined;
  /**
   * 声明「本插件的全局面板正在主列上」,返回撤销函数。
   *
   * 只有挂载才算数:面板没被选中时 `main` 席位上的组件并不渲染。
   * @returns 卸载时调用一次(重复调用无副作用)。
   */
  retainGlobalSurface(): () => void;
  /**
   * 打开一个右侧栏 tab 类型,且**不**改变本页路径。
   *
   * 批准框用它把目标面板摆到前台；页面本身由 {@link Shell.navigate} 切换
   * （同一事件的第二步）。
   */
  openTab(kind: string): void;
  /**
   * 用宿主的浏览器 tab 打开一个地址,返回「真的开了」。
   *
   * 外部链接的应用内落点之一(`client/external-link.ts`):右栏 tab 里点链接时,
   * 新开一个浏览器 tab 而不是把整页换掉。做不到的三种情况(宿主没装浏览器 tab
   * 类型、右侧栏服务没到、没有在屏会话)都返回 `false` —— 调用方据此退回系统
   * 浏览器。**不排队**:等一会儿再开一个用户已经改主意要别的去处的 tab 是更糟的
   * 失败。
   * @param url - 绝对 http(s) 地址。
   * @returns 是否已经让宿主开了 tab。
   */
  openBrowserTab(url: string): boolean;
  /**
   * 此刻能不能用宿主浏览器 tab 打开一个地址（类型在册 **且** 右侧栏服务已到）。
   *
   * 右键菜单用它决定「在应用内打开」是否禁用：只是类型在册、服务没到时点下去也开不了。
   * @returns 能就 true。
   */
  canOpenBrowserTab(): boolean;
  /**
   * 把窗口切到某个会话,并等它真的翻过去。
   *
   * 批准框与 `ui.ensure` 共用这一条:能力缺席、或翻不过去,一律返回 `false` ——
   * 调用方据此如实说「切换没生效」,而不是假装成功。
   * @param sessionId - 目标会话。
   * @returns 是否真的切过去了。
   */
  switchOnScreen(sessionId: string): Promise<boolean>;
  /**
   * 这个部署能不能切会话(`uiWorkspace` 在不在)。
   *
   * 与 {@link Shell.switchOnScreen} 分开:那个回答「切成了吗」,这个回答「有没有
   * 这条路」。合成一个布尔,批准框就只能说「没生效」,而用户真正需要知道的是
   * 「这里根本没有这个能力,你只能手动切」。
   */
  canSwitch(): boolean;
  /** 可用路径(注册顺序)。 */
  paths(): string[];
  /** 关连接、清订阅;若是当前单例则一并清掉(之后 InvestTab 回退静态页)。 */
  dispose(): void;
}

/** fetch 响应的最小切面。 */
export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

/** fetch 请求的最小切面。 */
export interface FetchInitLike {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** 中止信号:超时后请求被中止,调用方按一次 IO 失败处理。 */
  signal?: AbortSignal;
}

/** fetch 的最小面(测试注入替身)。 */
export type FetchLike = (input: string, init?: FetchInitLike) => Promise<FetchResponseLike>;

/**
 * 文档读写的默认时限。
 *
 * 没有它,一次挂住的 GET 会让页面永远停在「加载中」,而 `canRetry` 要等页面挂载
 * 成功才置上 —— 第一次读就挂住时连重试按钮都没有。超时把这种挂起变成一次**读失败**
 * (页面降级到默认文档),这是唯一能自己走出来的状态。
 */
const DEFAULT_DOCUMENT_TIMEOUT_MS = 10_000;

/**
 * `ui.ensure` 愿意等 `sidebarRight` 注入的时间。
 *
 * 它只覆盖「服务比页面壳晚一步到」这种毫秒级时序;服务永远不来的部署(精简外壳)
 * 不该把一次发现调用拖成超时,所以上限取 1.5 秒。
 */
const SIDEBAR_WAIT_MS = 1_500;

/**
 * 切完会话后等在屏会话真的翻过去的上限。
 *
 * `openSession()` 同步返回,但在屏会话由一个**渲染期**写入的 snapshot store 决定
 * (宿主侧 `onScreen`),所以这一刻读到的往往还是旧会话。不轮询就直接 `openTab`,
 * 那个 tab 会开进旧会话的面板里 —— 正是这条链路要避免的事。2 秒足够一次 React
 * 提交,又不至于把一次工具调用拖进超时。
 */
const SCREEN_FLIP_TIMEOUT_MS = 2_000;

/** 轮询在屏会话的间隔。 */
const SCREEN_POLL_MS = 50;

/** `mountShell` 的可选依赖。 */
export interface MountShellOptions {
  /** 观测层 logger;省略时从 `ctx.logger` 现造一个(没有服务就退回 console)。 */
  log?: InvestLogger;
  /** 覆盖通道端点;缺省由 `location` 推出。 */
  url?: string;
  /** 注入 socket 实现(测试)。 */
  WebSocketImpl?: new (url: string) => WebSocketLike;
  /** 注入 fetch(测试)。 */
  fetchImpl?: FetchLike;
  /** 文档读写的总时限(毫秒);缺省 {@link DEFAULT_DOCUMENT_TIMEOUT_MS}。 */
  timeoutMs?: number;
  /** 固定 epoch(测试/接管用例)。 */
  epoch?: number;
  /**
   * `ui.ensure` 等 `sidebarRight` 注入的上限(毫秒)。省略时用 {@link SIDEBAR_WAIT_MS}。
   *
   * 留成注入项只为了测试不必真的等 1.5 秒;产品里没有理由改它。
   */
  sidebarWaitMs?: number;
  /**
   * 读「后台会话要面板时怎么办」的当前偏好:省略时恒为 `switch`。
   *
   * 做成 getter 而不是值:壳是非 React 的模块级单例,偏好却可能在设置页在线改动
   * —— 传值会把那一刻的选择冻死到下次挂载。
   */
  panelSwitch?: () => PanelSwitch;
  /**
   * 等「切会话之后在屏会话真的翻过去」的上限(毫秒)。省略时用
   * {@link SCREEN_FLIP_TIMEOUT_MS}。留成注入项只为了测试不必真的等 2 秒。
   */
  screenFlipTimeoutMs?: number;
  /**
   * 取「切会话」能力;省略时读 {@link getOpenSession}(宿主 `uiWorkspace` 那条路)。
   *
   * 做成注入项只为了测试能把切换写成一条可断言的函数 —— 产品里没有任何理由
   * 绕开宿主服务。
   */
  openSession?: () => ((sessionId: string) => void) | undefined;
  /**
   * 一级页面注册表。给了它，`InvestTab` 的正文外面会画导航条；不给就是旧行为
   * （正文直接占满 tab），这是精简部署与单测的降级路径。
   */
  nav?: InvestNavRegistry;
}

/**
 * 非空字符串收窄:空串/非字符串一律视为「没有」。
 * @param value - 外来值。
 * @returns 非空字符串,或 undefined。
 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** 当前页面的壳;`undefined` 表示本页没有挂载(InvestTab 回退静态页)。 */
let currentShell: Shell | undefined;

/**
 * 最后一次**在屏**的会话(宿主 `sidebarRight.mounted`)。
 *
 * 左侧栏的全局面板没有会话作用域(`main` 席位不给会话),但用户眼前的工作台需要
 * 知道自己在谁的工作区里:请求头带上这个会话,Host 就会用它的 cwd 解析工作区。
 * 全局面板顶掉会话时 `mounted` 变成 undefined,所以只能记住**最后一次非空**的值
 * —— 而那正是「切到全局面板之前选中的那个会话」,也就是宿主自己说的「选中会话
 * 不因选面板而改变」。
 */
let lastScreenSession: string | undefined;

/**
 * 本插件的全局面板挂载数(引用计数,不是一个布尔:`main` 席位理论上可以被重挂)。
 *
 * `ui.ensure` 用它区分「主列上是本插件的面板(面板已经开着)」与「主列上是别的
 * 插件或根本没有在屏会话」—— 后者的右侧栏没有会话面,`openTab` 会 throw。
 */
let globalSurfaceCount = 0;

/**
 * 当前页面的壳。
 * @returns 壳,或 undefined。
 */
export function getShell(): Shell | undefined {
  return currentShell;
}

/** 结果对象上的数值 revision(没有就 undefined)。 */
function revisionOf(value: unknown): number | undefined {
  const record = asRecord(value);
  const revision = record?.revision;
  return typeof revision === 'number' && Number.isFinite(revision) ? revision : undefined;
}

/**
 * 造图表文档客户端。
 * @param options - fetch、epoch 与只读判定。
 * @returns 客户端。
 */
function createDocumentsClient(options: {
  readonly fetchImpl?: FetchLike;
  readonly epoch: number;
  readonly timeoutMs: number;
  readonly isReadonly: () => boolean;
  readonly slug: string;
}): DocumentsClient {
  const doFetch: FetchLike = options.fetchImpl
    ?? ((input, init) => globalThis.fetch(input, init));
  const url = `/dsh-invest/charts/${encodeURIComponent(options.slug)}`;
  /*
   * 同一个 slug 的最近一次读：`read()` 带 ETag 条件请求，304 直接回它。
   * 切 tab / 重新挂载不必重新下载文档；宿主/别的标签页改了 revision 时服务器
   * 会回 200，缓存随之更新。
   */
  let cached: ReadResult | undefined;
  /** 刚被 `/bootstrap` 预热：第一次 read 直接用，不必再发一条条件请求。 */
  let seeded = false;
  return {
    async read() {
      if (seeded && cached !== undefined) {
        seeded = false;
        return cached;
      }
      const response = await doFetch(url, {
        method: 'GET',
        // 会话 id 在**这里**读(不是在 mountShell 时捕获):正文可能比壳晚挂载,
        // 而 Host 靠这个头选工作区。
        headers: withSessionHeader(
          cached === undefined ? {} : { 'if-none-match': `"chart-${cached.revision}-${cached.source}"` },
        ),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
      if (response.status === 304 && cached !== undefined) return cached;
      const body = await jsonOf(response);
      if (!response.ok || body === null) {
        throw new Error(errorMessageOf(body) ?? `读取图表文档失败(HTTP ${response.status})`);
      }
      if (asRecord(body.document) === null) {
        throw new Error('读取图表文档失败:响应形状不符(缺 document)。');
      }
      const revision = body.revision;
      // revision 是 CAS 的锚:缺了它继续往下走,下一次 commit 会以一个编出来的
      // baseRevision 去撞车。所以这里与「缺 document」同等对待:读取失败。
      if (typeof revision !== 'number' || !Number.isFinite(revision)) {
        throw new Error('读取图表文档失败:响应形状不符(revision 不是有限数)。');
      }
      cached = {
        document: body.document as ChartDocument,
        revision,
        // source 只认 file/backup;未知值按 default 处理(界面显示「默认文档」)。
        source: body.source === 'file' || body.source === 'backup' ? body.source : 'default',
      };
      return cached;
    },

    seed(next) {
      cached = next;
      seeded = true;
    },

    async commit(patch, baseRevision) {
      if (options.isReadonly()) {
        return { ok: false, code: 'superseded', message: '本页已被更新的连接接管,写请求不再提交。' };
      }
      let response: FetchResponseLike;
      try {
        response = await doFetch(url, {
          method: 'POST',
          headers: withSessionHeader({
            'content-type': 'application/json',
            // 宿主用它对照活动 epoch:旧页面即使绕过只读守卫,写也会被拒(双保险)。
            'x-dsh-invest-epoch': String(options.epoch),
          }),
          body: JSON.stringify({ patch, baseRevision }),
          signal: AbortSignal.timeout(options.timeoutMs),
        });
      } catch (error) {
        // 请求没能送达 = 状态未知,与宿主侧超时的语义一致。
        return { ok: false, code: 'timeout', message: `提交未能送达:${describeError(error)}` };
      }
      const body = await jsonOf(response);
      if (response.ok) {
        const revision = body?.revision;
        if (typeof revision !== 'number') {
          return { ok: false, code: 'not-implemented', message: '提交成功但响应里没有 revision。' };
        }
        if (cached !== undefined) {
          cached = {
            ...cached,
            document: { ...cached.document, ...patch } as ChartDocument,
            revision,
          };
        }
        return { ok: true, revision };
      }
      const code = errorCodeOf(body);
      const revision = body?.revision;
      if (response.status === 409 && code === 'stale-revision') {
        return typeof revision === 'number'
          ? { ok: false, code: 'stale-revision', revision }
          : {
              ok: false,
              code: 'not-implemented',
              // 没有 revision 就没法重读后再提交;不能返回一个没有锚的 stale-revision。
              message: '提交被拒(stale-revision),但响应里没有 revision。',
            };
      }
      return {
        ok: false,
        code: code ?? 'not-implemented',
        message: errorMessageOf(body) ?? `提交失败(HTTP ${response.status})`,
      };
    },
  };
}

/**
 * 把一个服务提供出去;提供不出去只告警。
 * @param ctx - 客户端 context。
 * @param name - 服务名。
 * @param value - 服务实例。
 * @param warn - 诊断出口。
 */
function provideService(ctx: ClientCtx, name: string, value: unknown, warn: (message: string) => void): void {
  if (typeof ctx.provide !== 'function') {
    warn(`ctx.provide 不可用,${name} 未提供(子插件发现不到它)。`);
    return;
  }
  try {
    ctx.provide(name, value);
  } catch (error) {
    warn(`${name} 未提供(可能已被占用):${describeError(error)}`);
  }
}

/**
 * 挂载页面级外壳。
 *
 * @param ctx - 浏览器插件 context。
 * @param options - 可选注入(端点/socket/fetch/epoch,测试用)。
 * @returns 外壳。
 */
/**
 * 通道的 socket 实现：只能落在 mux lane 上。
 *
 * 判据取在**构造时**（通道真正拨号的那一刻）：lane 由 `client/index.ts` 在拿到
 * 宿主 `connection` 载体之后才装。没有 lane 就不拨号，页面仍可用，只是动作通道
 * 不连通 —— W7 之后没有独立动作通道可退。
 */
function laneAwareSocketImpl(): new (url: string) => WebSocketLike {
  return class LaneAwareSocket implements WebSocketLike {
    private readonly inner: WebSocketLike;

    constructor(url: string) {
      const lane = muxChannelLane();
      if (lane === undefined) throw new Error('mux lane 尚未安装');
      this.inner = new lane(url);
    }

    addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void {
      this.inner.addEventListener(type, listener);
    }

    send(data: string): void { this.inner.send(data); }

    close(): void { this.inner.close(); }
  };
}

export function mountShell(ctx: ClientCtx, options: MountShellOptions = {}): Shell {
  const log = options.log ?? createLogger(ctx.logger, 'dsh-invest');
  const warn = (message: string): void => {
    log.warn(message);
  };
  /*
   * 在建连接**之前**定下来:`ui.ensure` 可能在挂载完成后立刻到达,而它要用这个值。
   * 放到下面和 timeoutMs 一起声明也「多半能跑」—— 靠的只是一条消息不会在同一个
   * 同步块里被投递,不值得赌。
   */
  const sidebarWaitMs = options.sidebarWaitMs ?? SIDEBAR_WAIT_MS;
  const screenFlipTimeoutMs = options.screenFlipTimeoutMs ?? SCREEN_FLIP_TIMEOUT_MS;
  const readPanelSwitch = options.panelSwitch ?? (() => 'switch');
  const readOpenSession = options.openSession ?? getOpenSession;
  // 先撤旧壳再提供新服务:真实 cordis 的 provide 对同名服务会抛,
  // 旧壳晚撤一步就会让「重新挂载」变成一次 provide 失败。
  currentShell?.dispose();
  const actions = createActionRegistry(warn);
  const indicatorEngines = createIndicatorEngineRegistry(warn);
  provideService(ctx, 'investActions', actions, warn);
  provideService(ctx, 'investIndicatorEngines', indicatorEngines, warn);

  const router = createRouter();
  // 先登记路径、后填组件:宿主看到 `paths` 里有 chart,但页面还没就绪时动作会被拒。
  router.register('chart', undefined);

  let snapshot: ShellSnapshot = { path: 'chart', ready: false, readonly: false };
  /**
   * 本页绑定的会话。`{}` = 还没绑定(旧宿主/没有会话),ready 不带会话字段。
   * 绑定在渲染期由 tab 正文写入,早于页面组件的 effect —— 第一次 ready 就是对的。
   */
  let binding: ShellBinding = {};
  const listeners = new Set<() => void>();

  /**
   * `display` 动作落盘的订阅者。
   *
   * 与 `listeners` 分开:那些是「快照变了」,这些是「某张图的数据变了」—— 只有关心
   * 那一份文档的页面才该重读,别的页面不该因为它跟着重渲染。
   */
  const displayListeners = new Set<(action: string) => void>();

  /**
   * 「宿主请本页展示某个视图」的订阅者。
   *
   * 与 `displayListeners` 分开:那是「重读你画着的东西」,这是「把用户带到另一页」。
   * 关心展示位置的只有页面外壳与页面栈,别的页面不该因为它多渲染一次。
   */
  const viewListeners = new Set<(view: ViewRequest) => void>();

  /** 发布新快照;字段没变时保持引用(避免 useSyncExternalStore 自激重渲染)。 */
  function publish(next: ShellSnapshot, force = false): void {
    if (
      !force
      && next.path === snapshot.path
      && next.ready === snapshot.ready
      && next.readonly === snapshot.readonly
    ) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  }

  /** 执行一条宿主下发的动作(绝不抛;失败是返回值)。 */
  async function handleRequest(id: string, name: string, args: unknown): Promise<ActionResult> {
    /*
     * 壳级请求先于 ready 门:`ui.ensure` 要处理的正是「页面还没挂载」。
     * 普通动作仍然要求 ready —— 它们的执行体就在那个还没挂载的页面里。
     */
    if (name === ENSURE_UI_ACTION) return ensureUi(args);
    const state = snapshot;
    if (!state.ready) return failure('ui-not-ready', `${name}:页面还没就绪(动作不排队)`);
    const action = actions.get(name);
    if (action === undefined) return failure('action-unknown', `${name}:没有这个动作`);
    if (state.readonly && action.idempotency === 'mutable') {
      return failure('superseded', `${name}:本页已被更新的连接接管,写操作不再提交`);
    }
    try {
      // 客户端动作的 cwd 由页面自己声明,宿主下发的帧里没有它;执行体在本地,
      // 不需要(也不该)把宿主的工作区当作参数。
      const result = await action.run(args, {});
      const revision = revisionOf(result);
      return revision === undefined ? { ok: true, result } : { ok: true, result, revision };
    } catch (error) {
      const code = asRecord(error)?.code;
      if (isActionErrorCode(code)) return failure(code, describeError(error));
      return failure('script-error', `${name}:${describeError(error)}`);
    }
  }

  /*
   * sidebarRight 只注入一次。
   *
   * 每次 navigate 都 `ctx.inject` 会为新请求各建一条等待 fiber —— 反复导航的页面
   * 会留下一串回调,服务一旦晚到就开好几次 tab。所以这里只登记一条,把服务面
   * 存进闭包;服务没到时把「要开哪个 tab」记成一个待办,注入回调到达时补一次。
   *
   * 待办只记**最后一个** kind:它是一条"请把用户带到某个页面"的意图,连点两次
   * 不需要重复打开 —— 后一次才是用户最后要看的。
   */
  let sidebarFace: SidebarRightFace | undefined;
  let detachSidebarRight: (() => void) | undefined;
  let pendingOpenKind: string | undefined;
  /**
   * 正在等 `sidebarRight` 的壳级请求(见 {@link sidebarFaceOrWait})。
   *
   * 服务可能比 `ui.ensure` 晚到;「等不到」与「没有」对宿主必须是两个答案 ——
   * 前者该说 `ui-not-ready`,后者才该让用户去手动打开。
   */
  const sidebarWaiters = new Set<(face: SidebarRightFace | undefined) => void>();

  /**
   * 调一次宿主服务;宿主抛错只能变成一句 warn,不能冒回消息循环。
   * @param kind - 要打开/切到的 tab 类型。
   * @returns 失败原因;成功了就是 undefined(调用方据此决定要不要报错)。
   */
  function activateTab(kind: string): string | undefined {
    const face = sidebarFace;
    if (face === undefined) {
      pendingOpenKind = kind;
      return '宿主里还没有 sidebarRight 服务';
    }
    pendingOpenKind = undefined;
    return openTabNow(face, kind, undefined);
  }

  /**
   * 立刻开一个 tab;服务没到就是失败,不排队(见 {@link Shell.openBrowserTab})。
   * @param face - 右侧栏服务面。
   * @param kind - tab 类型。
   * @param options - 该类型的导航参数。
   * @returns 失败原因;成功了就是 undefined。
   */
  function openTabNow(face: SidebarRightFace, kind: string, options: Record<string, unknown> | undefined): string | undefined {
    try {
      face.openTab(kind, options);
      return undefined;
    } catch (error) {
      const message = describeError(error);
      warn(`打开 ${kind} tab 失败:${message}`);
      return message;
    }
  }

  /**
   * 宿主有没有注册浏览器 tab 类型。
   *
   * 这是「能不能应用内打开」的唯一判据:Web profile 默认不开那个包,桌面端才开
   * (见宿主 `ui-sidebar-browser` 的 README)。没有它时 `openTab('browser')` 会
   * 抛「unknown kind」,而那次抛错会被折成一条 warn,调用方拿不到「该退回」的信号。
   * @returns 有就 true。
   */
  function browserTabAvailable(): boolean {
    const registry = asRecord(ctx.get?.('sidebarRightTabs'));
    const get = registry?.get;
    if (typeof get !== 'function') return false;
    try {
      return (get as (this: unknown, kind: string) => unknown).call(registry, 'browser') !== undefined;
    } catch {
      return false;
    }
  }

  /** 补做导航期间排下的开 tab 请求。 */
  function flushPendingOpen(): void {
    const kind = pendingOpenKind;
    if (kind === undefined || sidebarFace === undefined) return;
    activateTab(kind);
  }

  /**
   * 取 `sidebarRight`;还没到就等一小会儿。
   *
   * 等的时间**必须有限**:没有这个服务的部署(旧宿主/精简外壳)不该把一次发现
   * 调用拖成一次超时。
   * @param timeoutMs - 最多等多久。
   * @returns 服务面;等不到就是 undefined。
   */
  function sidebarFaceOrWait(timeoutMs: number): Promise<SidebarRightFace | undefined> {
    if (sidebarFace !== undefined) return Promise.resolve(sidebarFace);
    if (timeoutMs <= 0) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      const finish = (face: SidebarRightFace | undefined): void => {
        clearTimeout(timer);
        sidebarWaiters.delete(finish);
        resolve(face);
      };
      const timer = setTimeout(() => finish(undefined), timeoutMs);
      (timer as { unref?: () => void }).unref?.();
      sidebarWaiters.add(finish);
    });
  }

  // 页面级 apply 时就登记:这样「先 navigate、后服务到达」也不会丢。
  if (typeof ctx.inject !== 'function') {
    warn('ctx.inject 不可用,无法打开本插件的 tab。');
  } else {
    const injection = ctx.inject(['sidebarRight'], (injected) => {
      const service = asRecord(injected.get('sidebarRight'));
      const openTab = service?.openTab;
      if (service === null || typeof openTab !== 'function') {
        warn('sidebarRight 到了但形状不符(没有 openTab),无法打开本插件的 tab。');
        return;
      }
      /*
       * 必须用 `call(service, ...)`:真实实现是类方法,内部还要用 this。
       * 拆成裸函数保存再调用会让 this 变成 undefined —— 测试里的箭头替身看不出来,
       * 但宿主里 openTab 会抛错,于是 navigate 永远打不开 tab。
       */
      const face: SidebarRightFace = {
        openTab: (kind: string, options?: Record<string, unknown>) => {
          /*
           * `options` 必须原样透传:宿主浏览器 tab 的地址就在 `params.url` 里
           * (`SidebarRightTabParamsMap.browser`),丢了它开出来的是一张空标签页。
           */
          (openTab as (this: unknown, kind: string, options?: Record<string, unknown>) => void)
            .call(service, kind, options);
        },
        ...(typeof service.isExpanded === 'function'
          ? {
              isExpanded: () => (service.isExpanded as (this: unknown) => boolean).call(service),
            }
          : {}),
        ...(typeof service.active === 'function'
          ? { active: () => asRecord((service.active as (this: unknown) => unknown).call(service)) ?? undefined }
          : {}),
        /*
         * 在屏会话必须原样透传:它是「这一页现在画的是谁」的唯一事实源,而下面
         * 那个「后台会话要面板」的判定全部依赖它。包一层 `asRecord` 会把
         * `{ sessionId }` 之外的东西一起带进来,这里只取我们要的那一个字段。
         */
        ...(typeof service.screen === 'function'
          ? {
              screen: () => {
                const raw = asRecord((service.screen as (this: unknown) => unknown).call(service));
                return raw === null || raw === undefined ? undefined : { sessionId: raw.sessionId };
              },
            }
          : {}),
      };
      sidebarFace = face;
      setSidebarResourceFace(service);
      /*
       * 记住最后的在屏会话。全局面板借它解析工作区(见 {@link lastScreenSession})。
       * 只认可观察面:旧宿主没有 `mounted` 时这条能力缺席,不会把全局面板带坏。
       */
      const mounted = asRecord(service?.mounted);
      const getMounted = mounted?.getSnapshot;
      const subscribeMounted = mounted?.subscribe;
      let detachMounted: (() => void) | undefined;
      if (typeof getMounted === 'function' && typeof subscribeMounted === 'function') {
        const read = (): void => {
          const raw = (getMounted as () => unknown).call(mounted);
          if (typeof raw === 'string' && raw.trim() !== '') lastScreenSession = raw;
        };
        read();
        detachMounted = (subscribeMounted as (this: unknown, listener: () => void) => () => void)
          .call(mounted, read);
      }
      flushPendingOpen();
      // 晚到的服务立刻兑现正在等的壳级请求,不让它们白等满超时。
      for (const finish of [...sidebarWaiters]) finish(face);
      return () => {
        detachMounted?.();
        if (sidebarFace === face) sidebarFace = undefined;
        setSidebarResourceFace(undefined);
      };
    });
    if (injection !== undefined && typeof injection.dispose === 'function') {
      detachSidebarRight = injection.dispose;
    }
  }

  /**
   * 本插件的 tab 在**前台**吗。
   *
   * 收窄到 `TAB_ID`:图表/自选/策略现在是同一个 tab 内的三个页面（左侧/底部
   * 导航组），不再有「第二个固定页面 tab」。旧版本留下的策略 tab 即使还开着，
   * 这里也认不出来 —— 下一次 `ui.ensure` 会把投资 tab 摆到前台。
   *
   * @param face - 右侧栏服务面。
   * @returns 属于本插件的 kind;别的插件的 tab / 没有 surface 时 undefined。
   */
  function activeOwnKind(face: SidebarRightFace): string | undefined {
    const kind = face.active?.()?.kind;
    return kind === TAB_ID ? kind : undefined;
  }

  /**
   * 在屏会话;读不到就是 `undefined`(旧宿主没有 `screen`,或页面还没挂上)。
   * @param face - 右侧栏服务面。
   * @returns 会话 id。
   */
  function screenSessionOf(face: SidebarRightFace): string | undefined {
    const reported = face.screen?.()?.sessionId;
    return typeof reported === 'string' && reported !== '' ? reported : undefined;
  }

  /**
   * 切到某个会话,并等**在屏会话真的翻过去**。
   *
   * 两个失败面都折成 `false`(能力缺席、翻不过去),由调用方翻译成一句人话:
   * 假装成功会让调用方紧接着去开 tab,而那会把 tab 开进旧会话。
   * @param sessionId - 目标会话。
   * @returns 是否真的切过去了。
   */
  async function switchOnScreen(sessionId: string): Promise<boolean> {
    const move = readOpenSession();
    if (move === undefined) return false;
    try {
      move(sessionId);
    } catch (error) {
      warn(`切换会话失败:${describeError(error)}`);
      return false;
    }
    const deadline = Date.now() + screenFlipTimeoutMs;
    for (;;) {
      const face = sidebarFace;
      if (face !== undefined && screenSessionOf(face) === sessionId) return true;
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => { setTimeout(resolve, SCREEN_POLL_MS); });
    }
  }

  /**
   * 处理壳级请求 `ui.ensure`:展开右侧栏、打开目标 tab 或切到已打开的那个。
   *
   * 它在**ready 之前**也会被调用 —— 这正是它存在的理由。返回的 `path` 是壳认为
   * 的目的地,`readyExpected` 告诉宿主「这个 tab 会不会回报 ready」(现在恒为
   * `true`:所有页面都在投资 tab 内,页面挂载就会回报),`sessionId`(已绑定时才
   * 有)是本页当下画着的会话 —— 宿主靠它分辨「面板开在谁的会话里」。
   *
   * 主列上停着**本插件的全局面板**时,那块面板已经是「打开的面板」:切好路径就
   * 直接成功,不去开右侧栏 tab(那时宿主没有会话面,`openTab` 会 throw)。
   * @param args - `{ path?: string }`。
   * @returns 结果;失败是返回值。
   */
  async function ensureUi(args: unknown): Promise<ActionResult> {
    const requested = asRecord(args)?.path;
    const path = typeof requested === 'string' && requested !== '' ? requested : undefined;
    if (path !== undefined && !router.has(path)) {
      const known = router.paths();
      return failure('unknown-path', `没有路径 ${path}(可用:${known.length === 0 ? '无' : known.join(', ')})`);
    }
    const face = await sidebarFaceOrWait(sidebarWaitMs);
    /*
     * 用 `not-implemented` 而不是 `ui-not-ready`:后者会让宿主退回 navigate 再等
     * 一次 ready,而导航同样要经过 `sidebarRight` —— 这个部署里就是没有它。
     */
    if (face === undefined) {
      return failure('not-implemented', '页面里没有 sidebarRight 服务,无法展开右侧栏');
    }

    /*
     * 在屏会话是不是**调用方**。两者都知道且不等,说明面板归别人的前台所有:
     * 这时绝不能打开 —— 在别人的面板里开一个自己的 tab,用户看到的是「B 多了
     * 一个 Tab」,而调用方仍然没有执行体。
     */
    const caller = textOf(asRecord(args)?.sessionId);
    /*
     * 左侧栏的全局面板顶掉会话时,宿主报「没有在屏会话」。但那块面板自己画着的
     * 就是 `binding` 里的会话(它借 `lastScreenSession` 挂上去),所以这一页
     * 画的是谁,按绑定回答 —— 否则「后台会话要面板」会把同一会话误判成切换目标。
     */
    const onScreen = screenSessionOf(face) ?? binding.sessionId;
    const elsewhere = caller !== undefined && onScreen !== undefined && caller !== onScreen;
    if (elsewhere) {
      // 批准框要开的 tab 与下面同一条规则;此刻的 own 属于别人的会话,不能拿来用。
      const askKind = TAB_ID;
      if (readPanelSwitch() === 'ask') {
        // 刚被拒绝过就别再弹:重试不该变成弹窗风暴。
        if (isDeclined(caller)) {
          return failure(
            'blocked-session',
            `用户刚拒绝过把 ${caller} 提到前台;不要重复请求,直接问用户需要什么`,
          );
        }
        requestApproval({ caller, ...(onScreen === undefined ? {} : { onScreen }), kind: askKind });
        return failure(
          'blocked-session',
          `这一页现在画的是会话 ${onScreen},不是 ${caller};等用户批准把 ${caller} 提到前台`,
        );
      }
      if (!(await switchOnScreen(caller))) {
        return failure(
          'blocked-session',
          `这一页现在画的是会话 ${onScreen},不是 ${caller};自动切换没有生效(这个部署可能没有切会话的能力)`,
        );
      }
    }

    const own = activeOwnKind(face);
    const expanded = face.isExpanded?.() === true;
    /*
     * 不指定路径时:本插件的 tab 已经在前台就留在那儿(用户可能正看着策略页),
     * 别的插件的 tab 或没有 tab 才打开投资 tab。「如果没打开就打开」——不是
     * 「每次都切回图表」。
     */
    const kind = TAB_ID;
    const readyExpected = true;
    const target = path ?? snapshot.path;
    // 所有页面都由投资 tab 内部渲染:先切路由,再保证 tab 在前台。
    if (path !== undefined && path !== snapshot.path) {
      publish({ ...snapshot, path, ready: false });
    }
    /*
     * 主列上是本插件的全局面板(左侧栏入口点开的那块):它自己就是面板,
     * 不该再去开右侧栏 tab —— 那一刻右侧栏没有会话面,openTab 会 throw。
     * 路径已经在上面切好,页面由全局面板渲染并照常回报 ready。
     */
    if (globalSurfaceCount > 0 && screenSessionOf(face) === undefined) {
      return {
        ok: true,
        result: {
          path: target,
          kind,
          readyExpected,
          ...(binding.sessionId === undefined || (caller !== undefined && binding.sessionId !== caller)
            ? {}
            : { sessionId: binding.sessionId }),
        },
      };
    }
    /*
     * 主列被**别的**全局面板占着(或这个会话根本还没在屏):右侧栏此刻没有会话面。
     * 与其让 `openTab` 抛一句 `no session surface is mounted`,不如把可做的事说清楚。
     */
    if (globalSurfaceCount === 0 && face.screen !== undefined && screenSessionOf(face) === undefined) {
      return failure(
        'blocked-session',
        '主列现在停在一块全局面板上(或还没有在屏会话),右侧栏打不开投资 tab;先切回一个会话再请求',
      );
    }
    // 已经展开、而且前台就是这个 tab:什么都不用做(避免每次 discovery 都抢焦点)。
    if (!(expanded && own === kind)) {
      const problem = activateTab(kind);
      // 同上:openTab 已经试过一次,再让宿主导航一次只会以同样的方式失败。
      if (problem !== undefined) return failure('not-implemented', `打开 ${kind} 失败:${problem}`);
    }
    /*
     * 回包里带上本页**当下**的会话身份。宿主靠它回答一个它自己查不到的问题:
     * 「面板开了,但开在谁的会话里」。不报的话,宿主只能看到「面板开了」,于是
     * 对着一个画着别人会话的页面报成功,agent 紧接着就会去截图再撞一次。
     * 没绑定时省略该键(与 ready 帧同一约定:缺席 ≠ 空串)。
     */
    return {
      ok: true,
      result: {
        path: target,
        kind,
        readyExpected,
        /*
         * 只在**和调用方对得上**时才报会话:刚切过去的那一刻本页的绑定还没刷新,
         * 把旧会话报上去会让宿主判成 foreign-session,于是一次成功的切换被说成
         * 「开错了地方」。报不出来的话宿主自己会用 waitReady 问出答案。
         */
        ...(binding.sessionId === undefined || (caller !== undefined && binding.sessionId !== caller)
          ? {}
          : { sessionId: binding.sessionId }),
      },
    };
  }

  /**
   * 宿主导航:未登记路径直接忽略(不谎报可选路径)。
   *
   * 帧里带会话时按本页绑定过滤:别的会话的导航不是给这一页的。本页还没绑定
   * (旧宿主/拿不到会话)时放行 —— 否则旧部署的导航会全部失效。
   *
   * 所有已登记路径（chart / watchlist / strategy / 插件加的页面）都切本页路径
   * 并保证投资 tab 在前台 —— 页面不再住在第二个 tab 里。
   */
  function handleNavigate(path: string, frameSessionId?: string): void {
    if (
      frameSessionId !== undefined
      && binding.sessionId !== undefined
      && frameSessionId !== binding.sessionId
    ) return;
    if (!router.has(path)) return;
    if (path !== snapshot.path) publish({ ...snapshot, path, ready: false });
    activateTab(TAB_ID);
  }

  const channelUrl = options.url ?? '';
  const socketImpl = options.WebSocketImpl ?? laneAwareSocketImpl();
  const channel = createClientChannel({
    log,
    url: channelUrl,
    WebSocketImpl: socketImpl,
    onRequest: handleRequest,
    onNavigate: handleNavigate,
    onSuperseded: () => { publish({ ...snapshot, readonly: true }); },
    /*
     * 逐个通知,单个订阅者抛错不连累其它页面 —— 一条显示层异常不该把同一会话里
     * 别的页面也停在旧数据上。
     */
    onDisplay: (action) => {
      // 收到什么帧、有没有监听者 —— 这两条能直接分开「帧没到」和「到了没人接」。
      reportToHost('display.received', { action, listeners: displayListeners.size });
      for (const listener of [...displayListeners]) {
        try {
          listener(action);
        } catch (error) {
          log.warn(`处理 ${action} 的刷新通知失败:${String(error)}`);
        }
      }
    },
    /*
     * 自动展示同样按绑定过滤。宿主已经把帧发给「候选连接」(包括还没 ready 的),
     * 另一条还没自报会话的连接如果先收到,它不该替别人把窗口翻走 —— 这正是
     * `blocked-session` 那条纪律:后台会话不能靠一条推送抢前台。
     */
    onView: (view, frameSessionId) => {
      if (
        frameSessionId !== undefined
        && binding.sessionId !== undefined
        && frameSessionId !== binding.sessionId
      ) {
        reportToHost('view.ignored', { kind: view.kind });
        return;
      }
      reportToHost('view.received', { kind: view.kind, listeners: viewListeners.size });
      for (const listener of [...viewListeners]) {
        try {
          listener(view);
        } catch (error) {
          log.warn(`处理 ${view.kind} 的自动展示请求失败:${String(error)}`);
        }
      }
    },
  });
  /*
   * lane 由 `client/index.ts` 在拿到 `connection` 载体之后装；壳通常先建好。
   * 没有 lane 就不拨号（等它），W7 之后没有独立动作通道可退。
   */
  let laneWait: (() => void) | undefined;
  const connectChannel = (): void => {
    if (laneWait !== undefined) {
      laneWait();
      laneWait = undefined;
    }
    channel.connect();
  };
  if (options.WebSocketImpl !== undefined || muxChannelLane() !== undefined) {
    connectChannel();
  } else {
    laneWait = onMuxChannelLane(connectChannel);
  }

  /** 重发 ready(首次就绪、以及注册表变化后刷新清单)。只读页永远不再自报。 */
  function sendReady(): void {
    if (snapshot.readonly) return;
    channel.ready(snapshot.path, actions.list(), {
      paths: router.paths(),
      indicatorEngines: indicatorEngines.list(),
      epoch,
      // 没绑定/拿不到会话时省略这两个键:帧与第一版逐字一致,宿主走 legacy 路由。
      ...(binding.sessionId === undefined ? {} : { sessionId: binding.sessionId }),
      ...(binding.workspace === undefined ? {} : { workspace: binding.workspace }),
    });
  }

  const epoch = options.epoch ?? channel.epoch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_DOCUMENT_TIMEOUT_MS;
  /*
   * 前端缓存按**请求身份**分桶:agent session id + 工作区路径。
   *
   * 会话是宿主解析工作区的第一条线索(见 host/workspace.ts),工作区是同一会话
   * 内的补充路径 —— 会话目录晚到时,缓存必须换一把键重读,不能把按上次回退
   * 目录读到的结果继续交给界面。切会话更不会命中别的桶。
   */
  const cacheBucket = (): string => requestIdentity();
  /** identity → slug → 客户端。不同会话/工作区不共享文档与 ETag。 */
  const perSlugByIdentity = new Map<string, Map<string, DocumentsClient>>();
  /** identity → 首帧聚合。同一身份内单飞,跨身份互不命中。 */
  const bootstrapByIdentity = new Map<string, Promise<BootstrapData | undefined>>();
  const documentsFor = (slug: string): DocumentsClient => {
    const identity = cacheBucket();
    let perSlug = perSlugByIdentity.get(identity);
    if (perSlug === undefined) {
      perSlug = new Map();
      perSlugByIdentity.set(identity, perSlug);
    }
    let client = perSlug.get(slug);
    if (client === undefined) {
      client = createDocumentsClient({
        ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
        epoch,
        timeoutMs,
        isReadonly: () => snapshot.readonly,
        slug,
      });
      perSlug.set(slug, client);
    }
    return client;
  };
  /*
   * 首帧聚合读：同一身份内单飞一次，文档顺带预热进该身份的 `documentsFor` 缓存。
   * 失败/旧宿主返回 404 时返回 undefined，调用方各自回退。
   */
  const bootstrap = (slug?: string): Promise<BootstrapData | undefined> => {
    const identity = cacheBucket();
    const flying = bootstrapByIdentity.get(identity);
    if (flying !== undefined) return flying;
    const url = slug === undefined || slug.trim() === ''
      ? '/dsh-invest/bootstrap'
      : `/dsh-invest/bootstrap?slug=${encodeURIComponent(slug.trim())}`;
    const doFetch: FetchLike = options.fetchImpl
      ?? ((input, init) => globalThis.fetch(input, init));
    const flight = (async (): Promise<BootstrapData | undefined> => {
      try {
        const response = await doFetch(url, {
          headers: withSessionHeader(),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) return undefined;
        const body: unknown = await response.json();
        /*
         * 请求途中换了会话/工作区:这份响应属于上一个身份,交给调用方只会把
         * 它写进当前身份的界面与缓存。让调用方回退到自己的读。
         */
        if (cacheBucket() !== identity) return undefined;
        const record = asRecord(body);
        const charts = asRecord(record?.['charts']);
        if (record === null || charts === null || !Array.isArray(charts['charts'])) return undefined;
        const data = record as unknown as BootstrapData;
        if (Array.isArray(data.sources)) seedSourceInfos(data.sources);
        const chartSlug = data.chartSlug;
        if (typeof chartSlug === 'string'
          && data.document !== undefined
          && typeof data.revision === 'number') {
          const source = data.source === 'backup' ? 'backup' : data.source === 'file' ? 'file' : 'default';
          documentsFor(chartSlug).seed({ document: data.document, revision: data.revision, source });
        }
        return data;
      } catch {
        return undefined;
      }
    })();
    bootstrapByIdentity.set(identity, flight);
    return flight;
  };

  /*
   * 设置与文档共用同一条注入的 fetch:测试(与宿主)只要给一个传输层,两条路都通。
   * 这同时保证会话头、时限与只读语义只有一份实现。
   */
  const settings = createSettingsApi({
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    timeoutMs: options.timeoutMs ?? DEFAULT_DOCUMENT_TIMEOUT_MS,
  });
  const trading = createTradingApi({
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    timeoutMs: options.timeoutMs ?? DEFAULT_DOCUMENT_TIMEOUT_MS,
  });
  const providerConfigs = createProviderConfigApi({
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    timeoutMs: options.timeoutMs ?? DEFAULT_DOCUMENT_TIMEOUT_MS,
  });
  const providerStatus = createProviderStatusApi({
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    timeoutMs: options.timeoutMs ?? DEFAULT_DOCUMENT_TIMEOUT_MS,
  });
  const scenes = createScenesApi({
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    timeoutMs: options.timeoutMs ?? DEFAULT_DOCUMENT_TIMEOUT_MS,
  });
  const sources = createSourcesClient(options.fetchImpl);

  const shell: Shell = {
    actions,
    indicatorEngines,
    documentsFor,
    bootstrap,
    providerConfigs,
    providerStatus,
    scenes,
    sources,
    charts: createChartsApi({
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      epoch,
      timeoutMs,
      isReadonly: () => snapshot.readonly,
    }),
    settings,
    trading,
    router,
    nav: options.nav,
    epoch,

    getSnapshot: () => snapshot,
    getBinding: () => binding,

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    onDisplayApplied(listener) {
      displayListeners.add(listener);
      return () => { displayListeners.delete(listener); };
    },

    onViewRequested(listener) {
      viewListeners.add(listener);
      return () => { viewListeners.delete(listener); };
    },

    bindSession(next) {
      const clean = normalizeBinding(next);
      // 每次渲染都会调用:值没变就什么都不做,否则会对着 socket 反复自报。
      if (clean.sessionId === binding.sessionId && clean.workspace === binding.workspace) return;
      binding = clean;
      /*
       * 一个页面只有一个壳:换会话只能「后绑定者胜出」。已经 ready 的页要立刻
       * 重新自报,否则宿主还把这个 socket 当成旧会话的执行体;没 ready 的页
       * 等下一次 pageReady 自然带上新绑定。
       */
      if (snapshot.ready) sendReady();
    },

    releaseSession(next) {
      const clean = normalizeBinding(next);
      /*
       * 只让**当前那位**下台。比较 sessionId 而不比工作区:工作区只是路由提示,
       * 会话才是身份;拿工作区做判据会让「同一会话两个 workspace 提示」互相清不掉。
       * 也因此 A 退出时不会把 B 刚登记的清掉 —— 那时 binding.sessionId 已经是 B。
       */
      if (clean.sessionId === undefined || clean.sessionId !== binding.sessionId) return;
      binding = {};
      // 与 bindSession 同理:已经 ready 的页要立刻改口,否则宿主还当它属于那个会话。
      if (snapshot.ready) sendReady();
    },

    setPage(path, component) {
      if (router.has(path)) router.replace(path, component);
      else router.register(path, component);
      // 路径与 ready 没变,但页面组件变了 —— 换一个快照引用强制 React 重渲染。
      publish({ ...snapshot }, true);
    },

    resolvePage: (path) => router.resolve(path),

    pageReady(path) {
      // 被接管后重挂页面也不能再 ready:否则会用一个旧 epoch 把 owner 挤掉。
      if (snapshot.readonly) return;
      publish({ ...snapshot, path, ready: true });
      sendReady();
    },

    pageUnmounted(_path) {
      pendingOpenKind = undefined;
      publish({ ...snapshot, ready: false });
      channel.notReady();
    },

    navigate: handleNavigate,

    setPath(path) {
      if (!router.has(path) || path === snapshot.path) return;
      publish({ ...snapshot, path, ready: false });
    },

    lastScreenSession: () => lastScreenSession,

    retainGlobalSurface() {
      globalSurfaceCount += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        globalSurfaceCount = Math.max(0, globalSurfaceCount - 1);
      };
    },

    openTab: activateTab,

    openBrowserTab(url) {
      if (!browserTabAvailable() || sidebarFace === undefined) return false;
      return openTabNow(sidebarFace, 'browser', { params: { url } }) === undefined;
    },

    canOpenBrowserTab() {
      return browserTabAvailable() && sidebarFace !== undefined;
    },

    switchOnScreen,

    canSwitch: () => readOpenSession() !== undefined,

    paths: () => router.paths(),

    dispose() {
      pendingOpenKind = undefined;
      // 等着 sidebarRight 的壳级请求随页面一起结束:留着它们会永远挂着。
      for (const finish of [...sidebarWaiters]) finish(undefined);
      sidebarWaiters.clear();
      detachSidebarRight?.();
      detachSidebarRight = undefined;
      sidebarFace = undefined;
      // 待批准属于这一页:壳没了,那个框也不能再留着等人点。
      resetApproval();
      for (const off of unsubscribeRegistries) off();
      channel.dispose();
      listeners.clear();
      displayListeners.clear();
      viewListeners.clear();
      // 全局面板与会话缓存属于这一页:壳没了,它们不该被下一个壳继承。
      lastScreenSession = undefined;
      globalSurfaceCount = 0;
      if (currentShell === shell) currentShell = undefined;
    },
  };

  /*
   * 注册表在 ready 之后还会变(04/05 在 effect 里挂动作与引擎)。只发一次 ready
   * 会让宿主永久看见一份过期清单;所以订阅两张表,就绪时重发同一路径的 ready。
   * 同一 socket 的同 epoch ready 在宿主侧是原地更新,不会把自己标成 superseded。
   */
  const unsubscribeRegistries = [
    actions.subscribe(() => { if (snapshot.ready) sendReady(); }),
    indicatorEngines.subscribe(() => { if (snapshot.ready) sendReady(); }),
  ];

  currentShell = shell;
  return shell;
}
