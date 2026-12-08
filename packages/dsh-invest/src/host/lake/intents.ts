// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 下载 Intent 存储：不可变命令，机器级 CAS + 进程内互斥链。
 *
 * Intent 只**创建/删除**，永不原地改 —— 暂停、完成、重试各是独立事实
 * （`suppressions.ts` / `completions.ts` / `attempts.ts`），所以这里没有
 * `state` / `paused` / `finishedAt` 字段。`revision` 只用于 compare-and-swap。
 *
 * 三处刻意的取舍：
 *
 * 1. **坏数据不回落成空**。`scope.ts` 缺失与损坏都回落默认值，对订阅可以接受
 *    （最坏是少采），对 Intent 不行：回空之后再写一次，用户的 Intent 就没了。
 *    所以这里只把「库里没有这一行」当空；JSON 解析失败、形状不合法、以及库读不出
 *    都**照实抛出**，由调用方决定是修数据还是报警。
 * 2. **单写者**。跨进程由湖的 `.writer.lock` 保证（见 `lock.ts`），本模块只做
 *    进程内串行：`writeIntents` 与 `createIntent` 的读-比-写整段都在互斥链里，
 *    所以直接调用 `writeIntents` 也不会与并发写互相丢失更新。
 * 3. **互斥键是状态库路径**：不同湖（不同 root）互不阻塞。`serial.ts` 的锁不可重入，
 *    所以锁内只调用 `writeIntentsUnlocked`，不在锁里再包一层公开写入口。
 *
 * 未知字段一律**拒绝**，不做静默丢弃：未来加字段（例如 `supersedes`）必须同时改
 * 这里的键集合与文件 `version`。否则旧代码读到新字段会把它抹掉，而版本号又没变，
 * 用户的一条事实就这样消失。宽进严出在这里是错的。
 *
 * `venue` / `marketType` 是 **Intent 自带的身份**，不是从 selector 或调用点猜的：
 * 同一个 `BTCUSDT` 在 binance/linear-usdt 与 binance/spot 是两条序列、两套日历、两种权重。
 * 少了它们，规划器只能按标的代码查市场，跨市场就是歧义（Task 9 的 `work.ts` 已经在
 * 注释里点名了这个缺口）。
 *
 * @module dsh-invest/host/lake/intents
 */

import { randomUUID } from 'node:crypto';
import { withSeriesLock } from './serial.ts';
import { readState, stateDbFor, stateDbPath } from './state.ts';
import { DATA_KINDS, lakeTimeframeOf, type DataKind, type Timeframe } from './types.ts';

/**
 * 目标区间。
 *
 * 三个分支就是三种业务动作，没有 `to?` 的隐式语义，也不存在「同时 follow 又给 to」
 * 这种非法态。
 */
export type Target =
  | { readonly kind: 'range'; readonly from: number; readonly to: number }
  | { readonly kind: 'latest'; readonly from: number }
  | { readonly kind: 'follow'; readonly from: number };

/**
 * 标的集合。
 *
 * `frozen` = 一次性动作（range/latest）在创建时就把 `all`/`rank` 解析成
 * `symbols` 快照；follow 每轮重新解析。`resolvedAt` 记快照时刻。
 */
export interface Selector {
  readonly kind: 'list' | 'all' | 'rank';
  readonly symbols: readonly string[];
  readonly rank?: number;
  readonly frozen: boolean;
  readonly resolvedAt?: number;
}

/** 一条下载意图。 */
export interface Intent {
  readonly id: string;
  readonly requestId?: string;
  readonly venue: string;
  readonly marketType: string;
  readonly target: Target;
  readonly selector: Selector;
  readonly kinds: readonly DataKind[];
  readonly tfs: readonly Timeframe[];
  readonly createdAt: number;
}

/** Intent 文件。 */
export interface IntentsFile {
  readonly version: 1;
  readonly revision: number;
  readonly intents: readonly Intent[];
}

/** revision 冲突（CAS 失败）。 */
export class IntentConflictError extends Error {
  constructor(readonly expected: number, readonly actual: number) {
    super(`lake: Intent revision 冲突（期望 ${expected}，实际 ${actual}）`);
    this.name = 'IntentConflictError';
  }
}

