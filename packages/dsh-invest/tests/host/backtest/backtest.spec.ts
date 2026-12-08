/**
 * 宿主侧回测(设计 §16)。
 *
 * 钉三件事:
 *  1. **输入校验的失败码** —— 坏文件是 `bad-args` + 点名 `malformed-source`(要人去改文件,
 *     重试无用),没有引擎是 `engine-missing`,脚本抛错是 `script-error` 并保留行号;
 *  2. **确定性** —— 同一份输入跑两次,`result.json` 逐字节相同(不含时间戳/随机 id);
 *  3. **报告追加的 CAS** —— 撞车重读重试一次,仍撞车就成功返回 `reportAppended:false`
 *     (`result.json` 已经写出,不该因为文档没追上就让整个回测失败)。
 *
 * 引擎是替身:回测的契约是 `IndicatorEngine`,pine 包有自己的测试。
 * @module tests/host/backtest/backtest
 */

import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { apply } from '../../../src/index.ts';
import {
  createBacktest,
  type Backtest,
  type BacktestResult,
} from '../../../src/host/backtest/index.ts';
import {
  createDocumentStore,
  type CommitResult,
  type DocumentStore,
  type LoadResult,
} from '../../../src/host/document/store.ts';
import { createIndicatorEngineRegistry } from '../../../src/shared/indicator/registry.ts';
import { investDir } from '../../../src/host/paths.ts';
import { isActionErrorCode, type ActionResult } from '../../../src/shared/actions.ts';
import { DEFAULT_CHART_DOCUMENT, type ChartDocument } from '../../../src/shared/document.ts';
import type {
  IndicatorEngine,
  IndicatorPlot,
  IndicatorStrategyResult,
} from '../../../src/shared/indicator/engine.ts';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-backtest-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 回测名(合法,且是 `backtest/<name>` 的目录名)。 */
const NAME = 'smoke';
/** 第一根 bar 的时间,固定值:结果里不允许出现「现在」。 */
const BASE = 1_700_000_000_000;
/** 每根 bar 间隔一小时。 */
const STEP = 3_600_000;
/** 脚本原文;`scriptHash` 只对这段字节负责。 */
const SOURCE = 'study("S")\nsignal = close > open ? 1 : 0\nplot(signal, "Signal")';
/** 买、买、平、平、买、买、平、平、平、平:两笔完整交易,结束时空仓。 */
const SIGNAL = [1, 1, 0, 0, 1, 1, 0, 0, 0, 0];

