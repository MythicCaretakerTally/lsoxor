// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主侧 `chart.backtest.*` 动作 —— 面向 agent 的图表回测与策略迭代。
 *
 * 一次运行分两段：先同步等一小段时间，等到结果就直接返回指标；没等到就留在后台，
 * 完成后把摘要作为一条 user message 投回**发起这次调用的 agent 会话**。异步那段
 * 复用宿主的 `agents.followup`，所以用户关掉面板、切到别的会话都不影响。
 *
 * 策略源码通过 `source` 传入时走暂存运行：只写 `backtest/<run>` 的结果，不往图上
 * 加指标；这样模型可以反复改源码、比较指标。要把某一版固定到图上，仍用
 * `chart.apply_script`，再用 `study` 跑一次，报告才会进入编辑器历史。
 *
 * @module dsh-invest/host/backtest/actions
 */

import { randomUUID } from 'node:crypto';
import {
  codedError,
  type ActionErrorCode,
  type ActionRunContext,
  type InvestAction,
} from '../../shared/actions.ts';
import type { ActionRegistry } from '../../shared/actions/registry.ts';
import type { ChartDocument, Study } from '../../shared/document.ts';
import { describeError } from '../../shared/errors.ts';
import { optionalBoolean, optionalInteger, optionalText, recordOf } from '../actions/inputs.ts';
import type { ChartsStore } from '../charts/index.ts';
import type { HostFeed } from '../feed/index.ts';
import type { Backtest } from './index.ts';
import {
  readChartBacktest,
  runChartBacktest,
  type ChartBacktestDeps,
  type ChartBacktestReply,
} from './route.ts';

