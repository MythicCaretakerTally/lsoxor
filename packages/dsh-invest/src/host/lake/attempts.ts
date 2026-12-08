/**
 * 尝试日志：append-only，`_state/invest.sqlite` 的 `event` 表。
 *
 * 一条 attempt 记「这段区间试过、结果是什么」，一条 retry 记「用户按了重试」。
 * 日志只追加，不修改已写的事实；retry 靠时间戳把计数重新开始，历史保留。
 *
 * 单条 INSERT 自带原子性，不存在半行，也就不存在「追加前先修残片」这条路径。
 *
 * 三处刻意的取舍：
 *
 * 1. **只有致命错误才落成 `outcome:'error'`**。限流 / 瞬时故障是退避状态，不是
 *    关于这个窗口的事实 —— 把一次 429 也写进来，{@link blockedWindows} 会把一个
 *    完全正常的窗口永久标记为不可用。调度器必须在 `classifyError` 之后只追加 fatal。
 * 2. **append 不扫描旧行**。追加只写自己这一行，不为「救」一份损坏的日志去读/改/删
 *    已有内容；这既是 append-only 的本意（不静默改写事实），也避免每次追加都整表读。
 * 3. **`blockedWindows` 只看 `at >= sinceRetry`**。retry 事件本身不带 seriesId，
 *    无法在纯函数里按序列过滤 —— 调用方从该 Intent 最近一次 retry 算出 horizon
 *    传进来。
 *
 * @module dsh-invest/host/lake/attempts
 */

import { mergeSegments, type Segment } from './segments.ts';
import { existingStateDb, stateDbFor, stateDbPath } from './state.ts';
import { readIntents } from './intents.ts';

/** 一次尝试的结果。`error` 只用于**致命**错误（见模块注释）。 */
export type AttemptOutcome = 'bars' | 'empty' | 'verified-empty' | 'error';

/** `appendAttempt` 的入参。 */
export interface AttemptInput {
  readonly intentId: string;
  readonly seriesId: string;
  /** 市场身份；写了健康面板就不必再拆 seriesId。 */
  readonly venue?: string;
  readonly marketType?: string;
  readonly from: number;
  readonly to: number;
  readonly at: number;
  readonly outcome: AttemptOutcome;
  readonly code?: string;
  /** 驱动/取数给出的可读原因（errno 码之外的真相）；健康面板报它，不报 errno。 */
  readonly message?: string;
}

/** 一条尝试事实。 */
export interface AttemptRecord {
  readonly type: 'attempt';
  readonly intentId: string;
  readonly seriesId: string;
  readonly venue?: string;
  readonly marketType?: string;
  readonly from: number;
  readonly to: number;
  readonly at: number;
  readonly outcome: AttemptOutcome;
  readonly code?: string;
  readonly message?: string;
}

/** 一条重试事件：不删除历史，只把「当前计数」从 `at` 重新开始。 */
export interface RetryRecord {
  readonly type: 'retry';
  readonly intentId: string;
  readonly at: number;
}

/** 日志里的一行。 */
export type AttemptEvent = AttemptRecord | RetryRecord;

/**
 * 状态位置：`_state/invest.sqlite`。
 *
 * 导出的是**库文件**，不是某一行 —— 错误信息按它定位。
 */
