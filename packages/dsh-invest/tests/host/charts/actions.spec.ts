/**
 * 宿主侧 `chart.*` 动作:文档读写、脚本执行,以及**不需要页面**这件事。
 *
 * 用真的文档存储(临时目录 + 原子写 + CAS)而不是替身:这些动作的价值一半在
 * 「状态确实落到 chart.json 里」—— 用一个永远成功的假存储测出来的只是调用次数。
 * 行情与引擎是替身(它们连网络/子插件),这正是动作依赖面的两个端口。
 *
 * @module tests/host/charts/actions
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerChartDocumentActions } from '../../../src/host/charts/actions.ts';
import { createDocumentStore, type DocumentStore } from '../../../src/host/document/index.ts';
import { createChartsStore } from '../../../src/host/charts/store.ts';
import { FeedError, type FeedQuery, type HostFeed } from '../../../src/host/feed/index.ts';
import { createActionRegistry } from '../../../src/shared/actions/registry.ts';
import { createBroker } from '../../../src/host/actions/broker.ts';
import { invoke } from '../../../src/host/actions/tool.ts';
import { DEFAULT_CHART_DOCUMENT, type Drawing } from '../../../src/shared/document.ts';
import type { ProviderVenueInfo } from '../../../src/shared/sources.ts';
import type { IndicatorBar, IndicatorOutput } from '../../../src/shared/indicator/engine.ts';
import { createIndicatorEngineRegistry } from '../../../src/shared/indicator/registry.ts';
import { oneChartCharts } from '../helpers/charts.ts';

/** 两根 bar:空 bars 上脚本动作会拒绝,所以成功路径必须有数据。 */
const BARS: IndicatorBar[] = [
  { time: 1000, open: 1, high: 2, low: 1, close: 2, volume: 10 },
  { time: 2000, open: 2, high: 3, low: 2, close: 3, volume: 11 },
];

let dir: string;
let store: DocumentStore;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-invest-chart-actions-'));
  file = join(dir, '.dsh', 'invest', 'chart.json');
  store = createDocumentStore({ file });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** 一个固定产出的行情面。 */
function fakeFeed(
  handler: (query: FeedQuery) => Promise<{ bars: IndicatorBar[]; asOf: number }> = async () => ({
    bars: BARS,
    asOf: 1,
  }),
): HostFeed & { calls: FeedQuery[] } {
  const calls: FeedQuery[] = [];
  return {
    calls,
    async bars(query) {
      calls.push(query);
      return handler(query);
    },
    // 脚本动作只用 bars;符号枚举是为了满足宿主行情面的形状。
    async symbols() {
      return { symbols: [], asOf: 1 };
    },
  };
}

/** 一个「有交易时段 + 1 分钟」的源:分时动作的默认支持面。 */
function venueInfo(overrides: Partial<ProviderVenueInfo> = {}): ProviderVenueInfo {
  return {
    id: 'binance',
    timeframes: ['1', '5', '60', 'D'],
    maxLimit: 5000,
    clock: { timezone: 'Asia/Shanghai', sessions: [{ open: '09:30', close: '15:00' }] },
    ...overrides,
  };
}