/**
 * 库里的 Intent 读不懂。
 *
 * 独立成一个错误类而不是返回空文件，是为了让上层（路由 / 调度器）能把「没有
 * Intent」和「Intent 读不出来」分开说 —— 两者都可能表现为「什么都没在下载」，
 * 但修法完全不同。坏值**原样留在库里**，不会被下一次写入覆盖。
 */
export class IntentsCorruptError extends Error {
  constructor(readonly path: string, readonly reason: string, cause?: unknown) {
    super(
      `lake: Intent 文件损坏（${path}）：${reason}`,
      cause === undefined ? undefined : { cause },
    );
    this.name = 'IntentsCorruptError';
  }
}

/** 状态库里的 key（原 `_meta/intents.json` 的正文）。 */
const INTENTS_KEY = 'intents';

/**
 * 状态位置：`_state/invest.sqlite`。
 *
 * 导出的是**库文件**，不是某一行 —— 它同时是锁键（`serial.ts` 按它串行）与损坏
 * 错误里的位置。具体行由 {@link INTENTS_KEY} 定位。
 */
export function intentsPath(root: string): string {
  return stateDbPath(root);
}

function emptyFile(): IntentsFile {
  return { version: 1, revision: 0, intents: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isKind(value: unknown): value is DataKind {
  return typeof value === 'string' && (DATA_KINDS as readonly string[]).includes(value);
}

function isTimeframe(value: unknown): value is Timeframe {
  return lakeTimeframeOf(value) !== undefined;
}

/*
 * 每一层的合法键集合。**加字段必须同时改这里与文件 `version`** —— 未知字段不等于「向前兼容」：旧代码会把新字段静默抹掉。
 */
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'revision', 'intents']);
const INTENT_KEYS: ReadonlySet<string> = new Set([
  'id', 'requestId', 'venue', 'marketType', 'target', 'selector', 'kinds', 'tfs', 'createdAt',
]);
/** `createIntent` 的入参：`id` / `createdAt` 由存储分配，不接受调用方给。 */
const INPUT_KEYS: ReadonlySet<string> = new Set([
  'requestId', 'venue', 'marketType', 'target', 'selector', 'kinds', 'tfs',
]);
const TARGET_RANGE_KEYS: ReadonlySet<string> = new Set(['kind', 'from', 'to']);
const TARGET_POINT_KEYS: ReadonlySet<string> = new Set(['kind', 'from']);
const SELECTOR_KEYS: ReadonlySet<string> = new Set([
  'kind', 'symbols', 'rank', 'frozen', 'resolvedAt',
]);

function extraKey(raw: Record<string, unknown>, allowed: ReadonlySet<string>): string | undefined {
  return Object.keys(raw).find((key) => !allowed.has(key));
}

function inputProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return '输入不是对象';
  const extra = extraKey(raw, INPUT_KEYS);
  if (extra !== undefined) return `有多余字段 ${extra}`;
  const requestId = requestIdProblem(raw['requestId']);
  if (requestId !== undefined) return requestId;
  const venue = labelProblem('venue', raw['venue']);
  if (venue !== undefined) return venue;
  const marketType = labelProblem('marketType', raw['marketType']);
  if (marketType !== undefined) return marketType;
  const target = targetProblem(raw['target']);
  if (target !== undefined) return target;
  const selector = selectorProblem(raw['selector']);
  if (selector !== undefined) return selector;
  const kinds = kindsProblem(raw['kinds']);
  if (kinds !== undefined) return kinds;
  const tfs = tfsProblem(raw['tfs']);
  if (tfs !== undefined) return tfs;
  return undefined;
}

function targetProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return 'target 不是对象';
  const kind = raw['kind'];
  if (kind === 'range') {
    const extra = extraKey(raw, TARGET_RANGE_KEYS);
    if (extra !== undefined) return `target 有多余字段 ${extra}`;
    if (!isTimestamp(raw['from'])) return 'target.from 不是整数毫秒';
    if (!isTimestamp(raw['to'])) return 'target.to 不是整数毫秒';
    if (raw['to'] < raw['from']) return 'target.to 小于 from';
    return undefined;
  }
  if (kind === 'latest' || kind === 'follow') {
    // `to` 在 latest/follow 上是多余字段：它既不会被读，也不能被静默丢掉。
    const extra = extraKey(raw, TARGET_POINT_KEYS);
    if (extra !== undefined) return `target 有多余字段 ${extra}`;
    if (!isTimestamp(raw['from'])) return 'target.from 不是整数毫秒';
    return undefined;
  }
  return `target.kind 不认识：${String(kind)}`;
}

function selectorProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return 'selector 不是对象';
  const extra = extraKey(raw, SELECTOR_KEYS);
  if (extra !== undefined) return `selector 有多余字段 ${extra}`;
  const kind = raw['kind'];
  if (kind !== 'list' && kind !== 'all' && kind !== 'rank') return `selector.kind 不认识：${String(kind)}`;
  const symbols = raw['symbols'];
  if (!Array.isArray(symbols) || symbols.some((symbol) => typeof symbol !== 'string' || symbol === '')) {
    return 'selector.symbols 必须是字符串数组，且元素非空';
  }
  // `seriesIdOf` 用 ':' 拼 5 段 id，含冒号的标的会让它抛错，进而中断整轮规划。
  const colon = symbols.find((symbol) => symbol.includes(':'));
  if (colon !== undefined) return `selector.symbols 的标的不能含冒号（${colon}）`;
  if (kind === 'list' && symbols.length === 0) return 'selector.kind=list 时 symbols 不能为空';
  if (kind === 'rank') {
    const rank = raw['rank'];
    if (typeof rank !== 'number' || !Number.isInteger(rank) || rank <= 0) return 'selector.rank 必须是正整数';
  }
  if (typeof raw['frozen'] !== 'boolean') return 'selector.frozen 不是布尔';
  if (raw['resolvedAt'] !== undefined && !isTimestamp(raw['resolvedAt'])) return 'selector.resolvedAt 不是整数毫秒';
  return undefined;
}

function kindsProblem(raw: unknown): string | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return 'kinds 必须是非空数组';
  if (!raw.every(isKind)) return 'kinds 含未知行情族';
  return undefined;
}

function tfsProblem(raw: unknown): string | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return 'tfs 必须是非空数组';
  if (!raw.every(isTimeframe)) return 'tfs 含未知周期';
  return undefined;
}

function requestIdProblem(raw: unknown): string | undefined {
  if (raw !== undefined && (typeof raw !== 'string' || raw === '')) return 'requestId 不是非空字符串';
  return undefined;
}

/** 必填的市场身份字段：`venue` / `marketType` 都是非空字符串。 */
function labelProblem(label: string, raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw === '') return `${label} 不是非空字符串`;
  return undefined;
}

function intentProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return 'intent 不是对象';
  const extra = extraKey(raw, INTENT_KEYS);
  if (extra !== undefined) return `intent 有多余字段 ${extra}`;
  if (typeof raw['id'] !== 'string' || raw['id'] === '') return 'intent.id 不是非空字符串';
  const requestId = requestIdProblem(raw['requestId']);
  if (requestId !== undefined) return `intent.${requestId}`;
  const venue = labelProblem('venue', raw['venue']);
  if (venue !== undefined) return `intent.${venue}`;
  const marketType = labelProblem('marketType', raw['marketType']);
  if (marketType !== undefined) return `intent.${marketType}`;
  const target = targetProblem(raw['target']);
  if (target !== undefined) return `intent.${target}`;
  const selector = selectorProblem(raw['selector']);
  if (selector !== undefined) return `intent.${selector}`;
  const kinds = kindsProblem(raw['kinds']);
  if (kinds !== undefined) return `intent.${kinds}`;
  const tfs = tfsProblem(raw['tfs']);
  if (tfs !== undefined) return `intent.${tfs}`;
  if (!isTimestamp(raw['createdAt'])) return 'intent.createdAt 不是整数毫秒';
  return undefined;
}