export function attemptsPath(root: string): string {
  return stateDbPath(root);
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

function isOutcome(value: unknown): value is AttemptOutcome {
  return value === 'bars' || value === 'empty' || value === 'verified-empty' || value === 'error';
}

const ATTEMPT_KEYS: ReadonlySet<string> = new Set([
  'type', 'intentId', 'seriesId', 'venue', 'marketType', 'from', 'to', 'at', 'outcome', 'code', 'message',
]);
const ATTEMPT_INPUT_KEYS: ReadonlySet<string> = new Set([
  'intentId', 'seriesId', 'venue', 'marketType', 'from', 'to', 'at', 'outcome', 'code', 'message',
]);
const RETRY_KEYS: ReadonlySet<string> = new Set(['type', 'intentId', 'at']);

function extraKey(raw: Record<string, unknown>, allowed: ReadonlySet<string>): string | undefined {
  return Object.keys(raw).find((key) => !allowed.has(key));
}

function attemptFieldsProblem(raw: Record<string, unknown>): string | undefined {
  if (!isName(raw['intentId'])) return 'intentId 不是非空字符串';
  if (!isName(raw['seriesId'])) return 'seriesId 不是非空字符串';
  if (!isTimestamp(raw['from'])) return 'from 不是整数毫秒';
  if (!isTimestamp(raw['to'])) return 'to 不是整数毫秒';
  if (raw['to'] < raw['from']) return 'to 小于 from';
  if (!isTimestamp(raw['at'])) return 'at 不是整数毫秒';
  if (!isOutcome(raw['outcome'])) return `outcome 不认识：${String(raw['outcome'])}`;
  if (raw['code'] !== undefined && !isName(raw['code'])) return 'code 不是非空字符串';
  // 空串也收：驱动偶尔给不出原因，断在这里会丢掉整条尝试事实。
  if (raw['message'] !== undefined && typeof raw['message'] !== 'string') return 'message 不是字符串';
  if (raw['venue'] !== undefined && !isName(raw['venue'])) return 'venue 不是非空字符串';
  if (raw['marketType'] !== undefined && !isName(raw['marketType'])) return 'marketType 不是非空字符串';
  return undefined;
}

function attemptProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return '不是对象';
  const extra = extraKey(raw, ATTEMPT_KEYS);
  if (extra !== undefined) return `有多余字段 ${extra}`;
  if (raw['type'] !== 'attempt') return 'type 不是 attempt';
  return attemptFieldsProblem(raw);
}

/** `appendAttempt` 的入参没有 `type`（由存储补），所以单独一套键集合。 */
function attemptInputProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return '不是对象';
  const extra = extraKey(raw, ATTEMPT_INPUT_KEYS);
  if (extra !== undefined) return `有多余字段 ${extra}`;
  return attemptFieldsProblem(raw);
}

function retryProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return '不是对象';
  const extra = extraKey(raw, RETRY_KEYS);
  if (extra !== undefined) return `有多余字段 ${extra}`;
  if (raw['type'] !== 'retry') return 'type 不是 retry';
  if (!isName(raw['intentId'])) return 'intentId 不是非空字符串';
  if (!isTimestamp(raw['at'])) return 'at 不是整数毫秒';
  return undefined;
}

function eventProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return '不是对象';
  const type = raw['type'];
  if (type === 'attempt') return attemptProblem(raw);
  if (type === 'retry') return retryProblem(raw);
  return `type 不认识：${String(type)}`;
}

function normalizeEvent(event: AttemptEvent): AttemptEvent {
  if (event.type === 'retry') {
    return { type: 'retry', intentId: event.intentId, at: event.at };
  }
  return {
    type: 'attempt',
    intentId: event.intentId,
    seriesId: event.seriesId,
    ...(event.venue === undefined ? {} : { venue: event.venue }),
    ...(event.marketType === undefined ? {} : { marketType: event.marketType }),
    from: event.from,
    to: event.to,
    at: event.at,
    outcome: event.outcome,
    ...(event.code === undefined ? {} : { code: event.code }),
    ...(event.message === undefined ? {} : { message: event.message }),
  };
}

/**
 * 读整份尝试日志（按写入顺序）。
 *
 * 库是 append-only 的事实表：没有「半行」这种状态，所以这里不吞任何东西 ——
 * 读出来的每一条都是当初成功写入的那一条。形状不认识的行跳过：写入端已经校验过，
 * 能出现的只可能是手改或跨版本残留。
 */