/** 注册一张图的服务套件。 */
function harness(options: {
  feed?: HostFeed;
  engine?: { run: (source: string, bars: readonly IndicatorBar[]) => Promise<IndicatorOutput> };
  store?: DocumentStore;
  withEngine?: boolean;
  venue?: (id: string) => ProviderVenueInfo | undefined;
} = {}) {
  const registry = createActionRegistry();
  const indicatorEngines = createIndicatorEngineRegistry();
  const feed = options.feed ?? fakeFeed();
  const target = options.store ?? store;
  const output = options.engine;
  if (options.withEngine !== false) {
    indicatorEngines.register({
      language: 'pine',
      side: 'host',
      capabilities: { incremental: false, visibleRange: false, inputs: false },
      run: async (source, bars) => {
        if (output !== undefined) return output.run(source, bars);
        return { plots: [{ title: 'EMA', values: [1, 2] }] };
      },
    });
  }
  const dispose = registerChartDocumentActions({
    registry,
    charts: async () => oneChartCharts(target),
    feed: async () => feed as HostFeed,
    venue: options.venue ?? (() => venueInfo()),
    indicatorEngines,
  });
  const run = async (name: string, args: unknown = {}): Promise<unknown> => {
    const action = registry.get(name);
    if (action === undefined) throw new Error(`没有动作 ${name}`);
    return action.run(args, {});
  };
  const failureOf = async (promise: Promise<unknown>): Promise<Error & { code: string }> => {
    try {
      await promise;
    } catch (error) {
      return error as Error & { code: string };
    }
    throw new Error('预期抛错,但成功返回了。');
  };
  return { registry, run, feed, failureOf, dispose };
}

describe('动作分类', () => {
  it('读与脚本是 headless;改文档是 display(前端只是展示面)', () => {
    const { registry } = harness();
    const byName = new Map(registry.list().map((action) => [action.name, action]));
    expect([...byName.keys()].sort()).toEqual([
      'chart.add_drawing',
      'chart.apply_script',
      'chart.bars',
      'chart.close_intraday',
      'chart.get_state',
      'chart.list',
      'chart.open_intraday',
      'chart.remove_drawing',
      'chart.run_script',
      'chart.set_symbol',
      'chart.set_timeframe',
      'chart.update_drawing',
    ]);
    for (const action of byName.values()) {
      // 宿主侧动作**都不要求页面**:分成 display 只是「用户能看到结果」的建议。
      expect(action.side).toBe('host');
      expect(action.class).not.toBe('render');
    }
    for (const name of ['chart.set_symbol', 'chart.set_timeframe', 'chart.open_intraday', 'chart.close_intraday', 'chart.apply_script', 'chart.add_drawing', 'chart.update_drawing', 'chart.remove_drawing']) {
      expect(byName.get(name)?.class).toBe('display');
      expect(byName.get(name)?.displayAt).toBe('chart');
    }
    for (const name of ['chart.list', 'chart.get_state', 'chart.run_script', 'chart.bars']) {
      expect(byName.get(name)?.class).toBe('headless');
      expect(byName.get(name)?.displayAt).toBeUndefined();
    }
    expect(byName.get('chart.set_symbol')?.idempotency).toBe('mutable');
    expect(byName.get('chart.run_script')?.idempotency).toBe('pure');
    expect(byName.get('chart.bars')?.idempotency).toBe('pure');
    // 分时动作要能只靠动作面被 agent 用起来:参数/返回/示例/错误/联动都在。
    for (const name of ['chart.open_intraday', 'chart.close_intraday']) {
      const action = byName.get(name);
      expect(action?.returns).toBeDefined();
      expect(action?.examples?.length).toBeGreaterThan(0);
      expect(action?.errors).toContain('bad-args');
      expect(action?.links?.length).toBeGreaterThan(0);
      expect(action?.idempotency).toBe('mutable');
    }
  });
});

describe('chart.list / chart.get_state', () => {
  it('列出图并指出当前图', async () => {
    const { run } = harness();
    await expect(run('chart.list')).resolves.toMatchObject({
      active: 'main',
      charts: [{ slug: 'main' }],
      open: ['main'],
    });
  });

  it('读状态:默认只给摘要与文档路径,细节用 include 或 detail:"full"', async () => {
    const { run } = harness();
    const state = await run('chart.get_state') as Record<string, unknown>;
    expect(state).toMatchObject({
      chart: 'main',
      revision: 0,
      source: 'default',
      sourceKind: 'host',
      counts: { studies: expect.any(Number), drawings: expect.any(Number), reports: expect.any(Number) },
    });
    expect(String(state['path'])).toMatch(/chart\.json$/);
    expect(state['document']).toBeUndefined();
    await expect(run('chart.get_state', { include: ['studies'] })).resolves.toHaveProperty('studies');
    await expect(run('chart.get_state', { detail: 'full' })).resolves.toMatchObject({
      document: { instrument: DEFAULT_CHART_DOCUMENT.instrument },
    });
  });

  it('宿主适配器的标的是 host 来源(大小写不敏感)', async () => {
    await store.commit({ instrument: { venue: 'binance', ticker: 'BTCUSDT' } }, 0);
    const { run } = harness();
    await expect(run('chart.get_state')).resolves.toMatchObject({ sourceKind: 'host' });
  });
});