function fileProblem(value: unknown): string | undefined {
  if (!isRecord(value)) return '文件不是对象';
  const extra = extraKey(value, FILE_KEYS);
  if (extra !== undefined) return `文件有多余字段 ${extra}`;
  if (value['version'] !== 1) return `version 不是 1（${String(value['version'])}）`;
  const revision = value['revision'];
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) return 'revision 不是非负整数';
  const intents = value['intents'];
  if (!Array.isArray(intents)) return 'intents 不是数组';
  const ids = new Set<string>();
  const requestIds = new Set<string>();
  for (const [index, raw] of intents.entries()) {
    const problem = intentProblem(raw);
    if (problem !== undefined) return `intents[${index}]：${problem}`;
    const intent = raw as Intent;
    // 重复 id 让「按 id 找」失去意义，重复 requestId 让创建幂等失效；
    // 两者都只能来自手改或并发写，按损坏处理而不是替它挑一条。
    if (ids.has(intent.id)) return `intents[${index}]：id ${intent.id} 重复`;
    ids.add(intent.id);
    if (intent.requestId !== undefined) {
      if (requestIds.has(intent.requestId)) return `intents[${index}]：requestId ${intent.requestId} 重复`;
      requestIds.add(intent.requestId);
    }
  }
  return undefined;
}

function normalizeTarget(target: Target): Target {
  return target.kind === 'range'
    ? { kind: 'range', from: target.from, to: target.to }
    : { kind: target.kind, from: target.from };
}

function normalizeSelector(selector: Selector): Selector {
  return {
    kind: selector.kind,
    symbols: [...selector.symbols],
    ...(selector.rank === undefined ? {} : { rank: selector.rank }),
    frozen: selector.frozen,
    ...(selector.resolvedAt === undefined ? {} : { resolvedAt: selector.resolvedAt }),
  };
}

function normalizeIntent(intent: Intent): Intent {
  return {
    id: intent.id,
    ...(intent.requestId === undefined ? {} : { requestId: intent.requestId }),
    venue: intent.venue,
    marketType: intent.marketType,
    target: normalizeTarget(intent.target),
    selector: normalizeSelector(intent.selector),
    kinds: [...intent.kinds],
    tfs: [...intent.tfs],
    createdAt: intent.createdAt,
  };
}

function normalizeFile(file: IntentsFile): IntentsFile {
  return { version: 1, revision: file.revision, intents: file.intents.map(normalizeIntent) };
}

/**
 * 读 Intent。
 *
 * 库里没有这一行 → `{ version: 1, revision: 0, intents: [] }`（不写库、不建目录）。
 * 有但读不懂 → 抛 {@link IntentsCorruptError}，**不**回落成空。
 * 多余字段同样是「读不懂」：静默丢弃会让旧代码抹掉新版写入的字段。
 */
export async function readIntents(root: string): Promise<IntentsFile> {
  const path = intentsPath(root);
  const raw = readState(root, INTENTS_KEY);
  if (raw === undefined) return emptyFile();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new IntentsCorruptError(path, `JSON 解析失败：${(error as Error).message}`, error);
  }
  const problem = fileProblem(parsed);
  if (problem !== undefined) throw new IntentsCorruptError(path, problem);
  return normalizeFile(parsed as IntentsFile);
}

/**
 * 写 Intent 文件（**不取锁**）：`expectedRevision` 不匹配抛 {@link IntentConflictError}；
 * 成功后 `revision + 1`。
 *
 * 入参的 `revision` **被忽略**（由 CAS 结果决定），形状不合法抛 `TypeError`，
 * 且在任何写库动作之前就抛 —— 不能把一份坏数据写进去、再让下一次读不出来。
 * 落库是单语句 upsert（`_state/invest.sqlite` 的 `object` 行），读者看不到半份。
 *
 * 读-比-写必须整段在锁里，否则两个并发写都读到同一个 revision、都通过 CAS、
 * 后写的那份把先写的静默盖掉。取锁的包装见 {@link writeIntents}；已经在锁里的
 * 调用方（`createIntent`）直接用它 —— `serial.ts` 的锁不可重入。
 */