export async function readAttempts(root: string): Promise<AttemptEvent[]> {
  const events: AttemptEvent[] = [];
  for (const row of existingStateDb(root)?.events() ?? []) {
    if (row.type === 'retry') {
      events.push({ type: 'retry', intentId: row.intentId, at: row.at });
      continue;
    }
    if (!isName(row.seriesId) || !isTimestamp(row.from) || !isTimestamp(row.to)
      || !isTimestamp(row.at) || !isOutcome(row.outcome)) {
      continue;
    }
    events.push({
      type: 'attempt',
      intentId: row.intentId,
      seriesId: row.seriesId,
      ...(row.venue === undefined ? {} : { venue: row.venue }),
      ...(row.marketType === undefined ? {} : { marketType: row.marketType }),
      from: row.from,
      to: row.to,
      at: row.at,
      outcome: row.outcome,
      ...(row.code === undefined ? {} : { code: row.code }),
      ...(row.message === undefined ? {} : { message: row.message }),
    });
  }
  return events;
}

/**
 * 追加一条事件。
 *
 * 单条 INSERT 自带原子性：没有「两行粘一起」，也就不需要按序列加锁。去重不在这里
 * —— 同一窗口重试一次就该留下两条事实，挡掉它会让 `blockedWindows` 数不到。
 */
async function appendEvent(root: string, event: AttemptEvent): Promise<void> {
  stateDbFor(root).appendEvent(event);
}

/**
 * 追加一条尝试。
 *
 * 入参在任何磁盘动作之前校验（非法抛 `TypeError`，不会留下半份文件）。
 * `outcome:'error'` **拒绝写入**：error 是运行诊断，不是数据事实；上游失败在尝试表里
 * 只记成带 code/message 的 `empty`，由 `blockedWindows` 按次数判断。
 */
export async function appendAttempt(root: string, input: AttemptInput): Promise<void> {
  const problem = attemptInputProblem(input);
  if (problem !== undefined) throw new TypeError(`lake: 尝试事实不合法（${problem}）`);
  if (input.outcome === 'error') {
    throw new TypeError('lake: error 尝试不落盘（上游错误只进日志；数据事实只记 bars/empty）');
  }
  const event: AttemptRecord = {
    type: 'attempt',
    intentId: input.intentId,
    seriesId: input.seriesId,
    ...(input.venue === undefined ? {} : { venue: input.venue }),
    ...(input.marketType === undefined ? {} : { marketType: input.marketType }),
    from: input.from,
    to: input.to,
    at: input.at,
    outcome: input.outcome,
    ...(input.code === undefined ? {} : { code: input.code }),
    ...(input.message === undefined ? {} : { message: input.message }),
  };
  await appendEvent(root, event);
}

/** 追加一条重试事件（不改历史；计数从 `at` 重新开始）。 */
export async function appendRetry(root: string, intentId: string, at: number): Promise<void> {
  const event: RetryRecord = { type: 'retry', intentId, at };
  const problem = retryProblem(event);
  if (problem !== undefined) throw new TypeError(`lake: 重试事件不合法（${problem}）`);
  await appendEvent(root, event);
}

/** 同一窗口连续这么多次 `empty` 就认为该窗口没有数据。 */
const EMPTY_LIMIT = 3;

/**
 * 核心出站层自己的「暂时性」失败码（`FeedError` 的 `code`）。
 *
 * 出站守卫在端点冷却期内**不拨号**，直接抛 `FeedError('rate-limited')`。这不是驱动
 * 对上游的判断，但驱动的 `classifyError` 只认识自己的错误；历史上它们把这条中文提示
 * 归成 `fatal`，于是调度器把它写成 `outcome:'error'` —— 一次 2 秒的端点冷却就此变成
 * 几千条「这个窗口永远取不到」的永久事实。
 *
 * 读侧忽略这些码：既修复已经落在湖里的误写（用户不必手动重试几千条序列），也不依赖
 * 每个驱动都认识核心的错误类型。
 */
const TRANSIENT_FAILURE_CODES: ReadonlySet<string> = new Set(['rate-limited', 'upstream-error']);

