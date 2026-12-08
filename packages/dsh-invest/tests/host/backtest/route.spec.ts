/**
 * 图表页回测的两条路由。
 *
 * 这里用真的 `createBacktest` 与真的文档存储,只替身行情与引擎:要钉住的正是
 * 「路由写出的输入能被执行体原样读回、结果与报告落在该落的地方」这条链。
 *
 * @module tests/host/backtest/route
 */

import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createBacktest, type Backtest } from '../../../src/host/backtest/index.ts';
import { commitChartBacktest, readChartBacktest, runChartBacktest, type ChartBacktestDeps } from '../../../src/host/backtest/route.ts';
import type { ChartsStore } from '../../../src/host/charts/index.ts';
import { createDocumentStore } from '../../../src/host/document/store.ts';
import { investDir } from '../../../src/host/paths.ts';
import type { FeedBar, HostFeed } from '../../../src/host/feed/index.ts';
import { createIndicatorEngineRegistry } from '../../../src/shared/indicator/registry.ts';
import { DEFAULT_CHART_DOCUMENT, type ChartDocument, type Study } from '../../../src/shared/document.ts';
import type { IndicatorEngine } from '../../../src/shared/indicator/engine.ts';

const BASE = 1_700_000_000_000;
const STEP = 3_600_000;

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-chart-backtest-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 20 根固定的小时线。 */
function bars(count = 20): FeedBar[] {
  return Array.from({ length: count }, (_, index) => {
    const open = 100 + index;
    return {
      time: BASE + index * STEP,
      open,
      high: open + 1,
      low: open - 1,
      close: open + 0.5,
      volume: 1_000 + index,
    };
  });
}

const STRATEGY_SOURCE = '//@version=5\nstrategy("S", initial_capital=100000)\nstrategy.entry("L", strategy.long)';
const INDICATOR_SOURCE = '//@version=5\nindicator("I")\nplot(close)';

/** 一份带一条策略指标的图文档。 */
function documentWith(source: string, studyId = 's1'): ChartDocument {
  const study: Study = {
    id: studyId,
    language: 'pine',
    visible: true,
    title: 'S',
    source,
  };
  return {
    ...DEFAULT_CHART_DOCUMENT,
    instrument: { venue: 'BINANCE', ticker: 'BTCUSDT' },
    timeframe: '60',
    studies: [study],
  };
}

/** 造一个只有 `open` 的图库替身;文档已经写进 `store` 指向的文件。 */
function fakeCharts(store: ReturnType<typeof createDocumentStore>): ChartsStore {
  return {
    open: async (slug: string) => (slug === 'main' ? store : undefined),
  } as unknown as ChartsStore;
}

/** 行情替身:把给定的一组 K 线原样返回。 */
function fakeFeed(rows: FeedBar[]): HostFeed {
  return { bars: async () => ({ bars: rows, asOf: BASE }) } as unknown as HostFeed;
}

/** 策略引擎替身:成交与净值都按输入 K 线造。 */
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

/** 组装请求级依赖;图文档先写进文件,路由读的是文件里的那份。 */
async function depsOf(options: {
  readonly document?: ChartDocument;
  readonly feed?: HostFeed;
  readonly engine?: IndicatorEngine | false;
} = {}): Promise<ChartBacktestDeps> {
  const document = options.document ?? documentWith(STRATEGY_SOURCE);
  const seeded = createDocumentStore({ file: join(root, '.dsh', 'invest', 'chart.json') });
  const written = await seeded.commit(document, 0);
  expect(written.ok).toBe(true);
  const indicatorEngines = createIndicatorEngineRegistry();
  if (options.engine !== false) indicatorEngines.register(options.engine ?? strategyEngine());
  const backtest: Backtest = createBacktest({
    root: investDir(root),
    indicatorEngines,
    now: () => BASE + 10 * STEP,
    documents: async (slug) => {
      const store = createDocumentStore({ file: join(root, '.dsh', 'invest', 'chart.json') });
      return slug === 'main' ? { slug, store } : undefined;
    },
  });
  return {
    charts: async () => fakeCharts(seeded),
    feed: async () => options.feed ?? fakeFeed(bars()),
    workspace: async () => root,
    backtest: () => backtest,
    now: () => BASE + 10 * STEP,
  };
}

