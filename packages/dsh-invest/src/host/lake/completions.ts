// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 完成（Completion）存储：`latest` Intent 第一次追平时冻结 `resolvedTo`。
 *
 * 这是独立于 Intent 的一条事实：`latest` 的目标终点只在「第一次覆盖为 0」时写一次，
 * 之后固定不动，新 bar 不会把任务重新激活。静态 Intent 不需要它（`to` 已在
 * `Target` 里），所以文件是一张 `intentId → {resolvedTo, at}` 的表。
 *
 * 三处刻意的取舍：
 *
 * 1. **upsert，后写覆盖**。接口就是 `setCompletion`（不是 `addCompletion`）；
 *    不重复写由调用方保证 —— 调度器只在「还没有 completion」时写。存储层不做
 *    first-write-wins，否则「同一 Intent 的终点到底是多少」还要在这里再判一次。
 * 2. **坏文件不回落成空**。回空会让下一次追平把终点**重新冻结到更晚的时刻**，
 *    用户以为已经完成的 `latest` 任务会悄悄变长。所以只把 ENOENT 当空文件，
 *    解析失败 / 形状不合法 / 读错误都照实抛。
 * 3. **不设 revision / CAS**。spec §3.2 的文件形状没有 revision；读-改-写在进程内
 *    互斥链里串行（跨进程仍是湖的单写者），避免两个并发 upsert 互相丢条目。
 *
 * 未知字段一律拒绝（与 `intents.ts` 同口径），避免旧代码静默抹掉新版字段。
 *
 * @module dsh-invest/host/lake/completions
 */

import { withSeriesLock } from './serial.ts';
import { readState, stateDbFor, stateDbPath } from './state.ts';

/** 一次完成事实：`resolvedTo` 是冻结的终点，`at` 是写入时刻。 */
export interface Completion {
  readonly resolvedTo: number;
  readonly at: number;
}

/** 完成文件。 */
export interface CompletionsFile {
  readonly version: 1;
  readonly items: Readonly<Record<string, Completion>>;
}

/** 盘上的完成文件读不懂。 */
export class CompletionsCorruptError extends Error {
  constructor(readonly path: string, readonly reason: string, cause?: unknown) {
    super(
      `lake: 完成文件损坏（${path}）：${reason}`,
      cause === undefined ? undefined : { cause },
    );
    this.name = 'CompletionsCorruptError';
  }
}

/** 盘上位置；导出是为了让路由/修复代码不必再拼一遍 `_meta`。 */
/** 状态库里的 key（原 `_meta/completions.json` 的正文）。 */
const KEY = 'completions';

/**
 * 状态位置：`_state/invest.sqlite`。
 *
 * 导出的是**库文件**，不是某一行 —— 它同时是锁键（`serial.ts` 按它串行）与损坏
 * 错误里的位置。具体行由 {@link KEY} 定位。
 */
export function completionsPath(root: string): string {
  return stateDbPath(root);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'items']);
const ITEM_KEYS: ReadonlySet<string> = new Set(['resolvedTo', 'at']);

function extraKey(raw: Record<string, unknown>, allowed: ReadonlySet<string>): string | undefined {
  return Object.keys(raw).find((key) => !allowed.has(key));
}

function itemProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return '不是对象';
  const extra = extraKey(raw, ITEM_KEYS);
  if (extra !== undefined) return `有多余字段 ${extra}`;
  if (!isTimestamp(raw['resolvedTo'])) return 'resolvedTo 不是整数毫秒';
  if (!isTimestamp(raw['at'])) return 'at 不是整数毫秒';
  return undefined;
}

function fileProblem(value: unknown): string | undefined {
  if (!isRecord(value)) return '文件不是对象';
  const extra = extraKey(value, FILE_KEYS);
  if (extra !== undefined) return `文件有多余字段 ${extra}`;
  if (value['version'] !== 1) return `version 不是 1（${String(value['version'])}）`;
  const items = value['items'];
  if (!isRecord(items)) return 'items 不是对象';
  for (const [intentId, raw] of Object.entries(items)) {
    if (intentId === '') return 'items 含空 intentId';
    const problem = itemProblem(raw);
    if (problem !== undefined) return `items.${intentId}：${problem}`;
  }
  return undefined;
}