describe('chart.set_symbol / chart.set_timeframe', () => {
  it('提交到 chart.json 并推进 revision', async () => {
    const { run } = harness();
    const before = await store.load();
    if (!before.ok) throw new Error('初始文档读不出来');

    await expect(run('chart.set_symbol', { venue: 'tencent', ticker: '600519' }))
      .resolves.toMatchObject({ chart: 'main', instrument: { venue: 'tencent', ticker: '600519' } });

    const after = await store.load();
    if (!after.ok) throw new Error('提交后文档读不出来');
    expect(after.doc.instrument).toEqual({ venue: 'tencent', ticker: '600519' });
    expect(after.doc.revision).toBe(before.doc.revision + 1);

    const written = JSON.parse(await readFile(file, 'utf8')) as { symbol?: string };
    expect(written).not.toHaveProperty('symbol');
  });

  it('换周期:只改 timeframe,不动标的', async () => {
    const { run } = harness();
    await run('chart.set_timeframe', { timeframe: 'D' });
    const after = await store.load();
    if (!after.ok) throw new Error('提交后文档读不出来');
    expect(after.doc.timeframe).toBe('D');
    expect(after.doc.instrument).toEqual(DEFAULT_CHART_DOCUMENT.instrument);
  });

  it('契约写法统一折成 Vela 写法，非法周期拒绝', async () => {
    const { run, failureOf } = harness();
    await run('chart.set_timeframe', { timeframe: '1h' });
    const after = await store.load();
    if (!after.ok) throw new Error('提交后文档读不出来');
    expect(after.doc.timeframe).toBe('60');
    const failure = await failureOf(run('chart.set_timeframe', { timeframe: '1q' }));
    expect(failure.code).toBe('bad-args');
  });

  it('标的写法不认识 → bad-args,文档一个字节不动', async () => {
    const { run, failureOf } = harness();
    const failure = await failureOf(run('chart.set_symbol', { ticker: 'BTCUSDT' }));
    expect(failure.code).toBe('bad-args');
    expect(failure.message).toContain('venue');
    const after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.instrument).toEqual(DEFAULT_CHART_DOCUMENT.instrument);
    // 一次都没提交:revision 不动(load 会把默认文档落盘,所以看 revision 而不是文件是否存在)。
    const written = JSON.parse(await readFile(file, 'utf8')) as { revision: number };
    expect(written.revision).toBe(0);
  });

  it('不存在的图 → bad-args,并列出可用的 slug', async () => {
    const { run, failureOf } = harness();
    const failure = await failureOf(run('chart.set_symbol', { chart: 'nope', venue: 'binance', ticker: 'ETHUSDT' }));
    expect(failure.code).toBe('bad-args');
    expect(failure.message).toContain('nope');
    expect(failure.message).toContain('main');
  });

  it('一张图都没有时说明该先建图', async () => {
    // 空目录会被 list() 补一张默认图,所以这里用替身把「真的没有图」摆出来。
    const emptyCharts = { ...oneChartCharts(store), list: async () => ({ charts: [], open: [], active: null }) };
    const registry = createActionRegistry();
    registerChartDocumentActions({
      registry,
      charts: async () => emptyCharts,
      feed: async () => fakeFeed() as HostFeed,
      venue: () => venueInfo(),
      indicatorEngines: createIndicatorEngineRegistry(),
    });
    const run = async (): Promise<unknown> => {
      const action = registry.get('chart.get_state');
      if (action === undefined) throw new Error('没有 chart.get_state');
      return action.run({}, {});
    };
    await expect(run()).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('撞车:换标的是整字段写入,重读重提一次就能成', async () => {
    let raced = false;
    // 第一次 commit 之前让另一个窗口先写一手,把这次提交的 baseRevision 变成旧值。
    const racing: DocumentStore = {
      file: store.file,
      load: () => store.load(),
      replace: (doc, baseRevision) => store.replace(doc, baseRevision),
      async commit(patch, baseRevision) {
        if (!raced) {
          raced = true;
          const current = await store.load();
          if (!current.ok) throw new Error('读不出文档');
          await store.commit({ timeframe: 'D' }, current.doc.revision);
        }
        return store.commit(patch, baseRevision);
      },
    };
    const { run } = harness({ store: racing });
    await expect(run('chart.set_symbol', { venue: 'binance', ticker: 'ETHUSDT' }))
      .resolves.toMatchObject({ instrument: { venue: 'binance', ticker: 'ETHUSDT' } });
    const after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    // 两次写都在:另一个窗口的周期与本次的标的没有互相覆盖。
    expect(after.doc.timeframe).toBe('D');
    expect(after.doc.instrument).toEqual({ venue: 'binance', ticker: 'ETHUSDT' });
  });
});

describe('chart.open_intraday / chart.close_intraday', () => {
  it('open 写 priceStyle/1m 与进入前的一对值;close 从文档恢复并清掉记录', async () => {
    await store.commit({ timeframe: 'D', priceStyle: 'line' }, 0);
    const { run } = harness();

    const opened = await run('chart.open_intraday');
    expect(opened).toMatchObject({
      chart: 'main',
      priceStyle: 'dsh-intraday',
      timeframe: '1m',
      previous: { priceStyle: 'line', timeframe: '1d' },
    });

    let after = await store.load();
    if (!after.ok) throw new Error('提交后文档读不出来');
    expect(after.doc.priceStyle).toBe('dsh-intraday');
    expect(after.doc.timeframe).toBe('1');
    expect(after.doc.intradayPrevious).toEqual({ priceStyle: 'line', timeframe: 'D' });
    const inIntraday = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    expect(inIntraday['priceStyle']).toBe('dsh-intraday');
    expect(inIntraday['timeframe']).toBe('1');
    expect(inIntraday['intradayPrevious']).toEqual({ priceStyle: 'line', timeframe: 'D' });

    const closed = await run('chart.close_intraday');
    expect(closed).toMatchObject({ chart: 'main', priceStyle: 'line', timeframe: '1d' });

    after = await store.load();
    if (!after.ok) throw new Error('恢复后文档读不出来');
    expect(after.doc.priceStyle).toBe('line');
    expect(after.doc.timeframe).toBe('D');
    expect(after.doc.intradayPrevious).toBeUndefined();
    const restored = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    expect(restored).not.toHaveProperty('intradayPrevious');
  });

  it('没有记录进入前的画法时 close → bad-args,不猜默认值', async () => {
    await store.commit({ priceStyle: 'dsh-intraday', timeframe: '1' }, 0);
    const { run, failureOf } = harness();
    const failure = await failureOf(run('chart.close_intraday'));
    expect(failure.code).toBe('bad-args');
    expect(failure.message).toContain('chart.open_intraday');
    const after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.priceStyle).toBe('dsh-intraday');
    expect(after.doc.timeframe).toBe('1');
  });

  it('已经是分时再 open → bad-args,不覆盖进入前的记录', async () => {
    await store.commit({
      priceStyle: 'dsh-intraday',
      timeframe: '1',
      intradayPrevious: { priceStyle: 'line', timeframe: 'D' },
    }, 0);
    const { run, failureOf } = harness();
    const failure = await failureOf(run('chart.open_intraday'));
    expect(failure.code).toBe('bad-args');
    const after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.intradayPrevious).toEqual({ priceStyle: 'line', timeframe: 'D' });
  });

  it('不支持分时的标的 → open/close 都是 bad-args,文档一个字节不动', async () => {
    const { run, failureOf } = harness({ venue: (id) => venueInfo({ id, clock: undefined }) });
    const open = await failureOf(run('chart.open_intraday'));
    expect(open.code).toBe('bad-args');
    expect(open.message).toContain('交易时段');
    const close = await failureOf(run('chart.close_intraday'));
    expect(close.code).toBe('bad-args');

    const after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.priceStyle).toBeUndefined();
    expect(after.doc.timeframe).toBe('60');
    expect(after.doc.revision).toBe(0);
  });

  it('源不提供 1 分钟 → bad-args,不静默成功', async () => {
    const { run, failureOf } = harness({ venue: (id) => venueInfo({ id, timeframes: ['60', 'D'] }) });
    const failure = await failureOf(run('chart.open_intraday'));
    expect(failure.code).toBe('bad-args');
    expect(failure.message).toContain('1 分钟');
  });
});