/** 读一次运行目录里的文本。 */
async function readRun(name: string, file: string): Promise<string> {
  return readFile(join(investDir(root), 'backtest', name, file), 'utf8');
}

describe('POST /charts/:slug/backtests', () => {
  test('把图上策略写成可重放的运行目录,并返回策略账本的结果', async () => {
    const deps = await depsOf();
    const reply = await runChartBacktest(deps, 'main', { study: 's1' });
    expect(reply.status).toBe(200);
    const body = reply.body as { name: string; mode: string; metrics: Record<string, number>; reportAppended: boolean };
    expect(body.mode).toBe('strategy');
    expect(body.name).toBe('main-20231115-081320000');
    expect(body.reportAppended).toBe(true);
    expect(body.metrics['trades']).toBe(1);

    const spec = JSON.parse(await readRun(body.name, 'spec.json')) as Record<string, unknown>;
    expect(spec['source']).toBe(STRATEGY_SOURCE);
    expect(spec['cash']).toBeUndefined();
    const request = JSON.parse(await readRun(body.name, 'request.json')) as Record<string, unknown>;
    expect(request['chart']).toBe('main');
    expect(request['venue']).toBe('BINANCE');
    expect(request['timeframe']).toBe('60');
    const data = (await readRun(body.name, 'data/60.jsonl')).trim().split('\n');
    expect(data).toHaveLength(20);
    const result = JSON.parse(await readRun(body.name, 'result.json')) as Record<string, unknown>;
    expect(result['mode']).toBe('strategy');
    expect(result['initialCash']).toBe(100_000);
    expect(result['equity']).toHaveLength(20);
  });

  test('跑完把报告写进图文档:运行名做 id,带 mode 与运行时刻', async () => {
    const deps = await depsOf();
    const reply = await runChartBacktest(deps, 'main', { study: 's1' });
    expect(reply.status).toBe(200);
    const name = (reply.body as { name: string }).name;
    const store = createDocumentStore({ file: join(root, '.dsh', 'invest', 'chart.json') });
    const loaded = await store.load();
    expect(loaded.ok).toBe(true);
    const report = loaded.ok ? loaded.doc.reports[0] : undefined;
    expect(report?.id).toBe(`r_${name}`);
    expect(report?.mode).toBe('strategy');
    expect(report?.createdAt).toBe(BASE + 10 * STEP);
  });

  test('没有 strategy() 声明的指标脚本被拒,也不留目录', async () => {
    const deps = await depsOf({ document: documentWith(INDICATOR_SOURCE) });
    const reply = await runChartBacktest(deps, 'main', { study: 's1' });
    expect(reply.status).toBe(400);
    expect((reply.body as { code: string }).code).toBe('bad-args');
    const entries = await readdir(join(root, 'backtest')).catch(() => []);
    expect(entries).toEqual([]);
  });

  test('图上没有这条指标时是 bad-args', async () => {
    const deps = await depsOf();
    const reply = await runChartBacktest(deps, 'main', { study: 'nope' });
    expect(reply.status).toBe(400);
    expect((reply.body as { message: string }).message).toContain('nope');
  });

  test('区间里没有 K 线时是 bad-args', async () => {
    const deps = await depsOf({ feed: fakeFeed([]) });
    const reply = await runChartBacktest(deps, 'main', { study: 's1' });
    expect(reply.status).toBe(400);
    expect((reply.body as { message: string }).message).toContain('K 线');
  });

  test('引擎没有返回策略状态时是 bad-args', async () => {
    const indicatorEngine: IndicatorEngine = {
      language: 'pine',
      side: 'host',
      capabilities: { incremental: false, visibleRange: false, inputs: false },
      run: async () => ({ plots: [{ title: 'x', values: [1] }] }),
    };
    const deps = await depsOf({ engine: indicatorEngine });
    const reply = await runChartBacktest(deps, 'main', { study: 's1' });
    expect(reply.status).toBe(400);
    expect((reply.body as { message: string }).message).toContain('strategy()');
  });

  test('没装 Pine 引擎时是 engine-missing', async () => {
    const deps = await depsOf({ engine: false });
    const reply = await runChartBacktest(deps, 'main', { study: 's1' });
    expect(reply.status).toBe(503);
    expect((reply.body as { code: string }).code).toBe('engine-missing');
  });
});

