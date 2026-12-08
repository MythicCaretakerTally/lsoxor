// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 下载任务的纯投影：`SeriesView` / `IntentView` / `TaskView` 的 wire 形状与状态规则。
 *
 * 三类事实分开：Intent 是**命令**（只创建/删除，见 `intents.ts`），覆盖与尝试是**事实**，
 * 而 `state` 只是从这些事实算出来的**投影**。这里没有 IO、不写盘、不取锁；`now` 由调用方
 * 给，市场由调用方查，所以同一份事实永远得到同一个视图 —— 路由（Task 12/13）与测试都
 * 依赖这一点。
 *
 * ### 状态优先级（一处定义，{@link projectIntent}）
 *
 * ```
 * paused > blocked(venue-unavailable) > blocked(indexing) > blocked(unsupported)
 *        > failed > running > queued > live/done
 * ```
 *
 * 排序理由：
 * - **paused 最先**：用户明确按了暂停，它压过「市场没了」「索引坏了」这些诊断。
 * - **venue-unavailable 第二**：没有市场就连目标终点都算不出来，其余判断都不可靠。
 * - **indexing 第三**：`unknown` 段是「不知道」，越过它宣布 unsupported/done 都是编造的；
 *   索引补齐后 unsupported 才会浮现（顺序与计划里列出的一致）。
 * - **unsupported 第四**：市场的能力不支持所请求的 kind/tf（或时钟算不出该 tf），
 *   调度器会裁掉它（`scheduler.ts` 的 `prepare`），被裁过的 Intent 永远不写完成。
 * - **failed 第五**：所有目标序列都被 fatal / empty×3 挡死，没有可重取的窗口。
 * - **queued 在 running 之后**：一条序列事实都没有时说「在跑」是假的；但它也不该盖住
 *   上面的诊断。
 * - **live/done 最后**：覆盖已经追平（follow 是 live，once 是 done）。
 *
 * ### 两处为投影补的事实
 *
 * - `projectIntent` 的入参**没有 attempts**（保持纯函数的形状：事实由调用方解析）。
 *   但「全部序列 unavailable → failed」与 `degraded` 需要每序列的可用性，所以
 *   {@link SeriesView.blockedBy} 由读接口从 attempts 判定后填进来：它是**按 Intent**
 *   的清单（这条序列在哪些 Intent 自己的目标窗口上已被 fatal / empty×3 挡死），
 *   投影只查自己那条 id。粒度必须是 Intent —— 同一条序列对一个 Intent 可用、对另一个
 *   不可用是常态（窗口不同、重试时间不同）。
 * - `market` 是**可选**的：注册表里没有该市场就是「未注册 / 未启用」，两者在数据上
 *   是同一件事（被禁用的驱动不会出现在注册表里），所以一个检查同时覆盖。
 *
 * ### 生命周期字段
 *
 * `startedAt` 就是 `intent.createdAt`；`finishedAt` **只**来自 settlement（一次性任务的
 * 首写胜出终态），不从覆盖率推 —— 覆盖追平后仍可能有新请求要下。`detail` 先取
 * `settlement.detail`、再取最近 attempt 的 `message`；`lastAttempt` 是最近一条 attempt
 * （retry 事件不是尝试）。
 *
 * 任务卡把它聚合成判据：`startedAt` 取最小；`finishedAt` 只在**每个**成员都 done 且
 * 都有 `finishedAt` 时取最大（混合 done/running 的组没有完成时间）；`lastAttempt` 取
 * 最晚那条；`detail` 取第一条带 detail 的已结算成员，否则退回最晚 attempt 的 message。
 *
 * ### 计数口径
 *
 * - `seriesTotal` 是**请求全集**（symbol × kind × tf），包含市场不支持的组合 —— 用户请求
 *   了它们，进度就不该因为裁剪而虚高到 100%。
 * - `coveragePct` 是各序列进度的**算术平均**（0..100 取整），与前端任务卡的口径一致。
 *   「被挡死」只影响 `done` / 状态，**不**把已知的段进度清零：同一份覆盖在 Intent 与
 *   任务两处必须得到同一个百分比。
 * - `degraded` 是本 Intent 的目标序列里、`blockedBy` 命中它且目标窗口非空的条数，
 *   **任何状态都带上**，不允许被 done/running 盖掉。
 * - 这里**不含**任何 rate / ETA / backoff：那些是 `/lake/markets` 的 health 事实，
 *   投影只回答「现在是什么状态」。
 *
 * @module dsh-invest/host/lake/projections
 */

import type { AttemptOutcome } from './attempts.ts';
import type { Completion } from './completions.ts';
import type { CoverageSegment } from './coverage.ts';
import type { Intent, Selector, Target } from './intents.ts';
import type { Market } from './market.ts';
import type { Settlement } from './settlements.ts';
import { targetEnd, targetStart } from './work.ts';
import { seriesIdOf } from './paths.ts';
import { isSuppressed, type SuppressionsFile } from './suppressions.ts';
import { DATA_KINDS, type DataKind, type Timeframe } from './types.ts';
import { compareTimeframes } from '../../shared/market/time.ts';
import { wireSymbolOf } from './symbol-wire.ts';

