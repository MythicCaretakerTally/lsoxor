// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 结算（Settlement）存储：range/latest 任务到达终态的唯一事实，**一次写入，永不变更**。
 *
 * 它刻意只记 `done`，没有 `failed` / `blocked`：下载的失败都是**可重试**的，不是终态；
 * 把中途失败写进结算文件，重启后就没法把它当成「还没完成」再试一次。`follow` 永不结算，
 * `paused` 不碰结算，`delete` 删掉它（见 `docs/superpowers/specs/2026-11-06-download-task-lifecycle-design.md`）。
 *
 * 三处刻意的取舍（与 `intents.ts` 同口径）：
 *
 * 1. **first-wins**。接口是 `settleOnce` 而不是 `setSettlement`：同一个 Intent 的
 *    结算一旦落盘就不再改写，`finishedAt` 不会因为再跑一轮 tick、或重启后 coverage
 *    重算而移动。这正是「任务什么时候完成」这个事实可信的前提 —— 后写覆盖会让同一个
 *    已完成任务每次刷新显示不同的耗时。是否该结算由调用方判断，存储层只保证「第一条胜出」。
 * 2. **坏文件不回落成空**。回空再写一次，用户的全部结算事实就没了，而且下一次 tick
 *    会把它们**重新结算成更晚的时刻**。所以只把 ENOENT 当空文件；JSON 解析失败、
 *    形状不合法、以及 EACCES 这类读错误都照实抛出。文件原样留在盘上，等修。
 * 3. **锁键是文件路径**。不同湖（不同 root）互不阻塞；读-判-写在同一条互斥链里，
 *    所以并发的两次 `settleOnce` 不会都判定「还没有」并互相覆盖。`serial.ts` 的锁
 *    不可重入，所以锁内只调用 `writeSettlementsUnlocked`。
 *
 * 未知字段一律**拒绝**，不做静默丢弃：旧代码读不懂新字段就会在下一次写入时把它抹掉，
 * 而 `version` 又没变 —— 宽进严出在这里是错的。
 *
 * `revision` 每次真正写盘 +1，删除不存在的条目、以及命中 first-wins 时不变：它是
 * 「文件有没有动过」的观测口，不是 CAS 依据（结算没有调用方会拿旧 revision 来比）。
 *
 * @module dsh-invest/host/lake/settlements
 */

import { withSeriesLock } from './serial.ts';
import { readState, stateDbFor, stateDbPath } from './state.ts';

/** 一条结算事实：只表示「已完成」，`finishedAt` 是完成时刻。 */
export interface Settlement {
  readonly status: 'done';
  readonly finishedAt: number;
  readonly detail?: string;
}

/** 结算文件：`intentId → Settlement`。 */
export interface SettlementsFile {
  readonly version: 1;
  readonly revision: number;
  readonly items: Readonly<Record<string, Settlement>>;
}

/**
 * 盘上的结算文件读不懂。
 *
 * 独立成错误类而不是返回空文件，是为了让上层能把「没有结算」和「结算读不出来」分开说：
 * 两者都可能表现为「任务列表里没有已完成」，但修法完全不同。
 */
export class SettlementsCorruptError extends Error {
  constructor(readonly path: string, readonly reason: string, cause?: unknown) {
    super(
      `lake: 结算文件损坏（${path}）：${reason}`,
      cause === undefined ? undefined : { cause },
    );
    this.name = 'SettlementsCorruptError';
  }
}

/** 盘上位置；导出是为了让路由/修复代码不必再拼一遍 `_meta`。 */
/** 状态库里的 key（原 `_meta/settlements.json` 的正文）。 */
const KEY = 'settlements';

/**
 * 状态位置：`_state/invest.sqlite`。
 *
 * 导出的是**库文件**，不是某一行 —— 它同时是锁键（`serial.ts` 按它串行）与损坏
 * 错误里的位置。具体行由 {@link KEY} 定位。
 */
export function settlementsPath(root: string): string {
  return stateDbPath(root);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 毫秒时刻必须是安全整数：`Number.MAX_VALUE` 这类值在 JSON 里能往返，但不是时刻。 */
function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/*
 * 每一层的合法键集合。**加字段必须同时改这里与文件 `version`** —— 未知字段不等于「向前兼容」：旧代码会把新字段静默抹掉。
 */
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'revision', 'items']);
const ITEM_KEYS: ReadonlySet<string> = new Set(['status', 'finishedAt', 'detail']);

