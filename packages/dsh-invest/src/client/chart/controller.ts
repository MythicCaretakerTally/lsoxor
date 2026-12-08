// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表控制器的端口(纯类型)。
 *
 * 这一层存在的唯一理由是**把 Vela 关在一个文件里**:React 组件、动作与画线同步都
 * 只依赖这个端口,于是 jsdom 里可以塞进假实现(`tests/client/chart/fake.ts`)把
 * 「动作是否提交、画线是否防抖」测完,而真正画图的那一份(计划 04 后半段)只需要
 * 证明自己满足端口。端口一旦泄漏 Vela 的类型,这条测试路径就断了。
 *
 * `getState()` 是**同步快照**:动作在跑脚本前读它拿 bars。异步读取会把「引擎还没
 * 算完」与「数据还没到」混成同一种等待,而两者的正确响应不同(前者等,后者重试)。
 *
 * 本文件刻意没有运行时代码 —— 契约就是类型。假实现的用例在
 * `tests/client/chart/controller.spec.ts`。
 *
 * @module dsh-invest/client/chart/controller
 */

import type { LocaleId } from '../../shared/locale.ts';
import type { ChartInstrument, Drawing, Study } from '../../shared/document.ts';
import type { IndicatorBar, IndicatorOutput } from '../../shared/indicator/engine.ts';
import type { ChartApi, SymbolSearchContext } from '../../shared/chart-contributions/types.ts';
import type { ChartSymbolSearchPick } from './symbol-search/panel.ts';

/** 原生价格轴的一根刻度（结构类型，刻意不 import Vela）。 */
export interface ChartPriceAxisTick {
  readonly price: number;
  readonly label: string;
  readonly major?: boolean;
}

/** 原生价格轴刻度函数的入参（只声明分时用到的字段）。 */
export interface ChartPriceAxisTickContext {
  readonly mode: string;
  readonly baseline?: number;
  readonly defaults: readonly ChartPriceAxisTick[];
}

/** 原生价格轴刻度函数。 */
export type ChartPriceAxisTicks = (context: ChartPriceAxisTickContext) => readonly ChartPriceAxisTick[] | null;

/** 画布当前的状态快照。 */
export interface ChartState {
  /** 标的,例如 `BINANCE:BTCUSDT`。 */
  symbol: string;
  /** 周期,例如 `60`。 */
  timeframe: string;
  /** 当前已上屏的 K 线;空数组表示「还没有数据」。 */
  bars: IndicatorBar[];
  /** 图上的画线(整块替换的持久形态)。 */
  drawings: Drawing[];
  /** 已挂到图上的脚本指标。 */
  studies?: Study[];
}

/**
 * 状态行。区分 `unavailable` 与 `unresolved` 是因为重试的**对象**不同:
 * 前者重试网络/数据源,后者重试解析(例如宿主没有登记这个 provider)。
 */
export type ChartStatus =
  | { kind: 'loading' }
  | { kind: 'ready'; bars: number }
  | { kind: 'unavailable'; message: string; cause?: 'init' | 'data' | 'timeframe' }
  | { kind: 'unresolved'; symbol: string };

/** 回放状态(与 Vela `replay.state` 同形,但不把 Vela 类型泄漏到页面)。 */
export interface ReplayViewState {
  active: boolean;
  playing: boolean;
  cursorTime: number | null;
  remaining: number;
  nextTime: number | null;
  intervalMs: number;
}

/** 可回放的历史范围。 */
export interface ReplayViewBounds {
  oldest: number;
  newest: number;
}

/** 当前 workspace 布局的展示信息。 */
export interface WorkspaceLayoutInfo {
  id: string;
  label: string;
  rows: number;
  cols: number;
  cells: number;
}

/** 同步种类。 */
export type WorkspaceSyncKind = 'symbol' | 'timeframe' | 'crosshair' | 'viewport' | 'drawings' | 'style';

