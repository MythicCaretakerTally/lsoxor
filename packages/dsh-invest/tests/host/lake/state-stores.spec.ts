// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  appendAttempt,
  appendRetry,
  attemptsPath,
  blockedWindows,
  readAttempts,
  type AttemptInput,
  type AttemptRecord,
  type RetryRecord,
} from '../../../src/host/lake/attempts.ts';
import {
  completionOf,
  completionsPath,
  CompletionsCorruptError,
  readCompletions,
  setCompletion,
} from '../../../src/host/lake/completions.ts';
import {
  isSuppressed,
  readSuppressions,
  setSuppression,
  suppressionsPath,
  SuppressionsCorruptError,
  type SuppressionScope,
  type SuppressionsFile,
} from '../../../src/host/lake/suppressions.ts';
import { stateDbFor, stateDbPath } from '../../../src/host/lake/state.ts';

const T0 = Date.UTC(2026, 10, 2, 0, 0, 0);
const TF = 300_000;
const SERIES = 'binance:usdm:BTCUSDT:trade:5m';
const OTHER_SERIES = 'binance:usdm:ETHUSDT:trade:5m';
const SYMBOL = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT' } as const;

const roots: string[] = [];

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lake-state-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** 直接把一份原文写进状态库的某个信封。 */
function writeRaw(root: string, key: string, text: string): void {
  stateDbFor(root).write(key, text);
}

const intentScope = (intentId = 'in_1'): SuppressionScope => ({ kind: 'intent', intentId });
const symbolScope = (symbol = 'BTCUSDT'): SuppressionScope => ({ kind: 'symbol', ...SYMBOL, symbol });
const seriesScope = (seriesId = SERIES): SuppressionScope => ({ kind: 'series', seriesId });

function suppressionFile(...items: SuppressionsFile['items']): SuppressionsFile {
  return { version: 1, items };
}

function attempt(
  overrides: Partial<AttemptRecord> = {},
): AttemptRecord {
  return {
    type: 'attempt',
    intentId: 'in_1',
    seriesId: SERIES,
    from: T0,
    to: T0 + TF,
    at: T0,
    outcome: 'empty',
    ...overrides,
  };
}

function emptyEvent(from = T0, to = T0 + TF, at = T0, seriesId = SERIES): AttemptRecord {
  return attempt({ from, to, at, seriesId, outcome: 'empty' });
}

function errorEvent(from = T0, to = T0 + TF, at = T0, code = '-1121'): AttemptRecord {
  return attempt({ from, to, at, outcome: 'error', code });
}

function barsEvent(from = T0, to = T0 + TF, at = T0): AttemptRecord {
  return attempt({ from, to, at, outcome: 'bars' });
}

function retryEvent(at: number, intentId = 'in_1'): RetryRecord {
  return { type: 'retry', intentId, at };
}

