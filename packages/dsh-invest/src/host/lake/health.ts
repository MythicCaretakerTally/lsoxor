// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 市场运行时健康：只从**已落盘的事实**算，不持有内存状态。
 *
 * 旧 syncer（`sync.ts`）下线后，`/lake/markets` 与 `/lake/status` 的 health 不能再读
 * 一份内存里的同步器状态。这里用调度器**写下的事实**重算同一组字段：
 *
 * - `pendingJobs` 只数**一次性 Intent**（range/latest）里还没完成的部分：latest 以
 *   completion 为准，range 由调用方用覆盖事实判定（`done`）。follow 永远不算待办 ——
 *   它没有终点，数进去会让每个订阅市场永远显示「回补中」。已经完成的一次性 Intent
 *   同理不数（否则状态永远停在 `backfilling`）。
 * - `lastClosedBar` 取**最粗**（最晚）的那个周期的收盘：它是「这个市场的数据新鲜到
 *   哪儿」的口径；取最小会把 1d 市场的滞后放大成 12–36 小时。调度器算 latest 终点时
 *   取最小，那是另一件事，别混。
 * - `rateLimitedUntil` 恒 `null`：调度器的退避只在自己的进程内存里，没有落盘真源。
 *   编一个数比承认「不知道」更糟 —— 那条退避到点后自己就消失了。
 * - `lastError` 报驱动给的可读原因（`message`），不是 errno 码（`ENOTFOUND` 对用户没有
 *   意义）；老日志没有 message 时退回 code。
 *
 * ⚠️ 这个快照**最多可能旧 2 秒**（`index.ts` 的 `currentHealth` 有 TTL）：刚暂停/刚新建
 * Intent 时界面可能还显示上一拍的状态。为这点延迟去每次轮询重扫尝试日志不划算；要即时
 * 反馈的写操作自己回包（POST/PATCH 的响应带最新视图）。
 *
 * @module dsh-invest/host/lake/health
 */

import { isTransientFailureCode, type AttemptEvent } from './attempts.ts';
import type { CompletionsFile } from './completions.ts';
import type { Intent, IntentsFile } from './intents.ts';
import { lastClosedBar, type Market } from './market.ts';
import { marketKeyOf } from './paths.ts';
import type { SuppressionsFile } from './suppressions.ts';

/** 与旧 `SyncStatus['state']` 同一取值集合（客户端只认这几个）。 */
export type MarketState = 'idle' | 'backfilling' | 'live' | 'paused' | 'error';

/** 一个市场的运行时健康。 */
export interface MarketHealth {
  readonly state: MarketState;
  readonly readOnly: boolean;
  readonly lastClosedBar: number | null;
  readonly lagMs: number | null;
  readonly pendingJobs: number;
  readonly rateLimitedUntil: number | null;
  readonly lastError: string | null;
}

/** 算健康所需的事实（一次读齐，避免每个市场各读一遍大文件）。 */
export interface HealthFacts {
  readonly intents: IntentsFile;
  readonly suppressions: SuppressionsFile;
  readonly completions: CompletionsFile;
  readonly attempts: readonly AttemptEvent[];
  readonly readOnly: boolean;
  readonly now: number;
  /**
   * 已完成的一次性 Intent。latest 由 completion 判定；range 只能由覆盖事实判定，
   * 所以由调用方算好传进来（`health.ts` 不读 parquet）。
   */
  readonly done?: ReadonlySet<string>;
}

/** 最近一次错误在多久内仍然算「错误」（之后按新一轮取数的结果重新判）。 */
const ERROR_WINDOW_MS = 10 * 60_000;

interface MarketRef {
  readonly venue: string;
  readonly marketType: string;
  readonly market?: Market;
}

/**
 * 这条 Intent 在市场当前能力下**一件活都干不了**。
 *
 * 判据与调度器 `prepare()` 的裁剪一致：kinds 和 tfs 各自至少要有一条能被市场接受，
 * 否则它会被每一拍跳过、永远不写完成。健康与安装状态必须把它当成已结算，否则一条
 * 1m Intent 打到一个只有 1d 的市场，会让这个市场永远显示「回补中」。
 *
 * 市场未知时返回 false：「没注册」是 venue-unavailable，不是这里判定的不可执行。
 * @param intent - 待判定的 Intent（只读 kinds/tfs）。
 * @param market - 市场能力；缺省/未注册时不判定。
 * @returns 一件活都干不了时为 true。
 */
export function impossibleForMarket(
  intent: Pick<Intent, 'kinds' | 'tfs'>,
  market: Market | undefined,
): boolean {
  if (market === undefined) return false;
  return !intent.kinds.some((kind) => market.kinds.includes(kind))
    || !intent.tfs.some((tf) => market.timeframes.includes(tf));
}

interface ErrorEvent {
  readonly at: number;
  readonly code?: string;
  readonly message?: string;
}

/** `venue:marketType` → 最近一次「该序列最后一次尝试就是 error」的记录。 */
type ErrorIndex = ReadonlyMap<string, ErrorEvent>;