/** Intent 的投影状态。 */
export type IntentState = 'queued' | 'running' | 'paused' | 'blocked' | 'failed' | 'done' | 'live';

/** `blocked` 的原因（只有订单/范围类问题才用 `blocked`，失败用 `failed`）。 */
export type BlockedReason = 'venue-unavailable' | 'indexing' | 'unsupported';

/**
 * 一条「谁要这条序列」的引用。
 *
 * `to` 为 `null` 表示开放终点（`latest` / `follow` 追到最新），与 spec §7.3 一致。
 */
export interface SeriesWant {
  readonly intentId: string;
  readonly from: number;
  readonly to: number | null;
  readonly target: Target['kind'];
}

/**
 * 一条序列的 wire 视图：每个 `(symbol, kind, tf)` 一行。
 *
 * `segments` 来自 `resolveCoverage`（已裁到该行的可见区间），`wantedBy` 来自 Intent
 * （once 用冻结快照，follow 用实时 selector）。`firstTs` / `lastTs` 缺席表示还没有任何数据。
 */
export interface SeriesView {
  readonly seriesId: string;
  readonly venue: string;
  readonly marketType: string;
  readonly symbol: string;
  readonly kind: DataKind;
  readonly tf: Timeframe;
  readonly firstTs?: number;
  readonly lastTs?: number;
  readonly parts: number;
  readonly tailRows: number;
  readonly bytes: number;
  readonly segments: readonly CoverageSegment[];
  readonly wantedBy: readonly SeriesWant[];
  /**
   * 「这条序列在**谁的**目标窗口上已经被挡死」：内含的 intentId 表示该 Intent 自己的
   * 目标窗口（fatal 或 empty 连续 3 次）已经全部不可取。
   *
   * 由读接口从 attempts（`blockedWindows`）按 Intent 判定后填；投影只查自己那条 id。
   * 粒度必须是 Intent 而不是序列：同一条序列可能被一个 Intent 追通了、另一个 Intent 的
   * 窗口却整段 fatal，按序列打一个布尔位会把两者混成同一个结论。缺失 = 没有任何 Intent
   * 把它挡死（`[]` 与缺失等价）。
   */
  readonly blockedBy?: readonly string[];
}

/** 一条 Intent 的 wire 视图。 */
export interface IntentView {
  readonly id: string;
  readonly venue: string;
  readonly marketType: string;
  readonly target: Target;
  readonly selector: Selector;
  readonly kinds: readonly DataKind[];
  readonly tfs: readonly Timeframe[];
  readonly createdAt: number;
  readonly state: IntentState;
  readonly reason?: BlockedReason;
  /** 本 Intent 的目标序列里被挡死（`blockedBy` 命中）且窗口非空的条数。 */
  readonly degraded: number;
  readonly seriesTotal: number;
  readonly seriesDone: number;
  readonly coveragePct: number;
  /** 只有 `latest` 追平并冻结过终点时才有。 */
  readonly resolvedTo?: number;
  /**
   * 生命周期起点 = `createdAt`。
   *
   * 与 `createdAt` 同值却仍单独给一个名字：任务是「开始运行」的时刻，而不是命令写入
   * 盘的时刻；将来调度器若延迟启动，它们会分开。
   */
  readonly startedAt: number;
  /** 只来自 settlement 事实；**不**从覆盖率推算（覆盖追平不等于没有新请求要下）。 */
  readonly finishedAt?: number;
  /** settlement.detail 优先，其次最近一次 attempt 的 message。 */
  readonly detail?: string;
  /** 该 Intent 最近一条 attempt（不是 retry 事件）。 */
  readonly lastAttempt?: AttemptSummary;
  /** 最近 60 秒内的 attempt 数（取数窗口/分钟）；没有活动时为 0。 */
  readonly attemptsPerMinute: number;
}

/**
 * 一条 attempt 的摘要：只留界面要回答「上次为什么没成」的字段。
 *
 * 不含 `seriesId`/`from`/`to`：那是「哪条序列的哪段窗口」，属于序列视图；任务卡问的是
 * 这条 Intent 最近一次尝试的结论。
 */
export interface AttemptSummary {
  readonly at: number;
  readonly outcome: AttemptOutcome;
  readonly code?: string;
  readonly message?: string;
}

/**
 * 一个标的的任务卡（wire 视图）：由同一 `(venue, marketType, symbol)` 下的 Intent 聚合。
 *
 * `to` 是**已知终点**的上界：`range` 取 `target.to`，`latest` 优先取冻结的 `resolvedTo`，
 * 开放终点（`latest` 未完成 / `follow`）用该组已知的最新数据时间兜底 —— 它不是调度目标，
 * 只是一个能画出来的事实。
 *
 * 这里**没有** `degraded`：任务级的「几条序列下不动」由前端的 F2 投影从成员 Intent /
 * 序列行自己派生（wire 形状以本接口为准，不在这里多造一个会漂移的计数）。
 */