/** 一根输入 bar(价格随 index 单调上行)。 */
interface BarInput {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** 10 根固定 bar。 */
function bars(count = 10): BarInput[] {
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

/** 一份 CSV(表头固定顺序)。 */
function csvOf(rows: readonly BarInput[]): string {
  const lines = ['time,open,high,low,close,volume'];
  for (const row of rows) {
    lines.push([row.time, row.open, row.high, row.low, row.close, row.volume].join(','));
  }
  return `${lines.join('\n')}\n`;
}

/** 一份 JSONL。 */
function jsonlOf(rows: readonly BarInput[]): string {
  return `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
}

/** 写 `spec.json`。 */
async function writeSpec(spec: unknown, name = NAME, base = join(root, 'backtest')): Promise<void> {
  const dir = join(base, name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'spec.json'), JSON.stringify(spec));
}

/** 往数据目录写一个文件(内容原样,方便造坏文件)。 */
async function writeDataFile(file: string, text: string, name = NAME, base = join(root, 'backtest')): Promise<void> {
  const dir = join(base, name, 'data');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, file), text);
}

/** 一份能跑通的完整输入。 */
async function writeRun(options: {
  readonly rows?: readonly BarInput[];
  readonly spec?: Record<string, unknown>;
  readonly name?: string;
  readonly jsonl?: boolean;
  readonly base?: string;
} = {}): Promise<void> {
  const name = options.name ?? NAME;
  const base = options.base ?? join(root, 'backtest');
  await writeSpec(
    options.spec ?? { source: SOURCE, cash: 100_000, signalPlot: 'Signal' },
    name,
    base,
  );
  const rows = options.rows ?? bars();
  await writeDataFile(
    options.jsonl === true ? 'bars.jsonl' : 'bars.csv',
    options.jsonl === true ? jsonlOf(rows) : csvOf(rows),
    name,
    base,
  );
}

/** 信号 plot;值按 `SIGNAL`(不足补 0)。 */
function signalPlot(count: number): IndicatorPlot {
  return {
    title: 'Signal',
    values: Array.from({ length: count }, (_, index) => SIGNAL[index] ?? 0),
  };
}

/** 一个替身引擎:`plots` 或整个 `run` 都可以覆写。 */
function fakeEngine(options: {
  readonly plots?: (barCount: number) => IndicatorPlot[];
  readonly run?: IndicatorEngine['run'];
} = {}): IndicatorEngine {
  const buildPlots = options.plots ?? ((count: number) => [signalPlot(count)]);
  return {
    language: 'pine',
    side: 'host',
    capabilities: { incremental: false, visibleRange: false, inputs: false },
    run: options.run ?? (async (_script, input) => ({ plots: buildPlots(input.length) })),
  };
}

/** 造一个回测;引擎默认是「一个 Signal plot」。 */
function makeBacktest(options: {
  readonly engine?: IndicatorEngine | false;
  readonly documents?: (slug?: string) => Promise<{ slug: string; store: DocumentStore } | undefined>;
} = {}): Backtest {
  const indicatorEngines = createIndicatorEngineRegistry();
  if (options.engine !== false) {
    indicatorEngines.register(options.engine ?? fakeEngine());
  }
  return createBacktest({
    root,
    indicatorEngines,
    documents: options.documents ?? (async () => ({
      slug: 'main',
      store: createDocumentStore({ file: join(root, '.dsh', 'invest', 'chart.json') }),
    })),
  });
}

/** `result.json` 的位置。 */
function resultPath(name = NAME, base = join(root, 'backtest')): string {
  return join(base, name, 'result.json');
}

/** `result.json` 的形状(比模块导出的结果多了落盘字段)。 */
interface BacktestResultJson {
  name: string;
  mode: 'signal' | 'strategy';
  initialCash: number;
  source: { file: string; rows: number; from: number; to: number };
  scriptHash: string;
  metrics: {
    finalEquity: number;
    totalReturnPct: number;
    maxDrawdownPct: number;
    sharpe: number;
    sortino: number;
    trades: number;
  };
  equity: Array<{ time: number; value: number }>;
  trades: Array<{
    entryTime: number;
    entryPrice: number;
    exitTime?: number;
    exitPrice?: number;
    qty: number;
    pnl: number;
  }>;
}

/** 读一次 `result.json`。 */
async function readResult(name = NAME, base = join(root, 'backtest')): Promise<{ text: string; body: BacktestResultJson }> {
  const text = await readFile(resultPath(name, base), 'utf8');
  return { text, body: JSON.parse(text) as BacktestResultJson };
}

/** 断言一次失败,并返回它。 */
async function failureOf(promise: Promise<unknown>): Promise<Error & { code?: unknown }> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error as Error & { code?: unknown };
    return new Error(String(error));
  }
  throw new Error('预期失败,但成功了');
}

/** 断言失败码是 `bad-args`,返回消息。 */
async function badArgsOf(promise: Promise<unknown>): Promise<string> {
  const error = await failureOf(promise);
  expect(error.code).toBe('bad-args');
  return error.message;
}

/** 取一条交易的 qty(测试里反复用;顺带把 undefined 收窄成错误)。 */
function qtyOf(trade: BacktestResultJson['trades'][number] | undefined): number {
  if (trade === undefined) throw new Error('预期有一笔交易');
  return trade.qty;
}

describe('确定性输出', () => {
  test('同一份输入跑两次:result.json 逐字节相同且字段齐全', async () => {
    await writeRun();
    const backtest = makeBacktest();

    const first: BacktestResult = await backtest.run({ name: NAME });
    const one = await readResult();
    const second = await backtest.run({ name: NAME });
    const two = await readResult();

    // 逐字节:没有时间戳、没有随机 id、对象键顺序稳定。
    expect(two.text).toBe(one.text);
    expect(first.resultPath).toBe(resultPath());
    expect(second.resultPath).toBe(resultPath());
    expect(first.scriptHash).toBe(second.scriptHash);
    expect(first.metrics).toEqual(second.metrics);

    // 末尾换行 + 合法 JSON。
    expect(one.text.endsWith('\n')).toBe(true);
    expect(one.text.trimEnd().endsWith('}')).toBe(true);

    const body = one.body;
    expect(body.name).toBe(NAME);
    expect(body.scriptHash).toBe(createHash('sha256').update(SOURCE, 'utf8').digest('hex'));
    expect(first.scriptHash).toMatch(/^[0-9a-f]{64}$/);
    expect(body.source).toEqual({
      file: `backtest/${NAME}/data/bars.csv`,
      rows: 10,
      from: BASE,
      to: BASE + 9 * STEP,
    });

    // 指标:全部有限、全部按 6 位小数取整(逐字节可复现的前提)。
    for (const value of Object.values(body.metrics)) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBe(Number(value.toFixed(6)));
    }
    expect(Object.keys(body.metrics).sort()).toEqual([
      'finalEquity',
      'maxDrawdownPct',
      'sharpe',
      'sortino',
      'totalReturnPct',
      'trades',
    ]);
    expect(body.metrics.trades).toBe(2);
    expect(body.metrics.maxDrawdownPct).toBe(0);

    // 净值曲线:每根 bar 一个点,时间对齐,末点就是 finalEquity。
    expect(body.equity).toHaveLength(10);
    expect(body.equity.map((point) => point.time)).toEqual(bars().map((bar) => bar.time));
    expect(body.equity.at(-1)?.value).toBe(body.metrics.finalEquity);
    expect(body.metrics.finalEquity).toBeGreaterThan(100_000);
    expect(body.metrics.totalReturnPct).toBeCloseTo(
      (body.metrics.finalEquity / 100_000 - 1) * 100,
      4,
    );

    // 两笔完整交易:下一根开盘进场,信号转空后的下一根开盘出场。
    const trades = body.trades;
    expect(trades).toHaveLength(2);
    expect(trades[0]).toMatchObject({
      entryTime: BASE + 1 * STEP,
      entryPrice: 101,
      exitTime: BASE + 3 * STEP,
      exitPrice: 103,
    });
    expect(trades[0]?.qty).toBeCloseTo(100_000 / 101, 4);
    expect(trades[0]?.pnl).toBe(Number((2 * qtyOf(trades[0])).toFixed(6)));
    expect(trades[1]).toMatchObject({
      entryTime: BASE + 5 * STEP,
      entryPrice: 105,
      exitTime: BASE + 7 * STEP,
      exitPrice: 107,
    });
    expect(trades[1]?.pnl).toBe(Number((2 * qtyOf(trades[1])).toFixed(6)));

    // 正常跑完不留临时文件:目录里只有输入与 result.json。
    expect((await readdir(join(root, 'backtest', NAME))).sort())
      .toEqual(['data', 'result.json', 'spec.json']);
    expect((await readdir(join(root, 'backtest', NAME, 'data'))).sort()).toEqual(['bars.csv']);
  });

  test('JSONL、乱序、重复时间:排序去重(后者获胜)且不报错', async () => {
    const rows = bars();
    // 同一个 time 两行,后一行 open=200 必须获胜(它决定进场价)。
    const duplicate = { ...rows[1]!, open: 200, close: 200.5 };
    const shuffled = [rows[0]!, rows[2]!, rows[1]!, duplicate, ...rows.slice(3)];
    await writeRun({ rows: shuffled, jsonl: true });

    const backtest = makeBacktest();
    const result = await backtest.run({ name: NAME });
    expect(result.metrics.trades).toBe(2);

    const body = (await readResult()).body;
    expect(body.source.rows).toBe(10);
    const times = body.equity.map((point) => point.time);
    expect(times).toEqual([...times].sort((left, right) => left - right));
    expect(new Set(times).size).toBe(times.length);
    expect(body.trades[0]?.entryPrice).toBe(200);
  });

  test('time 可以是 ISO-8601 字符串', async () => {
    const rows = bars();
    const lines = ['time,open,high,low,close,volume'];
    for (const row of rows) {
      lines.push([
        new Date(row.time).toISOString(),
        row.open,
        row.high,
        row.low,
        row.close,
        row.volume,
      ].join(','));
    }
    await writeSpec({ source: SOURCE, signalPlot: 'Signal' });
    await writeDataFile('bars.csv', `${lines.join('\n')}\n`);

    const result = await makeBacktest().run({ name: NAME });
    expect(result.metrics.trades).toBe(2);
    const body = (await readResult()).body;
    expect(body.source).toMatchObject({ from: BASE, to: BASE + 9 * STEP });
  });

  test('time 的 ISO 形态:日期按 UTC、时间必须带时区、日历日必须真实', async () => {
    // 同一份文件在任何 TZ 的机器上都必须解析出同一串 epoch ms。
    const instants = [
      '2020-02-29',                    // 闰日;日期形式 = UTC 零点
      '2020-03-01T00:00:00+08:00',     // 2020-02-29T16:00Z
      '2020-03-01T00:00:00Z',
      '2020-03-01T00:00:00.500Z',
      '2020-03-01T00:00:00-05:00',     // 2020-03-01T05:00Z
      '2020-03-02T00:00Z',             // 省略秒
    ];
    const expected = [
      Date.UTC(2020, 1, 29),
      Date.UTC(2020, 2, 1) - 8 * 3_600_000,
      Date.UTC(2020, 2, 1),
      Date.UTC(2020, 2, 1) + 500,
      Date.UTC(2020, 2, 1) + 5 * 3_600_000,
      Date.UTC(2020, 2, 2),
    ];
    const lines = ['time,open,high,low,close,volume'];
    for (const [index, time] of instants.entries()) {
      lines.push([time, 100 + index, 101 + index, 99 + index, 100.5 + index, 10].join(','));
    }
    await writeSpec({ source: SOURCE, signalPlot: 'Signal' });
    await writeDataFile('bars.csv', `${lines.join('\n')}\n`);

    const result = await makeBacktest().run({ name: NAME });
    expect(result.metrics.finalEquity).toBeGreaterThan(0);
    const body = (await readResult()).body;
    expect(body.equity.map((point) => point.time)).toEqual(expected);
  });

  test('带 UTF-8 BOM 的文件也能解析', async () => {
    const rows = bars();
    await writeSpec({ source: SOURCE, signalPlot: 'Signal' });

    await writeDataFile('bars.jsonl', `\uFEFF${jsonlOf(rows)}`);
    expect((await makeBacktest().run({ name: NAME })).metrics.trades).toBe(2);

    await rm(join(root, 'backtest', NAME, 'data', 'bars.jsonl'));
    await writeDataFile('bars.csv', `\uFEFF${csvOf(rows)}`);
    expect((await makeBacktest().run({ name: NAME })).metrics.trades).toBe(2);
  });

  test('args 覆盖 spec 的 from/to,过滤区间是闭区间', async () => {
    await writeRun({
      spec: {
        source: SOURCE,
        signalPlot: 'Signal',
        from: BASE + 2 * STEP,
        to: BASE + 6 * STEP,
      },
    });
    const backtest = makeBacktest();

    const specOnly = await backtest.run({ name: NAME });
    expect(specOnly.metrics).toBeDefined();
    const specBody = (await readResult()).body;
    expect(specBody.source).toMatchObject({
      rows: 5,
      from: BASE + 2 * STEP,
      to: BASE + 6 * STEP,
    });

    const withArgs = await backtest.run({
      name: NAME,
      from: BASE + 1 * STEP,
      to: BASE + 3 * STEP,
    });
    expect(withArgs.metrics).toBeDefined();
    const argsBody = (await readResult()).body;
    expect(argsBody.source).toMatchObject({
      rows: 3,
      from: BASE + 1 * STEP,
      to: BASE + 3 * STEP,
    });
    expect(argsBody.equity.map((point) => point.time))
      .toEqual([BASE + STEP, BASE + 2 * STEP, BASE + 3 * STEP]);
  });

  test('cash 不是默认值时净值和收益率按比例缩放', async () => {
    await writeRun();
    const big = await makeBacktest().run({ name: NAME });
    await writeSpec({ source: SOURCE, cash: 1_000, signalPlot: 'Signal' });
    const small = await makeBacktest().run({ name: NAME });

    expect(small.metrics.finalEquity).toBeGreaterThan(1_000);
    expect(small.metrics.finalEquity).toBeCloseTo(big.metrics.finalEquity / 100, 3);
    expect(small.metrics.totalReturnPct).toBeCloseTo(big.metrics.totalReturnPct, 4);
    expect(small.metrics.trades).toBe(2);
    expect((await readResult()).body.equity[0]?.value).toBe(1_000);
  });

  test('少于三根 bar 时夏普为 0(样本不足,不是 NaN)', async () => {
    await writeRun();
    const backtest = makeBacktest();

    const single = await backtest.run({ name: NAME, from: BASE, to: BASE });
    expect(single.metrics.trades).toBe(0);
    expect(single.metrics).toMatchObject({ sharpe: 0, maxDrawdownPct: 0 });
    expect((await readResult()).body.equity).toHaveLength(1);

    const pair = await backtest.run({ name: NAME, from: BASE, to: BASE + STEP });
    expect(pair.metrics.sharpe).toBe(0);
    expect((await readResult()).body.equity).toHaveLength(2);
  });

  test('信号恒为空仓:净值不动,夏普与回撤都是 0', async () => {
    await writeRun();
    const backtest = makeBacktest({
      engine: fakeEngine({
        plots: (count) => [{ title: 'Signal', values: new Array(count).fill(0) }],
      }),
    });

    const result = await backtest.run({ name: NAME });
    expect(result.metrics).toEqual({
      finalEquity: 100_000,
      totalReturnPct: 0,
      maxDrawdownPct: 0,
      sharpe: 0,
      sortino: 0,
      trades: 0,
    });
    const body = (await readResult()).body;
    expect(body.equity.every((point) => point.value === 100_000)).toBe(true);
    expect(body.trades).toEqual([]);
  });

  test('signalPlot 指名那条线;缺省用第一条', async () => {
    await writeRun();
    // 第一条恒为 1(只进不出),第二条才是交替信号。
    const engine = fakeEngine({
      plots: (count) => [
        { title: 'Always', values: new Array(count).fill(1) },
        signalPlot(count),
      ],
    });

    const withName = await makeBacktest({ engine }).run({ name: NAME });
    expect(withName.metrics.trades).toBe(2);

    // 换一份 spec:没有 signalPlot ⇒ 第一条(恒为 1)⇒ 一次进场、永不退出。
    await writeSpec({ source: SOURCE, cash: 100_000 });
    const firstOnly = await makeBacktest({ engine }).run({ name: NAME });
    expect(firstOnly.metrics.trades).toBe(0);
    const body = (await readResult()).body;
    expect(body.trades).toEqual([]);
    expect(body.equity.at(-1)!.value).toBeGreaterThan(100_000);
  });

  test('持仓期间价格下跌:最大回撤按净值峰值算', async () => {
    const rows: BarInput[] = [
      { time: BASE, open: 100, high: 101, low: 99, close: 100, volume: 10 },
      { time: BASE + STEP, open: 100, high: 111, low: 99, close: 110, volume: 10 },
      { time: BASE + 2 * STEP, open: 100, high: 111, low: 90, close: 95, volume: 10 },
    ];
    await writeRun({ rows });
    const result = await makeBacktest().run({ name: NAME });
    // 第 2 根进场(开盘 100),净值 110000 → 95000:峰值回撤 15000/110000。
    expect(result.metrics.finalEquity).toBe(95_000);
    expect(result.metrics.totalReturnPct).toBe(-5);
    expect(result.metrics.maxDrawdownPct).toBeCloseTo(15000 / 110000 * 100, 5);
    expect(result.metrics.trades).toBe(0);
  });

  test('同一根 K 线内开平的成交被拒绝', async () => {
    await writeRun({ spec: { source: STRATEGY_SOURCE } });
    const engine = strategyEngine((input) => ({
      ...strategyOf(input),
      trades: [{
        entryTime: input[1]!.time,
        entryPrice: 101,
        exitTime: input[1]!.time,
        exitPrice: 102,
        size: 1,
        profit: 1,
      }],
    }));
    await expect(makeBacktest({ engine }).run({ name: NAME })).rejects.toMatchObject({
      code: 'script-error',
    });
  });

  test('策略引擎给出盘中路径最大回撤时优先使用', async () => {
    await writeRun({ spec: { source: STRATEGY_SOURCE } });
    const engine = strategyEngine((input) => ({ ...strategyOf(input), maxDrawdownPct: 7.5 }));
    const result = await makeBacktest({ engine }).run({ name: NAME });
    expect(result.metrics.maxDrawdownPct).toBe(7.5);
  });

  test('净值首点低于初始资金时,回撤从初始资金起算', async () => {
    await writeRun({ spec: { source: STRATEGY_SOURCE } });
    const engine = strategyEngine((input) => ({
      ...strategyOf(input),
      equity: input.map((bar, index) => ({ time: bar.time, value: 95_000 + index * 10 })),
    }));
    const result = await makeBacktest({ engine }).run({ name: NAME });
    expect(result.metrics.maxDrawdownPct).toBeCloseTo(5, 5);
  });

  test('多个数据文件:按文件名顺序拼接,来源里逐个列出', async () => {
    const rows = bars();
    await writeSpec({ source: SOURCE, signalPlot: 'Signal' });
    await writeDataFile('a.csv', csvOf(rows.slice(0, 5)));
    await writeDataFile('b.csv', csvOf(rows.slice(5)));
    const result = await makeBacktest().run({ name: NAME });
    expect(result.metrics.trades).toBe(2);
    const body = (await readResult()).body;
    expect(body.source).toEqual({
      file: `backtest/${NAME}/data/a.csv,backtest/${NAME}/data/b.csv`,
      rows: 10,
      from: BASE,
      to: BASE + 9 * STEP,
    });
  });

  test('plot 值比 bar 少或含 null 时按 0 处理(空仓)', async () => {
    await writeRun();
    const backtest = makeBacktest({
      engine: fakeEngine({
        plots: () => [{ title: 'Signal', values: [1, null, 0] }],
      }),
    });

    const result = await backtest.run({ name: NAME });
    expect(result.metrics.trades).toBe(1);
    const body = (await readResult()).body;
    expect(body.trades[0]).toMatchObject({
      entryTime: BASE + STEP,
      entryPrice: 101,
      exitTime: BASE + 2 * STEP,
      exitPrice: 102,
    });
    // 后面没有任何信号:净值持平在退出后的现金上。
    expect(new Set(body.equity.slice(2).map((point) => point.value)).size).toBe(1);
  });
});

describe('输入校验(失败码)', () => {
  test('name 必须是单段安全名字,不能穿越目录', async () => {
    await writeRun();
    const backtest = makeBacktest();
    for (const bad of ['../x', '..', '.', '', 'a/b', 'a\\b', '中文', 42, null]) {
      const args = bad === null ? null : { name: bad };
      const message = await badArgsOf(backtest.run(args));
      expect(message.length).toBeGreaterThan(0);
    }
    // 对象之外的参数也走同一条路。
    expect(await badArgsOf(backtest.run('nope'))).toContain('对象');
  });

  test('from/to 必须是有限数', async () => {
    await writeRun();
    const backtest = makeBacktest();
    expect(await badArgsOf(backtest.run({ name: NAME, from: 'x' }))).toContain('from');
    expect(await badArgsOf(backtest.run({ name: NAME, to: Number.NaN }))).toContain('to');
    expect(await badArgsOf(backtest.run({ name: NAME, from: 0, to: 'y' }))).toContain('to');
  });

  test('缺 spec.json / spec 不是对象 / 缺 source / cash 非法 → bad-args', async () => {
    const backtest = makeBacktest();
    expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('spec.json');

    await writeDataFile('bars.csv', csvOf(bars()));
    await writeSpec([1, 2, 3]);
    expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('对象');

    await writeSpec({ cash: 100 });
    expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('source');

    await writeSpec({ source: '   ' });
    expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('source');

    for (const cash of [0, -1, 'many', null]) {
      await writeSpec({ source: SOURCE, cash });
      expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('cash');
    }

    await writeSpec({ source: SOURCE, signalPlot: 7 });
    expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('signalPlot');

    await writeSpec({ source: SOURCE, from: 'soon' });
    expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('from');

    await writeSpec({ source: SOURCE, to: 'later' });
    expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('to');
  });

  test('spec.json 不是合法 JSON 时是 bad-args', async () => {
    await writeDataFile('bars.csv', csvOf(bars()));
    const dir = join(root, 'backtest', NAME);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'spec.json'), '{ 这不是 JSON');
    expect(await badArgsOf(makeBacktest().run({ name: NAME }))).toContain('JSON');
  });

  test('缺数据目录 / 空数据目录 / 后缀对但读不出来 → bad-args', async () => {
    const backtest = makeBacktest();
    await writeSpec({ source: SOURCE });
    expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('数据目录');

    await writeDataFile('notes.txt', 'not data');
    expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('.csv');

    await mkdir(join(root, 'backtest', NAME, 'data', 'sub.csv'), { recursive: true });
    expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('sub.csv');
  });

  test('CSV 坏文件:缺列、坏数字、坏时间、空单元格、列数不符、非正价格、空文件', async () => {
    const backtest = makeBacktest();
    await writeSpec({ source: SOURCE });

    const cases: Array<{ text: string; needle: string }> = [
      {
        text: 'time,open,high,low,volume\n1,2,3,4,5\n',
        needle: 'close',
      },
      {
        text: `time,open,high,low,close,volume\n${BASE},100,101,99,abc,10\n`,
        needle: 'close',
      },
      {
        text: `time,open,high,low,close,volume\nwhen,100,101,99,100.5,10\n`,
        needle: 'time',
      },
      {
        text: `time,open,high,low,close,volume\n${BASE + 0.5},100,101,99,100.5,10\n`,
        needle: 'time',
      },
      {
        text: `time,open,high,low,close,volume\n${BASE},100,101,99,,10\n`,
        needle: 'close',
      },
      {
        text: `time,open,high,low,close,volume\n${BASE},100,101,99,100.5\n`,
        needle: '列',
      },
      {
        text: `time,open,high,low,close,volume\n${BASE},0,101,99,100.5,10\n`,
        needle: 'open',
      },
      {
        text: '   \n\n',
        needle: '空',
      },
      {
        text: 'time,open,high,low,close,volume\n',
        needle: '数据',
      },
      {
        // 没有时区的本地时间:不同机器会解析出不同历史,必须拒收。
        text: 'time,open,high,low,close,volume\n2020-01-01T00:00,100,101,99,100.5,10\n',
        needle: 'time',
      },
      {
        text: 'time,open,high,low,close,volume\n2020-02-30,100,101,99,100.5,10\n',
        needle: 'time',
      },
      {
        text: 'time,open,high,low,close,volume\n2020-04-31,100,101,99,100.5,10\n',
        needle: 'time',
      },
      {
        text: 'time,open,high,low,close,volume\n2020-13-01,100,101,99,100.5,10\n',
        needle: 'time',
      },
      {
        text: 'time,open,high,low,close,volume\n2020-01-01T25:00:00Z,100,101,99,100.5,10\n',
        needle: 'time',
      },
      {
        // 重复表头是歧义输入:不猜哪一列算数。
        text: 'time,time,open,high,low,close,volume\n1,2,3,4,5,6,7\n',
        needle: '重复',
      },
    ];
    for (const sample of cases) {
      await writeDataFile('bars.csv', sample.text);
      const message = await badArgsOf(backtest.run({ name: NAME }));
      expect(message).toContain('malformed-source');
      expect(message).toContain('bars.csv');
      expect(message).toContain(sample.needle);
    }
  });

  test('CSV 表头大小写不敏感、列可以换序', async () => {
    const rows = bars();
    const lines = ['Volume,CLOSE,Open,Low,High,Time'];
    for (const row of rows) {
      lines.push([row.volume, row.close, row.open, row.low, row.high, row.time].join(','));
    }
    await writeSpec({ source: SOURCE, signalPlot: 'Signal' });
    await writeDataFile('bars.csv', `${lines.join('\n')}\n`);

    const result = await makeBacktest().run({ name: NAME });
    expect(result.metrics.trades).toBe(2);
    const body = (await readResult()).body;
    expect(body.source.rows).toBe(10);
    expect(body.equity[0]?.time).toBe(BASE);
  });

  test('JSONL 坏文件:非法 JSON / 不是对象 / 缺列 / 坏数字 / 负成交量 / 空文件', async () => {
    const backtest = makeBacktest();
    await writeSpec({ source: SOURCE });
    const good = bars();

    const cases: Array<{ lines: string[]; needle: string }> = [
      { lines: ['{oops'], needle: 'JSON' },
      { lines: ['42'], needle: '对象' },
      {
        lines: [JSON.stringify({ time: BASE, open: 100, high: 101, low: 99, close: 100.5 })],
        needle: 'volume',
      },
      { lines: [JSON.stringify({ ...good[0]!, close: 'abc' })], needle: 'close' },
      { lines: [JSON.stringify({ ...good[0]!, time: BASE + 0.5 })], needle: 'time' },
      {
        lines: [JSON.stringify({ open: 100, high: 101, low: 99, close: 100.5, volume: 1 })],
        needle: 'time',
      },
      { lines: [JSON.stringify({ ...good[0]!, volume: -1 })], needle: 'volume' },
      { lines: [], needle: '空' },
    ];
    for (const sample of cases) {
      await writeDataFile('bars.jsonl', `${sample.lines.join('\n')}\n`);
      const message = await badArgsOf(backtest.run({ name: NAME }));
      expect(message).toContain('malformed-source');
      expect(message).toContain('bars.jsonl');
      expect(message).toContain(sample.needle);
    }
  });

  test('from > to(参数或 spec)与过滤后为空 → bad-args', async () => {
    await writeRun({
      spec: { source: SOURCE, signalPlot: 'Signal', from: BASE + 4 * STEP, to: BASE + 2 * STEP },
    });
    const backtest = makeBacktest();
    expect(await badArgsOf(backtest.run({ name: NAME }))).toContain('范围');

    await writeRun();
    expect(await badArgsOf(backtest.run({ name: NAME, from: BASE + 5 * STEP, to: BASE + 2 * STEP })))
      .toContain('范围');
    // 范围在数据之外:过滤后一根不剩,同样不能拿空数组去喂引擎。
    expect(await badArgsOf(backtest.run({ name: NAME, from: BASE + 100 * STEP })))
      .toContain('范围');
    // 只给 to 也行:起点用「数据起点」的说法,而不是编一个数出来。
    expect(await badArgsOf(backtest.run({ name: NAME, to: BASE - STEP })))
      .toContain('起点');
  });

  test('signalPlot 指名了脚本里没有的线 → bad-args', async () => {
    await writeRun({ spec: { source: SOURCE, signalPlot: 'Missing' } });
    const message = await badArgsOf(makeBacktest().run({ name: NAME }));
    expect(message).toContain('Missing');
    expect(message).toContain('Signal');
  });

  test('没有 pine 引擎 → engine-missing', async () => {
    await writeRun();
    const error = await failureOf(makeBacktest({ engine: false }).run({ name: NAME }));
    expect(error.code).toBe('engine-missing');
    expect(error.message).toContain('pine');
  });

  test('引擎没有产出 plot → script-error', async () => {
    await writeRun();
    const error = await failureOf(
      makeBacktest({ engine: fakeEngine({ plots: () => [] }) }).run({ name: NAME }),
    );
    expect(error.code).toBe('script-error');
    expect(error.message).toContain('plot');
  });

  test('引擎抛错 → script-error,并保留消息里的行号', async () => {
    await writeRun();
    const error = await failureOf(makeBacktest({
      engine: fakeEngine({
        run: async () => {
          throw new Error('line 2: 未知函数 foo');
        },
      }),
    }).run({ name: NAME }));
    expect(error.code).toBe('script-error');
    expect(error.message).toContain('line 2');
  });

  test('指标不是有限数时是 bad-args,且不写出 result.json', async () => {
    // 极端价格让持仓净值下溢到 0,收益里出现 0/0:那会是一个 NaN 指标,而它一旦
    // 落盘就会让整份 chart.json 变成 malformed。
    const rows: BarInput[] = Array.from({ length: 3 }, (_, index) => ({
      time: BASE + index * STEP,
      open: 1e300,
      high: 1e300,
      low: 1e300,
      close: 1e-300,
      volume: 1,
    }));
    await writeRun({ rows });

    const error = await failureOf(makeBacktest().run({ name: NAME }));
    expect(error.code).toBe('bad-args');
    expect(error.message).toContain('有限');
    await expect(access(resultPath())).rejects.toThrow();
  });

  test('result.json 写不进去时不留下临时文件,错误向上抛', async () => {
    await writeRun();
    // 用目录占住目标:rename 必然失败(EISDIR)。
    await mkdir(resultPath(), { recursive: true });

    const error = await failureOf(makeBacktest().run({ name: NAME }));
    expect(error.message.length).toBeGreaterThan(0);
    // 这不是一个动作失败码:broker 会把它折成 script-error(而不是伪装成 bad-args)。
    expect(isActionErrorCode(error.code)).toBe(false);
    const left = await readdir(join(root, 'backtest', NAME));
    expect(left.some((entry) => entry.endsWith('.tmp'))).toBe(false);
  });
});

describe('报告追加', () => {
  /** 用真的文档存储(临时目录里的 chart.json)。 */
  function realStore(): DocumentStore {
    return createDocumentStore({ file: join(root, '.dsh', 'invest', 'chart.json') });
  }

  test('成功后报告进 chart.json.reports[],字段与 result.json 一致', async () => {
    await writeRun();
    const store = realStore();
    const result = await makeBacktest({ documents: async () => ({ slug: 'main', store: store }) }).run({ name: NAME });

    expect(result.reportAppended).toBe(true);
    expect(result.warning).toBeUndefined();

    const loaded = await store.load();
    if (!loaded.ok) throw new Error(loaded.message);
    expect(loaded.doc.schemaVersion).toBe(2);
    expect(loaded.doc.revision).toBe(1);
    expect(loaded.doc.reports).toHaveLength(1);
    const report = loaded.doc.reports[0]!;
    const body = (await readResult()).body;
    expect(report).toEqual({
      id: `r_${NAME}`,
      name: NAME,
      scriptHash: body.scriptHash,
      source: body.source,
      metrics: body.metrics,
      mode: body.mode,
      createdAt: expect.any(Number),
    });
  });

  test('撞车时重读重试一次,第二次成功', async () => {
    await writeRun();
    const script = scriptedStore({
      loads: [
        { ok: true, doc: documentAt(0), source: 'file' },
        { ok: true, doc: documentAt(1), source: 'file' },
      ],
      commits: [
        { ok: false, code: 'stale-revision', revision: 1 },
        { ok: true, revision: 2 },
      ],
    });

    const result = await makeBacktest({ documents: async () => ({ slug: 'main', store: script.store }) }).run({ name: NAME });
    expect(result.reportAppended).toBe(true);
    expect(result.warning).toBeUndefined();
    expect(script.loads).toBe(2);
    expect(script.commits).toHaveLength(2);
    expect(script.commits[0]?.base).toBe(0);
    expect(script.commits[1]?.base).toBe(1);
    expect(script.commits[1]?.patch.reports).toHaveLength(1);
  });

  test('一直撞车:仍算成功,reportAppended:false 并带一句警告', async () => {
    await writeRun();
    const script = scriptedStore({
      loads: [
        { ok: true, doc: documentAt(0), source: 'file' },
        { ok: true, doc: documentAt(0), source: 'file' },
      ],
      commits: [
        { ok: false, code: 'stale-revision', revision: 1 },
        { ok: false, code: 'stale-revision', revision: 1 },
      ],
    });

    const result = await makeBacktest({ documents: async () => ({ slug: 'main', store: script.store }) }).run({ name: NAME });
    expect(result.reportAppended).toBe(false);
    expect(result.warning).toContain('stale-revision');
    // result.json 已经写出:这份回测的产物不因为文档没追上而消失。
    expect((await readResult()).body.scriptHash).toBe(result.scriptHash);
  });

  test('文档版本不认识:不追加,但结果照写', async () => {
    await writeRun();
    const script = scriptedStore({
      loads: [
        { ok: false, code: 'not-implemented', message: '不认识的 schemaVersion:2' },
        { ok: false, code: 'not-implemented', message: '不认识的 schemaVersion:2' },
      ],
      commits: [],
    });

    const result = await makeBacktest({ documents: async () => ({ slug: 'main', store: script.store }) }).run({ name: NAME });
    expect(result.reportAppended).toBe(false);
    expect(result.warning).toContain('schemaVersion');
    expect((await readResult()).body.name).toBe(NAME);
  });

  test('提交被拒(非 stale)→ 不追加,警告带原因', async () => {
    await writeRun();
    const script = scriptedStore({
      loads: [{ ok: true, doc: documentAt(0), source: 'file' }],
      commits: [{ ok: false, code: 'bad-args', message: '合并后的文档不合法' }],
    });

    const result = await makeBacktest({ documents: async () => ({ slug: 'main', store: script.store }) }).run({ name: NAME });
    expect(result.reportAppended).toBe(false);
    expect(result.warning).toContain('合并后的文档不合法');
  });

  test('文档存储抛错(读或写)→ 不追加,结果照写', async () => {
    await writeRun();

    const throwingLoad = scriptedStore({ loads: [], commits: [] });
    throwingLoad.store.load = async () => {
      throw new Error('磁盘掉了');
    };
    const readFailed = await makeBacktest({ documents: async () => ({ slug: 'main', store: throwingLoad.store }) })
      .run({ name: NAME });
    expect(readFailed.reportAppended).toBe(false);
    expect(readFailed.warning).toContain('磁盘掉了');

    const throwingCommit = scriptedStore({
      loads: [{ ok: true, doc: documentAt(0), source: 'file' }],
      commits: [],
    });
    throwingCommit.store.commit = async () => {
      throw new Error('磁盘满了');
    };
    const writeFailed = await makeBacktest({ documents: async () => ({ slug: 'main', store: throwingCommit.store }) })
      .run({ name: NAME });
    expect(writeFailed.reportAppended).toBe(false);
    expect(writeFailed.warning).toContain('磁盘满了');
  });
});

/** 一个指定 revision 的空文档。 */
function documentAt(revision: number): ChartDocument {
  return { ...DEFAULT_CHART_DOCUMENT, revision, reports: [] };
}

/** 记录调用参数的替身文档存储。 */
function scriptedStore(script: {
  readonly loads: readonly LoadResult[];
  readonly commits: readonly CommitResult[];
}): {
  readonly store: DocumentStore;
  readonly commits: Array<{ patch: Partial<ChartDocument>; base: number }>;
  readonly loads: number;
} {
  const seen: Array<{ patch: Partial<ChartDocument>; base: number }> = [];
  let loadCount = 0;
  const store: DocumentStore = {
    file: '/tmp/dsh-invest-test/chart.json',
    async load() {
      const next = script.loads[Math.min(loadCount, script.loads.length - 1)];
      loadCount += 1;
      if (next === undefined) throw new Error('没有安排的 load');
      return next;
    },
    async replace() {
      throw new Error('backtest 不该整份替换');
    },
    async commit(patch, baseRevision) {
      seen.push({ patch, base: baseRevision });
      const next = script.commits[Math.min(seen.length - 1, script.commits.length - 1)];
      return next ?? { ok: true, revision: baseRevision + 1 };
    },
  };
  return {
    store,
    commits: seen,
    get loads() {
      return loadCount;
    },
  };
}

/** `apply` 的替身 ctx 与它经手的东西。 */
interface CapturedApply {
  readonly ctx: Parameters<typeof apply>[0];
  readonly tools: Array<{ execute(args: unknown, exec?: unknown): Promise<unknown> }>;
  readonly cleanups: Array<() => void>;
  indicatorEngines?: ReturnType<typeof createIndicatorEngineRegistry>;
}

/**
 * 一个只提供 `tools` 的宿主 ctx(没有 webServer,也没有客户端 —— 回测的验收条件
 * 就是这两样都不在场时它仍然能跑)。
 */
function captureApply(): CapturedApply {
  const tools: CapturedApply['tools'] = [];
  const cleanups: CapturedApply['cleanups'] = [];
  const captured: CapturedApply = {
    ctx: {
      effect(fn) {
        const dispose = fn();
        if (typeof dispose === 'function') cleanups.push(dispose);
      },
      inject(deps, fn) {
        if (!deps.includes('tools')) return { dispose() { /* 单条撤销 */ } };
        fn({
          get: () => ({
            register(tool: {
              execute(args: unknown, exec?: unknown): Promise<unknown>;
            }): () => void {
              tools.push(tool);
              return () => { /* 由 apply 的清理链负责 */ };
            },
          }),
        });
        return { dispose() { /* 单条撤销 */ } };
      },
      provide(name, value) {
        if (name === 'investIndicatorEngines') {
          captured.indicatorEngines = value as ReturnType<typeof createIndicatorEngineRegistry>;
        }
      },
    },
    tools,
    cleanups,
  };
  return captured;
}

/** 从 `list_actions` 的索引里取动作名。 */
async function actionNames(
  tool: { execute(args: unknown, exec?: unknown): Promise<unknown> },
): Promise<string[]> {
  const result = (await tool.execute({ name: 'list_actions' })) as ActionResult;
  if (!result.ok) throw new Error(result.message);
  return (result.result as { groups: Array<{ actions: string[] }> }).groups
    .flatMap((group) => group.actions);
}

describe('经 apply 注册的宿主动作', () => {
  test('没有客户端与 WebSocket:backtest.run 从清单可发现并跑完', async () => {
    const base = join(investDir(root), 'backtest');
    await writeRun({ base });
    const previous = process.env.DSH_INVEST_WORKSPACE;
    process.env.DSH_INVEST_WORKSPACE = root;
    try {
      const captured = captureApply();
      apply(captured.ctx);
      // 引擎在执行前注册进 apply 提供的那个注册表(回测只按引用取)。
      captured.indicatorEngines?.register(fakeEngine());

      const tool = captured.tools[0];
      if (tool === undefined) throw new Error('invest_action 没有注册');
      expect(await actionNames(tool)).toContain('backtest.run');

      const result = await tool.execute({ name: 'backtest.run', args: { name: NAME } }) as ActionResult;
      expect(result.ok).toBe(true);
      const value = (result as Extract<ActionResult, { ok: true }>).result as BacktestResult;
      expect(value.resultPath).toBe(resultPath(NAME, base));
      expect(value.reportAppended).toBe(true);
      expect((await readResult(NAME, base)).body.metrics.trades).toBe(2);

      // ctx.effect 注册:撤掉之后清单里就没有它了。
      for (const dispose of [...captured.cleanups].reverse()) dispose();
      expect(await actionNames(tool)).not.toContain('backtest.run');
    } finally {
      if (previous === undefined) delete process.env.DSH_INVEST_WORKSPACE;
      else process.env.DSH_INVEST_WORKSPACE = previous;
    }
  });

  test('工具调用用 exec 的会话 cwd 当回测根(不依赖 DSH_INVEST_WORKSPACE)', async () => {
    const base = join(investDir(root), 'backtest');
    await writeRun({ base });
    const previous = process.env.DSH_INVEST_WORKSPACE;
    delete process.env.DSH_INVEST_WORKSPACE;
    try {
      const captured = captureApply();
      apply(captured.ctx);
      captured.indicatorEngines?.register(fakeEngine());
      const tool = captured.tools[0];
      if (tool === undefined) throw new Error('invest_action 没有注册');

      // 第二次运行也走同一个根(缓存复用执行体与文档存储),结果仍落在 root。
      for (let run = 0; run < 2; run += 1) {
        const result = await tool.execute(
          { name: 'backtest.run', args: { name: NAME } },
          { agent: { session: { header: { cwd: root } } } },
        ) as ActionResult;
        expect(result.ok).toBe(true);
        const value = (result as Extract<ActionResult, { ok: true }>).result as BacktestResult;
        expect(value.resultPath).toBe(resultPath(NAME, base));
        expect(value.reportAppended).toBe(true);
      }
    } finally {
      if (previous === undefined) delete process.env.DSH_INVEST_WORKSPACE;
      else process.env.DSH_INVEST_WORKSPACE = previous;
    }
  });

  test('回测引擎的清单与成本估算也是动作', async () => {
    const captured = captureApply();
    apply(captured.ctx);
    const tool = captured.tools[0];
    if (tool === undefined) throw new Error('invest_action 没有注册');

    const listed = (await tool.execute({ name: 'backtest.engines' })) as ActionResult;
    if (!listed.ok) throw new Error(listed.message);
    const engines = listed.result as Array<{ id: string; sources: string[] }>;
    // 裸 apply 没有注册任何 provider：内置引擎的来源表为空，不写死 Binance。
    expect(engines.find((engine) => engine.id === 'builtin:simple')).toMatchObject({ sources: [] });

    const estimated = (await tool.execute({ name: 'backtest.estimate', args: { sources: ['BINANCE'] } })) as ActionResult;
    expect(estimated).toMatchObject({ ok: false, code: 'script-error' });

    // 没有引擎覆盖这组数据源时是一句可读的失败，不是空对象。
    const missing = (await tool.execute({ name: 'backtest.estimate', args: { sources: ['NOPE'] } })) as ActionResult;
    expect(missing).toMatchObject({ ok: false, code: 'script-error' });
  });

  test('动作元数据:side=host、mutable、args 声明 name/chart/from/to', async () => {
    const captured = captureApply();
    apply(captured.ctx);
    const tool = captured.tools[0];
    if (tool === undefined) throw new Error('invest_action 没有注册');
    const result = (await tool.execute({
      name: 'list_actions',
      args: { query: '^backtest\\.run$' },
    })) as ActionResult;
    if (!result.ok) throw new Error(result.message);
    const action = (result.result as { actions: Array<Record<string, unknown>> }).actions
      .find((entry) => entry.name === 'backtest.run');
    expect(action).toMatchObject({ side: 'host', idempotency: 'mutable' });
    expect(action?.args).toEqual({
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        chart: { type: 'string' },
        from: { type: 'number' },
        to: { type: 'number' },
      },
    });
    expect(typeof action?.title).toBe('string');
    expect(String(action?.title)).not.toContain('\n');
  });
});

/** 某个 slug 的文档存储（多图用例用；不需要真的建目录，commit 会建）。 */
function realStoreForChart(slug: string | undefined): DocumentStore {
  return createDocumentStore({
    file: join(root, '.dsh', 'invest', 'charts', slug ?? 'current', 'chart.json'),
  });
}

describe('报告写进哪张图（多图）', () => {
  test('显式 chart：slug 原样交给解析方，结果里带回来', async () => {
    await writeRun();
    const seen: Array<string | undefined> = [];
    const result = await makeBacktest({
      documents: async (slug) => {
        seen.push(slug);
        return { slug: slug ?? 'main', store: realStoreForChart(slug) };
      },
    }).run({ name: NAME, chart: 'btc' });

    expect(seen).toEqual(['btc']);
    expect(result.chart).toBe('btc');
    expect(result.reportAppended).toBe(true);
  });

  test('没有 chart：交给解析方决定（undefined）', async () => {
    await writeRun();
    const seen: Array<string | undefined> = [];
    const result = await makeBacktest({
      documents: async (slug) => {
        seen.push(slug);
        return { slug: 'parsed', store: realStoreForChart('parsed') };
      },
    }).run({ name: NAME });

    expect(seen).toEqual([undefined]);
    expect(result.chart).toBe('parsed');
  });

  test('解析方说没有这张图 → bad-args，且不写 result.json', async () => {
    await expect(makeBacktest({ documents: async () => undefined }).run({ name: NAME, chart: 'ghost' }))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(access(resultPath())).rejects.toThrow();
  });

  test('chart 不是非空字符串 → bad-args', async () => {
    await expect(makeBacktest().run({ name: NAME, chart: 7 })).rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('一张图都没有时', () => {
  test('没有 chart 参数、解析方也说没有 → 结果写出来、报告跳过并说明', async () => {
    await writeRun();
    const result = await makeBacktest({ documents: async () => undefined }).run({ name: NAME });
    expect(result.reportAppended).toBe(false);
    expect(result.warning).toContain('一张图都没有');
    expect(result.chart).toBeUndefined();
  });
});

/** 策略结算:净值每根 +50,一笔多头 101 → 103。 */
function strategyOf(input: readonly { time: number }[]): IndicatorStrategyResult {
  return {
    initialCapital: 100_000,
    trades: [{
      entryTime: input[1]!.time,
      entryPrice: 101,
      exitTime: input[3]!.time,
      exitPrice: 103,
      size: 10,
      profit: 20,
    }],
    equity: input.map((bar, index) => ({ time: bar.time, value: 100_000 + index * 50 })),
  };
}

/** 一个只产出策略结算的引擎(plots 留空,信号线路径会因为「没有 plot」失败)。 */
function strategyEngine(
  build: (input: readonly { time: number }[]) => IndicatorStrategyResult = strategyOf,
): IndicatorEngine {
  return {
    language: 'pine',
    side: 'host',
    capabilities: { incremental: false, visibleRange: false, inputs: false },
    run: async (_script, input) => ({ plots: [], strategy: build(input) }),
  };
}

/** 策略脚本的源码;替身引擎不看它,只用来让 spec 读起来是真的。 */
const STRATEGY_SOURCE = 'strategy("s", overlay=true, initial_capital=100000)';

describe('策略脚本', () => {
  test('成交与净值取引擎的券商账本,信号线不参与', async () => {
    await writeRun({ spec: { source: STRATEGY_SOURCE } });
    // 引擎同时给出一条 Signal 线:策略路径必须忽略它,否则会跑成两笔全仓交易。
    const backtest = makeBacktest({
      engine: fakeEngine({
        run: async (_script, input) => ({
          plots: [signalPlot(input.length)],
          strategy: strategyOf(input),
        }),
      }),
    });

    const result = await backtest.run({ name: NAME });
    expect(result.mode).toBe('strategy');

    const body = (await readResult()).body;
    expect(body.mode).toBe('strategy');
    expect(body.initialCash).toBe(100_000);
    expect(body.metrics).toEqual({
      finalEquity: 100_450,
      totalReturnPct: 0.45,
      maxDrawdownPct: 0,
      sharpe: body.metrics.sharpe,
      sortino: body.metrics.sortino,
      trades: 1,
    });
    expect(body.metrics.sharpe).toBeGreaterThan(0);
    expect(body.equity).toHaveLength(10);
    expect(body.equity.at(-1)).toEqual({ time: BASE + 9 * STEP, value: 100_450 });
    expect(body.trades).toEqual([{
      entryTime: BASE + 1 * STEP,
      entryPrice: 101,
      exitTime: BASE + 3 * STEP,
      exitPrice: 103,
      qty: 10,
      pnl: 20,
    }]);
  });

  test('做空成交的 qty 带符号', async () => {
    await writeRun({ spec: { source: STRATEGY_SOURCE } });
    const backtest = makeBacktest({
      engine: strategyEngine((input) => ({
        ...strategyOf(input),
        trades: [{ ...strategyOf(input).trades[0]!, size: -10 }],
      })),
    });

    await backtest.run({ name: NAME });
    expect((await readResult()).body.trades[0]?.qty).toBe(-10);
  });

  test('spec.cash 与策略的初始资金冲突:bad-args', async () => {
    await writeRun({ spec: { source: STRATEGY_SOURCE, cash: 50_000 } });
    const message = await badArgsOf(makeBacktest({ engine: strategyEngine() }).run({ name: NAME }));
    expect(message).toContain('initial_capital');
  });

  test('spec.signalPlot 与策略脚本冲突:bad-args', async () => {
    await writeRun({ spec: { source: STRATEGY_SOURCE, signalPlot: 'Signal' } });
    const message = await badArgsOf(makeBacktest({ engine: strategyEngine() }).run({ name: NAME }));
    expect(message).toContain('signalPlot');
  });

  test('净值点数与 K 线对不上:script-error', async () => {
    await writeRun({ spec: { source: STRATEGY_SOURCE } });
    const error = await failureOf(
      makeBacktest({
        engine: strategyEngine((input) => ({
          ...strategyOf(input),
          equity: strategyOf(input).equity.slice(0, 3),
        })),
      }).run({ name: NAME }),
    );
    expect(error.code).toBe('script-error');
    expect(error.message).toContain('根 K 线');
  });

  test('净值点的时间与 K 线对不上:script-error', async () => {
    await writeRun({ spec: { source: STRATEGY_SOURCE } });
    const error = await failureOf(
      makeBacktest({
        engine: strategyEngine((input) => ({
          ...strategyOf(input),
          equity: strategyOf(input).equity.map((point, index) => (
            index === 2 ? { ...point, time: point.time + 1 } : point
          )),
        })),
      }).run({ name: NAME }),
    );
    expect(error.code).toBe('script-error');
    expect(error.message).toContain('时间对不上');
  });

  test('信号线脚本仍然走信号模拟', async () => {
    await writeRun();
    const result = await makeBacktest().run({ name: NAME });
    expect(result.mode).toBe('signal');
    expect((await readResult()).body.initialCash).toBe(100_000);
  });
});


describe('stage / commit', () => {
  test('stage 只写 result.json，不追加报告', async () => {
    await writeRun();
    const backtest = makeBacktest();
    const staged = await backtest.stage({ name: NAME });

    expect(staged.name).toBe(NAME);
    expect(staged.resultPath).toBe(resultPath());
    expect(staged.warnings).toEqual([]);
    expect((await readResult()).body.metrics.trades).toBe(2);

    const store = createDocumentStore({ file: join(root, '.dsh', 'invest', 'chart.json') });
    const loaded = await store.load();
    expect(loaded.ok && loaded.doc.reports).toEqual([]);
  });

  test('commit 追加一条带 studyId 的报告，重复 commit 不重复', async () => {
    await writeRun({
      spec: { source: SOURCE, cash: 100_000, signalPlot: 'Signal', studyId: 's1' },
    });
    const store = createDocumentStore({ file: join(root, '.dsh', 'invest', 'chart.json') });
    const seeded = await store.commit({
      ...DEFAULT_CHART_DOCUMENT,
      studies: [{ id: 's1', language: 'pine', visible: true, title: 'S', source: SOURCE }],
    }, 0);
    expect(seeded.ok).toBe(true);
    const backtest = makeBacktest({
      documents: async () => ({ slug: 'main', store }),
    });

    await backtest.stage({ name: NAME });
    const first = await backtest.commit({ name: NAME, studyId: 's1' });
    expect(first.reportAppended).toBe(true);
    expect(first.report.studyId).toBe('s1');

    const second = await backtest.commit({ name: NAME, studyId: 's1' });
    expect(second.reportAppended).toBe(true);
    expect(second.report.id).toBe(first.report.id);

    const loaded = await store.load();
    expect(loaded.ok && loaded.doc.reports).toHaveLength(1);
    expect(loaded.ok && loaded.doc.reports[0]?.studyId).toBe('s1');
  });

  test('commit 指定图上没有的 studyId 时拒绝，不写报告', async () => {
    await writeRun({
      spec: { source: SOURCE, cash: 100_000, signalPlot: 'Signal', studyId: 'missing' },
    });
    const backtest = makeBacktest();
    await backtest.stage({ name: NAME });
    const error = await failureOf(backtest.commit({ name: NAME, studyId: 'missing' }));
    expect(error.code).toBe('bad-args');
    expect(error.message).toContain('missing');
  });

  test('spec.inputs 原样传给引擎', async () => {
    await writeRun({
      spec: { source: SOURCE, cash: 100_000, signalPlot: 'Signal', inputs: { Len: 5 } },
    });
    let seen: Record<string, unknown> | undefined;
    const engine: IndicatorEngine = {
      language: 'pine',
      side: 'host',
      capabilities: { incremental: false, visibleRange: false, inputs: true },
      run: async (_script, input, opts) => {
        seen = opts?.inputs;
        return { plots: [signalPlot(input.length)] };
      },
    };
    await makeBacktest({ engine }).stage({ name: NAME });
    expect(seen).toEqual({ Len: 5 });
  });
});