describe('chart.run_script', () => {
  it('用宿主行情跑脚本并投影', async () => {
    const feed = fakeFeed();
    const { run } = harness({ feed });
    const result = await run('chart.run_script', { source: 'plot(ta.ema(close, 20))', last: 5 });
    expect(result).toMatchObject({
      chart: 'main',
      instrument: DEFAULT_CHART_DOCUMENT.instrument,
      bars: 2,
      series: [{ title: 'EMA', tail: [1, 2] }],
    });
    expect(feed.calls[0]).toMatchObject({
      venue: 'binance',
      ticker: 'BTC/USDT',
      market: 'spot',
      timeframe: DEFAULT_CHART_DOCUMENT.timeframe,
      limit: 500,
    });
  });

  it('文档里的 venue 就是取数用的 venue', async () => {
    await store.commit({ instrument: { venue: 'tencent', ticker: '600519' } }, 0);
    const feed = fakeFeed();
    const { run } = harness({ feed });
    await run('chart.run_script', { source: 'plot(close)' });
    expect(feed.calls[0]).toMatchObject({ venue: 'tencent', ticker: '600519' });
  });

  it('没有 pine 引擎 → engine-missing(不是脚本错误)', async () => {
    const { run, failureOf } = harness({ withEngine: false });
    const failure = await failureOf(run('chart.run_script', { source: 'plot(close)' }));
    expect(failure.code).toBe('engine-missing');
  });

  it('引擎抛错 → script-error,消息保留引擎的位置说明', async () => {
    const { run, failureOf } = harness({
      engine: { run: async () => { throw new Error('第 3 行:未声明变量'); } },
    });
    const failure = await failureOf(run('chart.run_script', { source: 'bad()' }));
    expect(failure.code).toBe('script-error');
    expect(failure.message).toContain('第 3 行');
  });

  it('这个源没有这只票 → bad-args(重试无益)', async () => {
    const { run, failureOf } = harness({
      feed: fakeFeed(async () => { throw new FeedError('not-covered', '上游不认识这个 ticker'); }),
    });
    const failure = await failureOf(run('chart.run_script', { source: 'plot(close)' }));
    expect(failure.code).toBe('bad-args');
    expect(failure.message).toContain('上游不认识这个 ticker');
  });

  it('上游故障 → data-unavailable(过一会儿可能好)', async () => {
    const { run, failureOf } = harness({
      feed: fakeFeed(async () => { throw new FeedError('upstream-error', '502'); }),
    });
    const failure = await failureOf(run('chart.run_script', { source: 'plot(close)' }));
    expect(failure.code).toBe('data-unavailable');
  });

  it('空 bars → data-unavailable,不把「没数据」伪装成一次成功的空投影', async () => {
    const { run, failureOf } = harness({ feed: fakeFeed(async () => ({ bars: [], asOf: 1 })) });
    const failure = await failureOf(run('chart.run_script', { source: 'plot(close)' }));
    expect(failure.code).toBe('data-unavailable');
  });

  it('last 越界由预校验/动作拒绝', async () => {
    const { run, failureOf } = harness();
    expect((await failureOf(run('chart.run_script', { source: 'x', last: 0 }))).code).toBe('bad-args');
    expect((await failureOf(run('chart.run_script', { source: 'x', last: 501 }))).code).toBe('bad-args');
  });
});