export interface TaskView {
  readonly taskId: string;
  readonly venue: string;
  readonly marketType: string;
  readonly symbol: string;
  readonly state: IntentState;
  readonly reason?: BlockedReason;
  readonly intentIds: readonly string[];
  readonly kinds: readonly DataKind[];
  readonly tfs: readonly Timeframe[];
  readonly from: number;
  readonly to: number;
  readonly seriesTotal: number;
  readonly seriesDone: number;
  readonly coveragePct: number;
  /** 成员里最小的 `startedAt`。 */
  readonly startedAt: number;
  /**
   * 只在**每个**成员都 `done` 且都有 `finishedAt` 时取最大值。
   *
   * 混合 done/running 的组不报完成时间：一张卡只要还有成员在跑，它就没有完成。
   * 也不从覆盖率推算 —— 那会让「索引短暂读不到」把完成时间改来改去。
   */
  readonly finishedAt?: number;
  /** 第一条带 detail 的已结算成员；没有结算 detail 时退回最近一次 attempt 的 message。 */
  readonly detail?: string;
  /** 成员里 `at` 最大的那条 attempt。 */
  readonly lastAttempt?: AttemptSummary;
}

/** {@link projectIntent} 的入参：全是事实，没有任何端口。 */
export interface ProjectIntentArgs {
  readonly intent: Intent;
  /** 该 Intent 目标集合里的序列行（多给的行会被忽略）。 */
  readonly series: readonly SeriesView[];
  /** 缺失 / 未启用时传 `undefined`。 */
  readonly market?: Market;
  readonly suppressions: SuppressionsFile;
  readonly completion?: Completion;
  /** 该 Intent 的终态结算事实（`_state/invest.sqlite` 的 `settlements` 行）；缺失 = 还没结算。 */
  readonly settlement?: Settlement;
  /** 该 Intent 最近一条 attempt；缺失 = 还没有任何尝试。 */
  readonly lastAttempt?: AttemptSummary;
  /** 调用方在 `now - 60_000` 内数出的 attempt 数。 */
  readonly attemptsPerMinute?: number;
  readonly now: number;
}

/** {@link projectTasks} 的入参。 */
export interface ProjectTasksArgs {
  readonly intents: readonly IntentView[];
  readonly series: readonly SeriesView[];
}

/** 任务聚合的状态优先级（小的先赢）。`queued` 夹在 running 与 live 之间：有事实才算追平。 */
const STATE_RANK: Readonly<Record<IntentState, number>> = {
  paused: 0,
  blocked: 1,
  failed: 2,
  running: 3,
  queued: 4,
  live: 5,
  done: 6,
};

/** `blocked` 内部的原因优先级（小的先赢）。 */
const BLOCKED_REASON_RANK: Readonly<Record<BlockedReason, number>> = {
  'venue-unavailable': 0,
  indexing: 1,
  unsupported: 2,
};

/**
 * 投影一条 Intent。
 *
 * @throws TypeError `now` 不是有限数（调用方的 bug，不能折成 `unsupported`）。
 */