function extraKey(raw: Record<string, unknown>, allowed: ReadonlySet<string>): string | undefined {
  return Object.keys(raw).find((key) => !allowed.has(key));
}

function itemProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return '不是对象';
  const extra = extraKey(raw, ITEM_KEYS);
  if (extra !== undefined) return `有多余字段 ${extra}`;
  // 只有 `done` 是终态；`failed` / `blocked` 是可重试的中间态，不允许落进结算文件。
  if (raw['status'] !== 'done') return `status 不是 done（${String(raw['status'])}）`;
  if (!isTimestamp(raw['finishedAt'])) return 'finishedAt 不是安全整数毫秒';
  if (raw['detail'] !== undefined && typeof raw['detail'] !== 'string') return 'detail 不是字符串';
  return undefined;
}

function fileProblem(value: unknown): string | undefined {
  if (!isRecord(value)) return '文件不是对象';
  const extra = extraKey(value, FILE_KEYS);
  if (extra !== undefined) return `文件有多余字段 ${extra}`;
  if (value['version'] !== 1) return `version 不是 1（${String(value['version'])}）`;
  const revision = value['revision'];
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) {
    return 'revision 不是非负整数';
  }
  const items = value['items'];
  if (!isRecord(items)) return 'items 不是对象';
  for (const [intentId, raw] of Object.entries(items)) {
    if (intentId === '') return 'items 含空 intentId';
    const problem = itemProblem(raw);
    if (problem !== undefined) return `items.${intentId}：${problem}`;
  }
  return undefined;
}

function normalizeItem(item: Settlement): Settlement {
  return {
    status: 'done',
    finishedAt: item.finishedAt,
    ...(item.detail === undefined ? {} : { detail: item.detail }),
  };
}

function normalizeFile(file: SettlementsFile): SettlementsFile {
  // `Object.fromEntries` 用 CreateDataProperty 写入，`__proto__` 这类键不会改原型。
  return {
    version: 1,
    revision: file.revision,
    items: Object.fromEntries(Object.entries(file.items).map(([intentId, item]) => [
      intentId,
      normalizeItem(item),
    ])),
  };
}

/**
 * 读结算文件。
 *
 * 文件不存在 → `{ version: 1, revision: 0, items: {} }`（不落盘、不建目录）。
 * 存在但读不懂 → 抛 {@link SettlementsCorruptError}，**不**回落成空文件。
 */
export async function readSettlements(root: string): Promise<SettlementsFile> {
  const path = settlementsPath(root);
  const raw = readState(root, KEY);
  if (raw === undefined) return { version: 1, revision: 0, items: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new SettlementsCorruptError(path, `JSON 解析失败：${(error as Error).message}`, error);
  }
  const problem = fileProblem(parsed);
  if (problem !== undefined) throw new SettlementsCorruptError(path, problem);
  return normalizeFile(parsed as SettlementsFile);
}

/**
 * 写整份结算文件（**不取锁**）：形状不合法抛 `TypeError`，且在任何磁盘动作之前抛。
 * `revision` 由这里决定（当前值 + 1），入参的 `revision` 被忽略。
 * 原子替换：tmp → fsync → rename。
 */