/**
 * 一条 error attempt 是否只是核心出站层的暂时性失败。
 * @param code - attempt 的 `code`（驱动/核心给的失败码）。
 * @returns 是暂时性失败时为 true；这种 attempt 不该挡住窗口。
 */
export function isTransientFailureCode(code: string | undefined): boolean {
  return code !== undefined && TRANSIENT_FAILURE_CODES.has(code);
}

interface FromAttempts {
  readonly from: number;
  /** 同一 `from` 上试过的最大 `to`；latest/follow 每 tick 的 `to` 都在往后走。 */
  maxTo: number;
  readonly events: AttemptRecord[];
}

/**
 * 序列上「不该再重生 work」的窗口。
 *
 * 只取 `seriesId` 匹配、`at >= sinceRetry` 的尝试，按 **`from`** 分组（不是按
 * `[from, to]`）：latest / follow 的终点每 tick 往后移，`to` 每次都不一样，按整段
 * 分组会让 empty 永远数不到 3、fatal 也只挡住旧的那一截，下一 tick 又重取。
 * 组内按 `at` 升序（同一毫秒保持文件顺序）判断：
 * - `empty` 连续 3 次 → `[from, maxTo]` 不可用（覆盖这一组试到过的最远点）；
 * - 任意一次 `error` → `[from, Number.MAX_SAFE_INTEGER]` 不可用（开放上界；只有
 *   致命错误才会写进来）。直接用 `maxTo` 会漏掉下一 tick 把 `to` 往后挪的那一段，
 *   而 Task 9 的 `subtractSegments` / 目标区间会把开放段裁回真实范围；
 * - `bars` 打断连续计数并清掉 `error`：数据已经到了，这个 `from` 不再需要 blocked；
 * - 核心出站层的暂时性失败码（{@link isTransientFailureCode}）**整条跳过**：它不是
 *   关于这个窗口的事实，既不累计 empty 也不置 fatal（历史误写就靠这条修复）。
 *
 * 返回排序、互不相交的段（`segments.ts` 的闭区间）。
 */
/** 尝试日志的保留策略。 */
export interface PruneAttemptsOptions {
  /** 当前时刻；测试注入。 */
  readonly now?: number;
  /** 早于这个时长的行一律删；缺省 30 天。 */
  readonly retentionMs?: number;
  /** 已不存在的 Intent 的行，超过这么久就删；缺省 24 小时。 */
  readonly orphanGraceMs?: number;
  /** 至多保留最近这么多条；缺省 200k。 */
  readonly keepRecent?: number;
  /** 删完是否 VACUUM 收缩文件；缺省 true（忙时静默跳过）。 */
  readonly compact?: boolean;
}

/** 一次保留策略执行的结果。 */
export interface AttemptPruneResult {
  readonly removed: number;
  readonly remaining: number;
  readonly bytes: number;
  readonly orphans: number;
  readonly oldest: number | null;
  readonly newest: number | null;
}

/** 尝试日志的统计（行数、字节数、时间范围）。 */
export function attemptStats(root: string): {
  count: number;
  bytes: number;
  oldest: number | null;
  newest: number | null;
} {
  // 只读查询不该因为「看一眼统计」就在用户的湖里造出 _state/ 库。
  const db = existingStateDb(root);
  if (db === undefined) return { count: 0, bytes: 0, oldest: null, newest: null };
  return { ...db.eventStats(), bytes: db.bytes() };
}