function normalizeFile(file: CompletionsFile): CompletionsFile {
  // `Object.fromEntries` 用 CreateDataProperty 写入，`__proto__` 这类键不会改原型。
  return {
    version: 1,
    items: Object.fromEntries(Object.entries(file.items).map(([intentId, completion]) => [
      intentId,
      { resolvedTo: completion.resolvedTo, at: completion.at },
    ])),
  };
}


/** 读完成文件；不存在 → 空表。读不懂 → {@link CompletionsCorruptError}。 */
export async function readCompletions(root: string): Promise<CompletionsFile> {
  const path = completionsPath(root);
  const raw = readState(root, KEY);
  if (raw === undefined) return { version: 1, items: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CompletionsCorruptError(path, `JSON 解析失败：${(error as Error).message}`, error);
  }
  const problem = fileProblem(parsed);
  if (problem !== undefined) throw new CompletionsCorruptError(path, problem);
  return normalizeFile(parsed as CompletionsFile);
}

/**
 * 写整份完成文件（**不取锁**）：形状不合法抛 `TypeError`，且在任何磁盘动作之前抛。
 * 原子替换：tmp → fsync → rename。
 */
async function writeCompletionsUnlocked(
  root: string,
  file: CompletionsFile,
): Promise<CompletionsFile> {
  const problem = fileProblem(file);
  if (problem !== undefined) throw new TypeError(`lake: 完成文件形状不合法（${problem}）`);
  const next = normalizeFile(file);
  // 单语句 upsert（IMMEDIATE 事务）：读者看不到半份，也不需要 tmp/rename。
  stateDbFor(root).write(KEY, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/**
 * 写入 / 覆盖一个 Intent 的完成事实（upsert）。
 *
 * 读-改-写整段在进程内互斥链里（键 = 文件路径），并发 upsert 不同 Intent 不会
 * 互相覆盖。入参不合法抛 `TypeError`，且在任何磁盘动作之前抛；坏文件抛
 * {@link CompletionsCorruptError}，文件原样留在盘上。
 */
export async function setCompletion(
  root: string,
  intentId: string,
  resolvedTo: number,
  at: number,
): Promise<CompletionsFile> {
  if (typeof intentId !== 'string' || intentId === '') {
    throw new TypeError('lake: 完成事实不合法（intentId 不是非空字符串）');
  }
  if (!isTimestamp(resolvedTo)) throw new TypeError('lake: 完成事实不合法（resolvedTo 不是整数毫秒）');
  if (!isTimestamp(at)) throw new TypeError('lake: 完成事实不合法（at 不是整数毫秒）');

  return withSeriesLock(completionsPath(root), async () => {
    const current = await readCompletions(root);
    return writeCompletionsUnlocked(root, {
      version: 1,
      items: { ...current.items, [intentId]: { resolvedTo, at } },
    });
  });
}

/** 取一个 Intent 的完成事实；没有则 `undefined`。 */
export function completionOf(file: CompletionsFile, intentId: string): Completion | undefined {
  if (!Object.hasOwn(file.items, intentId)) return undefined;
  const completion = file.items[intentId];
  return completion === undefined ? undefined : { resolvedTo: completion.resolvedTo, at: completion.at };
}

/**
 * 删掉某个 Intent 的完成事实（Intent 被删除时调用）。
 *
 * @returns 规范化后的文件；本来没有这条时不写盘、原样返回。
 */
export async function removeCompletion(
  root: string,
  intentId: string,
): Promise<CompletionsFile> {
  if (typeof intentId !== 'string' || intentId === '') {
    throw new TypeError('lake: 完成事实不合法（intentId 不是非空字符串）');
  }
  return withSeriesLock(completionsPath(root), async () => {
    const current = await readCompletions(root);
    if (!Object.hasOwn(current.items, intentId)) return current;
    const items = Object.fromEntries(
      Object.entries(current.items).filter(([id]) => id !== intentId),
    );
    return writeCompletionsUnlocked(root, { version: 1, items });
  });
}