describe('suppressions', () => {
  it('symbol 级暂停命中所有 Intent（brief 原样）', () => {
    const file = suppressionFile({ scope: symbolScope(), pausedAt: T0 });
    expect(isSuppressed(file, { ...SYMBOL })).toBe(true);
    // 同一个标的、不同市场类型不是同一个标的。
    expect(isSuppressed(file, { venue: 'binance', marketType: 'spot', symbol: 'BTCUSDT' })).toBe(false);
    expect(isSuppressed(file, { ...SYMBOL, symbol: 'ETHUSDT' })).toBe(false);
  });

  it('symbol 作用域要求查询带齐 venue/marketType/symbol（Task 9 必须传全 SeriesKey）', () => {
    const file = suppressionFile({ scope: symbolScope(), pausedAt: T0 });
    expect(isSuppressed(file, { intentId: 'in_1', seriesId: SERIES })).toBe(false);
    expect(isSuppressed(file, { seriesId: SERIES, ...SYMBOL })).toBe(true);
    // 少任何一个标的字段都不命中。
    expect(isSuppressed(file, { venue: 'binance', marketType: 'usdm' })).toBe(false);
    expect(isSuppressed(file, { venue: 'binance', symbol: 'BTCUSDT' })).toBe(false);
  });

  it('intent 级暂停命中该 Intent 的所有序列；缺 intentId 的查询不命中', () => {
    const file = suppressionFile({ scope: intentScope(), pausedAt: T0 });
    expect(isSuppressed(file, { intentId: 'in_1', seriesId: SERIES, ...SYMBOL })).toBe(true);
    expect(isSuppressed(file, { intentId: 'in_1', seriesId: OTHER_SERIES })).toBe(true);
    expect(isSuppressed(file, { intentId: 'in_2', seriesId: SERIES })).toBe(false);
    // 只有标的、没有 intentId 时，intent 作用域不适用（不是「暂停了所有意图」）。
    expect(isSuppressed(file, { ...SYMBOL })).toBe(false);
  });

  it('series 级暂停只命中那一条序列；任意作用域命中即为 true', () => {
    const file = suppressionFile(
      { scope: seriesScope(), pausedAt: T0 },
      { scope: symbolScope('ETHUSDT'), pausedAt: T0 },
      { scope: intentScope('in_2'), pausedAt: T0 },
    );
    expect(isSuppressed(file, { seriesId: SERIES, ...SYMBOL })).toBe(true);
    const otherTf = 'binance:usdm:BTCUSDT:trade:1h';
    // 只有 series 作用域命中；没有标的或 intent 暂停时，另一条 1h 序列不受影响。
    expect(isSuppressed(file, { seriesId: otherTf, ...SYMBOL })).toBe(false);
    // series 作用域不靠 symbol 三元组命中 —— 它只认 seriesId。
    expect(isSuppressed(file, { ...SYMBOL })).toBe(false);
    expect(isSuppressed(file, { intentId: 'in_2' })).toBe(true);
    expect(isSuppressed(file, { seriesId: OTHER_SERIES })).toBe(false);
    expect(isSuppressed(file, { seriesId: OTHER_SERIES, venue: 'binance', marketType: 'usdm', symbol: 'ETHUSDT' }))
      .toBe(true);
  });

  it('空文件 / 不相关的查询都是 false', () => {
    expect(isSuppressed(suppressionFile(), { intentId: 'in_1', seriesId: SERIES, ...SYMBOL })).toBe(false);
  });

  it('pause 写入、resume 删除，且互不影响', async () => {
    const root = await tempRoot();
    await setSuppression(root, symbolScope(), true, T0);
    await setSuppression(root, seriesScope(), true, T0 + 1);
    expect(await readSuppressions(root)).toEqual(suppressionFile(
      { scope: symbolScope(), pausedAt: T0 },
      { scope: seriesScope(), pausedAt: T0 + 1 },
    ));

    await setSuppression(root, symbolScope(), false, T0 + 2);
    expect(await readSuppressions(root)).toEqual(suppressionFile(
      { scope: seriesScope(), pausedAt: T0 + 1 },
    ));
    expect(isSuppressed(await readSuppressions(root), { ...SYMBOL })).toBe(false);
    expect(isSuppressed(await readSuppressions(root), { seriesId: SERIES })).toBe(true);

    // resume 一个本来就不在的 scope 是无操作（不是损坏）。
    await setSuppression(root, intentScope('in_9'), false, T0 + 3);
    expect((await readSuppressions(root)).items).toHaveLength(1);
  });

  it('重复 pause 幂等：只留一条，pausedAt 保持第一次', async () => {
    const root = await tempRoot();
    await setSuppression(root, intentScope(), true, T0);
    const again = await setSuppression(root, intentScope(), true, T0 + 5);
    expect(again.items).toEqual([{ scope: intentScope(), pausedAt: T0 }]);
    expect((await readSuppressions(root)).items).toHaveLength(1);
  });

  it('写入是原子替换：路径是契约，目录里不残留 tmp', async () => {
    const root = await tempRoot();
    expect(suppressionsPath(root)).toBe(stateDbPath(root));
    await setSuppression(root, symbolScope(), true, T0);
    expect(await readdir(join(root, '_state'))).toContain('invest.sqlite');
    const disk = JSON.parse(stateDbFor(root).read('suppressions') as string) as SuppressionsFile;
    expect(disk).toEqual(suppressionFile({ scope: symbolScope(), pausedAt: T0 }));
  });

  it('手写的 reason 在别的 scope 变更后仍然保留', async () => {
    const root = await tempRoot();
    // spec §3.1 的文件形状带可选 reason；本任务的写入口不产生它，但不能把它抹掉。
    writeRaw(root, 'suppressions', JSON.stringify(suppressionFile(
      { scope: intentScope(), pausedAt: T0, reason: 'user' },
    )));
    await setSuppression(root, symbolScope(), true, T0 + 1);
    expect((await readSuppressions(root)).items[0]).toEqual({
      scope: intentScope(),
      pausedAt: T0,
      reason: 'user',
    });
  });

  it('坏文件抛 SuppressionsCorruptError，且 setSuppression 不覆盖它', async () => {
    const root = await tempRoot();
    writeRaw(root, 'suppressions', '{not json');
    const error = await readSuppressions(root).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(SuppressionsCorruptError);
    expect((error as Error).cause).toBeInstanceOf(SyntaxError);
    await expect(setSuppression(root, symbolScope(), true, T0)).rejects.toBeInstanceOf(SuppressionsCorruptError);
    expect(stateDbFor(root).read('suppressions')).toBe('{not json');
  });

  it('形状不合法按损坏处理（版本/未知字段/重复 scope/非法 scope）', async () => {
    const root = await tempRoot();
    const cases: unknown[] = [
      { version: 2, items: [] },
      { version: 1, items: [], extra: true },
      { version: 1, items: [{ scope: intentScope(), pausedAt: T0, extra: 1 }] },
      { version: 1, items: [{ scope: intentScope(), pausedAt: 'now' }] },
      { version: 1, items: [{ scope: { kind: 'vibes' }, pausedAt: T0 }] },
      { version: 1, items: [{ scope: { kind: 'symbol', venue: 'binance', marketType: 'usdm' }, pausedAt: T0 }] },
      { version: 1, items: [
        { scope: symbolScope(), pausedAt: T0 },
        { scope: symbolScope(), pausedAt: T0 + 1 },
      ] },
    ];
    for (const bad of cases) {
      writeRaw(root, 'suppressions', JSON.stringify(bad));
      await expect(readSuppressions(root)).rejects.toBeInstanceOf(SuppressionsCorruptError);
    }
  });

  it('非法 scope / 非法 now 在磁盘动作之前抛 TypeError', async () => {
    const root = await tempRoot();
    const badScopes: unknown[] = [
      { kind: 'intent', intentId: '' },
      { kind: 'intent', intentId: 'in_1', extra: 1 },
      { kind: 'symbol', venue: 'binance', marketType: 'usdm' },
      { kind: 'series', seriesId: '' },
      { kind: 'vibes' },
    ];
    for (const scope of badScopes) {
      await expect(setSuppression(root, scope as SuppressionScope, true, T0)).rejects.toBeInstanceOf(TypeError);
    }
    await expect(setSuppression(root, symbolScope(), true, Number.NaN)).rejects.toBeInstanceOf(TypeError);
    await expect(readdir(join(root, '_state'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('并发 pause 不同 scope 全部落盘（读-改-写在锁里）', async () => {
    const root = await tempRoot();
    await Promise.all(Array.from({ length: 8 }, (_, index) => setSuppression(
      root,
      symbolScope(`S${index}`),
      true,
      T0 + index,
    )));
    expect((await readSuppressions(root)).items).toHaveLength(8);
  });
});

describe('completions', () => {
  it('缺失时返回空文件，completionOf 返回 undefined', async () => {
    const root = await tempRoot();
    expect(await readCompletions(root)).toEqual({ version: 1, items: {} });
    expect(completionOf(await readCompletions(root), 'in_1')).toBeUndefined();
  });

  it('upsert：同一 Intent 只留一条，后写覆盖前值', async () => {
    const root = await tempRoot();
    expect(completionsPath(root)).toBe(stateDbPath(root));

    await setCompletion(root, 'in_1', T0, T0 + 1);
    const first = await readCompletions(root);
    expect(first).toEqual({ version: 1, items: { in_1: { resolvedTo: T0, at: T0 + 1 } } });
    expect(completionOf(first, 'in_1')).toEqual({ resolvedTo: T0, at: T0 + 1 });

    await setCompletion(root, 'in_1', T0 + TF, T0 + 2);
    expect(await readCompletions(root)).toEqual({
      version: 1,
      items: { in_1: { resolvedTo: T0 + TF, at: T0 + 2 } },
    });
    expect(await readdir(join(root, '_state'))).toContain('invest.sqlite');
  });

  it('upsert 不动其它 Intent 的完成事实', async () => {
    const root = await tempRoot();
    await setCompletion(root, 'in_1', T0, T0 + 1);
    await setCompletion(root, 'in_2', T0 + TF, T0 + 2);
    await setCompletion(root, 'in_1', T0 + 2 * TF, T0 + 3);
    const file = await readCompletions(root);
    expect(completionOf(file, 'in_1')).toEqual({ resolvedTo: T0 + 2 * TF, at: T0 + 3 });
    expect(completionOf(file, 'in_2')).toEqual({ resolvedTo: T0 + TF, at: T0 + 2 });
    expect(Object.keys(file.items).sort()).toEqual(['in_1', 'in_2']);
  });

  it('坏文件抛 CompletionsCorruptError，且 setCompletion 不覆盖它', async () => {
    const root = await tempRoot();
    writeRaw(root, 'completions', '{not json');
    const error = await readCompletions(root).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(CompletionsCorruptError);
    expect((error as Error).cause).toBeInstanceOf(SyntaxError);
    await expect(setCompletion(root, 'in_1', T0, T0)).rejects.toBeInstanceOf(CompletionsCorruptError);
    expect(stateDbFor(root).read('completions')).toBe('{not json');
  });

  it('形状不合法按损坏处理（版本/未知字段/非整数时间）', async () => {
    const root = await tempRoot();
    const cases: unknown[] = [
      { version: 2, items: {} },
      { version: 1, items: {}, extra: true },
      { version: 1, items: { in_1: { resolvedTo: T0, at: T0, extra: 1 } } },
      { version: 1, items: { in_1: { resolvedTo: T0 } } },
      { version: 1, items: { in_1: { resolvedTo: 'x', at: T0 } } },
      { version: 1, items: { '': { resolvedTo: T0, at: T0 } } },
      { version: 1, items: [] },
    ];
    for (const bad of cases) {
      writeRaw(root, 'completions', JSON.stringify(bad));
      await expect(readCompletions(root)).rejects.toBeInstanceOf(CompletionsCorruptError);
    }
  });

  it('非法入参在磁盘动作之前抛 TypeError', async () => {
    const root = await tempRoot();
    await expect(setCompletion(root, '', T0, T0)).rejects.toBeInstanceOf(TypeError);
    await expect(setCompletion(root, 'in_1', Number.NaN, T0)).rejects.toBeInstanceOf(TypeError);
    await expect(setCompletion(root, 'in_1', T0, 1.5)).rejects.toBeInstanceOf(TypeError);
    await expect(readdir(join(root, '_state'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('并发 upsert 不同 Intent 全部落盘（读-改-写在锁里）', async () => {
    const root = await tempRoot();
    await Promise.all(Array.from({ length: 8 }, (_, index) => setCompletion(
      root,
      `in_${index}`,
      T0 + index,
      T0 + index,
    )));
    expect(Object.keys((await readCompletions(root)).items)).toHaveLength(8);
  });
});

describe('attempts', () => {
  const attemptInput = (overrides: Partial<AttemptInput> = {}): AttemptInput => ({
    intentId: 'in_1',
    seriesId: SERIES,
    from: T0,
    to: T0 + TF,
    at: T0,
    outcome: 'bars',
    ...overrides,
  });

  it('appendAttempt / appendRetry 追加成行，读回原样、顺序不变', async () => {
    const root = await tempRoot();
    expect(attemptsPath(root)).toBe(stateDbPath(root));

    await appendAttempt(root, attemptInput({ outcome: 'empty' }));
    await appendAttempt(root, attemptInput({ outcome: 'bars', at: T0 + 1 }));
    await appendRetry(root, 'in_1', T0 + 2);

    const events = await readAttempts(root);
    expect(events).toEqual([
      emptyEvent(),
      barsEvent(T0, T0 + TF, T0 + 1),
      retryEvent(T0 + 2),
    ]);
    // 一条事实一行，顺序就是写入顺序（`event.seq`）。
    expect(stateDbFor(root).events().map((event) => event.type)).toEqual(['attempt', 'attempt', 'retry']);
    expect(await readdir(join(root, '_state'))).toContain('invest.sqlite');
  });

  it('error 尝试拒绝落盘：上游错误只进日志', async () => {
    const root = await tempRoot();
    await expect(appendAttempt(root, attemptInput({ outcome: 'error', code: '-1121' })))
      .rejects.toBeInstanceOf(TypeError);
    // 拒绝发生在任何磁盘动作之前：没有库、没有行。
    await expect(readdir(join(root, '_state'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('缺失时返回空数组；append 不删历史', async () => {
    const root = await tempRoot();
    expect(await readAttempts(root)).toEqual([]);
    await appendAttempt(root, attemptInput({ outcome: 'bars' }));
    await appendAttempt(root, attemptInput({ outcome: 'empty', at: T0 + 1 }));
    expect((await readAttempts(root)).map((event) => event.at)).toEqual([T0, T0 + 1]);
  });

  it('empty×3 才 blocked；两次不是', () => {
    expect(blockedWindows([emptyEvent(T0, T0 + TF, T0), emptyEvent(T0, T0 + TF, T0 + 1)], SERIES, 0))
      .toEqual([]);
    expect(blockedWindows([
      emptyEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + TF, T0 + 1),
      emptyEvent(T0, T0 + TF, T0 + 2),
    ], SERIES, 0)).toEqual([[T0, T0 + TF]]);
  });

  it('latest/follow 的 to 每 tick 变长也累计：empty×3 挡住到 maxTo', () => {
    // 同一个 from、to 一路从 T0+TF 走到 T0+3TF；按整段分组会永远数不到 3。
    expect(blockedWindows([
      emptyEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + 2 * TF, T0 + 1),
      emptyEvent(T0, T0 + 3 * TF, T0 + 2),
    ], SERIES, 0)).toEqual([[T0, T0 + 3 * TF]]);
    // 两次不够，即使 to 已经变长。
    expect(blockedWindows([
      emptyEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + 2 * TF, T0 + 1),
    ], SERIES, 0)).toEqual([]);
  });

  it('fatal error 一次即 blocked 到开放上界（to 后移也不会漏掉下一 tick）', () => {
    expect(blockedWindows([errorEvent()], SERIES, 0)).toEqual([[T0, Number.MAX_SAFE_INTEGER]]);
    expect(blockedWindows([errorEvent(T0, T0 + TF, T0, '-1121')], SERIES, 0))
      .toEqual([[T0, Number.MAX_SAFE_INTEGER]]);
    // 同一个 from 上更长的 to 也仍然是开放段：Task 9 会把它裁回目标区间。
    expect(blockedWindows([
      errorEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + 2 * TF, T0 + 1),
    ], SERIES, 0)).toEqual([[T0, Number.MAX_SAFE_INTEGER]]);
  });

  it('核心出站层的暂时性失败码不挡窗口（修复历史上被误写成 fatal 的 attempt）', () => {
    // 端点冷却/出站退避不是「这个窗口永远取不到」：历史上驱动把它误判成 fatal 写成了
    // error attempt，读侧必须忽略，否则一次 2 秒的冷却会永久钉死几千条序列。
    expect(blockedWindows([errorEvent(T0, T0 + TF, T0, 'rate-limited')], SERIES, 0)).toEqual([]);
    expect(blockedWindows([errorEvent(T0, T0 + TF, T0, 'upstream-error')], SERIES, 0)).toEqual([]);
    // 其它码仍然是永久失败（例如上游明确说这个标的不存在）。
    expect(blockedWindows([errorEvent(T0, T0 + TF, T0, '-1121')], SERIES, 0))
      .toEqual([[T0, Number.MAX_SAFE_INTEGER]]);
    // 被忽略的暂时性失败既不置 fatal 也不打断 empty 计数：按其余事实判断。
    expect(blockedWindows([
      emptyEvent(T0, T0 + TF, T0),
      errorEvent(T0, T0 + TF, T0 + 1, 'rate-limited'),
      emptyEvent(T0, T0 + TF, T0 + 2),
    ], SERIES, 0)).toEqual([]);
    expect(blockedWindows([
      emptyEvent(T0, T0 + TF, T0),
      errorEvent(T0, T0 + TF, T0 + 1, 'rate-limited'),
      emptyEvent(T0, T0 + TF, T0 + 2),
      emptyEvent(T0, T0 + TF, T0 + 3),
    ], SERIES, 0)).toEqual([[T0, T0 + TF]]);
  });

  it('retry 重置计数（brief 原样）：sinceRetry 之后没有尝试', () => {
    const attempts = [
      emptyEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + TF, T0 + 1),
      emptyEvent(T0, T0 + TF, T0 + 2),
      retryEvent(T0 + 10),
    ];
    expect(blockedWindows(attempts, SERIES, T0 + 10)).toEqual([]);
  });

  it('retry 之前的 empty 不计入；之后重新数到 3 才 blocked', () => {
    const attempts = [
      emptyEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + TF, T0 + 1),
      emptyEvent(T0, T0 + TF, T0 + 2),
      retryEvent(T0 + 3),
      emptyEvent(T0, T0 + TF, T0 + 4),
      emptyEvent(T0, T0 + TF, T0 + 5),
    ];
    expect(blockedWindows(attempts, SERIES, T0 + 3)).toEqual([]);
    expect(blockedWindows(attempts, SERIES, T0 + 4)).toEqual([]);
    // 不给 horizon 时，前三次数满 —— horizon 是调用方（该 Intent 的最近 retry）的责任。
    expect(blockedWindows(attempts, SERIES, 0)).toEqual([[T0, T0 + TF]]);
    expect(blockedWindows([
      ...attempts,
      emptyEvent(T0, T0 + TF, T0 + 6),
    ], SERIES, T0 + 3)).toEqual([[T0, T0 + TF]]);
  });

  it('bars 打断连续计数，也清掉旧的 error（数据已到，窗口不再需要 block）', () => {
    expect(blockedWindows([
      emptyEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + TF, T0 + 1),
      barsEvent(T0, T0 + TF, T0 + 2),
      emptyEvent(T0, T0 + TF, T0 + 3),
      emptyEvent(T0, T0 + TF, T0 + 4),
    ], SERIES, 0)).toEqual([]);
    expect(blockedWindows([
      emptyEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + TF, T0 + 1),
      emptyEvent(T0, T0 + TF, T0 + 2),
      barsEvent(T0, T0 + TF, T0 + 3),
    ], SERIES, 0)).toEqual([]);
    expect(blockedWindows([
      errorEvent(T0, T0 + TF, T0),
      barsEvent(T0, T0 + TF, T0 + 1),
    ], SERIES, 0)).toEqual([]);
    // to 在变长也一样：bars 清掉同一个 from 上的 streak 与 fatal。
    expect(blockedWindows([
      emptyEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + 2 * TF, T0 + 1),
      barsEvent(T0, T0 + 3 * TF, T0 + 2),
      emptyEvent(T0, T0 + 4 * TF, T0 + 3),
      emptyEvent(T0, T0 + 5 * TF, T0 + 4),
    ], SERIES, 0)).toEqual([]);
  });

  it('只数同一条序列、同一个窗口；乱序的 at 按时间排序后判断', () => {
    // 别的序列 empty×3 与本序列无关。
    expect(blockedWindows([
      emptyEvent(T0, T0 + TF, T0, OTHER_SERIES),
      emptyEvent(T0, T0 + TF, T0 + 1, OTHER_SERIES),
      emptyEvent(T0, T0 + TF, T0 + 2, OTHER_SERIES),
    ], SERIES, 0)).toEqual([]);
    // 两个窗口各两次，不能拼成三次。
    expect(blockedWindows([
      emptyEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + TF, T0 + 1),
      emptyEvent(T0 + TF, T0 + 2 * TF, T0 + 2),
    ], SERIES, 0)).toEqual([]);
    // 事件在盘上乱序（手改/并发追加）也按 at 升序数连续次数。
    expect(blockedWindows([
      emptyEvent(T0, T0 + TF, T0 + 2),
      emptyEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + TF, T0 + 1),
    ], SERIES, 0)).toEqual([[T0, T0 + TF]]);
  });

  it('相邻的 blocked 窗口合并、按时间排序（闭区间）', () => {
    const attempts = [
      emptyEvent(T0 + TF, T0 + 2 * TF, T0 + 3),
      emptyEvent(T0 + TF, T0 + 2 * TF, T0 + 4),
      emptyEvent(T0 + TF, T0 + 2 * TF, T0 + 5),
      emptyEvent(T0, T0 + TF, T0),
      emptyEvent(T0, T0 + TF, T0 + 1),
      emptyEvent(T0, T0 + TF, T0 + 2),
    ];
    expect(blockedWindows(attempts, SERIES, 0)).toEqual([[T0, T0 + 2 * TF]]);
  });

  it('retry 事件本身不含 seriesId，blockedWindows 不会把它当成失败的尝试', () => {
    expect(blockedWindows([retryEvent(T0)], SERIES, 0)).toEqual([]);
  });

  it('非法追加入参在磁盘动作之前抛 TypeError', async () => {
    const root = await tempRoot();
    const badInputs: unknown[] = [
      attemptInput({ intentId: '' }),
      attemptInput({ seriesId: '' }),
      attemptInput({ outcome: 'vibes' as never }),
      attemptInput({ from: T0 + TF, to: T0 }),
      attemptInput({ at: Number.NaN }),
      attemptInput({ code: '' }),
      attemptInput({ from: 1.5 }),
    ];
    for (const input of badInputs) {
      await expect(appendAttempt(root, input as AttemptInput)).rejects.toBeInstanceOf(TypeError);
    }
    await expect(appendRetry(root, '', T0)).rejects.toBeInstanceOf(TypeError);
    await expect(appendRetry(root, 'in_1', Number.NaN)).rejects.toBeInstanceOf(TypeError);
    await expect(readdir(join(root, '_state'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
