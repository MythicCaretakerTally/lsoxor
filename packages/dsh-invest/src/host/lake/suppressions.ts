/**
 * 暂停（Suppression）存储：作用域 → 「暂停了」这个事实，整文件原子替换。
 *
 * 暂停是三条互不相干的事实之一（另两条在 `completions.ts`
 * 与 `attempts.ts`）。它有三种粒度，**任意一条命中即暂停**，没有优先级：按 Intent、
 * 按标的、按序列。恢复 = 删掉那条作用域，Intent 本身永远不改。
 *
 * 三处刻意的取舍：
 *
 * 1. **坏文件不回落成空**。`scope.ts` 的订阅回空最坏是少采；暂停回空则是把用户
 *    按下的暂停**全部取消**，于是系统开始下载用户明确不想下的东西（花配额、占盘）。
 *    所以只有 ENOENT 算「没有暂停」；解析失败、形状不合法、EACCES 都照实抛。
 * 2. **不设 revision / CAS**。spec §3.1 的文件形状就是 `{version, items}`，没有
 *    revision 可比较；这里用进程内互斥链把「读-改-写」串起来（跨进程由湖的
 *    `.writer.lock` 保证单写者），足够避免两个并发 pause 互相丢更新。
 * 3. **作用域字段是不透明标识**，本模块不解析 `seriesId`、也不查市场是否存在：
 *    暂停可以早于行情源注册存在；在这里硬解析会把一条合法的用户意图判成损坏。
 *
 * `reason` 是 spec 里已有的可选字段，本任务的写入口不产生它，但读-改-写必须原样
 * 保留 —— 否则一次 pause 就会把别人写的理由抹掉。
 *
 * @module dsh-invest/host/lake/suppressions
 */

import { withSeriesLock } from './serial.ts';
import { readState, stateDbFor, stateDbPath } from './state.ts';

/** 暂停的三种粒度。 */
export type SuppressionScope =
  | { readonly kind: 'intent'; readonly intentId: string }
  | {
    readonly kind: 'symbol';
    readonly venue: string;
    readonly marketType: string;
    readonly symbol: string;
  }
  | { readonly kind: 'series'; readonly seriesId: string };

/** 一条暂停事实。`reason` 来自 spec §3.1，本模块只保留、不生产。 */
export interface SuppressionItem {
  readonly scope: SuppressionScope;
  readonly pausedAt: number;
  readonly reason?: string;
}

/** 暂停文件。 */
export interface SuppressionsFile {
  readonly version: 1;
  readonly items: readonly SuppressionItem[];
}

/**
 * 判断「某个序列 / 某个 Intent 是否被暂停」时要看的事实。
 *
 * 字段都是可选的：查 Intent 整体时给 `intentId`，查一条序列时给
 * `seriesId`（以及可选的标的字段）。缺的字段对应的作用域**不适用**，
 * 而不是「匹配所有」—— `{seriesId}` 查询不会命中 symbol 级暂停。
 */
export interface SuppressionQuery {
  readonly intentId?: string;
  readonly seriesId?: string;
  readonly venue?: string;
  readonly marketType?: string;
  readonly symbol?: string;
}

/** 盘上的暂停文件读不懂（形状合法但语义不明也算）。 */
export class SuppressionsCorruptError extends Error {
  constructor(readonly path: string, readonly reason: string, cause?: unknown) {
    super(
      `lake: 暂停文件损坏（${path}）：${reason}`,
      cause === undefined ? undefined : { cause },
    );
    this.name = 'SuppressionsCorruptError';
  }
}

/** 盘上位置；导出是为了让路由/修复代码不必再拼一遍 `_meta`。 */
/** 状态库里的 key（原 `_meta/suppressions.json` 的正文）。 */
const KEY = 'suppressions';

/**
 * 状态位置：`_state/invest.sqlite`。
 *
 * 导出的是**库文件**，不是某一行 —— 它同时是锁键（`serial.ts` 按它串行）与损坏
 * 错误里的位置。具体行由 {@link KEY} 定位。
 */
export function suppressionsPath(root: string): string {
  return stateDbPath(root);
}

