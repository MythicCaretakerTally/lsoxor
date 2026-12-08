/**
 * Vela 的宿主扩展:顶层工具按钮 + 右侧面板。
 *
 * 这些能力属于 **Vela 的 contribution 面**(`registerWidgetAction` /
 * `registerSidePanel`),不是核心库自带的按钮。注册必须发生在 workspace 构造之前
 * (`refreshActions` 只补晚注册的按钮,面板按钮的初始投影仍以构造时为准),所以入口
 * 由 `createVelaController` 在 `new VelaWorkspace` 之前调用一次。
 *
 * @module dsh-invest/client/chart/extensions
 */

import {
  registerIcon,
  registerLegendAction,
  registerNativeIndicator,
  registerSidePanel,
  registerWidgetAction,
  registerWidgetAttachment,
  type SidePanelDescriptor,
  type WidgetContext,
} from '@luxalgo/vela/plugin';
import { reportToHost } from '../diagnostics.ts';
import { openOutbox } from '../outbox/open.ts';
import { createCatalogApi } from '../catalog-api.ts';
import { instrumentRefKey, velaSymbolOf } from '../../shared/invest/identity.ts';
import {
  Bell,
  CalendarCheck,
  CalendarClock,
  CalendarRange,
  CandlestickChart,
  ChevronLeft,
  CodeXml,
  History,
  LayoutGrid,
  List,
  LoaderCircle,
  Newspaper,
  PanelRight,
  Pause,
  Pencil,
  Play,
  Radio,
  RotateCcw,
  Search,
  Settings,
  SkipForward,
  Square,
  TriangleAlert,
  X,
  createElement as lucideElement,
} from 'lucide';
import type { LayoutDefinition } from '@luxalgo/vela/workspace';
import type { DropdownMenu, MenuItemDescriptor } from '@luxalgo/vela-ui/dropdown-menu';
import { registerLayoutPresets } from './layout-presets.ts';
import { ensureVelaLocales, VELA_MESSAGES } from './vela-locale.ts';
import { chartContributionRegistry } from './contributions/registry.ts';
import { hostSupportsIntraday, intradayContextOf } from './intraday-entry.ts';
import { readPreviousCloseOf } from './previous-close.ts';
import { INTRADAY_PRICE_STYLE, intradayPriceAxisTicks } from './intraday-vela.ts';
import { sessionAt } from '../../shared/venue-session.ts';
import { predictionPanelContribution } from './prediction-panel.ts';
import { predictionOverlayContribution } from './prediction-overlay.ts';
import { venueOfChartSymbol } from './prediction.ts';
import { hostVenueIsPrediction } from './host-provider.ts';
import { withSessionHeader } from '../session.ts';
import { getShell } from '../shell.ts';
import type { ChartInstrument } from '../../shared/document.ts';
import type { PinePanelHost, PinePanelState, PineTab } from './pine-panel/types.ts';
import { mountPinePanel } from './pine-panel/view.ts';
import type { ChartApi } from '../../shared/chart-contributions/types.ts';
import { mountOrderPanel, type OrderPanelContext } from './order-panel.ts';
import { mountStockDetailPanel, type StockDetailChart } from './stock-detail-panel.ts';
import type { DetailSection } from '../../shared/detail.ts';
import { currentWatchlistPanelView } from '../invest/panel-host.ts';
import {
  candleOverlayDescriptor,
  mountCandleOverlayPanel,
  type CandleOverlayChart,
  type CandleOverlayPickRequest,
} from './candle-overlay.ts';
import { basicSetup } from 'codemirror';
import { StreamLanguage } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import type { Vela } from '@luxalgo/vela';

/** 面板 id —— 页面/动作只认这些字符串。 */
export const VELA_PANELS = {
  // 新面里它由贡献 id `dsh-invest:watchlist` 派生（`:` → `--`）。不再保留旧 id。
  watchlist: 'dsh-invest--watchlist',
  orders: 'dsh-invest-orders',
  pine: 'dsh-invest-pine',
  detail: 'dsh-invest-stock-detail',
  overlay: 'dsh-invest-overlay',
} as const;

/** 面板 id 的类型。 */
export type VelaPanelId = (typeof VELA_PANELS)[keyof typeof VELA_PANELS];

/**
 * 核心自己登记的面板（Vela 的描述符没有 `when`，可见性靠登记/撤销切换）。
 *
 * 描述符留着是为了撤销之后还能原样装回去；`dispose` 为空表示当前隐藏。
 */
const corePanels = new Map<string, { readonly desc: SidePanelDescriptor; dispose?: () => void }>();

/**
 * 登记一块核心侧栏面板；默认可见。
 * @param desc - 面板描述符。
 */
function definePanel(desc: SidePanelDescriptor): void {
  corePanels.set(desc.id, { desc, dispose: registerSidePanel(desc) });
}

/**
 * 显示/隐藏一块核心侧栏面板。
 *
 * 撤销登记会让 Vela 的 dock 在下一次 `refreshActions` 时把整块面板（包括正在
 * 打开的那一扇）一起销毁 —— 这正是「不适用就不显示」，而不是显示一个点开才知道
 * 不能用的按钮。调用方负责在变化后重投影：`workspace.refreshActions()`。
 * @param id - `VELA_PANELS` 里的面板 id。
 * @param visible - 是否显示。
 * @returns 可见性真的变了；调用方据此决定要不要重投影。
 */
export function setVelaPanelVisible(id: VelaPanelId, visible: boolean): boolean {
  const entry = corePanels.get(id);
  if (entry === undefined) return false;
  if (visible === (entry.dispose !== undefined)) return false;
  if (visible) {
    entry.dispose = registerSidePanel(entry.desc);
  } else {
    entry.dispose?.();
    entry.dispose = undefined;
  }
  return true;
}

/** chart.json 里 dsh-invest 自己的扩展状态。 */
export interface DshInvestExtensions {
  pine?: {
    draft?: string;
    updatedAt?: number;
    tabs?: PineTab[];
    activeId?: string;
    drawer?: PinePanelState['drawer'];
    panelHeight?: number;
  };
  watchlist?: {
    pins?: Array<{ provider: string; ticker: string; label: string }>;
  };
  /** 标的详情面板的持久化 UI 状态（按 chart 文档记住）。 */
  detail?: {
    activeTab?: DetailSection;
  };
  /** 自定义 4×4 布局的几何;重新打开页面时先注册再恢复状态。 */
  customLayout?: LayoutDefinition;
  /** 本地保存的 workspace 快照(布局/多 cell)。 */
  workspaceLayouts?: Array<{
    id: string;
    name: string;
    updatedAt: number;
    state: unknown;
  }>;
}

/** 页面提供给扩展的文档/设置桥;扩展不直接碰 chart.json 路由。 */
export interface VelaExtensionsBridge {
  /** 读 dshInvest 扩展状态。 */
  read(): Promise<{ extensions: DshInvestExtensions; revision: number }>;
  /** 读-改-写一次扩展状态;内部负责 revision/CAS。 */
  update(mutator: (current: DshInvestExtensions) => DshInvestExtensions): Promise<void>;
  /** 回放条调速写回 settings.json。 */
  saveReplayInterval(intervalMs: number): void;
  /** 脚本指标源码更新后,把画布上的 studies 写回 chart.json。 */
  persistStudies?(): void;
  /** 立即冲刷挂起的 studies 写入;面板应用后等它完成再 commit。 */
  persistStudiesNow?(): Promise<void>;
  /**
   * 用前端 pine 引擎在当前图上跑一遍脚本,确认编译/运行通过。
   * 面板在应用前 await 它,失败就不碰画布。
   */
  validateScript?(
    source: string,
    signal?: AbortSignal,
  ): Promise<{ ok: true } | { ok: false; message: string }>;
  /** 当前语言,用于扩展文案。 */
  locale(): 'zh' | 'en';
  /**
   * 打开核心的标的搜索，并把候选交给调用方过滤（叠加面板用）。
   * 缺席时面板只报「标的选择不可用」，不退回 Vela 自己那份全量索引。
   */
  openSymbolSearch?(request: CandleOverlayPickRequest): boolean;
  /**
   * 登记一个 venue 的图表 provider。图只注册「文档里出现过的标的 + 当前标的」的源，
   * 叠加另一只别的源的票时必须显式补一次，否则 Vela 解析不到它。
   */
  ensureProvider?(venue: string): void;
  /**
   * 标的串 → 结构化身份。Vela 的扩展面只给 ticker 串，页面手里有
   * `knownInstruments`；下单面板拿到结构就不必再从串里猜 venue/市场。
   */
  instrumentOf?(symbol: string): ChartInstrument | undefined;
  /** 面板宿主端口;页面就绪后装配。 */
  pine?: PinePanelHost;
}

/** 当前页面的桥;没有页面时扩展仍可注册,只是不持久化。 */
let bridge: VelaExtensionsBridge | undefined;

/** 页面挂载/卸载时安装桥。 */
export function configureVelaExtensions(next: VelaExtensionsBridge | undefined): void {
  bridge = next;
}

/** 取桥,没有就返回 undefined。 */
function bridgeOf(): VelaExtensionsBridge | undefined {
  return bridge;
}

/** 页面接线测试用:读当前桥。 */
export function currentVelaExtensionsBridge(): VelaExtensionsBridge | undefined {
  return bridge;
}

/** 取 Pine 面板宿主;没有页面时返回 undefined。 */
export function pinePanelHostOf(): PinePanelHost | undefined {
  return bridge?.pine;
}

/** 中英二选一。 */
function copy(zh: string, en: string): string {
  return bridge?.locale() === 'en' ? en : zh;
}

/** 已经装过吗:同一页面里重复构造 workspace 不该重复注册。 */
let installed = false;

/** 本页有没有脚本引擎（Pine）：没有它就不存在可回测的策略，Pine 面板也加不进指标。 */
let scriptsEnabled = true;

/** `WidgetContext` 的公开类型还没补上 replay,但文档/运行时给了它;这里按形状取。 */
interface ReplayContext {
  readonly state: {
    readonly active: boolean;
    readonly playing: boolean;
    readonly cursorTime: number | null;
    readonly remaining: number;
    readonly intervalMs: number;
  };
  readonly bounds: { readonly first: number; readonly last: number } | null;
  start(opts: { from: number }): Promise<void>;
  step(): boolean;
  play(intervalMs?: number): void;
  pause(): void;
  stop(): void;
  on(event: string, handler: (payload?: { reason?: string }) => void): () => void;
}

/** 回放条的默认值;设置页保存后由页面推进来。 */
let replayDefaults = { intervalMs: 1000, autoPlay: false };

/** 更新回放默认值。 */
export function configureVelaReplay(next: { intervalMs: number; autoPlay: boolean }): void {
  replayDefaults = { ...next };
}

/** 回放的界面阶段;Vela 的 state 只有 active/playing,loading/error 是宿主补的。 */
type ReplayPhase = 'idle' | 'selecting-start' | 'selecting-end' | 'ready' | 'loading' | 'paused' | 'playing' | 'finished' | 'error';

