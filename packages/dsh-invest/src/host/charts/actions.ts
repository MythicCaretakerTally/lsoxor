// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主侧 `chart.*` 动作 —— 图表文档与脚本。
 *
 * ## 为什么这些动作在宿主,而不是页面
 *
 * 它们的结果**不是像素**:读写的是工作区里的 `.dsh/invest/charts/<slug>/chart.json`,
 * 脚本跑的是宿主行情 + 宿主指标引擎。页面只是这份状态的展示面 —— 所以页面的存在与否
 * 不该是执行条件。留在客户端(浏览器半)时的后果是:后台会话的 agent 每改一次图,
 * 都得先把用户的窗口切到它,或者干脆失败。
 *
 * ## 数据从哪来
 *
 * 文档来自图库(`ChartsStore`,与 HTTP 路由同一个实例,所以 CAS/revision 是同一份);
 * bars 来自宿主行情面(`HostFeed`,与图表状态行同一条流水线);指标引擎来自
 * `investIndicatorEngines`,与策略信号脚本、回测用的是同一个 `pine` 实现。
 *
 * ⚠️ 因此 `chart.run_script` 的 bars 是**宿主行情**,不保证与用户屏幕上那一段
 * 逐根相同(页面可能用直连 provider,可视区间也由用户决定)。摘要里的 `bars` 字段
 * 就是为了让这件事可核对。
 *
 * ## 目标图(`chart` 参数)
 *
 * 省略时取索引里的当前图 —— 也就是页面最后一次通过 `PUT /charts/active` 写进去的
 * 那张。后台会话通常只有一张图,所以默认值就该是对的;多图时显式给 slug
 * (`chart.list` 能列出来)。
 *
 * @module dsh-invest/host/charts/actions
 */

import {
  codedError,
  type ActionRunContext,
  type InvestAction,
} from '../../shared/actions.ts';
import type { ActionRegistry } from '../../shared/actions/registry.ts';
import { projectOutput, type ChartProjection } from '../../shared/chart-projection.ts';
import { canonicalTimeframe } from '../../shared/market/time.ts';
import { timeframeOfVela, velaTimeframe } from '../../shared/invest/timeframe.ts';
import type {
  ChartDocument,
  ChartInstrument,
  Drawing,
  DrawingPoint,
  IntradayPrevious,
  Study,
} from '../../shared/document.ts';
import type { IndicatorBar, IndicatorOutput, IndicatorEngine } from '../../shared/indicator/engine.ts';
import type { IndicatorEngineRegistry } from '../../shared/indicator/registry.ts';
import { INTRADAY_PRICE_STYLE } from '../../shared/invest/intraday.ts';
import type { ProviderVenueInfo } from '../../shared/sources.ts';
import { describeError } from '../../shared/errors.ts';
import type { DocumentStore, LoadResult } from '../document/index.ts';
import { FeedError, type HostFeed } from '../feed/index.ts';
import { includeOf, optionalEnum } from '../actions/inputs.ts';
import type { ChartsStore } from './index.ts';

/**
 * 脚本动作一次取多少根 bars。
 *
 * 取 500 而不是 Vela 的首屏 300:指标(warmup)要的比「画出来的」多。刻意不取
 * `MAX_LIMIT`(5000)—— 那不是精度,只是一次更慢的上游请求。
 */
const SCRIPT_BARS = 500;

/** `chart` 参数的 schema(所有单图动作共用)。 */
const CHART_ARG = {
  type: 'string',
  description: '图的 slug;省略 = 当前图(索引里的 active)',
} as const;

/** 画线锚点:时间取 `chart.bars` 的 time,价格用原始价。 */
const DRAWING_POINT_ARGS = {
  type: 'object',
  required: ['time', 'price'],
  properties: {
    time: { type: 'integer', description: 'bar 时间(epoch 毫秒,取 chart.bars 的 time)' },
    price: { type: 'number' },
  },
} as const;

/** 一条画线的锚点;需要几个由 Vela 的图形类型决定。 */
const DRAWING_POINTS_ARGS = {
  type: 'array',
  minItems: 1,
  maxItems: 6,
  items: DRAWING_POINT_ARGS,
} as const;

/** 画线 id。 */
const DRAWING_ID_ARGS = {
  type: 'string',
  description: 'chart.add_drawing 返回的 id',
} as const;

/**
 * `chart.bars` 的缺省与上限。
 *
 * 一根 bar 约 100 字符,200 根就是 20KB —— 工具结果只有 4000 字符预算,超出会
 * 截成半段 JSON。默认给最近 30 根,`offset` 往更早翻页,单次 `limit` 上限 200。
 */
const BARS_DEFAULT = 30;
const BARS_MAX = 200;

/** `chart.run_script` 返回的穿越序列最多留几条。 */
const CROSSINGS_MAX = 20;

/** `chart.get_state` 可以按需带出的段。 */
const STATE_INCLUDES = ['studies', 'drawings', 'reports', 'workspace', 'config', 'instruments'] as const;