/**
 * 执行一次尝试日志保留策略。
 *
 * 三类删除：
 * 1. **按年龄**：`at` 早于 `retentionMs` 的（缺省 30 天）。尝试事实只在「这个窗口
 *    还缺、且被挡住」时有意义；超过一个月的旧记录继续留着只会拖慢每拍的全量读取。
 * 2. **孤儿**：Intent 已经删除、且记录也已超过 `orphanGraceMs`（缺省 24h）。删掉
 *    Intent 不等于它的失败记录要永远挡住同一序列 —— 宽限期留出「刚删就重下」的
 *    时间，之后让新任务重新试。
 * 3. **总量上限**：超过 `keepRecent` 就删最旧的（防御性上限，避免单个超大全市场
 *    任务把日志撑到百万级）。
 *
 * 删除后在连接空闲时 VACUUM，把 23MB 的文件真正缩回去（SQLite 不会自动还盘）。
 * 这是后台维护，失败/忙只意味着下次再来，不影响读。
 */
export async function pruneAttempts(
  root: string,
  options: PruneAttemptsOptions = {},
): Promise<AttemptPruneResult> {
  const now = options.now ?? Date.now();
  const retentionMs = options.retentionMs ?? 30 * 24 * 3_600_000;
  const orphanGraceMs = options.orphanGraceMs ?? 24 * 3_600_000;
  const keepRecent = options.keepRecent ?? 200_000;
  const db = stateDbFor(root);
  const current = await readIntents(root).catch(() => undefined);
  const orphans = current === undefined
    ? []
    : db.intentIds().filter((id) => !current.intents.some((intent) => intent.id === id));
  const removed = db.pruneEvents({
    before: now - retentionMs,
    ...(orphans.length === 0 ? {} : { orphanIds: orphans, orphanBefore: now - orphanGraceMs }),
    keepRecent,
  });
  if (removed > 0 && options.compact !== false) {
    try {
      db.vacuum();
    } catch {
      // 另一个连接正忙：留着下次启动/维护再收缩，数据已经删掉了。
    }
  }
  const stats = db.eventStats();
  return {
    removed,
    remaining: stats.count,
    bytes: db.bytes(),
    orphans: orphans.length,
    oldest: stats.oldest,
    newest: stats.newest,
  };
}

/**
 * 把尝试事件按 `seriesId` 分桶。
 *
 * `blockedWindows` 对每个候选序列扫全量日志，一个 5225 标的的 Intent 会把一拍拖成
 * O(序列 × 事件)。分桶一次、每条序列只扫自己的事件。
 */
export function groupAttemptsBySeries(
  attempts: readonly AttemptEvent[],
): Map<string, AttemptEvent[]> {
  const grouped = new Map<string, AttemptEvent[]>();
  for (const event of attempts) {
    if (event.type !== 'attempt') continue;
    const bucket = grouped.get(event.seriesId);
    if (bucket === undefined) grouped.set(event.seriesId, [event]);
    else bucket.push(event);
  }
  return grouped;
}

export function blockedWindows(
  attempts: readonly AttemptEvent[],
  seriesId: string,
  sinceRetry: number,
): Segment[] {
  const groups = new Map<number, FromAttempts>();
  for (const event of attempts) {
    if (event.type !== 'attempt' || event.seriesId !== seriesId || event.at < sinceRetry) continue;
    if (event.outcome === 'error' && isTransientFailureCode(event.code)) continue;
    const group = groups.get(event.from);
    if (group === undefined) {
      groups.set(event.from, { from: event.from, maxTo: event.to, events: [event] });
    } else {
      group.maxTo = Math.max(group.maxTo, event.to);
      group.events.push(event);
    }
  }

  const blocked: Segment[] = [];
  for (const { from, maxTo, events } of groups.values()) {
    events.sort((a, b) => a.at - b.at);
    let empties = 0;
    let fatal = false;
    for (const event of events) {
      if (event.outcome === 'empty') {
        empties += 1;
      } else if (event.outcome === 'bars' || event.outcome === 'verified-empty') {
        empties = 0;
        fatal = false;
      } else {
        empties = 0;
        fatal = true;
      }
    }
    if (fatal) {
      blocked.push([from, Number.MAX_SAFE_INTEGER]);
    } else if (empties >= EMPTY_LIMIT) {
      blocked.push([from, maxTo]);
    }
  }
  return mergeSegments(blocked);
}