/**
 * 一个市场的健康快照。
 * @param facts - 已读齐的事实。
 * @param ref - 市场身份与能力（没有能力也算，只是 `lastClosedBar` 为 `null`）。
 * @param errors - {@link healthMap} 的结果索引；单独调用时缺省现扫一次。
 * @returns health 各字段。
 */
export function healthOfMarket(
  facts: HealthFacts,
  ref: MarketRef,
  errors: ErrorIndex = buildErrorIndex(facts.attempts),
): MarketHealth {
  const intents = facts.intents.intents.filter(
    (intent) => intent.venue === ref.venue && intent.marketType === ref.marketType,
  );
  const paused = new Set(
    facts.suppressions.items
      .filter((item) => item.scope.kind === 'intent')
      .map((item) => (item.scope as { readonly intentId: string }).intentId),
  );
  const done = facts.done ?? new Set<string>();
  const active = intents.filter((intent) => !paused.has(intent.id));
  const pending = active.filter((intent) => intent.target.kind !== 'follow' && !done.has(intent.id));
  const lastError = errors.get(marketKeyOf(ref.venue, ref.marketType));
  const recentlyFailed = lastError !== undefined && lastError.at >= facts.now - ERROR_WINDOW_MS;

  let state: MarketState;
  if (recentlyFailed) state = 'error';
  else if (intents.length > 0 && active.length === 0) state = 'paused';
  else if (pending.length > 0) state = 'backfilling';
  else if (active.some((intent) => intent.target.kind === 'follow')) state = 'live';
  else state = 'idle';

  const lastClosed = lastClosedBarOf(ref.market, facts.now);
  return {
    state,
    readOnly: facts.readOnly,
    lastClosedBar: lastClosed,
    lagMs: lastClosed === null ? null : facts.now - lastClosed,
    pendingJobs: pending.length,
    rateLimitedUntil: null,
    lastError: lastError?.message ?? lastError?.code ?? null,
  };
}

/** 一次算完一组市场；键是 `venue:marketType`（与调度器的 marketKey 同口径）。 */
export function healthMap(
  facts: HealthFacts,
  refs: readonly MarketRef[],
): Map<string, MarketHealth> {
  const errors = buildErrorIndex(facts.attempts);
  const map = new Map<string, MarketHealth>();
  for (const ref of refs) map.set(marketKeyOf(ref.venue, ref.marketType), healthOfMarket(facts, ref, errors));
  return map;
}

/**
 * 尝试日志 → 每个市场「最后一次尝试仍是 error」的那条。
 *
 * 按**序列**取最后一条事件再判：同一市场里 A 序列失败、B 序列成功，不能让 A 的旧错误
 * 一直挂在这个市场头上。只扫一遍日志，所有市场共用。
 */
function buildErrorIndex(attempts: readonly AttemptEvent[]): ErrorIndex {
  const latest = new Map<string, { at: number; outcome: string; venue?: string; marketType?: string; code?: string; message?: string }>();
  for (const event of attempts) {
    if (event.type !== 'attempt') continue;
    // 核心出站层的暂时性失败不是「这个市场坏了」：历史误写不该一直挂在卡片上。
    if (event.outcome === 'error' && isTransientFailureCode(event.code)) continue;
    const previous = latest.get(event.seriesId);
    if (previous === undefined || event.at >= previous.at) {
      latest.set(event.seriesId, {
        at: event.at,
        outcome: event.outcome,
        ...(event.venue === undefined ? {} : { venue: event.venue }),
        ...(event.marketType === undefined ? {} : { marketType: event.marketType }),
        ...(event.code === undefined ? {} : { code: event.code }),
        ...(event.message === undefined ? {} : { message: event.message }),
      });
    }
  }
  const byMarket = new Map<string, ErrorEvent>();
  for (const event of latest.values()) {
    /*
     * error 不再新写（只进日志）；fatal 现在记成带 code 的 empty。两者都要能说清
     * 「这个市场最近为什么取不到数据」，而普通无 code 的 empty 只是「这段没有 bar」。
     */
    const failed = event.outcome === 'error' || (event.outcome === 'empty' && event.code !== undefined);
    if (!failed) continue;
    if (event.venue === undefined || event.marketType === undefined) continue;
    const marketKey = marketKeyOf(event.venue, event.marketType);
    const previous = byMarket.get(marketKey);
    if (previous === undefined || event.at > previous.at) {
      byMarket.set(marketKey, {
        at: event.at,
        ...(event.code === undefined ? {} : { code: event.code }),
        ...(event.message === undefined ? {} : { message: event.message }),
      });
    }
  }
  return byMarket;
}

/**
 * 市场所有周期里**最晚**的那根已收盘 bar：数据新鲜度的口径。
 *
 * `lastClosedBar` 对「session 装不下这个 tf」会抛；这里逐个 try，全不行就如实 `null`。
 */
function lastClosedBarOf(market: Market | undefined, now: number): number | null {
  if (market === undefined) return null;
  let latest: number | undefined;
  for (const tf of market.timeframes) {
    try {
      const at = lastClosedBar(market, tf, now);
      if (latest === undefined || at > latest) latest = at;
    } catch {
      // 这个周期算不出来：跳过，不让一个周期把整行打成 null。
    }
  }
  return latest ?? null;
}