/** 动作依赖。 */
export interface ChartActionDeps {
  /** 宿主动作注册表。 */
  readonly registry: ActionRegistry;
  /** 调用方工作区的图库。 */
  readonly charts: (context: ActionRunContext) => Promise<ChartsStore>;
  /** 调用方工作区的行情面(脚本动作需要)。 */
  readonly feed: (context: ActionRunContext) => Promise<HostFeed>;
  /** 按 venue id 取源元数据;分时的支持判据与顶栏按钮同一份。 */
  readonly venue: (id: string) => ProviderVenueInfo | undefined;
  /** 宿主侧指标引擎注册表。 */
  readonly indicatorEngines: IndicatorEngineRegistry;
}

/** 一次解析出来的目标图。 */
interface TargetChart {
  readonly slug: string;
  readonly store: DocumentStore;
}

/** 取参数里的可选字符串。 */
function optionalText(args: unknown, key: string): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined;
  const value = (args as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 取参数里的必填字符串(空串按缺省处理:预校验只看类型)。 */
function requiredText(args: unknown, key: string): string {
  const value = optionalText(args, key);
  if (value === undefined) throw codedError('bad-args', `参数 ${key} 必须是非空字符串`);
  return value;
}

/**
 * 取可选的正整数(与参数 schema 的范围一致)。
 * @param args - 动作参数。
 * @param key - 字段名。
 * @param min - 下限。
 * @param max - 上限。
 * @returns 整数;缺省时 undefined。
 */
function optionalInteger(args: unknown, key: string, min: number, max: number): number | undefined {
  if (typeof args !== 'object' || args === null) return undefined;
  const value = (args as Record<string, unknown>)[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw codedError('bad-args', `参数 ${key} 必须是 ${min}..${max} 的整数`);
  }
  return value;
}

/** 普通对象(不是数组、不是 null)。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 读画线锚点。
 *
 * 宿主不认识 Vela 的图形类型,所以只校验「坐标本身能被画出来」:time 是整数毫秒、
 * price 是正数。锚点个数按 1–6 放行,具体要几个由客户端的图形类型决定。
 * @param args - 动作参数。
 * @returns 锚点数组。
 */
function readDrawingPoints(args: unknown): DrawingPoint[] {
  const raw = isRecord(args) ? args.points : undefined;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw codedError('bad-args', '参数 points 必须是至少 1 个锚点的数组');
  }
  if (raw.length > 6) {
    throw codedError('bad-args', '参数 points 至多 6 个锚点');
  }
  return raw.map((point, index) => {
    if (!isRecord(point)) {
      throw codedError('bad-args', `锚点 ${index} 必须是 {time, price}`);
    }
    const { time, price } = point;
    if (typeof time !== 'number' || !Number.isInteger(time) || time < 0) {
      throw codedError('bad-args', `锚点 ${index} 的 time 必须是 epoch 毫秒整数`);
    }
    if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
      throw codedError('bad-args', `锚点 ${index} 的 price 必须是正数`);
    }
    return { time, price };
  });
}

/**
 * 读画线标注;空串表示摘掉。
 * @param args - 动作参数。
 * @param key - 字段名。
 * @returns 文本、null(摘掉)或 undefined(没给)。
 */
function optionalLabel(args: unknown, key: string): string | null | undefined {
  if (!isRecord(args) || !Object.hasOwn(args, key)) return undefined;
  const value = args[key];
  if (typeof value !== 'string') {
    throw codedError('bad-args', `参数 ${key} 必须是字符串`);
  }
  return value.trim() === '' ? null : value;
}

/** 一条新画线的 id;同一份文档里不重名。 */
function newDrawingId(revision: number, drawings: readonly Drawing[]): string {
  const used = new Set(drawings.map((drawing) => drawing.id));
  let index = drawings.length;
  while (used.has(`dw_${revision}_${index}`)) index += 1;
  return `dw_${revision}_${index}`;
}

/**
 * 列图;IO 故障折成 `not-implemented`。
 *
 * 不折的话,`runHost` 会把一个没有码的异常说成 `script-error` —— 那是在告诉 agent
 * 「脚本炸了,照消息改脚本」,而它其实什么都没跑。`chart.*` 动作的读写故障一律用
 * `not-implemented`(与 HTTP 路由的 500 同一个口径)。
 * @param store - 图库。
 * @returns 列表。
 */
async function listCharts(
  store: ChartsStore,
  sessionId?: string,
): Promise<Awaited<ReturnType<ChartsStore['list']>>> {
  try {
    // `open`/`active` 按调用方 agent session 取，后台会话才不会把别的会话的
    // 当前图当成自己的默认目标。
    return await store.list(sessionId);
  } catch (error) {
    throw codedError('not-implemented', `读取图表列表失败:${describeError(error)}`);
  }
}

/**
 * 解析目标图。
 * @param store - 图库。
 * @param slug - 显式 slug;省略时取当前图。
 * @returns 目标图;一张图都没有时 `bad-args`。
 */
async function targetOf(
  store: ChartsStore,
  slug: string | undefined,
  sessionId?: string,
): Promise<TargetChart> {
  const list = await listCharts(store, sessionId);
  const target = slug ?? list.active ?? list.charts[0]?.slug;
  if (target === undefined) {
    throw codedError('bad-args', '这个工作区还没有任何一张图;先在界面上新建一张,或给出 chart 参数');
  }
  let documentStore: DocumentStore | undefined;
  try {
    documentStore = await store.open(target);
  } catch (error) {
    throw codedError('not-implemented', `打开图表文档失败:${describeError(error)}`);
  }
  if (documentStore === undefined) {
    const available = list.charts.map((chart) => chart.slug);
    throw codedError(
      'bad-args',
      `没有这张图:${target}(可用:${available.length === 0 ? '无' : available.join(', ')})`,
    );
  }
  return { slug: target, store: documentStore };
}