export function projectIntent(args: ProjectIntentArgs): IntentView {
  const { intent, series, market, suppressions, completion, settlement, lastAttempt, now } = args;
  const attemptsPerMinute = args.attemptsPerMinute ?? 0;
  if (!Number.isFinite(now)) throw new TypeError('lake: now 必须是有限数');

  const symbols = targetSymbolsOf(intent, series);
  const rows = indexRows(intent, series);
  const { specs, unsupported } = targetSpecs(intent, symbols, rows, market, completion, now);

  // 三种暂停粒度取逻辑或（`suppressions.ts` 的口径）：一次把 query 的字段给全，
  // 同一条序列上命中的是 intent / symbol / series 哪一级都不影响「暂停了」这个结论。
  const paused = isSuppressed(suppressions, { intentId: intent.id })
    || specs.some((spec) => isSuppressed(suppressions, {
      intentId: intent.id,
      venue: intent.venue,
      marketType: intent.marketType,
      symbol: spec.symbol,
      ...(spec.seriesId === undefined ? {} : { seriesId: spec.seriesId }),
    }));

  const seriesTotal = specs.length;
  const seriesDone = specs.filter((spec) => spec.done).length;
  const degraded = specs.filter((spec) => spec.unavailable).length;
  const coveragePct = seriesTotal === 0
    ? 0
    : Math.floor((specs.reduce((sum, spec) => sum + spec.progress, 0) / seriesTotal) * 100);

  const hasUnknown = specs.some((spec) => spec.unknown);
  const unindexed = specs.some((spec) => spec.unindexed);
  const allUnavailable = seriesTotal > 0 && specs.every((spec) => spec.unavailable);
  const anyFacts = specs.some((spec) => spec.hasFacts);
  const allDone = seriesTotal > 0 && seriesDone === seriesTotal;

  let state: IntentState;
  let reason: BlockedReason | undefined;
  if (paused) {
    state = 'paused';
  } else if (settlement !== undefined) {
    // 结算事实是终态：latest 全市场里少数 downgraded 标的不该让 100% 的卡继续 running。
    state = 'done';
  } else if (market === undefined) {
    state = 'blocked';
    reason = 'venue-unavailable';
  } else if (hasUnknown || unindexed) {
    state = 'blocked';
    reason = 'indexing';
  } else if (unsupported) {
    state = 'blocked';
    reason = 'unsupported';
  } else if (allUnavailable) {
    state = 'failed';
  } else if (!anyFacts) {
    state = 'queued';
  } else if (allDone) {
    state = intent.target.kind === 'follow' ? 'live' : 'done';
  } else {
    state = 'running';
  }

  const detail = detailOf(settlement, lastAttempt);
  return {
    id: intent.id,
    venue: intent.venue,
    marketType: intent.marketType,
    target: copyTarget(intent.target),
    selector: copySelector(intent.selector),
    kinds: [...intent.kinds],
    tfs: [...intent.tfs],
    createdAt: intent.createdAt,
    state,
    ...(reason === undefined ? {} : { reason }),
    degraded,
    seriesTotal,
    seriesDone,
    coveragePct,
    ...(completion === undefined ? {} : { resolvedTo: completion.resolvedTo }),
    startedAt: intent.createdAt,
    ...(settlement === undefined ? {} : { finishedAt: settlement.finishedAt }),
    ...(detail === undefined ? {} : { detail }),
    ...(lastAttempt === undefined ? {} : { lastAttempt }),
    attemptsPerMinute,
  };
}

/** 「为什么结束/上次为什么没成」：结算事实优先，其次最近一次尝试的可读原因。 */
function detailOf(
  settlement: Settlement | undefined,
  lastAttempt: AttemptSummary | undefined,
): string | undefined {
  // 已结算但没写 detail：不要拿结算前的旧 attempt 当完成原因；只有未结算时才回退。
  return settlement === undefined ? lastAttempt?.message : settlement.detail;
}

/**
 * 把 Intent 聚合成「一标的一张卡」。
 *
 * 成员来源有两处，缺一不可：
 * - Intent 自带的 selector 快照（`list` 的清单、once 的冻结快照）；
 * - 序列行的 `wantedBy`（follow 的 `all` / `rank` 每轮重解，快照可能已经过期甚至为空）。
 *
 * 输出按 `(venue, marketType, symbol)` 排序，`intentIds` 按 `createdAt` 升序 —— 同一份
 * 事实每次得到同一张列表，组件不必再做二次排序。没有 Intent 认领的孤儿序列不产生卡片。
 */
export function projectTasks(args: ProjectTasksArgs): TaskView[] {
  const { intents, series } = args;
  const byId = new Map<string, IntentView>();
  for (const intent of intents) {
    if (!byId.has(intent.id)) byId.set(intent.id, intent);
  }

  const groups = new Map<string, TaskGroup>();
  const groupOf = (venue: string, marketType: string, symbol: string): TaskGroup => {
    const taskId = taskIdOf(venue, marketType, symbol);
    const existing = groups.get(taskId);
    if (existing !== undefined) return existing;
    const created: TaskGroup = { venue, marketType, symbol, intents: [], rows: new Map() };
    groups.set(taskId, created);
    return created;
  };

  for (const intent of intents) {
    for (const symbol of new Set(intent.selector.symbols)) {
      addIntent(groupOf(intent.venue, intent.marketType, symbol), intent);
    }
  }

  for (const row of series) {
    const group = groupOf(row.venue, row.marketType, row.symbol);
    const key = kindTfKey(row.kind, row.tf);
    // 同一条序列给了两次是调用方的 bug；视图取第一条，仍然确定。
    if (!group.rows.has(key)) group.rows.set(key, row);
    for (const want of row.wantedBy) {
      const intent = byId.get(want.intentId);
      if (intent === undefined) continue;
      // 同名标的在别的市场不是同一条序列：wantedBy 只在同市场成立；kind/tf 同理。
      if (intent.venue !== row.venue || intent.marketType !== row.marketType) continue;
      if (!intent.kinds.includes(row.kind) || !intent.tfs.includes(row.tf)) continue;
      addIntent(group, intent);
    }
  }

  const tasks: TaskView[] = [];
  for (const group of groups.values()) {
    if (group.intents.length === 0) continue;
    tasks.push(taskOf(group));
  }
  return tasks.sort((left, right) =>
    compareText(left.venue, right.venue)
    || compareText(left.marketType, right.marketType)
    || compareText(left.symbol, right.symbol));
}