describe('chart.apply_script', () => {
  it('先跑再提交:studies 多一条、revision 推进', async () => {
    const { run } = harness();
    const before = await store.load();
    if (!before.ok) throw new Error('初始文档读不出来');

    const result = await run('chart.apply_script', {
      source: 'plot(ta.ema(close, 20))',
      title: 'EMA',
    }) as { revision: number; study: string };

    expect(result.revision).toBe(before.doc.revision + 1);
    const after = await store.load();
    if (!after.ok) throw new Error('提交后文档读不出来');
    expect(after.doc.studies).toHaveLength(1);
    expect(after.doc.studies[0]).toMatchObject({
      id: result.study,
      language: 'pine',
      title: 'EMA',
      source: 'plot(ta.ema(close, 20))',
    });

    const written = JSON.parse(await readFile(file, 'utf8')) as { studies: unknown[] };
    expect(written.studies).toHaveLength(1);
  });

  it('引擎抛错时文档一个字节不动', async () => {
    const { run, failureOf } = harness({
      engine: { run: async () => { throw new Error('第 3 行:未声明变量'); } },
    });
    const failure = await failureOf(run('chart.apply_script', { source: 'bad()' }));
    expect(failure.code).toBe('script-error');
    const after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.studies).toHaveLength(0);
    expect(after.doc.revision).toBe(0);
  });

  it('标题缺省取第一条 plot 的标题', async () => {
    const { run } = harness();
    await run('chart.apply_script', { source: 'plot(close)' });
    const after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.studies[0]?.title).toBe('EMA');
  });

  it('撞车:回 stale-revision,不覆盖别人刚写进来的指标', async () => {
    const other = {
      id: 'other',
      language: 'pine',
      visible: true,
      title: '别人的',
      source: 'plot(close)',
      inputs: {},
    };
    let raced = false;
    /*
     * 这一次的 patch 依赖读到的那一份 `studies`,所以动作**不能**重读重提:
     * 重提会拿旧列表覆盖掉中间写进来的 `other`。正确行为是如实报撞车。
     */
    const racing: DocumentStore = {
      file: store.file,
      load: () => store.load(),
      replace: (doc, baseRevision) => store.replace(doc, baseRevision),
      async commit(patch, baseRevision) {
        if (!raced) {
          raced = true;
          const current = await store.load();
          if (!current.ok) throw new Error('读不出文档');
          await store.commit({ studies: [other] }, current.doc.revision);
        }
        return store.commit(patch, baseRevision);
      },
    };
    const { run, failureOf } = harness({ store: racing });
    const failure = await failureOf(run('chart.apply_script', { source: 'plot(ta.ema(close, 20))' }));
    expect(failure.code).toBe('stale-revision');
    const after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.studies.map((study) => study.id)).toEqual(['other']);
  });
});