/**
 * 读文档;读不出来是 `not-implemented`(文档面没在正常工作,不是参数错)。
 * @param store - 文档存储。
 * @returns 读取结果(收窄成成功的那一支)。
 */
async function loadChart(store: DocumentStore): Promise<Extract<LoadResult, { ok: true }>> {
  let loaded: LoadResult;
  try {
    loaded = await store.load();
  } catch (error) {
    throw codedError('not-implemented', `读取图表文档失败:${describeError(error)}`);
  }
  if (!loaded.ok) throw codedError(loaded.code, `读取图表文档失败:${loaded.message}`);
  return loaded;
}

/**
 * 按给定 revision 提交一次 patch —— **不重试**。
 *
 * 调用方已经读过文档、且 patch 依赖那一份内容(例如「追加一条指标」)时必须用这条:
 * 重读重提会把中间别的窗口写进来的指标覆盖掉。撞车就如实回 `stale-revision`,
 * 让调用方重读后重做。
 * @param store - 文档存储。
 * @param patch - 要提交的字段。
 * @param baseRevision - 读取时看到的 revision。
 * @returns 新 revision。
 */
async function commitOnce(
  store: DocumentStore,
  patch: Partial<ChartDocument>,
  baseRevision: number,
): Promise<number> {
  let result: Awaited<ReturnType<DocumentStore['commit']>>;
  try {
    result = await store.commit(patch, baseRevision);
  } catch (error) {
    throw codedError('not-implemented', `写入图表文档失败:${describeError(error)}`);
  }
  if (result.ok) return result.revision;
  if (result.code === 'stale-revision') {
    throw codedError(
      'stale-revision',
      `文档已被其他窗口更新(revision ${String(result.revision)}),请重读后重做`,
      result.revision,
    );
  }
  throw codedError(result.code, `写入图表文档失败:${result.message}`);
}

/**
 * 提交一个**与文档内容无关**的 patch,撞车时重读重提一次。
 *
 * 一次是因为另一个窗口可能刚好写一手:无限重试会让两个执行体互相顶掉对方。第二次
 * 仍撞车就如实回 `stale-revision`。只给「换标的/换周期」这类整字段写入用。
 * @param store - 文档存储。
 * @param patch - 要提交的字段。
 * @returns 新 revision。
 */
/** 图表文档存 Vela 周期；动作的对外契约用核心 N+单位写法。 */
function contractTimeframeOf(vela: string): string {
  return timeframeOfVela(vela) ?? vela;
}

async function commitChart(
  store: DocumentStore,
  patch: Partial<ChartDocument>,
): Promise<number> {
  for (let attempt = 0; ; attempt += 1) {
    const current = await loadChart(store);
    try {
      return await commitOnce(store, patch, current.doc.revision);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === 'stale-revision' && attempt === 0) continue;
      throw error;
    }
  }
}

/**
 * 改 drawings 的读—改—写:撞车时重读一次再做。
 *
 * 整块替换 `drawings[]` 意味着 patch 依赖刚读到的那一份,所以撞车不能拿旧快照重提;
 * 重读后由 `build` 重新算一遍(追加、改某条、删某条都适用)。中途失败就如实回
 * `stale-revision`。
 * @param store - 文档存储。
 * @param build - 从当前文档算出新的 drawings 与要返回的值。
 * @returns 新 revision 与 build 的值。
 */
async function commitDrawings<T>(
  store: DocumentStore,
  build: (doc: ChartDocument) => { drawings: Drawing[]; value: T },
): Promise<{ revision: number; value: T }> {
  for (let attempt = 0; ; attempt += 1) {
    const loaded = await loadChart(store);
    const { drawings, value } = build(loaded.doc);
    try {
      const revision = await commitOnce(store, { drawings }, loaded.doc.revision);
      return { revision, value };
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === 'stale-revision' && attempt === 0) continue;
      throw error;
    }
  }
}

/**
 * 分时是否可用：venue 声明了交易时段，且周期表里有 1 分钟。
 *
 * 与顶栏「分时」按钮的判据一致：没有「一场交易」的 24 小时市场不做分时。
 * @param deps - 动作依赖。
 * @param doc - 图表文档（只读结构化标的，不解析 instrument 串）。
 * @returns 不可用的原因；可用时 undefined。
 */
function intradayUnsupported(deps: ChartActionDeps, doc: ChartDocument): string | undefined {
  const venue = deps.venue(doc.instrument.venue);
  if (venue === undefined) return `行情源 ${doc.instrument.venue} 不在这个部署里`;
  if (venue.clock === undefined) return `行情源 ${doc.instrument.venue} 没有交易时段(24 小时市场没有分时)`;
  if (!venue.timeframes.includes('1')) return `行情源 ${doc.instrument.venue} 不提供 1 分钟周期`;
  return undefined;
}

/** 读文档里记录的「进入分时前的一对值」；手改坏了就当没有。 */
function intradayPreviousOf(raw: unknown): IntradayPrevious | undefined {
  if (!isRecord(raw)) return undefined;
  const priceStyle = raw['priceStyle'];
  const timeframe = raw['timeframe'];
  if (typeof priceStyle !== 'string' || priceStyle === '') return undefined;
  if (typeof timeframe !== 'string' || timeframe === '') return undefined;
  return { priceStyle, timeframe };
}