/** 一个任务组：同一 `(venue, marketType, symbol)` 下的 Intent 与序列行。 */
interface TaskGroup {
  readonly venue: string;
  readonly marketType: string;
  readonly symbol: string;
  readonly intents: IntentView[];
  /** `kind:tf` 的规范键 → 该序列行。 */
  readonly rows: Map<string, SeriesView>;
}

/** 一条目标序列的判定结果；`supported === false` 表示市场裁掉了它。 */
interface TargetSpec {
  readonly symbol: string;
  readonly kind: DataKind;
  readonly tf: Timeframe;
  /** 可移植路径段才能构出 id；构不出时 series 级暂停匹配不到它（它也下不了）。 */
  readonly seriesId?: string;
  readonly hasFacts: boolean;
  readonly supported: boolean;
  /** 0..1。 */
  readonly progress: number;
  readonly done: boolean;
  readonly unknown: boolean;
  readonly unindexed: boolean;
  /** 本 Intent 的非空目标窗口已被 `blockedBy` 挡死。 */
  readonly unavailable: boolean;
}

interface TargetSpecs {
  readonly specs: readonly TargetSpec[];
  /** 市场存在、但裁掉了请求的一部分（capability 或时钟）。 */
  readonly unsupported: boolean;
}

/**
 * 展开目标序列并逐条判定。
 *
 * 先看标的能不能进湖：`seriesIdOf` 会拒绝不可移植的路径段（`../`、分隔符、控制字符…），
 * 调度器的 `prepare` 也会把这些标的裁掉。冻结的 selector 快照里可能就有这种标的，
 * 不在这里标 `unsupported`，它会永远算进 `seriesTotal` 却永远下不了。follow 的
 * `all` / `rank` 不会出现这种行：能成行的标的已经过了同一条路径围栏。
 *
 * 再看市场：没有市场时只展开（`seriesTotal` 仍报请求全集），不做覆盖判断。
 * 能力过滤与时钟过滤必须与 `scheduler.ts` 的 `prepare` 同口径 —— 那边裁掉的，
 * 这里就要说 `unsupported`，否则用户会看到一条永远追不平却一直 `running` 的 Intent。
 *
 * 「不可用」（`blockedBy` 命中本 Intent）只在**非空目标窗口**上成立：空/反向区间没有
 * 可下的窗口，把一段 fatal 算到它头上会得出「failed 却 100%」的自相矛盾。
 */
function targetSpecs(
  intent: Intent,
  symbols: readonly string[],
  rows: ReadonlyMap<string, SeriesView>,
  market: Market | undefined,
  completion: Completion | undefined,
  now: number,
): TargetSpecs {
  const specs: TargetSpec[] = [];
  let unsupported = false;

  for (const symbol of symbols) {
    for (const kind of intent.kinds) {
      for (const tf of intent.tfs) {
        const row = rows.get(seriesKeyOf(symbol, kind, tf));
        const hasFacts = row !== undefined && seriesHasFacts(row);
        const seriesId = seriesIdIfPortable(intent, symbol, kind, tf);
        // 粒度是 Intent：同一条序列对别的 Intent 可用，不代表对本 Intent 可用。
        const blockedHere = row?.blockedBy?.includes(intent.id) === true;
        const base = {
          symbol,
          kind,
          tf,
          hasFacts,
          ...(seriesId === undefined ? {} : { seriesId }),
        };
        const unsupportedSpec: TargetSpec = {
          ...base,
          supported: false,
          progress: 0,
          done: false,
          unknown: false,
          unindexed: false,
          unavailable: false,
        };

        if (seriesId === undefined) {
          // 不可移植的路径段：构不出 seriesId 的标的，湖里也建不出目录。
          unsupported = true;
          specs.push(unsupportedSpec);
          continue;
        }
        if (market === undefined) {
          specs.push(unsupportedSpec);
          continue;
        }
        if (!market.kinds.includes(kind) || !market.timeframes.includes(tf)) {
          unsupported = true;
          specs.push(unsupportedSpec);
          continue;
        }
        let to: number;
        try {
          to = targetEnd(intent, market, completion, now, tf);
        } catch {
          unsupported = true;
          specs.push(unsupportedSpec);
          continue;
        }

        const from = targetStart(intent, market, tf);
        if (to < from) {
          // 空 / 反向区间：没有可下的窗口，覆盖按完成算，也**不**把 blockedBy 算成不可用
          // （否则会出现「failed 却 100%」）；一条事实都没有时上层仍报 queued。
          specs.push({
            ...base,
            supported: true,
            unavailable: false,
            progress: 1,
            done: true,
            unknown: false,
            unindexed: false,
          });
          continue;
        }
        const unavailable = blockedHere;
        if (row === undefined || !hasFacts) {
          // 还没有任何数据事实：不是「索引缺失」，只是还没下过。被挡死时仍然算不可用：
          // 「这个标的根本下不动」正是 failed 要说的事。
          specs.push({
            ...base,
            supported: true,
            unavailable,
            progress: 0,
            done: false,
            unknown: false,
            unindexed: false,
          });
          continue;
        }
        if (row.segments.length === 0) {
          // 有数据但没有覆盖索引：任何 missing / done 的判断都是编的。
          specs.push({
            ...base,
            supported: true,
            unavailable,
            progress: 0,
            done: false,
            unknown: false,
            unindexed: true,
          });
          continue;
        }

        const summary = summarizeCoverage(row.segments, { from, to });
        specs.push({
          ...base,
          supported: true,
          unavailable,
          progress: summary.progress,
          done: !summary.unknown && !summary.missing && !unavailable && summary.progress >= 1,
          unknown: summary.unknown,
          unindexed: false,
        });
      }
    }
  }

  return { specs, unsupported };
}