describe('画线动作', () => {
  const TWO_POINTS = [{ time: 1000, price: 10 }, { time: 2000, price: 12 }];

  async function add(
    run: (name: string, args?: unknown) => Promise<unknown>,
    args: Record<string, unknown> = {},
  ): Promise<{ revision: number; drawing: Drawing }> {
    return await run('chart.add_drawing', {
      type: 'trendline',
      points: TWO_POINTS,
      ...args,
    }) as { revision: number; drawing: Drawing };
  }

  it('chart.bars 默认 30 根;offset 往更早翻页;越界拒绝', async () => {
    const bars = Array.from({ length: 100 }, (_, index) => ({
      time: index, open: 1, high: 2, low: 0.5, close: 1.5,
    }));
    // 真行情面按 limit 截断;替身照做,offset 的切片才和线上一致。
    const feed = fakeFeed(async (query) => ({ bars: bars.slice(-(query.limit ?? 30)), asOf: 1 }));
    const { run, failureOf } = harness({ feed });
    const first = await run('chart.bars') as { bars: Array<{ time: number }>; count: number; limit: number };
    expect(first).toMatchObject({ chart: 'main', count: 30, limit: 30 });
    expect(first.bars.at(-1)?.time).toBe(99);
    expect(feed.calls[0]).toMatchObject({ limit: 30 });

    const older = await run('chart.bars', { limit: 10, offset: 10 }) as { bars: Array<{ time: number }> };
    expect(older.bars.map((bar) => bar.time)).toEqual([80, 81, 82, 83, 84, 85, 86, 87, 88, 89]);
    expect(feed.calls[1]).toMatchObject({ limit: 20 });

    expect((await failureOf(run('chart.bars', { limit: 0 }))).code).toBe('bad-args');
    expect((await failureOf(run('chart.bars', { limit: 201 }))).code).toBe('bad-args');
  });

  it('加一条:落盘、返回 id 与 revision', async () => {
    const { run } = harness();
    const before = await store.load();
    if (!before.ok) throw new Error('初始文档读不出来');
    const result = await add(run, { label: 'A-B', color: '#2962ff' });
    expect(result.revision).toBe(before.doc.revision + 1);
    const after = await store.load();
    if (!after.ok) throw new Error('提交后文档读不出来');
    expect(after.doc.drawings).toEqual([{
      id: result.drawing.id,
      type: 'trendline',
      points: TWO_POINTS,
      label: 'A-B',
      style: { color: '#2962ff' },
    }]);
    const written = JSON.parse(await readFile(file, 'utf8')) as { drawings: unknown[] };
    expect(written.drawings).toHaveLength(1);
  });

  it('改 C 点:只动给出的锚点与颜色,标注保留', async () => {
    const { run } = harness();
    const added = await add(run, { label: 'C' });
    const result = await run('chart.update_drawing', {
      id: added.drawing.id,
      points: [{ time: 3000, price: 48 }],
      color: '#0000ff',
    }) as { revision: number; drawing: Drawing };
    expect(result.drawing.points).toEqual([{ time: 3000, price: 48 }]);
    expect(result.drawing.label).toBe('C');
    expect(result.drawing.style).toEqual({ color: '#0000ff' });
    expect(result.revision).toBe(added.revision + 1);
  });

  it('label 空串摘掉标注', async () => {
    const { run } = harness();
    const added = await add(run, { label: 'A-B' });
    const result = await run('chart.update_drawing', { id: added.drawing.id, label: '' }) as { drawing: Drawing };
    expect(result.drawing.label).toBeUndefined();
  });

  it('删一条只删指定 id;找不到 id → bad-args 且文档不动', async () => {
    const { run, failureOf } = harness();
    const first = await add(run, { label: 'A-B' });
    await add(run, { points: [{ time: 3000, price: 9 }], label: 'C' });

    const result = await run('chart.remove_drawing', { id: first.drawing.id }) as { removed: string };
    expect(result.removed).toBe(first.drawing.id);
    let after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.drawings).toHaveLength(1);
    expect(after.doc.drawings[0]?.label).toBe('C');

    const revision = after.doc.revision;
    expect((await failureOf(run('chart.remove_drawing', { id: 'nope' }))).code).toBe('bad-args');
    expect((await failureOf(run('chart.update_drawing', { id: 'nope', color: '#fff' }))).code).toBe('bad-args');
    after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.revision).toBe(revision);
  });

  it('非法锚点 → bad-args,文档不动', async () => {
    const { run, failureOf } = harness();
    expect((await failureOf(run('chart.add_drawing', { type: 'trendline', points: [] }))).code).toBe('bad-args');
    expect((await failureOf(run('chart.add_drawing', { type: 'trendline', points: [{ time: 1, price: 0 }] }))).code).toBe('bad-args');
    expect((await failureOf(run('chart.update_drawing', { id: 'x' }))).code).toBe('bad-args');
    const after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.drawings).toHaveLength(0);
    expect(after.doc.revision).toBe(0);
  });

  it('撞车:重读后重提,别人的画线不被覆盖', async () => {
    const other: Drawing = { id: 'other', type: 'hline', points: [{ time: 1000, price: 5 }] };
    let raced = false;
    const racing: DocumentStore = {
      file: store.file,
      load: () => store.load(),
      replace: (doc, baseRevision) => store.replace(doc, baseRevision),
      async commit(patch, baseRevision) {
        if (!raced) {
          raced = true;
          const current = await store.load();
          if (!current.ok) throw new Error('读不出文档');
          await store.commit({ drawings: [other] }, current.doc.revision);
        }
        return store.commit(patch, baseRevision);
      },
    };
    const { run } = harness({ store: racing });
    const added = await add(run);
    const after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.drawings.map((drawing) => drawing.id)).toEqual(['other', added.drawing.id]);
  });
});