/**
 * 分时模式的读—改—写。
 *
 * 补丁依赖刚读到的画法与周期，所以撞车时重读重算一次，而不是拿旧快照重提。
 * @param store - 文档存储。
 * @param build - 从当前文档算出补丁与要返回的「进入前的一对值」。
 * @returns 新 revision、进入前的一对值与标的。
 */
async function commitIntraday(
  store: DocumentStore,
  build: (doc: ChartDocument) => { patch: Partial<ChartDocument>; previous: IntradayPrevious },
): Promise<{ revision: number; previous: IntradayPrevious; instrument: ChartInstrument }> {
  for (let attempt = 0; ; attempt += 1) {
    const loaded = await loadChart(store);
    const { patch, previous } = build(loaded.doc);
    try {
      const revision = await commitOnce(store, patch, loaded.doc.revision);
      return { revision, previous, instrument: loaded.doc.instrument };
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === 'stale-revision' && attempt === 0) continue;
      throw error;
    }
  }
}

/**
 * 为脚本动作取 bars。
 *
 * 失败码刻意分开:`not-covered`(这个源没有这只票)是 `bad-args`,重试无益;
 * 限速/上游故障是 `data-unavailable`(过一会儿就可能好)。
 * @param deps - 动作依赖。
 * @param context - 调用方上下文。
 * @param doc - 图表文档(标的与周期)。
 * @param limit - 取多少根;缺省按脚本暖启动的量。
 * @returns bars(与引擎的输入同形)。
 */
async function loadBars(
  deps: ChartActionDeps,
  context: ActionRunContext,
  doc: ChartDocument,
  limit: number = SCRIPT_BARS,
): Promise<{ bars: IndicatorBar[]; venue: string; ticker: string }> {
  const instrument = doc.instrument;
  let feed: HostFeed;
  try {
    feed = await deps.feed(context);
  } catch (error) {
    throw codedError('data-unavailable', `行情面不可用:${describeError(error)}`);
  }
  try {
    const result = await feed.bars({
      venue: instrument.venue,
      ticker: instrument.ticker,
      ...(instrument.market === undefined ? {} : { market: instrument.market }),
      ...(instrument.type === undefined ? {} : { type: instrument.type }),
      timeframe: doc.timeframe,
      limit,
    });
    return {
      venue: instrument.venue,
      ticker: instrument.ticker,
      bars: result.bars.map((bar) => ({
        time: bar.time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        ...(bar.volume === undefined ? {} : { volume: bar.volume }),
      })),
    };
  } catch (error) {
    if (error instanceof FeedError) {
      if (error.code === 'not-covered' || error.code === 'bad-args') {
        throw codedError(
          'bad-args',
          `行情源 ${instrument.venue} 取不到 ${instrument.ticker}(${doc.timeframe}):${error.message}`,
        );
      }
      throw codedError(
        'data-unavailable',
        `行情源 ${instrument.venue} 暂时取不到 ${instrument.ticker}(${doc.timeframe}):${error.message}`,
      );
    }
    throw codedError(
      'data-unavailable',
      `行情源 ${instrument.venue} 暂时取不到 ${instrument.ticker}(${doc.timeframe}):${describeError(error)}`,
    );
  }
}

/** 取 pine 引擎;没有就是 `engine-missing`(装子插件能解决,不是重试能解决的)。 */
function requireEngine(deps: ChartActionDeps): IndicatorEngine {
  const engine = deps.indicatorEngines.get('pine');
  if (engine === undefined) {
    throw codedError('engine-missing', '没有注册 pine 引擎(安装 dsh-invest-pine 后重试)');
  }
  return engine;
}

/** 跑脚本;编译/运行失败统一是 `script-error`(说明里保留引擎给的行号)。 */
async function runEngine(
  engine: IndicatorEngine,
  source: string,
  bars: readonly IndicatorBar[],
): Promise<IndicatorOutput> {
  try {
    return await engine.run(source, bars);
  } catch (error) {
    throw codedError('script-error', describeError(error));
  }
}

/** 一条指标在文档里的标题:显式且非空 > 第一个 plot 的标题 > `Pine`。 */
function studyTitle(title: string | undefined, output: IndicatorOutput): string {
  if (title !== undefined && title.length > 0) return title;
  return output.plots[0]?.title ?? 'Pine';
}

/**
 * 注册宿主侧图表动作。
 * @param deps - 动作依赖。
 * @returns 幂等 disposer。
 */