/** 一次覆盖判定的摘要。 */
interface CoverageSummary {
  /** 0..1，已覆盖（含 verified-empty / closed）的时长占比。 */
  readonly progress: number;
  readonly unknown: boolean;
  readonly missing: boolean;
}

/**
 * 把 `resolveCoverage` 的段裁到目标区间再摘要。
 *
 * **前提：`segments` 是覆盖解析器对同一区间的划分（tiling）** —— `resolveCoverage` 的
 * 输出满足它：段已排序、互不重叠、恰好相邻，整段加起来正好盖满查询区间。若调用方给来
 * 重叠的段，同一段时间会被算两次（结果只被 `Math.min(1, …)` 夹住，不会 > 100%，但那时
 * 它已经不是「覆盖率」了）。
 *
 * 闭整数区间的长度是 `to - from + 1`（毫秒点），分母同样是 `span + 1`。按 `to - from`
 * 求和会在每条相邻边界上少算 1ms，一个已经下完的任务永远停在 99%。
 */
function summarizeCoverage(
  segments: readonly CoverageSegment[],
  range: { readonly from: number; readonly to: number },
): CoverageSummary {
  const span = range.to - range.from;
  let progressMs = 0;
  let unknown = false;
  let missing = false;
  for (const segment of segments) {
    const from = Math.max(segment.from, range.from);
    const to = Math.min(segment.to, range.to);
    if (from > to) continue;
    if (segment.status === 'unknown') unknown = true;
    else if (segment.status === 'missing') missing = true;
    else if (isCoveredStatus(segment.status)) progressMs += to - from + 1;
  }
  const progress = span <= 0
    ? (unknown || missing ? 0 : 1)
    : Math.min(1, Math.max(0, progressMs / (span + 1)));
  return { progress, unknown, missing };
}


/**
 * 目标标的：Intent 自带的 selector 快照 + 序列行 `wantedBy` 里的补充。
 *
 * follow 的 `all` / `rank` 每轮重新解析 selector，Intent 里那份快照可能还是创建时的空集
 * （或已过期）；读接口按实时 selector 展开的行带着 `wantedBy`，是更鲜的事实。
 */
function targetSymbolsOf(intent: Intent, series: readonly SeriesView[]): string[] {
  const symbols: string[] = [];
  const seen = new Set<string>();
  const add = (symbol: string): void => {
    if (seen.has(symbol)) return;
    seen.add(symbol);
    symbols.push(symbol);
  };
  for (const symbol of intent.selector.symbols) add(symbol);
  for (const row of series) {
    if (row.venue !== intent.venue || row.marketType !== intent.marketType) continue;
    // 只认该 Intent 真请求过的 kind/tf：另一条序列顺手带上的 wantedBy 不该扩张目标集合。
    if (!intent.kinds.includes(row.kind) || !intent.tfs.includes(row.tf)) continue;
    if (!row.wantedBy.some((want) => want.intentId === intent.id)) continue;
    add(row.symbol);
  }
  return symbols;
}

/** 只收该 Intent 目标集合里、且属于它自己市场的行；`(symbol, kind, tf)` 重复时取第一条。 */
function indexRows(intent: Intent, series: readonly SeriesView[]): Map<string, SeriesView> {
  const rows = new Map<string, SeriesView>();
  for (const row of series) {
    if (row.venue !== intent.venue || row.marketType !== intent.marketType) continue;
    if (!intent.kinds.includes(row.kind) || !intent.tfs.includes(row.tf)) continue;
    const key = seriesKeyOf(row.symbol, row.kind, row.tf);
    if (!rows.has(key)) rows.set(key, row);
  }
  return rows;
}

/** 序列键：`JSON.stringify` 而不是分隔符拼接（标的可能含分隔符，见 suppressions 的 scopeKey）。 */
function seriesKeyOf(symbol: string, kind: DataKind, tf: Timeframe): string {
  return JSON.stringify([symbol, kind, tf]);
}

/** 任务组的序列键：组已经限定 symbol，只剩 `(kind, tf)`。 */
function kindTfKey(kind: DataKind, tf: Timeframe): string {
  return JSON.stringify([kind, tf]);
}