/** 顶格的 `strategy(` 声明，与回测入口的判定一致。 */
const STRATEGY_DECLARATION = /(^|\n)[ \t]*strategy\s*\(/;

/** 同步等待上限；超过就转后台并把结果投回会话。 */
const DEFAULT_WAIT_MS = 20_000;
const MAX_WAIT_MS = 120_000;

/** 结果回给模型时最多带多少笔成交与净值点。 */
const RESULT_TRADES = 20;
const RESULT_TRADES_MAX = 100;
const RESULT_EQUITY = 24;

/** 后台任务的保留时间与数量上限。 */
const JOB_TTL_MS = 30 * 60_000;
const JOB_MAX = 64;

/** 异步完成后的投递内容。 */
export interface BacktestPrompt {
  readonly jobId: string;
  readonly chart: string;
  readonly run?: string;
  readonly text: string;
  readonly result?: Record<string, unknown>;
}

/** 动作依赖。服务全部惰性求值，晚到也能接上。 */
export interface ChartBacktestActionDeps {
  readonly registry: ActionRegistry;
  readonly charts: (context: ActionRunContext) => Promise<ChartsStore | undefined>;
  readonly feed: (context: ActionRunContext) => Promise<HostFeed | undefined>;
  readonly workspace: (context: ActionRunContext) => Promise<string>;
  readonly backtest: (root: string) => Backtest;
  /** 把摘要投回发起调用的 agent 会话；缺席时只保留任务状态。 */
  readonly prompt?: (sessionId: string, prompt: BacktestPrompt) => Promise<boolean> | boolean;
  readonly now?: () => number;
}

type JobStatus = 'running' | 'done' | 'failed';

interface BacktestJob {
  readonly id: string;
  readonly sessionId?: string;
  readonly chart: string;
  readonly studyId: string;
  readonly startedAt: number;
  status: JobStatus;
  run?: string;
  result?: Record<string, unknown>;
  error?: { readonly code: ActionErrorCode; readonly message: string };
  finishedAt?: number;
  notify: boolean;
  promise: Promise<void>;
}

/** 取参数里的时间：epoch 毫秒或 ISO 8601。 */
function timeOf(args: unknown, key: string): number | undefined {
  const value = recordOf(args)?.[key];
  if (value === undefined) return undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  throw codedError('bad-args', `${key} 必须是 epoch 毫秒或 ISO 8601 时间`);
}

/** 可选对象参数。 */
function objectOf(args: unknown, key: string): Record<string, unknown> | undefined {
  const value = recordOf(args)?.[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw codedError('bad-args', `${key} 必须是对象`);
  }
  return value as Record<string, unknown>;
}

/** 路由失败折成动作失败码。 */
function routeError(reply: ChartBacktestReply): never {
  const code = typeof reply.body.code === 'string' ? reply.body.code : 'script-error';
  const message = typeof reply.body.message === 'string' ? reply.body.message : '回测失败';
  const mapped: ActionErrorCode = code === 'bad-args' || code === 'script-error'
    || code === 'engine-missing' || code === 'data-unavailable' || code === 'not-implemented'
    ? code
    : code === 'not-found' ? 'bad-args' : 'not-implemented';
  throw codedError(mapped, message);
}

/** 从文档里找一条策略指标。 */
function strategyOf(doc: ChartDocument, studyId?: string): Study | undefined {
  const strategies = doc.studies.filter((study) => study.language === 'pine'
    && STRATEGY_DECLARATION.test(study.source ?? ''));
  return studyId === undefined
    ? strategies[strategies.length - 1]
    : strategies.find((study) => study.id === studyId);
}

/** 数字指标的安全格式。 */
function numberText(value: unknown, suffix = ''): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(2)}${suffix}` : '—';
}

/** 回测摘要里的指标。 */
function metricsOf(value: unknown): Record<string, number> {
  const record = recordOf(value);
  if (record === undefined) return {};
  const metrics: Record<string, number> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry === 'number' && Number.isFinite(entry)) metrics[key] = entry;
  }
  return metrics;
}

/** 摘要。 */
function summaryOf(input: {
  readonly chart: string;
  readonly studyId: string;
  readonly from?: number;
  readonly to?: number;
  readonly staged: boolean;
  readonly body: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    status: 'done',
    chart: input.chart,
    run: typeof input.body.name === 'string' ? input.body.name : '',
    studyId: input.studyId,
    mode: typeof input.body.mode === 'string' ? input.body.mode : 'strategy',
    staged: input.body.staged === true || input.staged,
    metrics: metricsOf(input.body.metrics),
    scriptHash: typeof input.body.scriptHash === 'string' ? input.body.scriptHash : '',
    reportAppended: input.body.reportAppended === true,
    ...(input.from === undefined ? {} : { from: input.from }),
    ...(input.to === undefined ? {} : { to: input.to }),
    ...(Array.isArray(input.body.warnings) ? { warnings: input.body.warnings } : {}),
  };
}

/** 后台任务的可读状态。 */
function jobView(job: BacktestJob): Record<string, unknown> {
  return {
    jobId: job.id,
    status: job.status,
    chart: job.chart,
    studyId: job.studyId,
    ...(job.run === undefined ? {} : { run: job.run }),
    ...(job.result === undefined ? {} : { result: job.result }),
    ...(job.error === undefined ? {} : { error: job.error }),
  };
}

/** 后台完成后的提示词。 */
function promptOf(job: BacktestJob): string {
  const result = job.result ?? {};
  const metrics = metricsOf(result.metrics);
  const lines = [
    `[回测完成] ${job.chart}${job.run === undefined ? '' : ` / ${job.run}`}`,
  ];
  if (job.status === 'failed') {
    lines.push(`状态：失败 · ${job.error?.message ?? '未知错误'}`);
  } else {
    lines.push('状态：完成');
    lines.push(
      `收益率 ${numberText(metrics.totalReturnPct, '%')} · `
      + `最大回撤 ${numberText(metrics.maxDrawdownPct, '%')} · `
      + `夏普 ${numberText(metrics.sharpe)} · `
      + `成交 ${typeof result.metrics === 'object' && result.metrics !== null
        ? String((result.metrics as Record<string, unknown>).trades ?? '—') : '—'} 笔`,
    );
  }
  if (job.run !== undefined) {
    lines.push(`完整结果：invest_action {"name":"chart.backtest.result","args":{"chart":"${job.chart}","run":"${job.run}"}}`);
  }
  lines.push('下一步：根据这次结果修改策略源码，再调用 chart.backtest.run；满意后用 chart.apply_script 应用到图上。');
  return lines.join('\n');
}

/** 结果明细：成交与净值按上限采样，指标全量。 */
function detailOf(
  chart: string,
  body: Record<string, unknown>,
  tradesLimit: number,
  equityLimit: number,
): Record<string, unknown> {
  const trades = Array.isArray(body.trades) ? body.trades : [];
  const equity = Array.isArray(body.equity) ? body.equity : [];
  const step = equity.length <= equityLimit ? 1 : Math.ceil(equity.length / equityLimit);
  return {
    name: typeof body.name === 'string' ? body.name : '',
    chart,
    mode: typeof body.mode === 'string' ? body.mode : 'strategy',
    initialCash: typeof body.initialCash === 'number' ? body.initialCash : undefined,
    metrics: metricsOf(body.metrics),
    scriptHash: typeof body.scriptHash === 'string' ? body.scriptHash : '',
    ...(typeof body.studyId === 'string' ? { studyId: body.studyId } : {}),
    ...(body.inputs === undefined ? {} : { inputs: body.inputs }),
    ...(typeof body.from === 'number' ? { from: body.from } : {}),
    ...(typeof body.to === 'number' ? { to: body.to } : {}),
    tradeCount: trades.length,
    trades: trades.slice(0, tradesLimit),
    equity: equity.filter((_point, index) => index % step === 0).slice(0, equityLimit),
  };
}

/** 等一次任务，最多 `waitMs`；超时后任务继续跑。 */
async function waitFor(job: BacktestJob, waitMs: number): Promise<void> {
  if (waitMs <= 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      job.promise,
      new Promise<void>((resolve) => { timer = setTimeout(resolve, waitMs); }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * 注册 `chart.backtest.*` 动作。
 * @param deps - 动作依赖。
 * @returns 撤销函数。
 */
export function registerChartBacktestActions(deps: ChartBacktestActionDeps): () => void {
  const jobs = new Map<string, BacktestJob>();
  const now = deps.now ?? (() => Date.now());

  /** 丢掉过期的已完成任务；正在跑的任务不删。 */
  function pruneJobs(): void {
    const at = now();
    for (const [id, job] of jobs) {
      if (job.status !== 'running' && job.finishedAt !== undefined && at - job.finishedAt > JOB_TTL_MS) {
        jobs.delete(id);
      }
    }
    if (jobs.size <= JOB_MAX) return;
    const finished = [...jobs.values()]
      .filter((job) => job.status !== 'running')
      .sort((left, right) => (right.finishedAt ?? 0) - (left.finishedAt ?? 0));
    for (const job of finished.slice(JOB_MAX)) jobs.delete(job.id);
  }

  /** 路由依赖。 */
  const routeDepsOf = (context: ActionRunContext): ChartBacktestDeps => ({
    charts: () => deps.charts(context),
    feed: () => deps.feed(context),
    workspace: () => deps.workspace(context),
    backtest: deps.backtest,
    now,
  });

  /** 解析目标图与文档。 */
  async function targetOf(
    context: ActionRunContext,
    requested: string | undefined,
  ): Promise<{ readonly slug: string; readonly doc: ChartDocument }> {
    const store = await deps.charts(context);
    if (store === undefined) throw codedError('not-implemented', '这个部署没有接图库。');
    const list = await store.list(context.sessionId);
    const slug = requested ?? list.active ?? list.charts[0]?.slug;
    if (slug === undefined) throw codedError('bad-args', '工作区里没有图；先调用 chart.list。');
    const documentStore = await store.open(slug);
    if (documentStore === undefined) throw codedError('bad-args', `没有这张图:${slug}`);
    const loaded = await documentStore.load();
    if (!loaded.ok) throw codedError('data-unavailable', `读不到图文档:${loaded.message}`);
    return { slug, doc: loaded.doc };
  }

  /** 启一个后台任务；开始即跑。 */
  function startJob(input: {
    readonly context: ActionRunContext;
    readonly chart: string;
    readonly studyId: string;
    readonly source?: string;
    readonly inputs?: Record<string, unknown>;
    readonly from?: number;
    readonly to?: number;
    readonly staged: boolean;
  }): BacktestJob {
    const id = `bt_${now().toString(36)}_${randomUUID().slice(0, 8)}`;
    const job: BacktestJob = {
      id,
      ...(input.context.sessionId === undefined ? {} : { sessionId: input.context.sessionId }),
      chart: input.chart,
      studyId: input.studyId,
      startedAt: now(),
      status: 'running',
      notify: false,
      promise: Promise.resolve(),
    };
    job.promise = (async () => {
      try {
        const reply = await runChartBacktest(routeDepsOf(input.context), input.chart, {
          ...(input.staged ? { stage: true, source: input.source } : {}),
          study: input.studyId,
          ...(input.inputs === undefined ? {} : { inputs: input.inputs }),
          ...(input.from === undefined ? {} : { from: input.from }),
          ...(input.to === undefined ? {} : { to: input.to }),
        });
        if (reply.status !== 200) routeError(reply);
        if (typeof reply.body.name === 'string') job.run = reply.body.name;
        job.result = summaryOf({
          chart: input.chart,
          studyId: input.studyId,
          ...(input.from === undefined ? {} : { from: input.from }),
          ...(input.to === undefined ? {} : { to: input.to }),
          staged: input.staged,
          body: reply.body,
        });
        job.status = 'done';
      } catch (error) {
        const code = typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: ActionErrorCode }).code
          : 'script-error';
        job.status = 'failed';
        job.error = { code, message: describeError(error) };
      } finally {
        job.finishedAt = now();
        if (job.notify && job.sessionId !== undefined && deps.prompt !== undefined) {
          try {
            await deps.prompt(job.sessionId, {
              jobId: job.id,
              chart: job.chart,
              ...(job.run === undefined ? {} : { run: job.run }),
              text: promptOf(job),
              ...(job.result === undefined ? {} : { result: job.result }),
            });
          } catch {
            // 投递失败不改变回测结果；状态里仍能读到。
          }
        }
        pruneJobs();
      }
    })();
    jobs.set(id, job);
    return job;
  }

  const actions: InvestAction[] = [
    {
      name: 'chart.backtest.run',
      side: 'host',
      class: 'display',
      displayAt: 'chart',
      title: '在图上按策略源码（或已应用的策略指标）跑一次回测，返回指标；可等待或转后台，完成后把摘要投回发起会话',
      args: {
        type: 'object',
        properties: {
          chart: { type: 'string', description: '图 slug；省略 = 当前图' },
          source: { type: 'string', description: '策略源码；给出时走暂存运行，不修改图' },
          study: { type: 'string', description: '图上已应用的策略指标 id；省略且没有 source 时取最后一条策略' },
          inputs: { type: 'object', description: '输入参数覆盖；省略时用指标的当前输入' },
          from: { type: ['number', 'string'], description: '开始时间，epoch 毫秒或 ISO 8601' },
          to: { type: ['number', 'string'], description: '结束时间，epoch 毫秒或 ISO 8601' },
          wait: { type: 'boolean', description: '是否同步等待（默认 true）；false 立即返回 jobId' },
          waitMs: { type: 'integer', minimum: 0, maximum: MAX_WAIT_MS, description: '同步等待上限，默认 20 秒' },
        },
      },
      idempotency: 'mutable',
      timeoutMs: MAX_WAIT_MS + 10_000,
      async run(args, context = {}) {
        const requestedChart = optionalText(args, 'chart');
        const source = optionalText(args, 'source', 200_000);
        const requestedStudy = optionalText(args, 'study');
        const inputs = objectOf(args, 'inputs');
        const from = timeOf(args, 'from');
        const to = timeOf(args, 'to');
        const wait = optionalBoolean(args, 'wait') ?? true;
        const waitMs = optionalInteger(args, 'waitMs', 0, MAX_WAIT_MS) ?? DEFAULT_WAIT_MS;
        const target = await targetOf(context, requestedChart);
        const applied = source === undefined ? strategyOf(target.doc, requestedStudy) : undefined;
        if (source === undefined && applied === undefined) {
          throw codedError('bad-args', '图上没有带 strategy() 声明的策略指标；给出 source 或先在图上应用策略。');
        }
        const studyId = requestedStudy ?? applied?.id ?? `probe_${now().toString(36)}`;
        const effectiveInputs = inputs ?? applied?.inputs;
        const job = startJob({
          context,
          chart: target.slug,
          studyId,
          ...(source === undefined ? {} : { source }),
          ...(effectiveInputs === undefined ? {} : { inputs: effectiveInputs }),
          ...(from === undefined ? {} : { from }),
          ...(to === undefined ? {} : { to }),
          staged: source !== undefined,
        });
        if (!wait) {
          if (job.status === 'done') return job.result;
          if (job.status === 'failed') throw codedError(job.error?.code ?? 'script-error', job.error?.message ?? '回测失败');
          job.notify = true;
          return { jobId: job.id, status: 'running', chart: job.chart, studyId: job.studyId, message: '回测在后台运行，完成后会向本会话提交结果。' };
        }
        await waitFor(job, waitMs);
        if (job.status === 'done') return job.result;
        if (job.status === 'failed') throw codedError(job.error?.code ?? 'script-error', job.error?.message ?? '回测失败');
        job.notify = true;
        return {
          jobId: job.id,
          status: 'running',
          chart: job.chart,
          studyId: job.studyId,
          message: '回测仍在运行；完成后会向本会话提交结果，也可以稍后用 chart.backtest.status 查询。',
        };
      },
    },
    {
      name: 'chart.backtest.status',
      side: 'host',
      class: 'headless',
      title: '查询后台回测任务或某次运行的状态',
      args: {
        type: 'object',
        properties: {
          jobId: { type: 'string' },
          chart: { type: 'string' },
          run: { type: 'string' },
        },
      },
      idempotency: 'pure',
      timeoutMs: 30_000,
      async run(args, context = {}) {
        const jobId = optionalText(args, 'jobId');
        if (jobId !== undefined) {
          const job = jobs.get(jobId);
          if (job === undefined) return { jobId, status: 'unknown' };
          return jobView(job);
        }
        const run = optionalText(args, 'run');
        if (run === undefined) throw codedError('bad-args', '需要 jobId 或 run。');
        const chart = optionalText(args, 'chart') ?? (await currentSlug(context));
        const reply = await readChartBacktest(routeDepsOf(context), chart, run);
        if (reply.status !== 200) routeError(reply);
        return {
          status: 'done',
          chart,
          run,
          metrics: metricsOf(reply.body.metrics),
          mode: reply.body.mode,
        };
      },
    },
    {
      name: 'chart.backtest.result',
      side: 'host',
      class: 'headless',
      title: '读一次回测的指标、成交与净值采样；用于比较策略迭代结果',
      args: {
        type: 'object',
        required: ['run'],
        properties: {
          chart: { type: 'string' },
          run: { type: 'string' },
          trades: { type: 'integer', minimum: 1, maximum: RESULT_TRADES_MAX },
          equity: { type: 'integer', minimum: 1, maximum: RESULT_TRADES_MAX },
        },
      },
      idempotency: 'pure',
      timeoutMs: 30_000,
      async run(args, context = {}) {
        const run = optionalText(args, 'run');
        if (run === undefined) throw codedError('bad-args', 'run 必须是非空字符串');
        const trades = optionalInteger(args, 'trades', 1, RESULT_TRADES_MAX) ?? RESULT_TRADES;
        const equity = optionalInteger(args, 'equity', 1, RESULT_TRADES_MAX) ?? RESULT_EQUITY;
        const job = [...jobs.values()].find((one) => one.run === run);
        const chart = optionalText(args, 'chart') ?? job?.chart ?? (await currentSlug(context));
        const reply = await readChartBacktest(routeDepsOf(context), chart, run);
        if (reply.status !== 200) routeError(reply);
        return detailOf(chart, reply.body, trades, equity);
      },
    },
    {
      name: 'chart.backtest.list',
      side: 'host',
      class: 'headless',
      title: '列出图上的回测报告、本会话后台任务与存储索引里的全部运行',
      args: {
        type: 'object',
        properties: {
          chart: { type: 'string' },
          study: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 50 },
        },
      },
      idempotency: 'pure',
      timeoutMs: 30_000,
      async run(args, context = {}) {
        const requestedChart = optionalText(args, 'chart');
        const study = optionalText(args, 'study');
        const limit = optionalInteger(args, 'limit', 1, 50) ?? 20;
        let chart: string | undefined = requestedChart;
        let reports: readonly Record<string, unknown>[] = [];
        try {
          const target = await targetOf(context, requestedChart);
          chart = target.slug;
          reports = target.doc.reports
            .filter((report) => study === undefined || report.studyId === study)
            .slice()
            .reverse()
            .slice(0, limit)
            .map((report) => ({
              run: report.name,
              studyId: report.studyId,
              mode: report.mode,
              metrics: report.metrics,
              createdAt: report.createdAt,
            }));
        } catch (error) {
          // 没有图时仍然可以列后台任务；点名了图却读不到就如实失败。
          if (requestedChart !== undefined) throw error;
        }
        const live = [...jobs.values()]
          .filter((job) => context.sessionId === undefined || job.sessionId === context.sessionId)
          .slice()
          .reverse()
          .slice(0, limit)
          .map((job) => ({
            jobId: job.id,
            status: job.status,
            chart: job.chart,
            ...(job.run === undefined ? {} : { run: job.run }),
            ...(job.result === undefined ? {} : { metrics: job.result.metrics }),
          }));
        let runs: readonly unknown[] = [];
        try {
          const root = await deps.workspace(context);
          runs = deps.backtest(root).list({
            ...(chart === undefined ? {} : { chart }),
            limit,
          });
        } catch {
          // 存储根不可用时仍返回图报告与后台任务。
        }
        return { ...(chart === undefined ? {} : { chart }), reports, jobs: live, runs };
      },
    },
  ];

  /** 当前图 slug。 */
  async function currentSlug(context: ActionRunContext): Promise<string> {
    const store = await deps.charts(context);
    if (store === undefined) throw codedError('not-implemented', '这个部署没有接图库。');
    const list = await store.list(context.sessionId);
    const slug = list.active ?? list.charts[0]?.slug;
    if (slug === undefined) throw codedError('bad-args', '工作区里没有图；先调用 chart.list。');
    return slug;
  }

  const disposers = actions.map((action) => deps.registry.register(action));
  return () => {
    for (const dispose of disposers) dispose();
  };
}