export function registerChartDocumentActions(deps: ChartActionDeps): () => void {
  const actions: InvestAction[] = [
    {
      name: 'chart.list',
      side: 'host',
      class: 'headless',
      title: '列出这个工作区的所有图(含当前图与开着的标签)',
      args: { type: 'object' },
      idempotency: 'pure',
      async run(_args, context) {
        const store = await deps.charts(context ?? {});
        const list = await listCharts(store, context?.sessionId);
        return {
          charts: list.charts.map((chart) => ({
            slug: chart.slug,
            name: chart.name,
            ...(chart.instrument === undefined ? {} : { instrument: chart.instrument }),
            timeframe: contractTimeframeOf(chart.timeframe),
            revision: chart.revision,
            ...(chart.broken === undefined ? {} : { broken: chart.broken }),
          })),
          active: list.active,
          open: list.open,
        };
      },
    },
    {
      name: 'chart.get_state',
      side: 'host',
      class: 'headless',
      title: '读图表状态摘要(标的/周期/revision/文档路径);要细节用 include 或 detail:"full"',
      args: {
        type: 'object',
        properties: {
          chart: CHART_ARG,
          include: {
            type: 'array',
            items: { type: 'string', enum: [...STATE_INCLUDES] },
            description: '逐段放大:studies / drawings / reports / workspace / config / instruments(多 cell 的标的)',
          },
          detail: { type: 'string', enum: ['compact', 'full'], description: 'full = 整份 chart.json 文档' },
        },
      },
      returns: {
        type: 'object',
        required: ['chart', 'path', 'revision', 'instrument', 'timeframe', 'counts'],
        properties: {
          chart: { type: 'string', description: '图的 slug' },
          path: { type: 'string', description: 'chart.json 的绝对路径;要全文直接读这个文件' },
          revision: { type: 'integer' },
          instrument: { type: 'object' },
          timeframe: { type: 'string' },
          priceStyle: { type: 'string' },
          source: { type: 'string', description: 'file / default / backup' },
          sourceKind: { type: 'string', enum: ['host'] },
          counts: {
            type: 'object',
            properties: {
              studies: { type: 'integer' },
              drawings: { type: 'integer' },
              reports: { type: 'integer' },
            },
          },
          studies: { type: 'array', description: 'include 带 studies 时才有' },
          drawings: { type: 'array', description: 'include 带 drawings 时才有' },
          reports: { type: 'array', description: 'include 带 reports 时才有' },
          workspace: { description: 'include 带 workspace 时才有;Vela 的完整工作区状态' },
          config: { description: 'include 带 config 时才有;Vela 外观配置' },
          instruments: { type: 'object', description: 'include 带 instruments 时才有;多 cell 的标的名册' },
          document: { description: 'detail:"full" 时才有;整份 chart.json' },
        },
      },
      examples: [{}, { include: ['drawings'] }],
      idempotency: 'pure',
      async run(args, context) {
        const store = await deps.charts(context ?? {});
        const target = await targetOf(store, optionalText(args, 'chart'), context?.sessionId);
        const loaded = await loadChart(target.store);
        const detail = optionalEnum(args, 'detail', ['compact', 'full'] as const);
        const include = includeOf(args, [...STATE_INCLUDES]);
        const doc = loaded.doc;
        const summary: Record<string, unknown> = {
          chart: target.slug,
          path: target.store.file,
          revision: doc.revision,
          instrument: doc.instrument,
          timeframe: contractTimeframeOf(doc.timeframe),
          ...(doc.priceStyle === undefined ? {} : { priceStyle: doc.priceStyle }),
          source: loaded.source,
          // 文档里的标的一律由宿主提供,来源恒为 `host`。
          sourceKind: 'host',
          counts: {
            studies: doc.studies.length,
            drawings: doc.drawings.length,
            reports: doc.reports.length,
          },
          ...(doc.name === undefined ? {} : { name: doc.name }),
          ...(doc.intradayPrevious === undefined ? {} : { intradayPrevious: doc.intradayPrevious }),
        };
        if (detail === 'full') {
          // 整份文档已经包含下面每一段,再拆一遍只是把同一份内容发两次。
          summary['document'] = doc;
          return summary;
        }
        for (const key of ['studies', 'drawings', 'reports', 'workspace', 'config'] as const) {
          if (!include.has(key)) continue;
          const value = doc[key];
          if (value !== undefined) summary[key] = value;
        }
        if (include.has('instruments') && doc.workspaceInstruments !== undefined) {
          summary['instruments'] = doc.workspaceInstruments;
        }
        return summary;
      },
    },
    {
      name: 'chart.set_symbol',
      side: 'host',
      class: 'display',
      displayAt: 'chart',
      title: '切换标的并保存(后台可执行;用户打开图表页即可看到)',
      args: {
        type: 'object',
        required: ['venue', 'ticker'],
        properties: {
          chart: CHART_ARG,
          venue: { type: 'string', description: '场所 id,例如 binance / tencent' },
          ticker: { type: 'string', description: '源侧 ticker,例如 BTCUSDT / 000002' },
          market: { type: 'string', description: '规范市场键,例如 spot / linear-usdt / stock' },
        },
      },
      idempotency: 'mutable',
      async run(args, context) {
        const market = optionalText(args, 'market');
        const instrument: ChartInstrument = {
          venue: requiredText(args, 'venue'),
          ticker: requiredText(args, 'ticker'),
          ...(market === undefined ? {} : { market }),
        };
        const store = await deps.charts(context ?? {});
        const target = await targetOf(store, optionalText(args, 'chart'), context?.sessionId);
        const revision = await commitChart(target.store, { instrument });
        return { chart: target.slug, revision, instrument };
      },
    },
    {
      name: 'chart.set_timeframe',
      side: 'host',
      class: 'display',
      displayAt: 'chart',
      title: '切换周期并保存(后台可执行;用户打开图表页即可看到)',
      args: {
        type: 'object',
        required: ['timeframe'],
        properties: {
          chart: CHART_ARG,
          timeframe: { type: 'string', description: '契约周期，例如 1h / 1d / 1y；旧 Vela 写法也接受' },
        },
      },
      idempotency: 'mutable',
      async run(args, context) {
        const raw = requiredText(args, 'timeframe');
        const core = canonicalTimeframe(raw);
        if (core === undefined) throw codedError('bad-args', `timeframe 不是合法的契约周期:${raw}`);
        const timeframe = velaTimeframe(core);
        if (timeframe === undefined) throw codedError('bad-args', `timeframe 没有 Vela 写法:${raw}`);
        const store = await deps.charts(context ?? {});
        const target = await targetOf(store, optionalText(args, 'chart'), context?.sessionId);
        const revision = await commitChart(target.store, { timeframe });
        return { chart: target.slug, revision, timeframe: core };
      },
    },
    {
      name: 'chart.open_intraday',
      side: 'host',
      class: 'display',
      displayAt: 'chart',
      title: '切到分时(1 分钟 + dsh-intraday 画法)并保存(后台可执行;用户打开图表页即可看到)',
      args: { type: 'object', properties: { chart: CHART_ARG } },
      returns: {
        type: 'object',
        description: '切到分时后的画法、周期与进入前的一对值;close 用它恢复',
        properties: {
          chart: { type: 'string', description: '图 slug' },
          revision: { type: 'integer', description: '写入后的文档 revision' },
          instrument: { type: 'object', description: '图的标的(结构化身份)' },
          priceStyle: { type: 'string', description: `画法,固定 ${INTRADAY_PRICE_STYLE}` },
          timeframe: { type: 'string', description: '周期,固定 1m' },
          previous: {
            type: 'object',
            description: '进入前的画法与周期',
            properties: {
              priceStyle: { type: 'string' },
              timeframe: { type: 'string' },
            },
          },
        },
      },
      examples: [{}, { chart: 'main' }],
      errors: ['bad-args', 'stale-revision'],
      links: ['chart.close_intraday', 'chart.get_state', 'chart.bars'],
      idempotency: 'mutable',
      async run(args, context) {
        const store = await deps.charts(context ?? {});
        const target = await targetOf(store, optionalText(args, 'chart'), context?.sessionId);
        const { revision, previous, instrument } = await commitIntraday(target.store, (doc) => {
          if (doc.priceStyle === INTRADAY_PRICE_STYLE) {
            throw codedError('bad-args', '这张图已经是分时;要回 K 线用 chart.close_intraday');
          }
          const unsupported = intradayUnsupported(deps, doc);
          if (unsupported !== undefined) {
            throw codedError('bad-args', `这张图不能看分时:${unsupported}`);
          }
          const before: IntradayPrevious = {
            priceStyle: doc.priceStyle ?? 'candles',
            timeframe: doc.timeframe,
          };
          return {
            patch: { priceStyle: INTRADAY_PRICE_STYLE, timeframe: '1', intradayPrevious: before },
            previous: before,
          };
        });
        return {
          chart: target.slug,
          revision,
          instrument,
          priceStyle: INTRADAY_PRICE_STYLE,
          timeframe: '1m',
          previous: { ...previous, timeframe: contractTimeframeOf(previous.timeframe) },
        };
      },
    },
    {
      name: 'chart.close_intraday',
      side: 'host',
      class: 'display',
      displayAt: 'chart',
      title: '从分时回到进入前的画法与周期(后台可执行;用户打开图表页即可看到)',
      args: { type: 'object', properties: { chart: CHART_ARG } },
      returns: {
        type: 'object',
        description: '恢复后的画法与周期',
        properties: {
          chart: { type: 'string', description: '图 slug' },
          revision: { type: 'integer', description: '写入后的文档 revision' },
          instrument: { type: 'object', description: '图的标的(结构化身份)' },
          priceStyle: { type: 'string', description: '恢复后的画法' },
          timeframe: { type: 'string', description: '恢复后的周期' },
        },
      },
      examples: [{}, { chart: 'main' }],
      errors: ['bad-args', 'stale-revision'],
      links: ['chart.open_intraday', 'chart.get_state'],
      idempotency: 'mutable',
      async run(args, context) {
        const store = await deps.charts(context ?? {});
        const target = await targetOf(store, optionalText(args, 'chart'), context?.sessionId);
        const { revision, previous, instrument } = await commitIntraday(target.store, (doc) => {
          if (doc.priceStyle !== INTRADAY_PRICE_STYLE) {
            throw codedError('bad-args', '这张图不在分时模式');
          }
          const before = intradayPreviousOf(doc.intradayPrevious);
          if (before === undefined) {
            throw codedError(
              'bad-args',
              '这张图不是由 chart.open_intraday 进入分时的,没有记录进入前的画法与周期;请在图表页点「K线」退出',
            );
          }
          return {
            patch: {
              priceStyle: before.priceStyle,
              timeframe: before.timeframe,
              intradayPrevious: undefined,
            },
            previous: before,
          };
        });
        return {
          chart: target.slug,
          revision,
          instrument,
          priceStyle: previous.priceStyle,
          timeframe: contractTimeframeOf(previous.timeframe),
        };
      },
    },
    {
      name: 'chart.bars',
      side: 'host',
      class: 'headless',
      title: '读最近 N 根 K 线(默认 30 根;offset 往更早翻页)',
      args: {
        type: 'object',
        properties: {
          chart: CHART_ARG,
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: BARS_MAX,
            description: `根数,缺省 ${BARS_DEFAULT},最大 ${BARS_MAX}`,
          },
          offset: {
            type: 'integer',
            minimum: 0,
            maximum: 4700,
            description: '跳过最近的多少根(0 = 最新一页);看更早的历史用它翻页',
          },
        },
      },
      returns: {
        type: 'object',
        required: ['chart', 'instrument', 'timeframe', 'count', 'limit', 'offset', 'bars'],
        properties: {
          chart: { type: 'string' },
          instrument: { type: 'object' },
          timeframe: { type: 'string' },
          count: { type: 'integer', description: '本页实际根数' },
          limit: { type: 'integer' },
          offset: { type: 'integer' },
          bars: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                time: { type: 'integer', description: 'bar 起始时刻(epoch 毫秒),画线锚点用它' },
                open: { type: 'number' },
                high: { type: 'number' },
                low: { type: 'number' },
                close: { type: 'number' },
                volume: { type: 'number' },
              },
            },
          },
        },
      },
      examples: [{}, { limit: 60 }, { limit: 60, offset: 60 }],
      idempotency: 'pure',
      async run(args, context) {
        const limit = optionalInteger(args, 'limit', 1, BARS_MAX) ?? BARS_DEFAULT;
        const offset = optionalInteger(args, 'offset', 0, 4700) ?? 0;
        const store = await deps.charts(context ?? {});
        const target = await targetOf(store, optionalText(args, 'chart'), context?.sessionId);
        const loaded = await loadChart(target.store);
        const fetched = await loadBars(deps, context ?? {}, loaded.doc, limit + offset);
        const end = Math.max(0, fetched.bars.length - offset);
        const bars = fetched.bars.slice(Math.max(0, end - limit), end);
        return {
          chart: target.slug,
          instrument: loaded.doc.instrument,
          timeframe: contractTimeframeOf(loaded.doc.timeframe),
          count: bars.length,
          limit,
          offset,
          bars,
        };
      },
    },
    {
      name: 'chart.add_drawing',
      side: 'host',
      class: 'display',
      displayAt: 'chart',
      title: '加一条画线并保存(后台可执行;用户打开图表页即可看到)',
      args: {
        type: 'object',
        required: ['type', 'points'],
        properties: {
          chart: CHART_ARG,
          type: {
            type: 'string',
            description: 'Vela 图形类型:trendline / hline / hray / text / parallelchannel / box 等',
          },
          points: DRAWING_POINTS_ARGS,
          label: { type: 'string', description: '标注文字(text 图形的内容)' },
          color: { type: 'string', description: '线色,如 #2962ff' },
        },
      },
      idempotency: 'mutable',
      async run(args, context) {
        const type = requiredText(args, 'type');
        const points = readDrawingPoints(args);
        const label = optionalLabel(args, 'label');
        const color = optionalText(args, 'color');
        const store = await deps.charts(context ?? {});
        const target = await targetOf(store, optionalText(args, 'chart'), context?.sessionId);
        const { revision, value: drawing } = await commitDrawings(target.store, (doc) => {
          const drawing: Drawing = {
            id: newDrawingId(doc.revision, doc.drawings),
            type,
            points,
            ...(label === null || label === undefined ? {} : { label }),
            ...(color === undefined ? {} : { style: { color } }),
          };
          return { drawings: [...doc.drawings, drawing], value: drawing };
        });
        return { chart: target.slug, revision, drawing };
      },
    },
    {
      name: 'chart.update_drawing',
      side: 'host',
      class: 'display',
      displayAt: 'chart',
      title: '改一条画线的锚点/标注/颜色(后台可执行;用户打开图表页即可看到)',
      args: {
        type: 'object',
        required: ['id'],
        properties: {
          chart: CHART_ARG,
          id: DRAWING_ID_ARGS,
          points: DRAWING_POINTS_ARGS,
          label: { type: 'string', description: '新的标注文字;空串表示摘掉' },
          color: { type: 'string', description: '新的线色,如 #2962ff' },
        },
      },
      idempotency: 'mutable',
      async run(args, context) {
        const id = requiredText(args, 'id');
        const points = isRecord(args) && Object.hasOwn(args, 'points') ? readDrawingPoints(args) : undefined;
        const label = optionalLabel(args, 'label');
        const color = optionalText(args, 'color');
        if (points === undefined && label === undefined && color === undefined) {
          throw codedError('bad-args', '至少给出 points / label / color 之一');
        }
        const store = await deps.charts(context ?? {});
        const target = await targetOf(store, optionalText(args, 'chart'), context?.sessionId);
        const { revision, value: drawing } = await commitDrawings(target.store, (doc) => {
          const index = doc.drawings.findIndex((one) => one.id === id);
          if (index < 0) {
            const available = doc.drawings.map((one) => one.id);
            throw codedError(
              'bad-args',
              `没有这条画线:${id}(可用:${available.length === 0 ? '无' : available.join(', ')})`,
            );
          }
          const next: Drawing = { ...doc.drawings[index]!, points: points ?? doc.drawings[index]!.points };
          if (label === null) delete next.label;
          else if (label !== undefined) next.label = label;
          if (color !== undefined) next.style = { ...next.style, color };
          const drawings = [...doc.drawings];
          drawings[index] = next;
          return { drawings, value: next };
        });
        return { chart: target.slug, revision, drawing };
      },
    },
    {
      name: 'chart.remove_drawing',
      side: 'host',
      class: 'display',
      displayAt: 'chart',
      title: '删一条画线(后台可执行;用户打开图表页即可看到)',
      args: {
        type: 'object',
        required: ['id'],
        properties: {
          chart: CHART_ARG,
          id: DRAWING_ID_ARGS,
        },
      },
      idempotency: 'mutable',
      async run(args, context) {
        const id = requiredText(args, 'id');
        const store = await deps.charts(context ?? {});
        const target = await targetOf(store, optionalText(args, 'chart'), context?.sessionId);
        const { revision } = await commitDrawings(target.store, (doc) => {
          if (!doc.drawings.some((one) => one.id === id)) {
            const available = doc.drawings.map((one) => one.id);
            throw codedError(
              'bad-args',
              `没有这条画线:${id}(可用:${available.length === 0 ? '无' : available.join(', ')})`,
            );
          }
          return { drawings: doc.drawings.filter((one) => one.id !== id), value: undefined };
        });
        return { chart: target.slug, revision, removed: id };
      },
    },
    {
      name: 'chart.run_script',
      side: 'host',
      class: 'headless',
      title: '在当前图上运行脚本并返回投影(用宿主行情与指标引擎)',
      args: {
        type: 'object',
        required: ['source'],
        properties: {
          chart: CHART_ARG,
          source: { type: 'string' },
          last: { type: 'integer', minimum: 1, maximum: 500 },
        },
      },
      idempotency: 'pure',
      timeoutMs: 30000,
      async run(args, context) {
        const source = requiredText(args, 'source');
        const last = optionalInteger(args, 'last', 1, 500);
        const store = await deps.charts(context ?? {});
        const target = await targetOf(store, optionalText(args, 'chart'), context?.sessionId);
        const loaded = await loadChart(target.store);
        const { bars, venue, ticker } = await loadBars(deps, context ?? {}, loaded.doc);
        if (bars.length === 0) {
          // 空 bars 上跑脚本得到的是"所有线都是 null",那会把「数据还没到」伪装成
          // 一次成功的运行;重试(等数据)才是正确响应。
          throw codedError('data-unavailable', `行情源 ${venue} 没有返回 ${ticker} 的 bars`);
        }
        const output = await runEngine(requireEngine(deps), source, bars);
        const projection = projectOutput(output, bars, last === undefined ? {} : { last });
        // 穿越序列随 bar 数线性增长:只留最近几条,总数单独报。
        const crossings = projection.crossings.slice(-CROSSINGS_MAX);
        return {
          chart: target.slug,
          instrument: loaded.doc.instrument,
          timeframe: contractTimeframeOf(loaded.doc.timeframe),
          bars: bars.length,
          ...projection,
          crossings,
          crossingCount: projection.crossings.length,
        };
      },
    },
    {
      name: 'chart.apply_script',
      side: 'host',
      class: 'display',
      displayAt: 'chart',
      title: '把脚本指标加到图上并保存(后台可执行;用户打开图表页即可看到)',
      args: {
        type: 'object',
        required: ['source'],
        properties: {
          chart: CHART_ARG,
          source: { type: 'string' },
          title: { type: 'string' },
        },
      },
      idempotency: 'mutable',
      timeoutMs: 30000,
      async run(args, context) {
        const source = requiredText(args, 'source');
        const title = optionalText(args, 'title');
        const store = await deps.charts(context ?? {});
        const target = await targetOf(store, optionalText(args, 'chart'), context?.sessionId);
        const loaded = await loadChart(target.store);
        const { bars, venue, ticker } = await loadBars(deps, context ?? {}, loaded.doc);
        if (bars.length === 0) {
          throw codedError('data-unavailable', `行情源 ${venue} 没有返回 ${ticker} 的 bars`);
        }
        /*
         * 先跑一遍再提交:编译失败时文档必须**一个字节都不动**,否则用户的
         * chart.json 里会留下一条永远画不出来的指标。
         */
        const output = await runEngine(requireEngine(deps), source, bars);
        const projection: ChartProjection = projectOutput(output, bars);
        const studies = loaded.doc.studies;
        const study: Study = {
          id: `s_${loaded.doc.revision}_${studies.length}`,
          language: 'pine',
          visible: true,
          title: studyTitle(title, output),
          source,
          inputs: {},
        };
        /*
         * 这一条 patch 依赖刚才读到的那一份 `studies`,所以**不能**重读重提:
         * 中间别的窗口若加了指标,重提会把它覆盖掉。撞车就回 `stale-revision`。
         */
        const revision = await commitOnce(
          target.store,
          { studies: [...studies, study] },
          loaded.doc.revision,
        );
        return { chart: target.slug, revision, study: study.id, projection };
      },
    },
  ];

  const disposers = [
    deps.registry.describe('chart', '图表:chart.*;读/写 chart.json(含画线)与 Pine 脚本,chart.open_intraday / chart.close_intraday 切换分时,chart.screenshot 需要画着本会话的页面。'),
    ...actions.map((action) => deps.registry.register(action)),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}