/** 布局/同步状态的快照。 */
export interface WorkspaceInfo extends WorkspaceLayoutInfo {
  sync: Partial<Record<WorkspaceSyncKind, boolean>>;
}

/**
 * 图表控制器。真实现见 `vela-controller.ts`(计划 04 后半段),测试用假实现见
 * `tests/client/chart/fake.ts`。
 */
export interface ChartController {
  /** 把画布挂进容器。已挂载时再调抛错(两棵画布的清理会互相拆台)。 */
  mount(element: HTMLElement): void;
  /**
   * 跟随宿主切换 Vela 自己的界面语言(菜单/设置/内置指标/画线工具)。
   *
   * 可选:测试替身与旧实现没有它;不在这里重建图 —— 翻译与数字格式由 Vela 原地
   * 重绘,指标、缩放、画线都保留。
   */
  setLocale?(locale: LocaleId): void;
  /** 卸载并释放订阅;幂等(错误边界可能让 cleanup 跑两次)。 */
  destroy(): void;
  /**
   * 重新应用图表贡献(标题/文案这类"应用时才求值"的字段变了)。
   * 可选:测试替身与旧实现没有它。
   */
  refreshContributions?(): void;
  /**
   * 重新投影顶栏动作（`when` 依赖宿主的支持表，表变了要重算）。
   * 可选：测试替身/旧实现没有它。
   */
  refreshActions?(): void;
  /** Vela workspace 的根元素（动作的 `when` 以它为键）；没有时 undefined。 */
  workspaceHost?(): HTMLElement | undefined;
  /** 同步快照。 */
  getState(): ChartState;
  /** 换标的（结构化身份；Vela 串只由实现层派生）。 */
  setSymbol(instrument: ChartInstrument): Promise<void>;
  /**
   * 标的串 → 结构化身份。
   *
   * 可选：测试替身与旧实现没有它。Vela 的扩展面只给串，页面用它把结构交给
   * 下单面板，避免下游再从串里猜 venue/市场。
   */
  instrumentOf?(symbol: string): ChartInstrument | undefined;
  /**
   * 打开核心自己的标的搜索弹窗（与贡献面的 `api.openSymbolSearch` 同一入口）。
   * 可选：测试替身与旧实现没有它。
   * @param pick - 覆盖候选过滤与选中回调（叠加面板用）。
   */
  openSymbolSearch?(query?: string, context?: SymbolSearchContext, pick?: ChartSymbolSearchPick): void;
  /**
   * 把设置里的数据源登记进图表的 provider 表。
   *
   * 幂等;已销毁时是空操作(设置请求可能比页面卸载晚一拍)。页面打开后设置才到、
   * 或用户新加了一个自定义源时用它 —— 注册名就是 venue id。
   */
  ensureProviders(providerIds: readonly string[]): void;
  /**
   * 延迟登记「可浏览」数据源。
   *
   * 与 {@link ensureProviders} 的区别是**时机**：这些源不在当前图上取数，只是为了让
   * 标的搜索能列出它们。立即登记会让 Vela 为每一个源建标的索引（一次目录请求），
   * 几十个源同时打上游会把当前图的 history 挤进出站队列。这里先记下，等首屏 bar
   * 落地后再登记；用户提前打开搜索时也会立刻登记。
   */
  /** 换周期。 */
  setTimeframe(timeframe: string): Promise<void>;
  /**
   * 换画法(`candles` / `line` / `dsh-intraday` …)。
   *
   * 可选：假控制器不需要它；显示层动作(`chart.open_intraday`)要把页面上的图
   * 跟到文档，走与用户点顶栏同一个入口。
   */
  setPriceStyle?(style: string): void;
  /**
   * 换原生价格轴的刻度函数（结构上与 Vela 的 `priceAxisTicks` 同形）。
   *
   * 可选：假控制器不需要它；分时用它把右侧价格轴换成涨跌幅。
   */
  setPriceAxisTicks?(ticks: ChartPriceAxisTicks | null): void;