async function writeSettlementsUnlocked(
  root: string,
  items: Readonly<Record<string, Settlement>>,
): Promise<SettlementsFile> {
  const current = await readSettlements(root);
  const next = normalizeFile({ version: 1, revision: current.revision + 1, items });
  const problem = fileProblem(next);
  if (problem !== undefined) throw new TypeError(`lake: 结算文件形状不合法（${problem}）`);
  // 单语句 upsert（IMMEDIATE 事务）：读者看不到半份，也不需要 tmp/rename。
  stateDbFor(root).write(KEY, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

function intentIdProblem(intentId: unknown): string | undefined {
  if (typeof intentId !== 'string' || intentId === '') return 'intentId 不是非空字符串';
  return undefined;
}

/**
 * 给一个 Intent 落结算事实，**第一次胜出**。
 *
 * 已有结算时原样返回那一条（不写盘、`revision` 不变），`created=false`；所以重复 tick、
 * 重启后重算、并发调用都不会移动 `finishedAt` 或改写 `detail`。
 *
 * 读-判-写整段在进程内互斥链里（键 = 文件路径），并在其中读一次当前文件，因此两个
 * 并发的首次结算只有一个 `created=true`。入参不合法抛 `TypeError`，且在任何磁盘动作
 * 之前抛；坏文件抛 {@link SettlementsCorruptError}，文件原样留在盘上。
 */
export async function settleOnce(
  root: string,
  intentId: string,
  finishedAt: number,
  detail?: string,
): Promise<{ settlement: Settlement; created: boolean; revision: number }> {
  const idProblem = intentIdProblem(intentId);
  if (idProblem !== undefined) throw new TypeError(`lake: 结算事实不合法（${idProblem}）`);
  if (!isTimestamp(finishedAt)) throw new TypeError('lake: 结算事实不合法（finishedAt 不是安全整数毫秒）');
  if (detail !== undefined && typeof detail !== 'string') {
    throw new TypeError('lake: 结算事实不合法（detail 不是字符串）');
  }
  const settlement = normalizeItem({
    status: 'done',
    finishedAt,
    ...(detail === undefined ? {} : { detail }),
  });

  return withSeriesLock(settlementsPath(root), async () => {
    const current = await readSettlements(root);
    // 校验保证 items 里不会有 `undefined`，所以这里只需一次取值即可。
    const existing = Object.hasOwn(current.items, intentId) ? current.items[intentId] : undefined;
    if (existing !== undefined) {
      return { settlement: existing, created: false, revision: current.revision };
    }
    const next = await writeSettlementsUnlocked(root, { ...current.items, [intentId]: settlement });
    return { settlement, created: true, revision: next.revision };
  });
}

/** 一批首次结算的输入。 */
export interface SettlementInput {
  readonly intentId: string;
  readonly finishedAt: number;
  readonly detail?: string;
}

/**
 * 一次 tick 的多条首次结算合成一次读、一次写。
 *
 * 逐条 `settleOnce` 会在 reader 回填很多 Intent 的 tick 里把整份 JSON 读改写 N 次；
 * 这里在同一个锁里读一次、合并所有「还没有结算」的条目、写一次。已有条目不覆盖。
 */
export async function settleMany(
  root: string,
  entries: readonly SettlementInput[],
): Promise<{ created: number; revision: number }> {
  for (const entry of entries) {
    const idProblem = intentIdProblem(entry.intentId);
    if (idProblem !== undefined) throw new TypeError(`lake: 结算事实不合法（${idProblem}）`);
    if (!isTimestamp(entry.finishedAt)) throw new TypeError('lake: 结算事实不合法（finishedAt 不是安全整数毫秒）');
    if (entry.detail !== undefined && typeof entry.detail !== 'string') {
      throw new TypeError('lake: 结算事实不合法（detail 不是字符串）');
    }
  }
  return withSeriesLock(settlementsPath(root), async () => {
    const current = await readSettlements(root);
    const items: Record<string, Settlement> = { ...current.items };
    let created = 0;
    for (const entry of entries) {
      if (Object.hasOwn(items, entry.intentId)) continue;
      items[entry.intentId] = normalizeItem({
        status: 'done',
        finishedAt: entry.finishedAt,
        ...(entry.detail === undefined ? {} : { detail: entry.detail }),
      });
      created += 1;
    }
    if (created === 0) return { created, revision: current.revision };
    const next = await writeSettlementsUnlocked(root, items);
    return { created, revision: next.revision };
  });
}

/**
 * 删掉某个 Intent 的结算事实（Intent 被删除时调用），**不动其它条目**。
 *
 * @returns `removed=false` 表示本来就没有这条（`revision` 不变，不写盘）。
 */
export async function removeSettlement(
  root: string,
  intentId: string,
): Promise<{ removed: boolean; revision: number }> {
  const idProblem = intentIdProblem(intentId);
  if (idProblem !== undefined) throw new TypeError(`lake: 结算事实不合法（${idProblem}）`);
  return withSeriesLock(settlementsPath(root), async () => {
    const current = await readSettlements(root);
    if (!Object.hasOwn(current.items, intentId)) {
      return { removed: false, revision: current.revision };
    }
    const items = Object.fromEntries(
      Object.entries(current.items).filter(([id]) => id !== intentId),
    );
    const next = await writeSettlementsUnlocked(root, items);
    return { removed: true, revision: next.revision };
  });
}
