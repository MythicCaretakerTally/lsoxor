/**
 * `chart.backtest.*` 宿主动作：同步结果、后台完成提示词与策略迭代读取。
 *
 * 用真的回测执行体与真的文档存储，只替身行情与引擎；要钉住的是模型拿到的东西
 * —— 指标、运行名、成交/净值采样，以及后台完成后投回发起会话的那条摘要。
 *
 * @module tests/host/backtest/chart-actions
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createActionRegistry } from '../../../src/shared/actions/registry.ts';
import { registerChartBacktestActions, type BacktestPrompt } from '../../../src/host/backtest/actions.ts';
import { createBacktest, type Backtest } from '../../../src/host/backtest/index.ts';
import type { ChartsStore } from '../../../src/host/charts/index.ts';
import { createDocumentStore } from '../../../src/host/document/store.ts';
import { investDir } from '../../../src/host/paths.ts';
import type { FeedBar, HostFeed } from '../../../src/host/feed/index.ts';
import { createIndicatorEngineRegistry } from '../../../src/shared/indicator/registry.ts';
import { DEFAULT_CHART_DOCUMENT, type ChartDocument, type Study } from '../../../src/shared/document.ts';
import type { IndicatorEngine } from '../../../src/shared/indicator/engine.ts';

const BASE = 1_700_000_000_000;
const STEP = 3_600_000;
const SOURCE = '//@version=6\nstrategy("S", initial_capital=100000)\nstrategy.entry("L", strategy.long)';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-chart-actions-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function bars(count = 20): FeedBar[] {
  return Array.from({ length: count }, (_, index) => {
    const open = 100 + index;
    return { time: BASE + index * STEP, open, high: open + 1, low: open - 1, close: open + 0.5, volume: 1_000 + index };
  });
}

function documentWith(source: string, studyId = 's1'): ChartDocument {
  const study: Study = { id: studyId, language: 'pine', visible: true, title: 'S', source };
  return {
    ...DEFAULT_CHART_DOCUMENT,
    instrument: { venue: 'BINANCE', ticker: 'BTCUSDT' },
    timeframe: '60',
    studies: [study],
  };
}

function strategyEngine(): IndicatorEngine {
  return {
    language: 'pine',
    side: 'host',
    capabilities: { incremental: false, visibleRange: false, inputs: false },
    run: async (_script, input) => ({
      plots: [],
      strategy: {
        initialCapital: 100_000,
        trades: [{
          entryTime: input[0]!.time,
          entryPrice: input[0]!.open,
          exitTime: input[1]!.time,
          exitPrice: input[1]!.open,
          size: 1,
          profit: 1,
        }],
        equity: input.map((bar, index) => ({ time: bar.time, value: 100_000 + index })),
      },
    }),
  };
}

function fakeCharts(store: ReturnType<typeof createDocumentStore>, slug = 'main'): ChartsStore {
  return {
    list: async () => ({ active: slug, charts: [{ slug }] }),
    open: async (requested: string) => (requested === slug ? store : undefined),
  } as unknown as ChartsStore;
}

async function depsOf(options: {
  readonly engine?: IndicatorEngine;
  readonly prompt?: (sessionId: string, prompt: BacktestPrompt) => boolean;
} = {}): Promise<{
  readonly registry: ReturnType<typeof createActionRegistry>;
  readonly dispose: () => void;
  readonly run: { run(args: unknown, context?: { cwd?: string; sessionId?: string }): Promise<unknown> };
  readonly status: { run(args: unknown): Promise<unknown> };
  readonly result: { run(args: unknown): Promise<unknown> };
  readonly list: { run(args: unknown): Promise<unknown> };
}> {
  const seeded = createDocumentStore({ file: join(root, '.dsh', 'invest', 'chart.json') });
  const written = await seeded.commit(documentWith(SOURCE), 0);
  expect(written.ok).toBe(true);
  const indicatorEngines = createIndicatorEngineRegistry();
  indicatorEngines.register(options.engine ?? strategyEngine());
  const backtest: Backtest = createBacktest({
    root: investDir(root),
    indicatorEngines,
    now: () => BASE + 10 * STEP,
    documents: async (slug) => {
      const store = createDocumentStore({ file: join(root, '.dsh', 'invest', 'chart.json') });
      return slug === 'main' ? { slug, store } : undefined;
    },
  });
  const feed: HostFeed = { bars: async () => ({ bars: bars(), asOf: BASE }) } as unknown as HostFeed;
  const registry = createActionRegistry();
  const dispose = registerChartBacktestActions({
    registry,
    charts: async () => fakeCharts(seeded),
    feed: async () => feed,
    workspace: async () => root,
    backtest: () => backtest,
    ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
    now: () => BASE + 10 * STEP,
  });
  const action = (name: string) => registry.get(name)!;
  return {
    registry,
    dispose,
    run: action('chart.backtest.run'),
    status: action('chart.backtest.status'),
    result: action('chart.backtest.result'),
    list: action('chart.backtest.list'),
  };
}

describe('chart.backtest 动作', () => {
  test('源码暂存运行直接返回指标，结果动作读取成交与净值', async () => {
    const actions = await depsOf();
    const summary = await actions.run.run({
      source: SOURCE,
      from: new Date(BASE).toISOString(),
      to: new Date(BASE + 10 * STEP).toISOString(),
    }, { cwd: root, sessionId: 'sess-1' }) as Record<string, unknown>;

    expect(summary.status).toBe('done');
    expect(summary.run).toEqual(expect.any(String));
    expect((summary.metrics as Record<string, number>).trades).toBe(1);
    expect(summary.reportAppended).toBe(false);

    const detail = await actions.result.run({ run: summary.run }) as Record<string, unknown>;
    expect(detail.tradeCount).toBe(1);
    expect(detail.trades).toHaveLength(1);
    expect(detail.metrics).toMatchObject({ trades: 1 });
    expect(detail.chart).toBe('main');
    expect(existsSync(join(investDir(root), 'backtest', String(summary.run), 'result.json'))).toBe(true);
    expect(existsSync(join(investDir(root), 'backtest.sqlite'))).toBe(true);

    const listed = await actions.list.run({}) as { runs?: readonly Record<string, unknown>[] };
    expect(listed.runs).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: summary.run }),
    ]));
  });

  test('已应用的策略指标运行后写入图表历史', async () => {
    const actions = await depsOf();
    const summary = await actions.run.run({ study: 's1' }, { cwd: root, sessionId: 'sess-1' }) as Record<string, unknown>;
    expect(summary.status).toBe('done');
    expect(summary.reportAppended).toBe(true);

    const listed = await actions.list.run({}) as Record<string, unknown>;
    expect(listed.reports).toHaveLength(1);
    expect((listed.reports as Record<string, unknown>[])[0]).toMatchObject({ run: summary.run, studyId: 's1' });
  });

  test('后台运行完成后把摘要投回发起会话', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slow: IndicatorEngine = {
      ...strategyEngine(),
      run: async (script, input) => {
        await gate;
        return strategyEngine().run(script, input);
      },
    };
    let resolvePrompt!: (value: BacktestPrompt) => void;
    const promptDone = new Promise<BacktestPrompt>((resolve) => { resolvePrompt = resolve; });
    const actions = await depsOf({
      engine: slow,
      prompt: (sessionId, prompt) => {
        expect(sessionId).toBe('sess-1');
        resolvePrompt(prompt);
        return true;
      },
    });
    const started = await actions.run.run({ source: SOURCE, wait: false }, { cwd: root, sessionId: 'sess-1' }) as Record<string, unknown>;
    expect(started.status).toBe('running');
    expect(started.jobId).toEqual(expect.any(String));

    release();
    const prompt = await promptDone;
    expect(prompt.text).toContain('回测完成');
    expect(prompt.text).toContain('chart.backtest.result');
    expect(prompt.result).toBeDefined();

    const status = await actions.status.run({ jobId: started.jobId }) as Record<string, unknown>;
    expect(status.status).toBe('done');
    expect(status.run).toEqual(expect.any(String));
    actions.dispose();
  });

  test('动作清单带参数、返回形状与联动', async () => {
    const actions = await depsOf();
    const info = actions.registry.list().find((action) => action.name === 'chart.backtest.run');
    expect(info).toBeDefined();
    expect(info!.args['properties']).toBeDefined();
    expect(info!.returns).toBeDefined();
    expect(info!.examples?.length).toBeGreaterThan(0);
    expect(info!.links).toContain('chart.backtest.result');
    expect(actions.registry.list().map((action) => action.name)).toEqual(expect.arrayContaining([
      'chart.backtest.status', 'chart.backtest.result', 'chart.backtest.list',
    ]));
    actions.dispose();
  });

  test('源码没有 strategy() 时返回可修正的参数错误', async () => {
    const actions = await depsOf();
    await expect(actions.run.run({ source: '//@version=6\nindicator("I")\nplot(close)' }, { cwd: root }))
      .rejects.toMatchObject({ code: 'bad-args' });
    actions.dispose();
  });
});