describe('后台执行不需要页面', () => {
  it('broker 没有客户端面时 chart.set_symbol 照常落盘', async () => {
    const registry = createActionRegistry();
    registerChartDocumentActions({
      registry,
      charts: async () => oneChartCharts(store),
      feed: async () => fakeFeed() as HostFeed,
      venue: () => venueInfo(),
      indicatorEngines: createIndicatorEngineRegistry(),
    });
    // 刻意不给 client:这就是「会话 A 在后台、面板根本没开」的宿主视角。
    const broker = createBroker({ hostActions: registry, clientActions: () => [] });

    const result = await invoke(
      broker,
      { name: 'chart.set_symbol', args: { venue: 'binance', ticker: 'ETHUSDT' } },
      { sessionId: 'session-a' },
    );
    expect(result.ok).toBe(true);
    const after = await store.load();
    if (!after.ok) throw new Error('文档读不出来');
    expect(after.doc.instrument).toEqual({ venue: 'binance', ticker: 'ETHUSDT' });
  });
});

describe('图表动作按调用方 agent session 解析当前图', () => {
  it('chart.list / chart.get_state 省略 chart 时用本会话的 active', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-invest-chart-actions-sessions-'));
    try {
      const charts = createChartsStore({ root });
      await charts.list();
      const first = (await charts.list()).charts[0]!.slug;
      const second = (await charts.create({ name: 'second' })).slug;
      await charts.setActive({ active: first, open: [first] }, 'session-a');
      await charts.setActive({ active: second, open: [second] }, 'session-b');

      const registry = createActionRegistry();
      registerChartDocumentActions({
        registry,
        charts: async () => charts,
        feed: async () => fakeFeed() as HostFeed,
        venue: () => venueInfo(),
        indicatorEngines: createIndicatorEngineRegistry(),
      });
      const run = (name: string, sessionId: string): Promise<unknown> => {
        const action = registry.get(name);
        if (action === undefined) throw new Error(`没有动作 ${name}`);
        return action.run({}, { sessionId });
      };

      await expect(run('chart.list', 'session-a')).resolves.toMatchObject({ open: [first], active: first });
      await expect(run('chart.list', 'session-b')).resolves.toMatchObject({ open: [second], active: second });
      // 省略 chart 的文档动作也必须落在本会话自己的当前图上，不能落到别的会话。
      await expect(run('chart.get_state', 'session-b')).resolves.toMatchObject({ chart: second });
      await expect(run('chart.get_state', 'session-a')).resolves.toMatchObject({ chart: first });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