/** 可移植路径段才能构出 `seriesId`；构不出时返回 `undefined`（而不是让整个投影抛）。 */
function seriesIdIfPortable(
  intent: Intent,
  symbol: string,
  kind: DataKind,
  tf: Timeframe,
): string | undefined {
  try {
    return seriesIdOf({
      venue: intent.venue,
      marketType: intent.marketType,
      symbol,
      kind,
      tf,
    });
  } catch {
    return undefined;
  }
}

/**
 * 一条序列有没有（可判定的）覆盖事实。
 *
 * 三条来源：part / tail / 首末时间戳是数据事实；非 `missing` 的段是覆盖事实 ——
 * 一条核对行可以把整段标成 `verified-empty` / `closed`（Task 14），那说明「确认这里
 * 没有数据」，不是「还没下过」。反过来，空目录的 `resolveCoverage` 只返回全 missing，
 * 那仍然是「没下过」，不是「索引坏了」。
 */
function seriesHasFacts(row: SeriesView): boolean {
  return row.parts > 0
    || row.tailRows > 0
    || row.firstTs !== undefined
    || row.lastTs !== undefined
    || row.segments.some((segment) => segment.status !== 'missing');
}

/** `verified-empty` / `closed` 是核对过的空档，不是缺口。 */
function isCoveredStatus(status: CoverageSegment['status']): boolean {
  return status === 'covered' || status === 'verified-empty' || status === 'closed';
}

/** 任务卡一条序列的判定：进度（0..1）与是否完成。 */
interface RowCoverage {
  readonly done: boolean;
  readonly progress: number;
}

/**
 * 任务卡的一条序列进度：没有目标区间可用，只能按该行 segments 自己的可见区间算。
 *
 * 进度始终来自段（与 `projectIntent` 同一口径）；「被挡死」只关掉 `done` —— 一旦某个
 * 成员 Intent 的窗口被 `blockedBy` 标死，这条序列对这张卡就不是完成态，但它已经下到的
 * 那部分仍然是进度，不能清零（否则任务卡与 Intent 的百分比会自相矛盾）。
 */
function rowCoverage(row: SeriesView | undefined, intentIds: ReadonlySet<string>): RowCoverage {
  if (row === undefined || !seriesHasFacts(row)) return { done: false, progress: 0 };
  if (row.segments.length === 0) return { done: false, progress: 0 };

  let from = Number.POSITIVE_INFINITY;
  let to = Number.NEGATIVE_INFINITY;
  let progressMs = 0;
  let incomplete = false;
  for (const segment of row.segments) {
    from = Math.min(from, segment.from);
    to = Math.max(to, segment.to);
    if (segment.status === 'missing' || segment.status === 'unknown') incomplete = true;
    // 闭整数区间按毫秒点计数：与 `summarizeCoverage` 同一口径，否则相邻边界各丢 1ms。
    else if (isCoveredStatus(segment.status)) progressMs += segment.to - segment.from + 1;
  }
  const span = to - from;
  const progress = span <= 0
    ? (incomplete ? 0 : 1)
    : Math.min(1, Math.max(0, progressMs / (span + 1)));
  const blocked = row.blockedBy?.some((intentId) => intentIds.has(intentId)) === true;
  return { done: !incomplete && progress >= 1 && !blocked, progress };
}

function taskOf(group: TaskGroup): TaskView {
  const intents = [...group.intents].sort(compareIntents);
  const state = highestState(intents);
  const reason = state === 'blocked' ? highestReason(intents) : undefined;

  const kinds = DATA_KINDS.filter((kind) => intents.some((intent) => intent.kinds.includes(kind)));
  const tfs = [...new Set(intents.flatMap((intent) => intent.tfs))].sort(compareTimeframes);

  // 该标的被请求过的序列集合取并集：两条 Intent 要同一条序列时只算一条。
  const combos = new Map<string, { readonly kind: DataKind; readonly tf: Timeframe }>();
  for (const intent of intents) {
    for (const kind of intent.kinds) {
      for (const tf of intent.tfs) {
        const key = kindTfKey(kind, tf);
        if (!combos.has(key)) combos.set(key, { kind, tf });
      }
    }
  }

  // `blockedBy` 里只有成员 Intent 命中时才关掉 done：别的 Intent 的 fatal 与这张卡无关。
  const intentIds = new Set(intents.map((intent) => intent.id));
  let seriesDone = 0;
  let progress = 0;
  for (const [key] of combos) {
    const coverage = rowCoverage(group.rows.get(key), intentIds);
    if (coverage.done) seriesDone += 1;
    progress += coverage.progress;
  }

  const from = intents.reduce(
    (min, intent) => Math.min(min, intent.target.from),
    Number.POSITIVE_INFINITY,
  );
  let to = from;
  for (const intent of intents) {
    if (intent.target.kind === 'range') to = Math.max(to, intent.target.to);
    if (intent.resolvedTo !== undefined) to = Math.max(to, intent.resolvedTo);
  }
  for (const key of combos.keys()) {
    const lastTs = group.rows.get(key)?.lastTs;
    if (lastTs !== undefined) to = Math.max(to, lastTs);
  }

  const seriesTotal = combos.size;
  const lastAttempt = lastAttemptOf(intents);
  const finishedAt = finishedAtOf(intents);
  const detail = taskDetailOf(intents, lastAttempt);
  return {
    taskId: taskIdOf(group.venue, group.marketType, group.symbol),
    venue: group.venue,
    marketType: group.marketType,
    symbol: group.symbol,
    state,
    ...(reason === undefined ? {} : { reason }),
    intentIds: intents.map((intent) => intent.id),
    kinds: [...kinds],
    tfs: [...tfs],
    from,
    to,
    seriesTotal,
    seriesDone,
    coveragePct: seriesTotal === 0 ? 0 : Math.floor((progress / seriesTotal) * 100),
    startedAt: startedAtOf(intents),
    ...(finishedAt === undefined ? {} : { finishedAt }),
    ...(detail === undefined ? {} : { detail }),
    ...(lastAttempt === undefined ? {} : { lastAttempt }),
  };
}