/** 共享的回放界面状态。 */
const replayUi: { phase: ReplayPhase; error?: string; lastFrom?: number } = { phase: 'idle' };
const replayUiSubs = new Set<() => void>();

/** 当前选择的区间;结束时间是宿主侧停止点,Vela 没有原生 end 参数。 */
const replayRange: { start?: number; end?: number } = {};

/** 区间选择的 timeline mark id。 */
const RANGE_START_MARK = 'dsh-invest-replay-start';
const RANGE_END_MARK = 'dsh-invest-replay-end';

/** 顶栏 Replay 按钮;状态变化时同步图标和 aria-label。 */
let topbarReplayButton: HTMLButtonElement | undefined;

/** 找到顶栏 Replay 按钮(第一次运行时)。 */
function topbarReplay(): HTMLButtonElement | undefined {
  if (topbarReplayButton?.isConnected === true) return topbarReplayButton;
  const labels = [copy('回放', 'Replay'), '回放', 'Replay'];
  topbarReplayButton = labels
    .map((label) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`))
    .find((button): button is HTMLButtonElement => button !== null);
  return topbarReplayButton;
}

/** 顶栏图标状态。 */
function replayIconFor(phase: ReplayPhase): unknown {
  if (phase === 'selecting-start' || phase === 'selecting-end') return CalendarRange;
  if (phase === 'ready') return CalendarCheck;
  if (phase === 'loading') return LoaderCircle;
  if (phase === 'paused' || phase === 'playing') return Pause;
  if (phase === 'finished') return RotateCcw;
  if (phase === 'error') return TriangleAlert;
  return History;
}

/** 更新并通知回放条。 */
function setReplayUi(phase: ReplayPhase, error?: string): void {
  replayUi.phase = phase;
  replayUi.error = error;
  const button = topbarReplay();
  if (button !== undefined) {
    button.replaceChildren(icon(replayIconFor(phase)));
    const active = phase !== 'idle';
    button.setAttribute('aria-label', active ? copy('停止回放', 'Stop replay') : copy('回放', 'Replay'));
    button.title = active ? copy('停止回放', 'Stop replay') : copy('回放', 'Replay');
    button.dataset['replayState'] = phase;
  }
  for (const cb of [...replayUiSubs]) cb();
}

/** 开始回放;loading/error 都由这里统一收口。 */
async function startReplay(ctx: WidgetContext, from: number, end?: number): Promise<void> {
  const replay = replayOf(ctx);
  replayUi.lastFrom = from;
  replayRange.start = from;
  replayRange.end = end;
  setReplayUi('loading');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      replay.start({ from }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { reject(new Error(copy('回放历史加载超时。', 'Replay history timed out.'))); }, 10_000);
      }),
    ]);
    if (replay.state.remaining === 0) {
      setReplayUi('finished');
      return;
    }
    if (replayDefaults.autoPlay) {
      replay.play(replayDefaults.intervalMs);
      setReplayUi('playing');
    } else {
      setReplayUi('paused');
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setReplayUi('error', message);
    ctx.toast(message, 'error');
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** 取 context 上的 replay。 */
function replayOf(ctx: WidgetContext): ReplayContext {
  return (ctx as unknown as { replay: ReplayContext }).replay;
}

/** 取 context 上的 replay；拿不到时返回 undefined（部分壳/替身不提供它）。 */
function replayMaybe(ctx: WidgetContext): ReplayContext | undefined {
  try {
    return replayOf(ctx) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * 这张图现在有没有可回放的历史。
 *
 * Vela 的 `bounds` 在数据到屏之前是 null；这时点「从此刻回放」只会换来一句
 * 错误提示。顶栏按钮不拿它做门（首帧数据是异步到的，藏掉会让入口闪），
 * 「面板」菜单与右键菜单是打开时现算的，可以精确判断。
 * @param ctx - 顶栏动作上下文。
 * @returns 有可回放区间时为 true。
 */
function replayCanStart(ctx: WidgetContext): boolean {
  const replay = replayMaybe(ctx);
  if (replay === undefined) return false;
  try {
    return replay.bounds !== null;
  } catch {
    return false;
  }
}

/**
 * 「面板」菜单里的回放行此刻该不该出现。
 *
 * 与顶栏按钮不同：顶栏按钮在数据到屏前也在（点它最多换来一句「没有可回放的历史」），
 * 而菜单是打开时现算的，这里可以按当前历史精确判断。进入选择/回放之后仍要出现 ——
 * 那一行承担「停止并回到实时」。
 * @param ctx - 顶栏动作上下文。
 * @returns 是否显示。
 */
function replayEntryVisible(ctx: WidgetContext): boolean {
  if (replayUi.phase !== 'idle') return true;
  return replayCanStart(ctx);
}

/**
 * 当前标的是不是预测市场（按 venue 的市场声明）。
 *
 * 优先读结构化身份里的 venue；没有身份时才回退到标的串里的 provider 段。
 * @param api - 当前图表 api。
 * @returns 是预测市场时为 true。
 */
function isPredictionChart(api: ChartApi): boolean {
  const venue = api.instrument?.venue ?? venueOfChartSymbol(api.symbol);
  return venue !== '' && hostVenueIsPrediction(venue);
}

/** 自选面板要展示的一只标的。 */
interface WatchlistSymbol {
  readonly ticker: string;
  readonly venue: string;
  /** 规范市场键；图表换标的要带下去。 */
  readonly market?: string;
  /** Vela 认的标的键:`VENUE:TICKER`；市场轴不在串里。 */
  readonly symbol: string;
  /** 文档条目的对齐键(`instrumentRefKey`),与 `/watchlist/quotes` 回包同规则。 */
  readonly key: string;
}

/**
 * 从核心宿主读当前工作区的真实自选。
 *
 * 图表页和自选 tab 用的是**同一份** `/dsh-invest/watchlist` 文档:侧栏不再退回
 * 硬编码 demo 标的,读不到就明确失败,而不是拿一串看起来像自选的东西顶上。
 * @returns 去重后的标的(保留文档顺序)。
 */
async function readWatchlistSymbols(): Promise<WatchlistSymbol[]> {
  const response = await fetch('/dsh-invest/watchlist', { headers: withSessionHeader() });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json() as {
    document?: {
      items?: Array<{ venue?: unknown; ticker?: unknown; market?: unknown }>;
    };
  };
  const items = payload.document?.items;
  if (!Array.isArray(items)) throw new Error('watchlist response has no document.items');
  const seen = new Set<string>();
  const symbols: WatchlistSymbol[] = [];
  for (const item of items) {
    const venue = typeof item.venue === 'string' ? item.venue.trim() : '';
    const ticker = typeof item.ticker === 'string' ? item.ticker.trim() : '';
    if (venue === '' || ticker === '') continue;
    const market = typeof item.market === 'string' && item.market.trim() !== '' ? item.market.trim() : undefined;
    const ref = { venue, ticker, ...(market === undefined ? {} : { market }) };
    const key = instrumentRefKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    symbols.push({
      ticker,
      venue,
      ...(market === undefined ? {} : { market }),
      symbol: velaSymbolOf(ref),
      key,
    });
  }
  return symbols;
}

/** 读取自选分组，行内星标的分组下拉用。 */
async function readWatchlistGroups(): Promise<readonly { id: string; label: string }[]> {
  const response = await fetch('/dsh-invest/watchlist', { headers: withSessionHeader() });
  if (!response.ok) return [];
  const payload = await response.json() as {
    document?: { groups?: Array<{ id?: unknown; name?: unknown }> };
  };
  const groups = payload.document?.groups;
  if (!Array.isArray(groups)) return [];
  return groups.flatMap((group) => {
    if (typeof group.id !== 'string' || group.id === '') return [];
    return [{ id: group.id, label: typeof group.name === 'string' && group.name !== '' ? group.name : group.id }];
  });
}

/** 自选写入行:结构化字段 + 可选显示名。 */
export interface WatchlistTargetInput {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly name?: string;
}

/**
 * 往当前工作区的自选里写一批结构化标的。读 revision 与第一个分组,用 CAS 的
 * add op 写入;失败只回 false,不在这里弹错。
 * @param entries - 结构化条目(venue/ticker/market/name)。
 * @param groupId - 目标分组;缺省取文档里的第一个分组。
 * @returns 是否写入成功。
 */
async function addWatchlistSymbols(
  entries: readonly WatchlistTargetInput[],
  groupId?: string,
): Promise<boolean> {
  const headers = withSessionHeader();
  try {
    const read = await fetch('/dsh-invest/watchlist', { headers });
    if (!read.ok) return false;
    const payload = await read.json() as {
      revision?: unknown;
      document?: { revision?: unknown; groups?: Array<{ id?: unknown }> };
    };
    const revision = typeof payload.revision === 'number'
      ? payload.revision
      : typeof payload.document?.revision === 'number' ? payload.document.revision : undefined;
    const fallbackGroupId = payload.document?.groups?.find((group) => typeof group.id === 'string' && group.id !== '')?.id;
    const targetGroupId = groupId ?? fallbackGroupId;
    if (typeof revision !== 'number' || typeof targetGroupId !== 'string') return false;
    if (entries.length === 0) return false;
    const items = entries.map((entry) => ({
      venue: entry.venue,
      ticker: entry.ticker,
      ...(entry.market === undefined || entry.market === '' ? {} : { market: entry.market }),
      ...(entry.name === undefined || entry.name.trim() === '' ? {} : { name: entry.name.trim() }),
      groupId: targetGroupId,
    }));
    const write = await fetch('/dsh-invest/watchlist', {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ baseRevision: revision, ops: [{ kind: 'add', items }] }),
    });
    return write.ok;
  } catch {
    return false;
  }
}

/** 图例「看源码」→ 面板:同一个 Vela widget 内的事件,detail 是 study id。 */
const PINE_SOURCE_EVENT = 'dsh-invest:pine-source';

/** 一个元素。 */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 把 Lucide 图标节点渲染成注册表要的 SVG 字符串。 */
function iconMarkup(node: unknown): string {
  const svg = lucideElement(node as Parameters<typeof lucideElement>[0]);
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  return svg.outerHTML;
}

/** 一个 DOM 里的 Lucide 图标。 */
function icon(node: unknown): SVGSVGElement {
  const svg = lucideElement(node as Parameters<typeof lucideElement>[0]) as SVGSVGElement;
  svg.classList.add('dsh-invest-ext-icon');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  return svg;
}

/** 一个图标按钮。 */
function iconButton(node: unknown, label: string, onClick: () => void): HTMLButtonElement {
  const nodeButton = button('', onClick);
  nodeButton.append(icon(node));
  nodeButton.title = label;
  nodeButton.setAttribute('aria-label', label);
  return nodeButton;
}

/** 一个按钮。 */
function button(label: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', 'dsh-invest-ext-button', label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

/** 面板正文的统一容器。 */
function panelBody(body: HTMLElement): HTMLElement {
  body.classList.add('dsh-invest-ext-panel');
  return body;
}

/** 一条状态文本。 */
function statusLine(): HTMLParagraphElement {
  const node = el('p', 'dsh-invest-ext-status');
  return node;
}

/** Pine 的轻量高亮:没有社区 grammar 时,按词法给编辑器着色。 */
const pineLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.match(/\/\/.*/)) return 'comment';
    if (stream.match(/"(?:[^"\\]|\\.)*"/)) return 'string';
    if (stream.match(/\b(?:indicator|strategy|plot|plotshape|plotchar|plotcandle|hline|fill|if|else|for|while|switch|var|varip|input|export|import|type|method|library)\b/)) return 'keyword';
    if (stream.match(/\b(?:open|high|low|close|volume|time|na|ta|math|str|request|barstate|syminfo|color|line|label|box|table|array|matrix|map)\b/)) return 'variableName.special';
    if (stream.match(/\b(?:true|false)\b/)) return 'bool';
    if (stream.match(/\b\d+(?:\.\d+)?\b/)) return 'number';
    if (stream.match(/[+\-*/%<>=!?:]+/)) return 'operator';
    stream.next();
    return null;
  },
});

/** 编辑器主题:颜色全部走宿主令牌,透明背景让它融进面板。 */
const pineTheme = EditorView.theme({
  '&': { backgroundColor: 'transparent', color: 'var(--dsw-alias-label-primary, inherit)', fontSize: '12px' },
  '.cm-content': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    lineHeight: '1.6',
  },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--dsw-alias-label-tertiary, #8a8f98)', border: 'none' },
  '&.cm-focused': { outline: 'none' },
  '.cm-keyword': { color: 'var(--dsw-alias-brand-primary, #2962ff)', fontWeight: '600' },
  '.cm-string': { color: 'var(--dsw-alias-state-success-primary, #089981)' },
  '.cm-number': { color: 'var(--dsw-alias-state-warn-primary, #b26a00)' },
  '.cm-bool': { color: 'var(--dsw-alias-state-warn-primary, #b26a00)' },
  '.cm-comment': { color: 'var(--dsw-alias-label-tertiary, #8a8f98)', fontStyle: 'italic' },
  '.cm-variableName': { color: 'var(--dsw-alias-label-primary, inherit)' },
  '.cm-special': { color: '#8b5cf6' },
  '.cm-variableName.cm-special': { color: '#8b5cf6' },
  '.cm-operator': { color: 'var(--dsw-alias-label-secondary, #6b7280)' },
  '.cm-activeLine': { backgroundColor: 'rgba(127, 127, 127, 0.08)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'rgba(41, 98, 255, 0.25)',
  },
});

/** 代码编辑器的初始脚本。 */
const DEFAULT_PINE = [
  '//@version=6',
  '// 双均线策略示例：快线上穿慢线开多，下穿平仓。',
  '// 修改参数后点右上角 Run，脚本和参数会一起应用并生成回测。',
  'strategy("双均线示例", overlay=true, initial_capital=100000)',
  '',
  'fastLength = input.int(10, "快线周期", minval=1, group="均线")',
  'slowLength = input.int(30, "慢线周期", minval=1, group="均线")',
  'fast = ta.sma(close, fastLength)',
  'slow = ta.sma(close, slowLength)',
  '',
  'if ta.crossover(fast, slow)',
  '    strategy.entry("L", strategy.long)',
  'if ta.crossunder(fast, slow)',
  '    strategy.close("L")',
].join('\n');

/** datetime-local 需要的本地时间字符串。 */
function toLocalInput(time: number): string {
  const date = new Date(time);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 注册面板/按钮;只在第一次调用时生效。 */
/** 页面监听这个事件打开宿主布局菜单(Vela topbar 的布局按钮发出)。 */
export const OPEN_LAYOUT_EVENT = 'dsh-invest:open-layout';

/** 下单面板要求页面打开「设置 → 交易账户」。 */
export const OPEN_TRADING_SETTINGS_EVENT = 'dsh-invest:open-trading-settings';

/** 顶栏的「回测」按钮要求页面打开回测对话框。 */

/**
 * 打开设置（通用页）。
 *
 * 标签条宿主把「设置」按钮放在共享 header 里，而对话框状态在 `ChartPage` 内部 ——
 * 用窗口事件把它接起来，避免为了让一个按钮跨组件去提升整棵状态。
 */
export const OPEN_CHART_SETTINGS_EVENT = 'dsh-invest:open-chart-settings';

/** 最近一次挂载的「面板打开时该做什么」；重挂时由新 mount 覆盖。 */
let watchlistOnShown: (() => void) | undefined;

/**
 * 详情页/图表页的 Vela 设置按钮:topbar action,不依赖整包扩展。
 *
 * 详情图必须用**绑定到本图**的 run:Vela 的全局 action context 在某些壳里取不到
 * 内嵌详情图的 active cell,点击会落到别的图表上(设置窗在不可见的图上打开)。
 * 传 `run` 时调用方闭包自己的 chart;不传时才是全局默认。
 */
let settingsIconInstalled = false;
const installedSettingsActions = new Set<string>();

let drawIconInstalled = false;
const installedDrawActions = new Set<string>();

/** 详情图的「显示画线工具栏/撤销重做」开关 action;按钮固定右上角。 */
export function installVelaDrawToolsAction(options: {
  readonly id: string;
  readonly run: (ctx: WidgetContext) => void;
}): () => void {
  ensureVelaLocales();
  if (!drawIconInstalled) {
    drawIconInstalled = true;
    registerIcon('dsh-draw-tools', iconMarkup(Pencil));
  }
  if (installedDrawActions.has(options.id)) return () => { /* 已注册 */ };
  installedDrawActions.add(options.id);
  const dispose = registerWidgetAction({
    id: options.id,
    target: 'topbar',
    label: VELA_MESSAGES.drawTools,
    icon: 'dsh-draw-tools',
    iconOnly: true,
    align: 'right',
    order: 11,
    run: (ctx: WidgetContext) => { options.run(ctx); },
  });
  return () => {
    installedDrawActions.delete(options.id);
    dispose();
  };
}

let intradayActionInstalled = false;

/** 进入分时前记下的 style/timeframe，退出时恢复。按 host 隔离。 */
const INTRADAY_PREVIOUS = new WeakMap<HTMLElement, { readonly style: string; readonly timeframe: string }>();

/** 进入分时：切 style + 1m，异步取昨收后把右侧原生轴换成涨跌幅。 */
function enterIntraday(ctx: WidgetContext): void {
  INTRADAY_PREVIOUS.set(ctx.host, { style: ctx.priceStyle, timeframe: ctx.timeframe });
  ctx.setPriceStyle(INTRADAY_PRICE_STYLE);
  ctx.setTimeframe('1');
  intradayContextOf(ctx.host)?.setStatuslineOhlc?.(false);
  intradayContextOf(ctx.host)?.setInteractionLock?.(true);
  // 1m 数据到屏后收景到最近一场；没有公开的「等这次 setMarket 完成」回调。
  const context = intradayContextOf(ctx.host);
  const session = context?.clock === undefined ? undefined : sessionAt(context.clock, Date.now());
  window.setTimeout(() => {
    try {
      if (session === undefined) ctx.chart.setVisibleRangePreset('1D');
      else ctx.chart.setVisibleRange({ from: session.start, to: session.end });
    } catch {
      // 数据还没到。
    }
  }, 600);
  if (context === undefined) return;
  void (async () => {
    try {
      const previousClose = await readPreviousCloseOf(context.subject.venue, context.subject.ticker, context.clock, {
        ...(context.subject.market === undefined ? {} : { market: context.subject.market }),
        ...(context.subject.type === undefined ? {} : { type: context.subject.type }),
      });
      if (ctx.priceStyle !== INTRADAY_PRICE_STYLE) return;
      ctx.chart.renderer.set('priceAxisTicks', intradayPriceAxisTicks(previousClose));
    } catch {
      // 取不到昨收就保留原生价格刻度；分时线仍有 host provider 带的 prevClose。
    }
  })();
}

/** 退出分时：清掉百分比刻度，恢复进入前的 style/timeframe。 */
function exitIntraday(ctx: WidgetContext): void {
  const previous = INTRADAY_PREVIOUS.get(ctx.host);
  intradayContextOf(ctx.host)?.setStatuslineOhlc?.(true);
  intradayContextOf(ctx.host)?.setInteractionLock?.(false);
  ctx.chart.renderer.set('priceAxisTicks', null);
  ctx.setPriceStyle(previous !== undefined && previous.style !== INTRADAY_PRICE_STYLE ? previous.style : 'candles');
  if (previous !== undefined) ctx.setTimeframe(previous.timeframe);
}

/**
 * 顶栏「分时 / K线」动作：主图与详情图都要装。
 *
 * 只注册一次（Vela 的注册表按 id last-wins）。`when` 只查宿主支持表与当前
 * priceStyle，不解析 ctx.symbol；分时的「模式」就是 priceStyle + 1m。
 * @returns 撤销函数；已装过时是空操作。
 */
export function installVelaIntradayAction(): () => void {
  ensureVelaLocales();
  if (intradayActionInstalled) return () => { /* 已注册 */ };
  intradayActionInstalled = true;
  const disposeEnter = registerWidgetAction({
    id: 'dsh-invest.intraday',
    target: 'topbar',
    label: VELA_MESSAGES.intraday,
    align: 'left',
    order: -5,
    mobile: 'menu',
    when: (ctx: WidgetContext) => hostSupportsIntraday(ctx.host) && ctx.priceStyle !== INTRADAY_PRICE_STYLE,
    run: (ctx: WidgetContext) => { enterIntraday(ctx); },
  });
  const disposeExit = registerWidgetAction({
    id: 'dsh-invest.kline',
    target: 'topbar',
    label: VELA_MESSAGES.intradayKline,
    align: 'left',
    order: -5,
    mobile: 'menu',
    when: (ctx: WidgetContext) => ctx.priceStyle === INTRADAY_PRICE_STYLE,
    run: (ctx: WidgetContext) => { exitIntraday(ctx); },
  });
  return () => {
    intradayActionInstalled = false;
    disposeEnter();
    disposeExit();
  };
}

/**
 * 详情页/图表页的 Vela 设置按钮:topbar action,不依赖整包扩展。
 *
 * 详情图必须用**绑定到本图**的 run:Vela 的全局 action context 在某些壳里取不到
 * 内嵌详情图的 active cell,点击会落到别的图表上(设置窗在不可见的图上打开)。
 * 传 `run` 时调用方闭包自己的 chart;不传时才是全局默认。
 */
export function installVelaSettingsAction(options: {
  readonly id?: string;
  readonly run?: () => void;
} = {}): () => void {
  ensureVelaLocales();
  if (!settingsIconInstalled) {
    settingsIconInstalled = true;
    registerIcon('dsh-settings', iconMarkup(Settings));
  }
  const id = options.id ?? 'dsh-invest.chart-settings';
  if (installedSettingsActions.has(id)) return () => { /* 已注册 */ };
  installedSettingsActions.add(id);
  const dispose = registerWidgetAction({
    id,
    target: 'topbar',
    label: VELA_MESSAGES.settings,
    icon: 'dsh-settings',
    iconOnly: true,
    align: 'right',
    order: 10,
    ...(options.run === undefined
      ? { run: (ctx: WidgetContext) => { ctx.chart.renderer.openSettings(); } }
      : { run: () => { options.run?.(); } }),
  });
  return () => {
    installedSettingsActions.delete(id);
    dispose();
  };
}

/**
 * 顶栏「面板」按钮:窄档把面板开关、截图、画线工具、回放、布局收进一个菜单。
 *
 * 按钮显示面板图标 + 「面板」文字(图标不认识这个入口);菜单项自己按 `ctx` 现算,
 * 所以面板增删、语言切换都跟着走。按钮的显隐由样式表的容器查询控制,必须和下面的
 * 两个阈值一致。
 */
export function installVelaMoreAction(options: {
  readonly id: string;
  readonly run: (ctx: WidgetContext) => void;
}): () => void {
  ensureVelaLocales();
  return registerWidgetAction({
    id: options.id,
    target: 'topbar',
    label: VELA_MESSAGES.panels,
    icon: 'dsh-panels',
    iconOnly: false,
    align: 'right',
    order: -100,
    mobile: 'menu',
    // 手机档的 Vela 抽屉已经列了面板与截图,这里不再多一行;桌面档由容器查询决定显隐。
    when: (ctx) => (ctx.host as HTMLElement).dataset['layout'] !== 'mobile',
    run: options.run,
  });
}

/** 「面板」菜单接管的动作;与 styles.ts 的容器查询阈值一一对应。 */
export const MORE_MENU_EXTRAS_AT = 860;
export const MORE_MENU_PRIMARY_AT = 780;

/** 「面板」菜单里那些不能从 `ctx` 直接触发的外部动作。 */
export interface TopbarMoreDeps {
  readonly screenshot?: () => void;
  readonly toggleDrawTools?: () => void;
}

/** 打开「面板」菜单。按钮自己从 DOM 里找:contributed action 的 run 拿不到触发元素。 */
export function openVelaTopbarMoreMenu(ctx: WidgetContext, deps: TopbarMoreDeps = {}): void {
  void (async () => {
    /*
     * 触发元素只能从 DOM 里找:contributed action 的 run 拿不到按钮。手机抽屉里的行
     * 没有 data-action-id,退到底栏那一排上。
     */
    const anchor = ctx.host.querySelector<HTMLElement>('[data-action-id^="dsh-invest.chart-more-"]')
      ?? ctx.host.querySelector<HTMLElement>('.vela-mobilebar');
    if (anchor === null) return;
    const anchorRect = anchor.getBoundingClientRect();
    if (anchorRect.width === 0 && anchorRect.height === 0) return;
    const { createDropdownMenu } = await import('@luxalgo/vela-ui/dropdown-menu');
    const width = ctx.host.getBoundingClientRect().width;
    const openId = ctx.panels.openId();
    const items: MenuItemDescriptor[] = ctx.panels.list().map((panel) => ({
      id: `panel:${panel.id}`,
      label: panel.title,
      icon: panel.icon,
      checked: openId === panel.id,
    }));
    let separated = false;
    const extra = (id: string, label: string, icon: string): void => {
      items.push({ id, label, icon, ...(separated ? {} : { separatorBefore: true }) });
      separated = true;
    };
    if (width <= MORE_MENU_EXTRAS_AT) {
      extra('screenshot', copy('截图', 'Screenshot'), 'camera');
      extra('draw-tools', copy('画线工具', 'Drawing tools'), 'dsh-draw-tools');
    }
    if (width <= MORE_MENU_PRIMARY_AT) {
      if (replayEntryVisible(ctx)) extra('replay', copy('回放', 'Replay'), 'dsh-replay');
      extra('layout', copy('布局', 'Layout'), 'dsh-layout');
      extra('outbox', copy('提醒', 'Alerts'), 'dsh-outbox');
    }
    let menu: DropdownMenu | undefined;
    menu = createDropdownMenu({
      host: ctx.host,
      items,
      minWidth: '184px',
      checkmarks: true,
      onSelect: (id) => {
        if (id.startsWith('panel:')) {
          ctx.togglePanel(id.slice('panel:'.length));
          return;
        }
        if (id === 'screenshot') {
          deps.screenshot?.();
          return;
        }
        if (id === 'draw-tools') {
          deps.toggleDrawTools?.();
          return;
        }
        if (id === 'replay') {
          runReplayAction(ctx);
          return;
        }
        if (id === 'layout') {
          window.dispatchEvent(new CustomEvent(OPEN_LAYOUT_EVENT));
          return;
        }
        if (id === 'outbox') openOutbox();
      },
      onOpenChange: (open) => {
        if (open || menu === undefined) return;
        setTimeout(() => { menu?.destroy(); }, 0);
      },
    });
    menu.openAt(anchorRect);
  })();
}

/** 回放开关:顶栏按钮与「面板」菜单共用同一条逻辑。 */
function runReplayAction(ctx: WidgetContext): void {
  const replay = replayOf(ctx);
  const selecting = replayUi.phase === 'selecting-start'
    || replayUi.phase === 'selecting-end'
    || replayUi.phase === 'ready';
  if (replay.state.active || replayUi.phase === 'loading' || selecting) {
    replay.stop();
    replayRange.start = undefined;
    replayRange.end = undefined;
    try {
      ctx.chart.marks.remove(RANGE_START_MARK);
      ctx.chart.marks.remove(RANGE_END_MARK);
    } catch { /* 没有 marks 能力也不影响取消 */ }
    setReplayUi('idle');
    ctx.toast(copy('已回到实时。', 'Back to real-time.'));
    return;
  }
  const bounds = replay.bounds;
  if (bounds === null) {
    setReplayUi('error', copy('当前标的没有可回放的历史。', 'No replayable history for this symbol.'));
    ctx.toast(copy('当前标的没有可回放的历史。', 'No replayable history for this symbol.'), 'error');
    return;
  }
  replayRange.start = undefined;
  replayRange.end = undefined;
  setReplayUi('selecting-start');
  ctx.toast(copy('选择回放开始:点击图表或输入日期。', 'Pick a replay start: click the chart or enter a date.'));
}

export function installVelaExtensions(options: { readonly scripts?: boolean } = {}): void {
  if (installed) return;
  installed = true;
  scriptsEnabled = options.scripts !== false;

  // 必须在注册动作/面板之前:Vela 只在语言包已注册时给消息找得到译文。
  ensureVelaLocales();

  registerIcon('dsh-replay', iconMarkup(History));
  registerIcon('dsh-panels', iconMarkup(PanelRight));
  registerIcon('dsh-pine', iconMarkup(CodeXml));
  registerIcon('dsh-watchlist', iconMarkup(List));
  registerIcon('dsh-orders', iconMarkup(CalendarClock));
  registerIcon('dsh-detail', iconMarkup(Newspaper));
  registerIcon('dsh-search', iconMarkup(Search));
  registerIcon('dsh-close', iconMarkup(X));
  registerIcon('dsh-loader', iconMarkup(LoaderCircle));
  registerIcon('dsh-alert', iconMarkup(TriangleAlert));
  registerIcon('dsh-layout', iconMarkup(LayoutGrid));
  registerIcon('dsh-overlay', iconMarkup(CandlestickChart));
  registerIcon('dsh-outbox', iconMarkup(Bell));

  chartContributionRegistry.panel({
    ...predictionPanelContribution,
    title: () => copy('预测市场', 'Prediction Market'),
    // 只有预测市场的标的才有 outcome 可看；股票/外汇图上这个按钮点开只会说「不是预测市场」。
    when: (api) => isPredictionChart(api),
  });
  chartContributionRegistry.nativeIndicator({ ...predictionOverlayContribution, title: copy('结果叠加', 'Outcome overlay') });
  /*
   * 叠加 K 线的原生指标由核心直接注册：它要的是 Vela 的 `fetchSeries` /
   * `subscribeSeries`（历史回填与实时尾巴），而贡献面的 `EngineApi` 只有
   * 宿主 HTTP 面。面板也一样直接占席位 —— 句柄的 `onChart` 要跟着活动 cell 走。
   */
  registerNativeIndicator(candleOverlayDescriptor);

  registerLayoutPresets();

  installVelaIntradayAction();

  registerWidgetAction({
    id: 'dsh-invest.outbox',
    target: 'topbar',
    label: VELA_MESSAGES.outbox,
    icon: 'dsh-outbox',
    iconOnly: true,
    align: 'right',
    order: 6,
    mobile: 'bar',
    run: () => { openOutbox(); },
  });

  registerWidgetAction({
    id: 'dsh-invest.layout',
    target: 'topbar',
    label: VELA_MESSAGES.layout,
    icon: 'dsh-layout',
    iconOnly: true,
    align: 'left',
    order: -20,
    mobile: 'bar',
    run: () => {
      window.dispatchEvent(new CustomEvent(OPEN_LAYOUT_EVENT));
    },
  });


  /*
   * 标的详情是面板，但用得太勤：给它一个顶栏入口，位置紧挨指标按钮右边。
   * 指标是贡献动作，渲染在左侧 actions 流槽里（order 20）；这个动作 pin 在
   * 流槽之后（见 vela-controller 的 topbar.left），order 只是不 pin 时的兜底。
   * Vela 的 topbar 动作没有 pressed 态（`active` 只对 sidebar 生效），
   * 按下态由下面的 widget attachment 同步。
   */
  registerWidgetAction({
    id: 'dsh-invest.detail',
    target: 'topbar',
    label: VELA_MESSAGES.detail,
    icon: 'dsh-detail',
    iconOnly: true,
    align: 'left',
    order: 21,
    // 手机档的底栏抽屉已经列全部面板；顶栏被隐藏，这里再投一次只会在三点点菜单里重复。
    when: (ctx: WidgetContext) => (ctx.host as HTMLElement).dataset['layout'] !== 'mobile',
    run: (ctx: WidgetContext) => { ctx.togglePanel(VELA_PANELS.detail); },
  });

  registerWidgetAction({
    id: 'dsh-invest.replay',
    target: 'topbar',
    label: VELA_MESSAGES.replay,
    icon: 'dsh-replay',
    iconOnly: true,
    align: 'left',
    order: -10,
    mobile: 'bar',
    run: runReplayAction,
  });

  registerWidgetAction({
    id: 'dsh-invest.replay-from-here',
    target: 'context:body',
    label: VELA_MESSAGES.replayFromHere,
    icon: 'dsh-replay',
    order: -20,
    // 回放中不再给「从此刻开始」：那会把正在跑的区间和游标混在一起。
    when: (ctx) => replayUi.phase === 'idle' && replayCanStart(ctx) && typeof ctx.pointer?.time === 'number',
    run: (ctx) => {
      const from = ctx.pointer?.time;
      if (from === null || from === undefined) return;
      replayRange.start = from;
      replayRange.end = undefined;
      try {
        ctx.chart.marks.add({
          id: RANGE_START_MARK,
          time: from,
          title: copy('开始', 'Start'),
          glyph: { shape: 'circle', color: '#2962ff', letter: 'S' },
        });
      } catch { /* 没有 marks 能力也不影响选择 */ }
      setReplayUi('selecting-end');
      ctx.toast(copy('已选开始,再选择结束日期。', 'Start picked; now pick the end.'));
    },
  });

  registerLegendAction({
    id: 'dsh-invest.indicator-source',
    icon: 'dsh-pine',
    tooltip: VELA_MESSAGES.indicatorSource,
    // 运行时原生指标的 `source` 是 null（类型写的是 undefined），只认非空字符串。
    when: (indicator) => typeof indicator.source === 'string' && indicator.source.trim() !== '',
    run: (ctx, indicator) => {
      const source = indicator.source;
      if (typeof source !== 'string' || source.trim() === '') return;
      ctx.togglePanel(VELA_PANELS.pine, true);
      const detail = { id: indicator.id, source };
      ctx.host.dispatchEvent(new CustomEvent(PINE_SOURCE_EVENT, { detail }));
      // 面板可能是刚被 toggle 挂上来的:下一拍再补一次,它那时已经订阅。
      setTimeout(() => {
        ctx.host.dispatchEvent(new CustomEvent(PINE_SOURCE_EVENT, { detail }));
      }, 0);
    },
  });

  registerWidgetAttachment({
    id: 'dsh-invest.replay-bar',
    mount(ctx) {
      const replay = replayOf(ctx);
      const host = ctx.host;
      const picker = el('div', 'dsh-invest-ext-replay-picker');
      picker.hidden = true;
      const pickerLabel = el('span', 'dsh-invest-ext-replay-pick-label');
      const startInput = el('input', 'dsh-invest-ext-input dsh-invest-ext-jump');
      startInput.type = 'datetime-local';
      startInput.setAttribute('aria-label', copy('开始日期', 'Start date'));
      const endInput = el('input', 'dsh-invest-ext-input dsh-invest-ext-jump');
      endInput.type = 'datetime-local';
      endInput.setAttribute('aria-label', copy('结束日期', 'End date'));
      const apply = button(copy('开始回放', 'Start replay'), () => {
        if (replayRange.start === undefined || replayRange.end === undefined) return;
        void startReplay(ctx, replayRange.start, replayRange.end);
      });
      apply.className = 'dsh-invest-ext-button dsh-invest-ext-button-primary';
      const latest = button(copy('到最新', 'Latest'), () => {
        const last = replay.bounds?.last;
        if (last === undefined) return;
        if (replayRange.start === undefined) {
          pickerLabel.dataset['kind'] = 'error';
          pickerLabel.textContent = copy('先选择开始 bar。', 'Pick a start bar first.');
          return;
        }
        commitEnd(last);
      });
      const cancel = iconButton(X, copy('取消选择', 'Cancel selection'), () => {
        clearMarks();
        replayRange.start = undefined;
        replayRange.end = undefined;
        setReplayUi('idle');
      });
      picker.append(icon(CalendarRange), pickerLabel, startInput, endInput, latest, apply, cancel);
      host.append(picker);

      const strip = el('div', 'dsh-invest-ext-replaybar');
      strip.hidden = true;
      const restart = iconButton(RotateCcw, copy('重新回放', 'Restart replay'), () => {
        if (replayRange.start === undefined) return;
        const wasPlaying = replay.state.playing;
        void startReplay(ctx, replayRange.start, replayRange.end).then(() => {
          if (wasPlaying && replay.state.active) replay.play(replayDefaults.intervalMs);
        });
      });
      const step = iconButton(SkipForward, copy('前进一步', 'Step forward'), () => { replay.step(); });
      const play = iconButton(Play, copy('播放', 'Play'), () => {
        if (replay.state.playing) replay.pause();
        else replay.play(replayDefaults.intervalMs);
      });
      const speed = el('select', 'dsh-invest-ext-input dsh-invest-ext-speed');
      for (const [value, label] of [['500', '0.5s'], ['1000', '1s'], ['2000', '2s']] as const) {
        const option = el('option', undefined, label);
        option.value = value;
        speed.append(option);
      }
      speed.value = String(replayDefaults.intervalMs);
      speed.title = copy('回放速度', 'Replay speed');
      speed.setAttribute('aria-label', copy('回放速度', 'Replay speed'));
      speed.addEventListener('change', () => {
        const intervalMs = Number(speed.value);
        replayDefaults = { ...replayDefaults, intervalMs };
        bridgeOf()?.saveReplayInterval(intervalMs);
        if (replay.state.playing) replay.play(intervalMs);
      });
      const live = button(copy('实时', 'Live'), () => { replay.stop(); setReplayUi('idle'); });
      live.prepend(icon(Radio));
      live.title = copy('回到实时', 'Go to real-time');
      live.className = 'dsh-invest-ext-button dsh-invest-ext-button-primary';
      live.setAttribute('aria-label', copy('回到实时', 'Go to real-time'));
      const status = el('span', 'dsh-invest-ext-status');
      const retry = iconButton(RotateCcw, copy('重试', 'Retry'), () => {
        if (replayUi.lastFrom === undefined) return;
        void startReplay(ctx, replayUi.lastFrom, replayRange.end);
      });
      retry.hidden = true;
      const close = iconButton(X, copy('关闭', 'Close'), () => {
        replay.stop();
        clearMarks();
        setReplayUi('idle');
      });
      close.hidden = true;
      strip.append(
        el('span', 'dsh-invest-ext-replay-label', 'REPLAY'),
        restart,
        step,
        play,
        speed,
        live,
        retry,
        close,
        status,
      );
      const undock = ctx.dockStrip(strip);

      const clearMarks = (): void => {
        try {
          ctx.chart.marks.remove(RANGE_START_MARK);
          ctx.chart.marks.remove(RANGE_END_MARK);
        } catch { /* renderer 不支持 timeline marks */ }
      };
      const addMark = (id: string, time: number, letter: string, title: string): void => {
        try {
          ctx.chart.marks.add({
            id,
            time,
            title,
            glyph: { shape: 'circle', color: '#2962ff', letter },
          });
        } catch { /* 不支持也不影响选择 */ }
      };
      const format = (time: number): string => new Date(time).toLocaleString();
      const validRange = (): boolean => replayRange.start !== undefined
        && replayRange.end !== undefined
        && replayRange.end > replayRange.start;

      const syncInputs = (): void => {
        startInput.value = replayRange.start === undefined ? '' : toLocalInput(replayRange.start);
        endInput.value = replayRange.end === undefined ? '' : toLocalInput(replayRange.end);
      };
      const renderPicker = (): void => {
        const phase = replayUi.phase;
        picker.hidden = phase !== 'selecting-start' && phase !== 'selecting-end' && phase !== 'ready';
        if (picker.hidden) return;
        if (phase === 'selecting-start') {
          pickerLabel.dataset['kind'] = undefined;
          pickerLabel.textContent = copy('选择回放开始:点击图表,或输入开始日期。', 'Pick a replay start: click the chart or enter a start date.');
        } else if (phase === 'selecting-end') {
          pickerLabel.dataset['kind'] = undefined;
          const start = replayRange.start ?? 0;
          pickerLabel.textContent = copy(`开始:${format(start)}。再选择结束日期。`, `Start: ${format(start)}. Now pick the end.`);
        } else {
          pickerLabel.dataset['kind'] = undefined;
          const start = replayRange.start ?? 0;
          const end = replayRange.end ?? start;
          pickerLabel.textContent = copy(`区间:${format(start)} → ${format(end)}`, `Range: ${format(start)} → ${format(end)}`);
        }
        apply.disabled = !validRange();
        syncInputs();
      };

      const commitStart = (time: number): void => {
        replayRange.start = time;
        replayRange.end = undefined;
        clearMarks();
        addMark(RANGE_START_MARK, time, 'S', copy('开始', 'Start'));
        setReplayUi('selecting-end');
      };
      const commitEnd = (time: number): void => {
        if (replayRange.start === undefined) {
          replayRange.end = time;
          addMark(RANGE_END_MARK, time, 'E', copy('结束', 'End'));
          setReplayUi('selecting-start');
          return;
        }
        if (time <= replayRange.start) {
          pickerLabel.dataset['kind'] = 'error';
          pickerLabel.textContent = copy('结束必须晚于开始。', 'End must be after start.');
          return;
        }
        replayRange.end = time;
        addMark(RANGE_END_MARK, time, 'E', copy('结束', 'End'));
        setReplayUi('ready');
      };

      startInput.addEventListener('change', () => {
        const value = Date.parse(startInput.value);
        if (Number.isFinite(value)) commitStart(value);
      });
      endInput.addEventListener('change', () => {
        const value = Date.parse(endInput.value);
        if (Number.isFinite(value)) commitEnd(value);
      });

      const render = (): void => {
        const phase = replayUi.phase;
        const state = replay.state;
        strip.hidden = phase === 'idle' || phase === 'selecting-start' || phase === 'selecting-end' || phase === 'ready';
        const busy = phase === 'loading' || phase === 'error';
        restart.disabled = busy || !validRange();
        step.disabled = busy || state.remaining === 0;
        play.disabled = busy || phase === 'finished';
        play.replaceChildren(icon(state.playing ? Pause : Play));
        play.setAttribute('aria-label', state.playing ? copy('暂停', 'Pause') : copy('播放', 'Play'));
        play.title = state.playing ? copy('暂停', 'Pause') : copy('播放', 'Play');
        live.disabled = phase === 'loading';
        retry.hidden = phase !== 'error';
        close.hidden = phase !== 'error';
        if (phase === 'loading') {
          status.dataset['kind'] = undefined;
          status.textContent = copy('正在加载回放历史…', 'Loading replay history…');
        } else if (phase === 'error') {
          status.dataset['kind'] = 'error';
          status.textContent = replayUi.error ?? copy('回放失败。', 'Replay failed.');
        } else if (phase === 'finished') {
          status.dataset['kind'] = undefined;
          status.textContent = copy('回放结束。', 'Replay finished.');
        } else if (state.cursorTime === null) {
          status.dataset['kind'] = undefined;
          status.textContent = copy('正在准备…', 'Preparing…');
        } else {
          status.dataset['kind'] = undefined;
          const time = new Date(state.cursorTime).toLocaleString();
          status.textContent = state.playing
            ? copy(`回放中 · ${time} · 剩余 ${state.remaining} 根`, `Replaying · ${time} · ${state.remaining} bars left`)
            : copy(`回放已暂停 · ${time} · 剩余 ${state.remaining} 根`, `Replay paused · ${time} · ${state.remaining} bars left`);
        }
        renderPicker();
      };

      const checkEnd = (): void => {
        if (replayRange.end === undefined) return;
        const cursor = replay.state.cursorTime;
        if (cursor === null || cursor < replayRange.end) return;
        if (!replay.state.active) return;
        replay.pause();
        setReplayUi('finished');
        ctx.toast(copy('到达区间结束,已暂停。', 'Range end reached; replay paused.'));
      };
      const offs = [
        replay.on('replay:start', () => { setReplayUi(replay.state.playing ? 'playing' : 'paused'); }),
        replay.on('replay:step', () => { render(); checkEnd(); }),
        replay.on('replay:tick', () => { render(); checkEnd(); }),
        replay.on('replay:play', () => { setReplayUi('playing'); }),
        replay.on('replay:pause', () => { setReplayUi('paused'); }),
        replay.on('replay:end', (payload) => {
          const reason = payload?.reason;
          if (reason === 'market') {
            clearMarks();
            setReplayUi('idle');
            ctx.toast(copy('已切换标的,回放结束。', 'Symbol changed; replay ended.'));
          } else if (reason === 'finished') {
            setReplayUi('finished');
          } else {
            setReplayUi('idle');
          }
        }),
      ];
      const unsubscribe = (() => {
        const cb = (): void => { render(); };
        replayUiSubs.add(cb);
        return () => { replayUiSubs.delete(cb); };
      })();
      const onKey = (event: KeyboardEvent): void => {
        if (replayUi.phase !== 'paused' && replayUi.phase !== 'playing') return;
        const target = event.target as HTMLElement | null;
        if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
        if (event.key === ' ') {
          event.preventDefault();
          if (replay.state.playing) replay.pause();
          else replay.play(replayDefaults.intervalMs);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          replay.step();
        }
      };
      const onSelectionKey = (event: KeyboardEvent): void => {
        if (replayUi.phase !== 'selecting-start' && replayUi.phase !== 'selecting-end' && replayUi.phase !== 'ready') return;
        const target = event.target as HTMLElement | null;
        if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          clearMarks();
          replayRange.start = undefined;
          replayRange.end = undefined;
          setReplayUi('idle');
        } else if (event.key === 'Enter' && validRange()) {
          event.preventDefault();
          (apply as HTMLButtonElement).click();
        }
      };
      document.addEventListener('keydown', onSelectionKey, true);
      const handleClick = (event: { time: number | null }): void => {
        if (event.time === null) return;
        if (replayUi.phase === 'selecting-start') commitStart(event.time);
        else if (replayUi.phase === 'selecting-end') commitEnd(event.time);
      };
      const clickOffs = new Map<object, () => void>();
      const bindClicks = (): void => {
        const cells = (ctx as unknown as {
          cells?: ReadonlyArray<{ chart: { renderer: { onClick(cb: typeof handleClick): () => void } } }>;
        }).cells;
        if (cells === undefined) {
          if (!clickOffs.has(ctx.chart)) clickOffs.set(ctx.chart, ctx.chart.renderer.onClick(handleClick));
          return;
        }
        for (const cell of cells) {
          if (clickOffs.has(cell.chart)) continue;
          clickOffs.set(cell.chart, cell.chart.renderer.onClick(handleClick));
        }
      };
      const clickObserver = new MutationObserver(bindClicks);
      clickObserver.observe(ctx.host, { childList: true, subtree: true });
      bindClicks();
      document.addEventListener('keydown', onKey, true);
      render();
      return () => {
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('keydown', onSelectionKey, true);
        unsubscribe();
        for (const off of offs) off();
        clickObserver.disconnect();
        for (const off of clickOffs.values()) off();
        clearMarks();
        picker.remove();
        undock();
      };
    },
  });

  /*
   * Vela 的 topbar 动作没有 pressed 态（`active` 只对 sidebar 生效），而面板组
   * 里那颗自带按下态的按钮被样式表藏掉了。这里把面板的开合状态写回左侧入口，
   * 免得用户点了关闭按钮之后入口还亮着。
   */
  registerWidgetAttachment({
    id: 'dsh-invest.detail-toggle',
    mount(ctx) {
      const sync = (): void => {
        const button = ctx.host.querySelector<HTMLElement>('[data-action-id="dsh-invest.detail"]');
        if (button === null) return;
        const open = ctx.panels.openId() === VELA_PANELS.detail;
        button.dataset['active'] = open ? '1' : '';
        button.setAttribute('aria-pressed', open ? 'true' : 'false');
      };
      const off = ctx.panels.onDidChange(sync);
      sync();
      return off;
    },
  });

  /*
   * 「自选」侧栏面板走 `ctx.invest.chart` 的新接缝（核心也是它的消费者）。
   *
   * 内容仍由 watchlist 子插件通过 `invest.watchlist.panelView()` 提供；插件缺席时
   * 退回核心的简表。panel id 由贡献 id 派生（`dsh-invest--watchlist`）。
   */
  chartContributionRegistry.panel({
    id: 'dsh-invest:watchlist',
    // thunk:适配器在**应用时**求值,所以换语言后重新应用就能换标题。
    title: () => copy('自选', 'Watchlist'),
    icon: 'dsh-watchlist',
    order: 2,
    /*
     * 默认 400:这个面板与图表左右分屏时,投资面板本身常常只有 600 出头,
     * 520 会把图表挤到 100 多像素。400 仍放得下三列,表格自己横向滚动看其余列。
     * 首开默认最大化(见 onOpen),宽度只影响用户恢复分屏后的那一档。
     */
    width: 400,
    minWidth: 320,
    maxWidth: 760,
    resizable: true,
    maximizable: true,
    fill: true,
    mount(container, api) {
      let onShown = (): void => {};

      const rich = currentWatchlistPanelView();
      if (rich !== undefined) {
        const host = el('div', 'dsh-invest-ext-rich');
        host.style.height = '100%';
        host.style.overflow = 'hidden';
        container.append(host);
        const binding = getShell()?.getBinding();
        /*
         * 面板最大化会盖住主图:自选里的详情只在「主图被盖住」时才值得再画一张。
         * Vela 把状态写在 data-maximized 上,用 MutationObserver 反过来喂给视图。
         */
        const panelElement = container.closest('.vela-panel');
        const panelMaximized = (): boolean => panelElement?.getAttribute('data-maximized') === '1';
        const onPanelMaximizedChange = (listener: () => void): (() => void) => {
          if (panelElement === null || typeof MutationObserver === 'undefined') return () => {};
          const observer = new MutationObserver(() => { listener(); });
          observer.observe(panelElement, { attributes: true, attributeFilter: ['data-maximized'] });
          return () => { observer.disconnect(); };
        };
        const dispose = rich.mount(host, {
          ...(binding?.sessionId === undefined ? {} : { sessionId: binding.sessionId }),
          ...(binding?.workspace === undefined ? {} : { workspace: binding.workspace }),
          onSelectChart: (target) => {
            // 用户在这一层选标的才算浏览行为;程序化 setSymbol 不经过这里。
            const symbol = velaSymbolOf(target);
            if (symbol !== api.symbol) reportToHost('ui.chart.symbol', { instrument: symbol });
            // 结构化换标的:市场轴/名字/资产类别直接交给图表,不再经过字符串反解。
            api.setSymbolWithInstrument(target);
          },
          ...(api.headerSlot === undefined ? {} : { headerSlot: api.headerSlot }),
          dockStrip: (element) => api.dockStrip(element),
          panelMaximized,
          onPanelMaximizedChange,
        });
        let opened = false;
        onShown = () => {
          rich.onOpen?.();
          if (opened) return;
          opened = true;
          /*
           * 首次打开只在小容器里铺满:660px 的图表区并排一个 400px 侧栏会把 K 线
           * 压成一条;宽/中等屏并排就够用,自动铺满反而把图表整个遮掉。
           * 860 与 styles.ts 的抽屉容器查询同一个阈值 —— 那里本来就只给半屏。
           */
          const chartRoot = host.closest('.dsh-invest-chart-root');
          const width = chartRoot instanceof HTMLElement ? chartRoot.getBoundingClientRect().width : 0;
          if (width > 0 && width <= 860) api.setMaximized(true);
        };
        watchlistOnShown = onShown;
        return () => {
          dispose();
          if (watchlistOnShown === onShown) watchlistOnShown = undefined;
        };
      }

      container.classList.add('dsh-invest-ext-panel');
      container.style.overflow = 'auto';
      /* 标题在 Vela 面板 header 上,正文不再重复一遍。 */
      const root = el('section', 'dsh-invest-ext-section');
      const search = el('input', 'dsh-invest-ext-input');
      search.placeholder = copy('筛选自选', 'Filter watchlist');
      search.setAttribute('aria-label', copy('筛选自选', 'Filter watchlist'));
      const refresh = button(copy('刷新', 'Refresh'), () => { void load(); });
      const picker = button(copy('搜索全部标的', 'Search all symbols'), () => {
        // 作用域 token 不区分大小写(搜索侧两侧都转小写);带上它,弹窗打开就是
        // 当前场馆的字母序列表,而不是所有源混在一起。
        const venue = api.instrument?.venue ?? '';
        api.openSymbolSearch(venue === '' ? undefined : `${venue}:`, {
          watchlist: symbols.map((symbol) => symbol.key),
          groups,
          onAddToGroup: async (items, groupId) => {
            const ok = await addWatchlistSymbols(items, groupId);
            if (ok) await load();
            return ok;
          },
        });
      });
      let groups: readonly { id: string; label: string }[] = [];
      const list = el('div', 'dsh-invest-ext-list');
      const current = el('p', 'dsh-invest-ext-caption');
      const status = statusLine();
      let symbols: WatchlistSymbol[] = [];
      let loading = false;

      const draw = (): void => {
        const query = search.value.trim().toUpperCase();
        const matches = symbols.filter((symbol) => symbol.ticker.includes(query));
        list.replaceChildren();
        if (matches.length === 0) {
          const empty = symbols.length === 0
            ? (loading
              ? copy('正在读取自选…', 'Loading watchlist…')
              : copy('自选为空；先在「自选」tab 添加标的。', 'Your watchlist is empty; add symbols in the Watchlist tab.'))
            : copy('没有匹配的标的。', 'No matching symbols.');
          list.append(el('div', 'dsh-invest-ext-empty', empty));
        }
        for (const symbol of matches.slice(0, 100)) {
          const row = el('button', 'dsh-invest-ext-list-row');
          row.type = 'button';
          const current = api.instrument;
          const active = current === undefined
            ? api.symbol === symbol.symbol
            : current.venue === symbol.venue
              && current.ticker === symbol.ticker
              && (current.market ?? '') === (symbol.market ?? '');
          row.dataset['active'] = String(active);
          row.append(el('span', 'dsh-invest-ext-title', symbol.ticker));
          if (symbol.venue !== '') {
            row.append(el('span', 'dsh-invest-ext-caption', symbol.venue));
          }
          if (active) row.append(el('span', 'dsh-invest-ext-badge', '●'));
          row.addEventListener('click', () => {
            const target = {
              venue: symbol.venue,
              ticker: symbol.ticker,
              ...(symbol.market === undefined ? {} : { market: symbol.market }),
            };
            api.setSymbolWithInstrument(target);
          });
          list.append(row);
        }
        current.textContent = copy(`当前:${api.symbol}`, `Current: ${api.symbol}`);
      };

      const load = async (): Promise<void> => {
        if (loading) return;
        loading = true;
        status.dataset['kind'] = 'info';
        status.textContent = copy('正在读取自选…', 'Loading watchlist…');
        draw();
        try {
          [symbols, groups] = await Promise.all([readWatchlistSymbols(), readWatchlistGroups()]);
          status.dataset['kind'] = symbols.length === 0 ? 'error' : 'ok';
          status.textContent = symbols.length === 0
            ? copy('自选为空；先在「自选」tab 添加标的。', 'Your watchlist is empty; add symbols in the Watchlist tab.')
            : copy(`自选 ${symbols.length} 只`, `${symbols.length} watchlist symbols`);
        } catch (error) {
          symbols = [];
          status.dataset['kind'] = 'error';
          status.textContent = copy(
            `自选读取失败：${error instanceof Error ? error.message : String(error)}`,
            `Could not read watchlist: ${error instanceof Error ? error.message : String(error)}`,
          );
        } finally {
          loading = false;
          draw();
        }
      };

      search.addEventListener('input', draw);
      root.append(search, refresh, picker, current, status, list);
      container.append(root);
      void load();
      onShown = () => { void load(); search.focus(); };
      watchlistOnShown = onShown;
      return () => {
        if (watchlistOnShown === onShown) watchlistOnShown = undefined;
      };
    },
    onOpen() {
      // 由最近一次 mount 决定的"打开时该做什么"（富表最大化 / 简表刷新）。
      watchlistOnShown?.();
    },
  });

  const overlay: SidePanelDescriptor = {
    id: VELA_PANELS.overlay,
    title: VELA_MESSAGES.overlay,
    icon: 'dsh-overlay',
    order: 5,
    width: 300,
    minWidth: 240,
    maxWidth: 420,
    resizable: true,
    maximizable: true,
    mount(ctx, body) {
      const panel = mountCandleOverlayPanel({
        context: {
          get symbol() { return ctx.symbol; },
          get instrument() { return bridge?.instrumentOf?.(ctx.symbol); },
          get chart() {
            try {
              return ctx.chart as unknown as CandleOverlayChart;
            } catch {
              // 活动 cell 还没就位；`onChart` 会补上。
              return undefined;
            }
          },
          ...(typeof ctx.addNativeIndicator !== 'function'
            ? {}
            : {
              addNativeIndicator: (type: string, options?: { inputs?: Record<string, unknown> }) => {
                ctx.addNativeIndicator(type, options as Parameters<typeof ctx.addNativeIndicator>[1]);
              },
            }),
        },
        body,
        host: ctx.host,
        locale: () => bridgeOf()?.locale() ?? 'zh',
        openPicker: (request) => {
          const page = bridgeOf();
          if (page?.openSymbolSearch === undefined) return false;
          return page.openSymbolSearch(request);
        },
        ensureProvider: (venue) => { bridgeOf()?.ensureProvider?.(venue); },
        resolveName: async (parts) => {
          const info = await createCatalogApi().symbol(parts.venue, parts.ticker, parts.market);
          return info?.name;
        },
      });
      return {
        onChart: (chart) => { panel.onChart(chart); },
        onOpen: () => { panel.onOpen(); },
        destroy: () => { panel.destroy(); },
      };
    },
  };
  definePanel(overlay);

  const orders: SidePanelDescriptor = {
    id: VELA_PANELS.orders,
    title: VELA_MESSAGES.orders,
    icon: 'dsh-orders',
    order: 3,
    width: 380,
    minWidth: 320,
    maxWidth: 640,
    resizable: true,
    maximizable: true,
    mount(ctx, body) {
      const page = bridgeOf();
      /*
       * 不摊开 ctx：`WidgetContext` 的 `chart` / `symbol` 是 live getter，摊开会
       * 立即求值。workspace 构造期恢复「上次开着的面板」时还没有活动 cell，
       * `chart` 会抛 —— Vela 只记一条 warning，面板正文就永远空着。
       */
      const panel = mountOrderPanel({
        ctx: {
          get symbol() { return ctx.symbol; },
          get timeframe() { return ctx.timeframe; },
          get chart() { return ctx.chart as unknown as NonNullable<OrderPanelContext['chart']>; },
          toast: (message, kind) => { ctx.toast(message, kind); },
          ...(page?.instrumentOf === undefined
            ? {}
            : { instrumentOf: (symbol: string) => page.instrumentOf!(symbol) }),
        },
        body,
        locale: page?.locale() ?? 'zh',
        ...(getShell()?.trading === undefined ? {} : { api: getShell()!.trading }),
      });
      return {
        onChart: (chart) => { panel.onChart(chart); },
        onOpen: () => { panel.onOpen(); },
        destroy: () => { panel.destroy(); },
      };
    },
  };
  definePanel(orders);

  const pine: SidePanelDescriptor = {
    id: VELA_PANELS.pine,
    title: VELA_MESSAGES.pine,
    icon: 'dsh-pine',
    order: 4,
    width: 340,
    resizable: true,
    maximizable: true,
    mount(ctx, body) {
      const pineHost = bridgeOf()?.pine;
      if (pineHost !== undefined) {
        const mounted = mountPinePanel({
          ctx,
          body,
          host: pineHost,
          locale: bridgeOf()?.locale() ?? 'zh',
        });
        return {
          onChart: () => { mounted.onChart(); },
          onOpen: () => { mounted.onOpen(); },
          destroy: () => { mounted.destroy(); },
        };
      }
      panelBody(body);
      // 这个面板属于挂载它的那张图:草稿读写都用挂载时的桥,切图后不会被旧防抖写到新文档。
      const store = bridgeOf();
      /*
       * 面板可能在 workspace 还没有 active cell 时就被挂载,这时 `ctx.chart` 会抛。
       * 先留空,由 Vela 的 onChart 在挂载/重建/切 cell 时绑定;读取时再惰性回退。
       */
      let chart: Vela | undefined;
      const boundChart = (): Vela | undefined => {
        if (chart !== undefined) return chart;
        try {
          return ctx.chart;
        } catch {
          return undefined;
        }
      };
      const root = el('section', 'dsh-invest-ext-section');
      root.setAttribute('data-testid', 'pine-panel');
      const toolbar = el('div', 'dsh-invest-ext-button-row dsh-invest-ext-pine-toolbar');
      const picker = el('select', 'dsh-invest-ext-input');
      picker.setAttribute('data-testid', 'pine-picker');
      picker.setAttribute('aria-label', copy('编辑哪条指标', 'Which indicator'));

      let saveTimer: ReturnType<typeof setTimeout> | undefined;
      /** 程序化换文(载入源码/恢复草稿)不落草稿,也不该被自己触发的保存循环回灌。 */
      let programmatic = false;
      /** 新建脚本里有没有用户改动还没落草稿。 */
      let dirty = false;
      /** 载入与异步恢复的先后;旧的那次回来时不许覆盖新内容。 */
      let loadVersion = 0;
      /** 编辑器里这份源码来自哪条指标;有它就自动 apply,不再给按钮。 */
      let editingId: string | undefined;
      /** 编辑模式里当前已经 apply 成功的源码,避免重复提交。 */
      let appliedSource = '';
      /** 编辑模式的自动 apply 防抖。 */
      let applyTimer: ReturnType<typeof setTimeout> | undefined;
      /** 连续编辑的序号:旧的校验结果回来时不许落到新内容上。 */
      let applyVersion = 0;
      /** 在途的前端校验;切 cell / 再次编辑 / 关闭面板时取消。 */
      let validateAbort: AbortController | undefined;
      /** 面板新建的脚本序号;id 与文档同键。 */
      let studySeq = 0;
      /** 新建脚本的底稿:切去看别的指标再切回来时用它。 */
      let draftText = DEFAULT_PINE;

      const view = new EditorView({
        doc: DEFAULT_PINE,
        extensions: [
          basicSetup,
          pineLanguage,
          pineTheme,
          EditorView.lineWrapping,
          EditorView.updateListener.of((update) => {
            if (!update.docChanged || programmatic) return;
            if (editingId !== undefined) {
              if (applyTimer !== undefined) clearTimeout(applyTimer);
              validateAbort?.abort();
              validateAbort = undefined;
              const version = ++applyVersion;
              applyTimer = setTimeout(() => { void applyEdit(version); }, 700);
              return;
            }
            dirty = true;
            if (saveTimer !== undefined) clearTimeout(saveTimer);
            saveTimer = setTimeout(() => { void saveDraft(); }, 500);
          }),
        ],
      });
      const editor = el('div', 'dsh-invest-ext-editor');
      editor.setAttribute('data-testid', 'pine-editor');
      editor.append(view.dom);
      const status = statusLine();
      status.setAttribute('data-testid', 'pine-status');

      /** 程序化换文:不触发草稿保存,并把「有未保存改动」清掉。 */
      function load(text: string): void {
        programmatic = true;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
        programmatic = false;
        dirty = false;
      }

      /** 脚本里 `indicator("...")` / `strategy("...")` 声明的名字。 */
      function declaredName(source: string | undefined): string | undefined {
        const match = /(?:indicator|strategy)\s*\(\s*["']([^"']+)["']/.exec(source ?? '');
        return match?.[1]?.trim() || undefined;
      }

      /** 下拉框里的名字优先用脚本声明,其次 handle 的标题。 */
      function labelOf(one: { id: string; title: string; source?: string }): string {
        return declaredName(one.source) ?? (one.title || one.id);
      }

      /** 把图上的脚本指标填进下拉框;标题重复时补序号。 */
      function refreshPicker(): void {
        const handles = (boundChart()?.indicators() ?? [])
          .filter((one) => typeof one.source === 'string' && one.source !== '');
        const totals = new Map<string, number>();
        for (const one of handles) {
          const key = labelOf(one);
          totals.set(key, (totals.get(key) ?? 0) + 1);
        }
        const seen = new Map<string, number>();
        picker.replaceChildren();
        const fresh = el('option', undefined, copy('新建脚本', 'New script'));
        fresh.value = '';
        picker.append(fresh);
        for (const one of handles) {
          const key = labelOf(one);
          const index = (seen.get(key) ?? 0) + 1;
          seen.set(key, index);
          const option = el('option', undefined, (totals.get(key) ?? 0) > 1 ? `${key} · ${index}` : key);
          option.value = one.id;
          picker.append(option);
        }
        if (editingId !== undefined && !handles.some((one) => one.id === editingId)) {
          editingId = undefined;
          add.hidden = false;
        }
        picker.value = editingId ?? '';
      }

      const add = button(copy('添加到图表', 'Add to chart'), async () => {
        if (editingId !== undefined) return;
        const source = view.state.doc.toString().trim();
        if (source === '') {
          status.dataset['kind'] = 'error';
          status.textContent = copy('先写一段 Pine 脚本。', 'Write a Pine script first.');
          return;
        }
        const check = await store?.validateScript?.(source);
        if (check !== undefined && !check.ok) {
          status.dataset['kind'] = 'error';
          status.textContent = copy(`校验失败:${check.message}`, `Validation failed: ${check.message}`);
          return;
        }
        try {
          studySeq += 1;
          const id = `s_${Date.now().toString(36)}_${studySeq}`;
          ctx.addIndicator({ id, name: declaredName(source) ?? 'Custom indicator', script: source });
          // 下一拍再落盘:addIndicator 之后 handle 才进 `indicators()`,立刻读会少这一条。
          setTimeout(() => { store?.persistStudies?.(); }, 0);
          status.dataset['kind'] = 'success';
          status.textContent = copy('已添加到图表。', 'Added to chart.');
          setTimeout(refreshPicker, 0);
        } catch (error) {
          status.dataset['kind'] = 'error';
          status.textContent = copy(
            `Pine 编译失败:${error instanceof Error ? error.message : String(error)}`,
            `Pine compile failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      });
      add.className = 'dsh-invest-ext-button dsh-invest-ext-button-primary';
      add.setAttribute('data-testid', 'pine-add');
      const clear = button(copy('清空', 'Clear'), () => {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '' } });
      });
      clear.setAttribute('data-testid', 'pine-clear');

      /** 把编辑中的源码 apply 回图上;失败时 Vela 会自己恢复上一版。 */
      async function applyEdit(version: number): Promise<void> {
        if (version !== applyVersion || editingId === undefined) return;
        const source = view.state.doc.toString().trim();
        if (source === '') {
          status.dataset['kind'] = 'error';
          status.textContent = copy('先写一段 Pine 脚本。', 'Write a Pine script first.');
          return;
        }
        if (source === appliedSource) return;
        const handle = boundChart()?.indicators().find((one) => one.id === editingId);
        if (handle === undefined) {
          status.dataset['kind'] = 'error';
          status.textContent = copy('这条指标已经不在图上。', 'That indicator is no longer on the chart.');
          refreshPicker();
          return;
        }
        // 先让前端 pine 引擎在当前 bars 上跑一遍;失败时画布一个字节都不动。
        validateAbort?.abort();
        const controller = new AbortController();
        validateAbort = controller;
        const check = await store?.validateScript?.(source, controller.signal);
        if (controller.signal.aborted || version !== applyVersion) return;
        validateAbort = undefined;
        if (check !== undefined && !check.ok) {
          status.dataset['kind'] = 'error';
          status.textContent = copy(`校验失败:${check.message}`, `Validation failed: ${check.message}`);
          return;
        }
        const result = await handle.updateCode(source);
        if (result.ok) {
          appliedSource = source;
          status.dataset['kind'] = 'success';
          status.textContent = copy('已保存。', 'Saved.');
          store?.persistStudies?.();
          refreshPicker();
          return;
        }
        status.dataset['kind'] = 'error';
        status.textContent = copy(
          `脚本有错误:${result.error?.message ?? ''}`,
          `Script error: ${result.error?.message ?? ''}`,
        );
      }

      /** 取消在途校验,并把还没 apply 的改动落下去(切指标 / 关面板)。 */
      async function flushEdit(): Promise<void> {
        if (editingId === undefined) return;
        if (applyTimer !== undefined) { clearTimeout(applyTimer); applyTimer = undefined; }
        if (view.state.doc.toString().trim() !== appliedSource) await applyEdit(++applyVersion);
      }

      /** 活动 cell 变了:在途校验直接作废,旧格的防抖也不再应用。 */
      function disposeValidation(): void {
        validateAbort?.abort();
        validateAbort = undefined;
        if (applyTimer !== undefined) { clearTimeout(applyTimer); applyTimer = undefined; }
        applyVersion += 1;
      }

      const editorHandle = {
        async select(id: string, source?: string): Promise<void> {
          if (editingId === undefined && dirty) {
            if (saveTimer !== undefined) { clearTimeout(saveTimer); saveTimer = undefined; }
            draftText = view.state.doc.toString();
            void saveDraft(true);
          }
          await flushEdit();
          loadVersion += 1;
          const handle = boundChart()?.indicators().find((one) => one.id === id);
          const text = handle?.source ?? source;
          if (text === undefined) {
            status.dataset['kind'] = 'error';
            status.textContent = copy('这条指标已经不在图上。', 'That indicator is no longer on the chart.');
            refreshPicker();
            return;
          }
          editingId = id;
          appliedSource = text.trim();
          picker.value = id;
          add.hidden = true;
          load(text);
          status.dataset['kind'] = 'success';
          status.textContent = copy('已载入指标源码。', 'Loaded indicator source.');
        },
      };
      /** 回到新建脚本:下拉框选「新建」时用它。 */
      async function selectNew(): Promise<void> {
        await flushEdit();
        loadVersion += 1;
        editingId = undefined;
        picker.value = '';
        add.hidden = false;
        load(draftText);
        status.dataset['kind'] = 'success';
        status.textContent = copy('新建脚本。', 'New script.');
      }

      async function saveDraft(quiet = false): Promise<void> {
        if (store === undefined || editingId !== undefined) return;
        try {
          const draft = view.state.doc.toString();
          await store.update((current) => ({
            ...current,
            pine: { ...current.pine, draft, updatedAt: Date.now() },
          }));
          if (view.state.doc.toString() === draft) dirty = false;
          if (quiet) return;
          status.dataset['kind'] = 'success';
          status.textContent = copy('草稿已保存。', 'Draft saved.');
        } catch (error) {
          status.dataset['kind'] = 'error';
          status.textContent = copy(
            `草稿保存失败:${error instanceof Error ? error.message : String(error)}`,
            `Could not save the draft: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      picker.addEventListener('change', () => {
        if (picker.value === '') void selectNew();
        else void editorHandle.select(picker.value);
      });
      toolbar.append(picker, add, clear);
      root.append(toolbar, editor, status);
      body.append(root);

      let offAdded = (): void => {};
      let offRemoved = (): void => {};
      function watchChart(): void {
        offAdded();
        offRemoved();
        const active = boundChart();
        offAdded = active?.on?.('indicator:added', refreshPicker) ?? (() => {});
        offRemoved = active?.on?.('indicator:removed', refreshPicker) ?? (() => {});
      }
      watchChart();

      const onSource = (event: Event): void => {
        const detail = (event as CustomEvent<{ id?: unknown; source?: unknown }>).detail;
        if (typeof detail?.id !== 'string') return;
        void editorHandle.select(detail.id, typeof detail.source === 'string' ? detail.source : undefined);
      };
      ctx.host.addEventListener(PINE_SOURCE_EVENT, onSource);

      async function rebind(next: typeof chart): Promise<void> {
        if (next === chart) { refreshPicker(); return; }
        // 活动 cell 已经变了:旧格的在途校验和防抖都丢掉,不能拿新格的 bars 去验。
        disposeValidation();
        chart = next;
        watchChart();
        editingId = undefined;
        appliedSource = '';
        picker.value = '';
        add.hidden = false;
        refreshPicker();
        load(draftText);
      }

      refreshPicker();
      void (async () => {
        if (store === undefined) return;
        const version = ++loadVersion;
        try {
          const state = await store.read();
          // 这次读盘在途时又点了别的源码,或者用户已经开始敲:以新的为准。
          if (loadVersion !== version || dirty) return;
          draftText = state.extensions.pine?.draft ?? DEFAULT_PINE;
          load(draftText);
          if (draftText !== DEFAULT_PINE) {
            status.dataset['kind'] = 'success';
            status.textContent = copy('已恢复上次未添加的草稿。', 'Restored the unsaved draft.');
          }
        } catch {
          status.dataset['kind'] = 'error';
          status.textContent = copy('草稿读取失败。', 'Could not load the draft.');
        }
      })();

      return {
        onChart: (next) => { void rebind(next); },
        onOpen: () => { refreshPicker(); view.focus(); },
        destroy: () => {
          if (saveTimer !== undefined) {
            clearTimeout(saveTimer);
            saveTimer = undefined;
            // 关面板时最后一次改动还在防抖窗口里:先读成字符串再销毁编辑器。
            if (dirty) void saveDraft(true);
          }
          offAdded();
          offRemoved();
          ctx.host.removeEventListener(PINE_SOURCE_EVENT, onSource);
          disposeValidation();
          void flushEdit();
          view.destroy();
        },
      };
    },
  };

  definePanel(pine);

  /*
   * 标的详情：核心自带的面板。数据面是 ctx.detail 切面；provider 缺席时三个 tab
   * 都给可读空态，面板本身仍然存在（不能因为没装数据源就少一个面板）。
   */
  const detail: SidePanelDescriptor = {
    id: VELA_PANELS.detail,
    title: VELA_MESSAGES.detail,
    icon: 'dsh-detail',
    order: 1,
    width: 360,
    minWidth: 320,
    maxWidth: 640,
    resizable: true,
    maximizable: true,
    mount(ctx, body, header) {
      /*
       * Vela 的 `WidgetContext.symbol` 是 live getter，而 `Vela` 实例本身没有
       * `symbol` 字段（它把市场放在 `market` 里）。面板只认一个窄适配器：
       * symbol 从 ctx 读，事件/颜色从当前 Vela 实例读。
       */
      const chartOf = (): StockDetailChart => (current ?? ctx.chart) as StockDetailChart;
      let current: unknown;
      try {
        current = ctx.chart;
      } catch {
        current = undefined;
      }
      let viewChart = current;
      /*
       * 每次活动 cell 变化都造一个新的 view：组件按 `chart` 引用重订阅，
       * 如果复用同一个对象，onChart 换了实例但 effect 不会重跑，旧 cell 的
       * market:changed 就再也收不到了。
       */
      const makeChartView = (): StockDetailChart => ({
        get symbol() { return ctx.symbol; },
        get instrument() { return bridge?.instrumentOf?.(ctx.symbol); },
        on(event: 'market:changed' | 'theme:changed', handler: () => void): () => void {
          try {
            return chartOf().on(event, handler);
          } catch {
            return () => {};
          }
        },
        get renderer() {
          try {
            return chartOf().renderer;
          } catch {
            return undefined;
          }
        },
      });
      let chartView = makeChartView();
      const handle = mountStockDetailPanel({
        chart: chartView,
        body,
        header,
      });
      return {
        onChart: (next) => {
          current = next;
          if (next === viewChart) return;
          viewChart = next;
          chartView = makeChartView();
          handle.onChart(chartView);
        },
        onOpen: () => { handle.onOpen(); },
        destroy: () => { handle.destroy(); },
      };
    },
  };
  definePanel(detail);

  // Pine 面板加的是一条脚本指标：没有引擎时它唯一能做的事是存草稿。
  if (!scriptsEnabled) setVelaPanelVisible(VELA_PANELS.pine, false);
}