  /** 把可见范围收到最近一场（分时进场的 1D 取景）。 */
  fitVisibleRange?(): void;

  /** 分时里隐藏原生 OHLC 状态行（workspace cell 的 statuslineParts）。 */
  setStatuslineOhlc?(visible: boolean): void;

  /** 分时里锁住/恢复平移、缩放、触摸滑动与键盘导航。 */
  setInteractionLock?(locked: boolean): void;
  /** 在当前 bars 上跑脚本;`signal` 用于活动 cell 变了以后取消在途校验。 */
  runScript(source: string, opts?: { last?: number; signal?: AbortSignal; inputs?: Record<string, unknown> }): Promise<IndicatorOutput>;
  /** 把脚本指标挂到图上(带 inputs)。 */
  addStudy(study: Study): Promise<void>;
  /** 改一条已挂脚本的输入;由面板在应用与恢复时调用。 */
  setStudyInputs?(id: string, inputs: Record<string, unknown>): Promise<void>;
  /** 当前活动 cell 的 id;还没挂载时 null。 */
  activeCellId(): string | null;
  /** 当前图表的 ChartApi；图表 Agent 动作执行时用。 */
  agentApi?(): ChartApi | undefined;
  /** 换掉一条脚本指标的源码;同一行原地重跑。 */
  updateStudySource(id: string, source: string): Promise<void>;
  /** 按画布上的 handle id 摘掉一条指标;不存在时是空操作。 */
  removeStudy(id: string): Promise<void>;
  /** 订阅画线变化;返回取消订阅。 */
  onDrawingsChange(callback: (drawings: Drawing[]) => void): () => void;
  /** 当前画线。 */
  drawings(): Drawing[];
  /**
   * 把文档里的画线铺到图上。**不**触发 `onDrawingsChange`:否则「读文档 → 铺图 →
   * 被当成用户改动 → 写回」会形成一次无意义的新版本。
   */
  setDrawings(drawings: Drawing[]): void;
  /** 订阅状态行;返回取消订阅。 */
  onStatus(callback: (status: ChartStatus) => void): () => void;
  /** 当前图表的 PNG data URL;渲染器不支持时为 null。 */
  screenshot(): string | null;
  /** 重新拉一次当前标的/周期(状态行的「重试」)。 */
  retry(): void;
  /** 可回放的历史范围;数据还没到时 null。 */
  replayBounds(): ReplayViewBounds | null;
  /** 当前回放状态。 */
  replayState(): ReplayViewState;
  /** 从最早可回放的 bar 开始(或重定位)。 */
  replayStart(): Promise<void>;
  /** 前进一步。 */
  replayStep(): void;
  /** 播放;intervalMs 缺省用上次速度。 */
  replayPlay(intervalMs?: number): void;
  /** 暂停。 */
  replayPause(): void;
  /** 退出回放。 */
  replayStop(): void;
  /** 显示/隐藏 Vela 自带的回放水印。 */
  setReplayWatermark(visible: boolean): void;
  /** 整个 workspace 的可持久化状态(多 cell / 布局 / 同步)。 */
  getWorkspaceState(): unknown;
  /** 每个 cell 的结构化标的(键是 cell id)；与 Vela 状态一起落盘。 */
  workspaceInstruments(): Readonly<Record<string, ChartInstrument>>;
  /** 当前布局/同步快照。 */
  workspaceInfo(): WorkspaceInfo;
  /** 切换布局;id 可以是 `1`/`2h`/`g2x2` 等。 */
  setLayout(id: string): void;
  /** 应用一份保存的 workspace 状态(切换工作区)。 */
  applyWorkspaceState(state: unknown): void;
  /** 应用一份动态布局(自定义 4×4 选择)。 */
  setLayoutDefinition(def: import('@luxalgo/vela/workspace').LayoutDefinition): void;
  /** 改一种同步开关。 */
  setSync(kind: WorkspaceSyncKind, enabled: boolean): void;
}
