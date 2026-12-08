/**
 * 图表页的回测入口:`POST /charts/:slug/backtests` 与 `GET /charts/:slug/backtests/:run`。
 *
 * 运行路由只做三件事:从图文档取策略源码、按区间取一段行情、把输入写成一次可重放的
 * 回测目录再交给 `backtest.run` 的执行体。结算、指标、`result.json`、报告追加全部
 * 复用宿主动作那条链,这里不复制任何一份。
 *
 * HTTP 形状(`{ status, body }`)在这里定,读写请求与响应头由 `src/index.ts` 负责。
 *
 * @module dsh-invest/host/backtest/route
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChartDocument } from '../../shared/document.ts';
import type { ChartsStore } from '../charts/index.ts';
import type { DocumentStore } from '../document/index.ts';
import { describeError } from '../../shared/errors.ts';
import { FeedError, MAX_LIMIT, type FeedBar, type HostFeed } from '../feed/index.ts';
import { investDir } from '../paths.ts';
import type { Backtest } from './index.ts';

/** 缺省区间:最近 1000 根。 */
const DEFAULT_BARS = 1_000;
/** 运行目录名:`<slug>-<UTC 年月日-时分秒>`。 */
const RUN_NAME_RE = /^[A-Za-z0-9._-]+$/;
/** 顶格的 `strategy(` 声明,与 Pine 引擎适配器的判定一致。 */
const STRATEGY_DECLARATION = /(^|\n)[ \t]*strategy\s*\(/;

/** 一次请求的依赖面。全部是闭包:工作区、行情与图表存储都按请求解析。 */
export interface ChartBacktestDeps {
  readonly charts: () => Promise<ChartsStore | undefined>;
  readonly feed: () => Promise<HostFeed | undefined>;
  readonly workspace: () => Promise<string>;
  readonly backtest: (root: string) => Backtest;
  readonly now?: () => number;
}

/** 路由结果:状态码与 JSON 正文。 */
export interface ChartBacktestReply {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

/** 一次运行的输入;未校验。 */
export interface ChartBacktestInput {
  readonly study?: unknown;
  readonly stage?: unknown;
  readonly source?: unknown;
  readonly inputs?: unknown;
  readonly from?: unknown;
  readonly to?: unknown;
}

/** 403/404/409 这类拒绝统一用这个形状。 */
function fail(status: number, code: string, message: string): ChartBacktestReply {
  return { status, body: { code, message } };
}

/** 有限数或 undefined。 */
function bound(value: unknown, path: string): number | undefined | Error {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return new Error(`${path} 必须是有限数(epoch 毫秒)`);
  }
  return value;
}

/**
 * `YYYYMMDD-HHmmssSSS`,UTC。
 *
 * 带毫秒:同一秒里连点两次「运行回测」会撞同一个目录,第二次把第一次的结果覆盖掉。
 */
function stampOf(ms: number): string {
  const at = new Date(ms);
  const pad = (value: number, size = 2): string => String(value).padStart(size, '0');
  return `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}`
    + `-${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}${pad(at.getUTCMilliseconds(), 3)}`;
}

/** 周期作为文件名时要避开路径分隔符。 */
function timeframeFileOf(timeframe: string): string {
  return timeframe.replace(/[^A-Za-z0-9._-]/g, '_');
}

/** 读图文档;读不到就是一次可重试的失败。 */
async function loadDoc(
  store: ChartsStore,
  slug: string,
): Promise<{ ok: true; doc: ChartDocument } | { ok: false; reply: ChartBacktestReply }> {
  const documentStore: DocumentStore | undefined = await store.open(slug);
  if (documentStore === undefined) {
    return { ok: false, reply: fail(404, 'not-found', `没有这张图:${slug}`) };
  }
  const loaded = await documentStore.load();
  if (!loaded.ok) {
    return { ok: false, reply: fail(502, 'data-unavailable', `读不到图文档:${loaded.message}`) };
  }
  return { ok: true, doc: loaded.doc };
}

/**
 * 区间与根数。
 *
 * 不把 `from` 交给行情面:显式区间会让上游从 `from` 一路取到 `to`,一段五年的
 * 分钟线会在取数阶段就翻上百页。这里只带 `to` 与根数,让行情面取「结束于 `to` 的
 * 最近 N 根」;`from` 由回测执行体在自己的 K 线集合上裁剪。
 */
function rangeOf(
  from: number | undefined,
  to: number | undefined,
): { to?: number; limit: number } {
  if (from === undefined && to === undefined) return { limit: DEFAULT_BARS };
  return {
    ...(to === undefined ? {} : { to }),
    limit: MAX_LIMIT,
  };
}

/**
 * 跑一次图表回测。
 * @param deps - 请求级依赖。
 * @param slug - 图 slug。
 * @param input - 未校验的请求体。
 * @returns 状态码与正文;正文是 `BacktestResult`(成功时)。
 */
export async function runChartBacktest(
  deps: ChartBacktestDeps,
  slug: string,
  input: ChartBacktestInput,
): Promise<ChartBacktestReply> {
  if (!RUN_NAME_RE.test(slug) || slug === '.' || slug === '..') {
    return fail(400, 'bad-args', `图 slug 不是安全路径:${JSON.stringify(slug)}`);
  }
  const studyId = input.study;
  if (typeof studyId !== 'string' || studyId === '') {
    return fail(400, 'bad-args', 'study 必须是图上指标 id');
  }
  const from = bound(input.from, 'from');
  if (from instanceof Error) return fail(400, 'bad-args', from.message);
  const to = bound(input.to, 'to');
  if (to instanceof Error) return fail(400, 'bad-args', to.message);
  if (from !== undefined && to !== undefined && from > to) {
    return fail(400, 'bad-args', `数据范围为空:from(${from}) > to(${to})`);
  }
  const staged = input.stage === true;
  if (input.stage !== undefined && typeof input.stage !== 'boolean') {
    return fail(400, 'bad-args', 'stage 必须是布尔值');
  }
  let providedSource: string | undefined;
  if (input.source !== undefined) {
    if (typeof input.source !== 'string' || input.source.trim() === '') {
      return fail(400, 'bad-args', 'source 必须是非空字符串');
    }
    providedSource = input.source;
  }
  let inputs: Record<string, unknown> | undefined;
  if (input.inputs !== undefined) {
    if (typeof input.inputs !== 'object' || input.inputs === null || Array.isArray(input.inputs)) {
      return fail(400, 'bad-args', 'inputs 必须是对象');
    }
    inputs = input.inputs as Record<string, unknown>;
  }

  const store = await deps.charts();
  if (store === undefined) return fail(503, 'not-implemented', '这个部署没有接图库。');
  const loaded = await loadDoc(store, slug);
  if (!loaded.ok) return loaded.reply;
  const doc = loaded.doc;

  const study = doc.studies.find((one) => one.id === studyId);
  let source: string;
  if (staged) {
    if (providedSource === undefined) {
      return fail(400, 'bad-args', '暂存回测必须带 source(图表尚未应用这条脚本)');
    }
    source = providedSource;
  } else {
    if (study === undefined) return fail(400, 'bad-args', `图上没有这条指标:${studyId}`);
    source = study.source ?? '';
    if (study.language !== 'pine' || source === '') {
      return fail(400, 'bad-args', '回测只接受 Pine 脚本指标');
    }
  }
  if (!STRATEGY_DECLARATION.test(source)) {
    return fail(400, 'bad-args', '这个脚本没有 strategy() 声明:回测入口只接受策略脚本');
  }

  let feed: HostFeed | undefined;
  try {
    feed = await deps.feed();
  } catch (error) {
    return fail(502, 'data-unavailable', `行情面不可用:${describeError(error)}`);
  }
  if (feed === undefined) return fail(502, 'data-unavailable', '这个部署没有接行情面。');

  const range = rangeOf(from, to);
  let bars: FeedBar[];
  try {
    const result = await feed.bars({
      venue: doc.instrument.venue,
      ticker: doc.instrument.ticker,
      ...(doc.instrument.market === undefined ? {} : { market: doc.instrument.market }),
      ...(doc.instrument.type === undefined ? {} : { type: doc.instrument.type }),
      timeframe: doc.timeframe,
      ...range,
    });
    bars = result.bars;
  } catch (error) {
    if (error instanceof FeedError && error.code === 'rate-limited') {
      return fail(429, 'data-unavailable', error.message);
    }
    return fail(502, 'data-unavailable', `行情取不到:${describeError(error)}`);
  }

  if (bars.length === 0) {
    return fail(400, 'bad-args', '这段区间没有 K 线:换一个区间或周期');
  }

  const root = await deps.workspace();
  const name = `${slug}-${stampOf((deps.now ?? Date.now)())}`;
  const directory = join(investDir(root), 'backtest', name);
  try {
    await mkdir(join(directory, 'data'), { recursive: true });
    await writeFile(
      join(directory, 'spec.json'),
      `${JSON.stringify({
        source,
        studyId,
        ...(inputs === undefined ? {} : { inputs }),
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
      }, null, 2)}\n`,
      'utf8',
    );
    await writeFile(
      join(directory, 'request.json'),
      `${JSON.stringify({
        chart: slug,
        study: studyId,
        venue: doc.instrument.venue,
        ticker: doc.instrument.ticker,
        ...(doc.instrument.market === undefined ? {} : { market: doc.instrument.market }),
        ...(doc.instrument.type === undefined ? {} : { type: doc.instrument.type }),
        timeframe: doc.timeframe,
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
        bars: bars.length,
        createdAt: (deps.now ?? Date.now)(),
      }, null, 2)}\n`,
      'utf8',
    );
    await writeFile(
      join(directory, 'data', `${timeframeFileOf(doc.timeframe)}.jsonl`),
      bars.map((bar) => JSON.stringify({
        time: bar.time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume ?? 0,
      })).join('\n') + '\n',
      'utf8',
    );
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    return fail(500, 'internal-error', `回测输入写不出来:${describeError(error)}`);
  }

  try {
    const backtest = deps.backtest(root);
    if (staged) {
      const result = await backtest.stage({ name, chart: slug, requireStrategy: true });
      return { status: 200, body: { ...result, staged: true } };
    }
    const result = await backtest.run({ name, chart: slug, requireStrategy: true });
    return { status: 200, body: { ...result } };
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    const message = describeError(error);
    if (code === 'bad-args') return fail(400, 'bad-args', message);
    if (code === 'engine-missing') return fail(503, 'engine-missing', message);
    if (code === 'script-error') return fail(400, 'script-error', message);
    return fail(500, 'internal-error', message);
  }
}

/**
 * 把一次暂存运行记录到图文档。
 * @param deps - 请求级依赖。
 * @param slug - 图 slug。
 * @param run - 运行目录名。
 * @param input - 未校验的请求体(`{ studyId? }`)。
 * @returns 状态码与正文。
 */
export async function commitChartBacktest(
  deps: ChartBacktestDeps,
  slug: string,
  run: string,
  input: { readonly studyId?: unknown } = {},
): Promise<ChartBacktestReply> {
  if (!RUN_NAME_RE.test(slug) || slug === '.' || slug === '..') {
    return fail(400, 'bad-args', `图 slug 不是安全路径:${JSON.stringify(slug)}`);
  }
  if (!RUN_NAME_RE.test(run) || run === '.' || run === '..') {
    return fail(400, 'bad-args', `运行名不是安全路径:${JSON.stringify(run)}`);
  }
  const studyId = input.studyId;
  if (studyId !== undefined && (typeof studyId !== 'string' || studyId === '')) {
    return fail(400, 'bad-args', 'studyId 必须是非空字符串');
  }
  const root = await deps.workspace();
  try {
    const result = await deps.backtest(root).commit({
      name: run,
      chart: slug,
      ...(studyId === undefined ? {} : { studyId }),
    });
    return { status: 200, body: { ...result } };
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    const message = describeError(error);
    if (code === 'bad-args') return fail(400, 'bad-args', message);
    if (code === 'engine-missing') return fail(503, 'engine-missing', message);
    return fail(500, 'internal-error', message);
  }
}

/**
 * 读一次运行的明细。
 * @param deps - 请求级依赖。
 * @param slug - 图 slug;运行目录里的 `request.json` 记录过它时用于校验归属。
 * @param run - 运行目录名。
 * @returns 状态码与正文。
 */
export async function readChartBacktest(
  deps: ChartBacktestDeps,
  slug: string,
  run: string,
): Promise<ChartBacktestReply> {
  if (!RUN_NAME_RE.test(run) || run === '.' || run === '..') {
    return fail(400, 'bad-args', `运行名不是安全路径:${JSON.stringify(run)}`);
  }
  const root = await deps.workspace();
  const directory = join(investDir(root), 'backtest', run);
  let text: string;
  try {
    text = await readFile(join(directory, 'result.json'), 'utf8');
  } catch {
    return fail(404, 'not-found', `没有这次回测:${run}`);
  }
  let result: unknown;
  try {
    result = JSON.parse(text);
  } catch (error) {
    return fail(500, 'internal-error', `result.json 不是合法 JSON:${describeError(error)}`);
  }
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    return fail(500, 'internal-error', 'result.json 必须是 JSON 对象');
  }
  try {
    const request = JSON.parse(await readFile(join(directory, 'request.json'), 'utf8')) as unknown;
    if (typeof request === 'object' && request !== null && !Array.isArray(request)) {
      const chart = (request as { chart?: unknown }).chart;
      if (typeof chart === 'string' && chart !== slug) {
        return fail(404, 'not-found', `这次回测属于另一张图:${chart}`);
      }
    }
  } catch {
    // 没有 request.json(宿主动作写的运行)时不校验归属。
  }
  const record = result as Record<string, unknown>;
  let spec: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(await readFile(join(directory, 'spec.json'), 'utf8')) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      spec = parsed as Record<string, unknown>;
    }
  } catch {
    // spec 读不到时只返回 result 里的事实。
  }
  return {
    status: 200,
    body: {
      name: record['name'],
      mode: record['mode'],
      initialCash: record['initialCash'],
      scriptHash: record['scriptHash'],
      metrics: record['metrics'],
      equity: Array.isArray(record['equity']) ? record['equity'] : [],
      trades: Array.isArray(record['trades']) ? record['trades'] : [],
      ...(typeof spec['studyId'] === 'string' ? { studyId: spec['studyId'] } : {}),
      ...(typeof spec['inputs'] === 'object' && spec['inputs'] !== null && !Array.isArray(spec['inputs'])
        ? { inputs: spec['inputs'] }
        : {}),
      ...(typeof spec['from'] === 'number' ? { from: spec['from'] } : {}),
      ...(typeof spec['to'] === 'number' ? { to: spec['to'] } : {}),
    },
  };
}