function emptyFile(): SuppressionsFile {
  return { version: 1, items: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isName(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/*
 * 每一层的合法键集合。未知字段一律拒绝：静默丢弃会让旧代码抹掉新版写入的字段，
 * 而文件版本号又没变。加字段必须同时改这里与 `version`。
 */
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'items']);
const ITEM_KEYS: ReadonlySet<string> = new Set(['scope', 'pausedAt', 'reason']);
const INTENT_SCOPE_KEYS: ReadonlySet<string> = new Set(['kind', 'intentId']);
const SYMBOL_SCOPE_KEYS: ReadonlySet<string> = new Set(['kind', 'venue', 'marketType', 'symbol']);
const SERIES_SCOPE_KEYS: ReadonlySet<string> = new Set(['kind', 'seriesId']);

function extraKey(raw: Record<string, unknown>, allowed: ReadonlySet<string>): string | undefined {
  return Object.keys(raw).find((key) => !allowed.has(key));
}

function scopeProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return 'scope 不是对象';
  const kind = raw['kind'];
  if (kind === 'intent') {
    const extra = extraKey(raw, INTENT_SCOPE_KEYS);
    if (extra !== undefined) return `scope 有多余字段 ${extra}`;
    return isName(raw['intentId']) ? undefined : 'scope.intentId 不是非空字符串';
  }
  if (kind === 'symbol') {
    const extra = extraKey(raw, SYMBOL_SCOPE_KEYS);
    if (extra !== undefined) return `scope 有多余字段 ${extra}`;
    if (!isName(raw['venue'])) return 'scope.venue 不是非空字符串';
    if (!isName(raw['marketType'])) return 'scope.marketType 不是非空字符串';
    if (!isName(raw['symbol'])) return 'scope.symbol 不是非空字符串';
    return undefined;
  }
  if (kind === 'series') {
    const extra = extraKey(raw, SERIES_SCOPE_KEYS);
    if (extra !== undefined) return `scope 有多余字段 ${extra}`;
    return isName(raw['seriesId']) ? undefined : 'scope.seriesId 不是非空字符串';
  }
  return `scope.kind 不认识：${String(kind)}`;
}

function itemProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return 'item 不是对象';
  const extra = extraKey(raw, ITEM_KEYS);
  if (extra !== undefined) return `item 有多余字段 ${extra}`;
  const scope = scopeProblem(raw['scope']);
  if (scope !== undefined) return scope;
  if (!isTimestamp(raw['pausedAt'])) return 'pausedAt 不是整数毫秒';
  if (raw['reason'] !== undefined && !isName(raw['reason'])) return 'reason 不是非空字符串';
  return undefined;
}

function fileProblem(value: unknown): string | undefined {
  if (!isRecord(value)) return '文件不是对象';
  const extra = extraKey(value, FILE_KEYS);
  if (extra !== undefined) return `文件有多余字段 ${extra}`;
  if (value['version'] !== 1) return `version 不是 1（${String(value['version'])}）`;
  const items = value['items'];
  if (!Array.isArray(items)) return 'items 不是数组';
  const seen = new Set<string>();
  for (const [index, raw] of items.entries()) {
    const problem = itemProblem(raw);
    if (problem !== undefined) return `items[${index}]：${problem}`;
    // 同一个 scope 出现两次，就没人说得清 pausedAt 该取哪一条；按损坏处理。
    const key = scopeKey(normalizeScope((raw as SuppressionItem).scope));
    if (seen.has(key)) return `items[${index}]：scope 重复`;
    seen.add(key);
  }
  return undefined;
}

function normalizeScope(scope: SuppressionScope): SuppressionScope {
  switch (scope.kind) {
    case 'intent':
      return { kind: 'intent', intentId: scope.intentId };
    case 'symbol':
      return {
        kind: 'symbol',
        venue: scope.venue,
        marketType: scope.marketType,
        symbol: scope.symbol,
      };
    case 'series':
      return { kind: 'series', seriesId: scope.seriesId };
  }
}

function normalizeItem(item: SuppressionItem): SuppressionItem {
  return {
    scope: normalizeScope(item.scope),
    pausedAt: item.pausedAt,
    ...(item.reason === undefined ? {} : { reason: item.reason }),
  };
}

function normalizeFile(file: SuppressionsFile): SuppressionsFile {
  return { version: 1, items: file.items.map(normalizeItem) };
}

/**
 * 作用域的规范键（仅用于去重/删除，不落盘）。
 *
 * 用 `JSON.stringify` 而不是冒号拼接：字段值只要求非空字符串，本身可能含冒号
 * （`seriesId` 就含），拼接会让不同的组合撞出同一个键。
 */
function scopeKey(scope: SuppressionScope): string {
  switch (scope.kind) {
    case 'intent':
      return JSON.stringify(['intent', scope.intentId]);
    case 'symbol':
      return JSON.stringify(['symbol', scope.venue, scope.marketType, scope.symbol]);
    case 'series':
      return JSON.stringify(['series', scope.seriesId]);
  }
}


/**
 * 读暂停文件。
 *
 * 文件不存在 → 空文件（不落盘、不建目录）。存在但读不懂 → 抛
 * {@link SuppressionsCorruptError}，**不**回落成空文件：回空会让下一次写把用户的
 * 暂停全部取消。
 */
export async function readSuppressions(root: string): Promise<SuppressionsFile> {
  const path = suppressionsPath(root);
  const raw = readState(root, KEY);
  if (raw === undefined) return emptyFile();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new SuppressionsCorruptError(path, `JSON 解析失败：${(error as Error).message}`, error);
  }
  const problem = fileProblem(parsed);
  if (problem !== undefined) throw new SuppressionsCorruptError(path, problem);
  return normalizeFile(parsed as SuppressionsFile);
}