async function writeIntentsUnlocked(
  root: string,
  file: IntentsFile,
  expectedRevision?: number,
): Promise<IntentsFile> {
  const current = await readIntents(root);
  if (expectedRevision !== undefined && expectedRevision !== current.revision) {
    throw new IntentConflictError(expectedRevision, current.revision);
  }
  const problem = fileProblem(file);
  if (problem !== undefined) throw new TypeError(`lake: Intent 文件形状不合法（${problem}）`);
  const next: IntentsFile = {
    version: 1,
    revision: current.revision + 1,
    intents: normalizeFile(file).intents,
  };
  // 单语句 upsert + IMMEDIATE 事务：读者看不到半份，也不需要 tmp/rename。
  stateDbFor(root).write(INTENTS_KEY, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/**
 * 写 Intent 文件：CAS + 进程内互斥（与 `createIntent` 同一条链）。
 *
 * 取锁的意义不只是 CAS：`readIntents` 与 `rename` 之间若没有串行，两个都通过
 * CAS 的写会互相覆盖，而调用方两边都收到成功。
 */
export function writeIntents(
  root: string,
  file: IntentsFile,
  expectedRevision?: number,
): Promise<IntentsFile> {
  return withSeriesLock(intentsPath(root), () => writeIntentsUnlocked(root, file, expectedRevision));
}

/**
 * 建一条 Intent，返回它和**写后**的 revision。
 *
 * **`requestId` 先于输入校验**：命中已有 Intent 时直接返回那一条（不写盘、revision
 * 不变、连 `now` 也不要求合规）。这是 HTTP 重试的幂等保证，不是「校验后去重」——
 * 客户端重试时带上的 body 可能已经过期（例如上限收紧、字段新增），把它判成 400
 * 会让一次本该成功的请求看起来失败了。首次创建仍然要过全部校验。
 *
 * 读-改-写整段在进程内互斥链里（与 `writeIntents` 同一条），所以并发创建不会互相
 * 把 CAS 撞掉；锁内只调用 {@link writeIntentsUnlocked}，不重复取锁。
 */
export async function createIntent(
  root: string,
  input: Omit<Intent, 'id' | 'createdAt'>,
  now: number,
): Promise<{ intent: Intent; revision: number }> {
  return withSeriesLock(intentsPath(root), async () => {
    const current = await readIntents(root);
    // 只有合法的字符串 requestId 才参与幂等命中；其余交给下面的输入校验报错。
    const requestId = isRecord(input) ? input['requestId'] : undefined;
    if (typeof requestId === 'string' && requestId !== '') {
      const existing = current.intents.find((intent) => intent.requestId === requestId);
      if (existing !== undefined) return { intent: existing, revision: current.revision };
    }
    const problem = inputProblem(input);
    if (problem !== undefined) throw new TypeError(`lake: Intent 输入不合法（${problem}）`);
    if (!isTimestamp(now)) throw new TypeError('lake: Intent 输入不合法（createdAt 不是整数毫秒）');

    const intent = normalizeIntent({
      id: `in_${randomUUID()}`,
      ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
      venue: input.venue,
      marketType: input.marketType,
      target: input.target,
      selector: input.selector,
      kinds: input.kinds,
      tfs: input.tfs,
      createdAt: now,
    });
    const next = await writeIntentsUnlocked(
      root,
      { version: 1, revision: current.revision, intents: [...current.intents, intent] },
      current.revision,
    );
    return { intent, revision: next.revision };
  });
}

/**
 * 删除一条 Intent（只删命令本身，**不**碰暂停/完成/尝试事实）。
 *
 * 与 `createIntent` 同一条互斥链，所以并发的「建 / 删」不会互相丢更新。删除是用户
 * 明确的动作：只删 Intent 而不清暂停/完成会留下指向不存在 Intent 的孤儿事实，所以
 * 路由层随后清那两份（`suppressions.ts` / `completions.ts` 的同名删除入口）；
 * 尝试日志是历史，保留。
 *
 * @returns `removed=false` 表示本来就没有这条 Intent（revision 不变，不写盘）。
 */
export async function removeIntent(
  root: string,
  intentId: string,
): Promise<{ removed: boolean; revision: number }> {
  if (typeof intentId !== 'string' || intentId === '') {
    throw new TypeError('lake: Intent 输入不合法（intentId 不是非空字符串）');
  }
  return withSeriesLock(intentsPath(root), async () => {
    const current = await readIntents(root);
    const intents = current.intents.filter((intent) => intent.id !== intentId);
    if (intents.length === current.intents.length) {
      return { removed: false, revision: current.revision };
    }
    const next = await writeIntentsUnlocked(
      root,
      { version: 1, revision: current.revision, intents },
      current.revision,
    );
    return { removed: true, revision: next.revision };
  });
}