describe('GET /charts/:slug/backtests/:run', () => {
  test('读回净值与成交', async () => {
    const deps = await depsOf();
    const reply = await runChartBacktest(deps, 'main', { study: 's1' });
    const name = (reply.body as { name: string }).name;
    const detail = await readChartBacktest(deps, 'main', name);
    expect(detail.status).toBe(200);
    const body = detail.body as { mode: string; initialCash: number; equity: unknown[]; trades: unknown[] };
    expect(body.mode).toBe('strategy');
    expect(body.initialCash).toBe(100_000);
    expect(body.equity).toHaveLength(20);
    expect(body.trades).toHaveLength(1);
  });

  test('不存在的运行名是 404', async () => {
    const deps = await depsOf();
    const detail = await readChartBacktest(deps, 'main', 'missing');
    expect(detail.status).toBe(404);
  });

  test('运行属于另一张图时是 404', async () => {
    const deps = await depsOf();
    const reply = await runChartBacktest(deps, 'main', { study: 's1' });
    const name = (reply.body as { name: string }).name;
    const detail = await readChartBacktest(deps, 'other', name);
    expect(detail.status).toBe(404);
  });
});


describe('stage / commit', () => {
  test('stage 只写 result，commit 才追加带 studyId 的报告，detail 带回输入', async () => {
    const deps = await depsOf();
    const staged = await runChartBacktest(deps, 'main', {
      study: 's1',
      stage: true,
      source: STRATEGY_SOURCE,
      inputs: { Len: 5 },
    });
    expect(staged.status).toBe(200);
    const body = staged.body as { name: string; staged: boolean };
    expect(body.staged).toBe(true);

    const store = createDocumentStore({ file: join(root, '.dsh', 'invest', 'chart.json') });
    const before = await store.load();
    expect(before.ok && before.doc.reports).toEqual([]);

    const committed = await commitChartBacktest(deps, 'main', body.name, { studyId: 's1' });
    expect(committed.status).toBe(200);
    expect((committed.body as { report: { studyId?: string } }).report.studyId).toBe('s1');

    const after = await store.load();
    expect(after.ok && after.doc.reports).toHaveLength(1);
    expect(after.ok && after.doc.reports[0]?.studyId).toBe('s1');

    const detail = await readChartBacktest(deps, 'main', body.name);
    expect(detail.status).toBe(200);
    expect(detail.body['studyId']).toBe('s1');
    expect(detail.body['inputs']).toEqual({ Len: 5 });

    // 重复 commit 不重复写历史。
    const again = await commitChartBacktest(deps, 'main', body.name, { studyId: 's1' });
    expect(again.status).toBe(200);
    const afterAgain = await store.load();
    expect(afterAgain.ok && afterAgain.doc.reports).toHaveLength(1);
  });

  test('暂存回测缺少 source 时拒绝，不碰图表', async () => {
    const deps = await depsOf();
    const reply = await runChartBacktest(deps, 'main', { study: 's1', stage: true });
    expect(reply.status).toBe(400);
    expect((reply.body as { message: string }).message).toContain('source');
  });
});