/**
 * 写整份暂停文件（**不取锁**）：形状不合法抛 `TypeError`，且在任何磁盘动作之前抛。
 * 原子替换：tmp → fsync → rename。
 *
 * @returns 规范化后的文件（调用方拿它就能继续用）。
 */
async function writeSuppressionsUnlocked(
  root: string,
  file: SuppressionsFile,
): Promise<SuppressionsFile> {
  const problem = fileProblem(file);
  if (problem !== undefined) throw new TypeError(`lake: 暂停文件形状不合法（${problem}）`);
  const next = normalizeFile(file);
  // 单语句 upsert（IMMEDIATE 事务）：读者看不到半份，也不需要 tmp/rename。
  stateDbFor(root).write(KEY, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/**
 * 设置或取消一条暂停。
 *
 * `paused === true`：写入一条 `{scope, pausedAt: now}`；同一 scope 已暂停时**无操作**
 * （重复点击不该把「何时开始暂停」改成后一次的时间）。
 * `paused === false`：删掉同 scope 的那条；本来没有也是无操作。
 *
 * 读-改-写整段在进程内互斥链里（键 = 文件路径），所以并发 pause 不同 scope 不会
 * 互相覆盖。坏文件会让本次调用抛 {@link SuppressionsCorruptError}，文件原样留在盘上。
 *
 * @param now - 暂停时刻（整数毫秒）。`paused === false` 时不会用到，也不校验。
 */
export async function setSuppression(
  root: string,
  scope: SuppressionScope,
  paused: boolean,
  now: number,
): Promise<SuppressionsFile> {
  const problem = scopeProblem(scope);
  if (problem !== undefined) throw new TypeError(`lake: 暂停作用域不合法（${problem}）`);
  if (paused && !isTimestamp(now)) {
    throw new TypeError('lake: 暂停作用域不合法（pausedAt 不是整数毫秒）');
  }
  const normalized = normalizeScope(scope);
  const key = scopeKey(normalized);

  return withSeriesLock(suppressionsPath(root), async () => {
    const current = await readSuppressions(root);
    if (paused) {
      if (current.items.some((item) => scopeKey(item.scope) === key)) return current;
      return writeSuppressionsUnlocked(root, {
        version: 1,
        items: [...current.items, { scope: normalized, pausedAt: now }],
      });
    }
    const items = current.items.filter((item) => scopeKey(item.scope) !== key);
    if (items.length === current.items.length) return current;
    return writeSuppressionsUnlocked(root, { version: 1, items });
  });
}

/**
 * 查询是否被任意一条暂停命中（三种粒度取逻辑或，没有优先级）。
 *
 * 字段缺失的作用域不参与匹配：只给 `seriesId` 时，symbol 级暂停不适用。
 * **symbol 作用域要求查询同时给出 `venue` / `marketType` / `symbol`** ——
 * 只给 `intentId` + `seriesId` 不会命中 symbol 级暂停。调用方（Task 9）解析
 * `SeriesKey` 时必须把标的三个字段一起传进来，否则按标的暂停的序列仍会被排 work。
 */
export function isSuppressed(file: SuppressionsFile, query: SuppressionQuery): boolean {
  return file.items.some((item) => matchesScope(item.scope, query));
}

function matchesScope(scope: SuppressionScope, query: SuppressionQuery): boolean {
  switch (scope.kind) {
    case 'intent':
      return query.intentId === scope.intentId;
    case 'symbol':
      return query.venue === scope.venue
        && query.marketType === scope.marketType
        && query.symbol === scope.symbol;
    case 'series':
      return query.seriesId === scope.seriesId;
  }
}

/**
 * 删掉某个 Intent 的暂停事实（Intent 被删除时调用）。
 *
 * 只清 intent 作用域：标的级 / 序列级暂停是**跨 Intent** 的用户意图，删掉一条 Intent
 * 不该顺带把「这个标的不要下」也取消。
 *
 * @returns 规范化后的文件；本来没有相关条目时不写盘、原样返回。
 */
export async function removeIntentSuppressions(
  root: string,
  intentId: string,
): Promise<SuppressionsFile> {
  if (typeof intentId !== 'string' || intentId === '') {
    throw new TypeError('lake: 暂停作用域不合法（intentId 不是非空字符串）');
  }
  return withSeriesLock(suppressionsPath(root), async () => {
    const current = await readSuppressions(root);
    const items = current.items.filter(
      (item) => !(item.scope.kind === 'intent' && item.scope.intentId === intentId),
    );
    if (items.length === current.items.length) return current;
    return writeSuppressionsUnlocked(root, { version: 1, items });
  });
}