/** 任务开始时刻 = 成员里最早的那条命令（`intents` 非空由调用方保证）。 */
function startedAtOf(intents: readonly IntentView[]): number {
  let startedAt = Number.POSITIVE_INFINITY;
  for (const intent of intents) startedAt = Math.min(startedAt, intent.startedAt);
  return startedAt;
}

/** 只有每个成员都 done 且都有 finishedAt 才算完成；取最大值（最后一条完成）。 */
function finishedAtOf(intents: readonly IntentView[]): number | undefined {
  let finishedAt: number | undefined;
  for (const intent of intents) {
    if (intent.state !== 'done' || intent.finishedAt === undefined) return undefined;
    finishedAt = finishedAt === undefined ? intent.finishedAt : Math.max(finishedAt, intent.finishedAt);
  }
  return finishedAt;
}

/** 成员里 `at` 最大的那条 attempt；同 `at` 保留先出现的（入参已按 createdAt 排好）。 */
function lastAttemptOf(intents: readonly IntentView[]): AttemptSummary | undefined {
  let latest: AttemptSummary | undefined;
  for (const intent of intents) {
    const attempt = intent.lastAttempt;
    if (attempt === undefined) continue;
    if (latest === undefined || attempt.at > latest.at) latest = attempt;
  }
  return latest;
}

/** 第一条带 detail 的已结算成员；没有结算 detail 时退回最晚那次尝试的 message。 */
function taskDetailOf(
  intents: readonly IntentView[],
  lastAttempt: AttemptSummary | undefined,
): string | undefined {
  for (const intent of intents) {
    if (intent.finishedAt !== undefined && intent.detail !== undefined) return intent.detail;
  }
  // 全部已结算且都没有 detail：完成原因就是「完成」，不要回退到旧的失败文案。
  if (intents.every((intent) => intent.finishedAt !== undefined)) return undefined;
  return lastAttempt?.message;
}

function addIntent(group: TaskGroup, intent: IntentView): void {
  // 同 id 的 Intent 只算一条（重复入参是调用方的 bug，视图仍须确定）。
  if (group.intents.some((member) => member.id === intent.id)) return;
  group.intents.push(intent);
}

function highestState(intents: readonly IntentView[]): IntentState {
  let best: IntentState = 'done';
  let bestRank = STATE_RANK.done;
  for (const intent of intents) {
    const rank = STATE_RANK[intent.state];
    if (rank < bestRank) {
      best = intent.state;
      bestRank = rank;
    }
  }
  return best;
}

/** `blocked` 里哪条原因先报：与 `projectIntent` 的优先级同一顺序。 */
function highestReason(intents: readonly IntentView[]): BlockedReason | undefined {
  let best: BlockedReason | undefined;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const intent of intents) {
    if (intent.state !== 'blocked' || intent.reason === undefined) continue;
    const rank = BLOCKED_REASON_RANK[intent.reason];
    if (rank < bestRank) {
      best = intent.reason;
      bestRank = rank;
    }
  }
  return best;
}

function compareIntents(left: IntentView, right: IntentView): number {
  return left.createdAt - right.createdAt || compareText(left.id, right.id);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function taskIdOf(venue: string, marketType: string, symbol: string): string {
  return `task:${venue}:${marketType}:${symbol}`;
}

/** 视图不能把内部可变引用交给调用方：target / selector 各复制一份。 */
function copyTarget(target: Target): Target {
  return target.kind === 'range'
    ? { kind: 'range', from: target.from, to: target.to }
    : { kind: target.kind, from: target.from };
}

function copySelector(selector: Selector): Selector {
  // wire 视图给原始写法；Intent 里存的是湖内路径安全写法。
  return {
    kind: selector.kind,
    symbols: selector.symbols.map(wireSymbolOf),
    ...(selector.rank === undefined ? {} : { rank: selector.rank }),
    frozen: selector.frozen,
    ...(selector.resolvedAt === undefined ? {} : { resolvedAt: selector.resolvedAt }),
  };
}
