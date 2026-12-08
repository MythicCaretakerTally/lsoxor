// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 建 Intent 前的去重/合并决策（纯函数，不读写盘）。
 *
 * 同一个执行器上反复点「补齐缺口」会留下大量窗口重叠的 Intent：数据本身按 series
 * 共享（覆盖判定已经防了重复取数），但每条 Intent 都占规划预算与队列份额。这里
 * 在建之前先看已有 Intent：
 *
 *  · **包含**（已有窗口盖住新窗口、标的又是超集）→ 直接复用已有的 id，不建新的；
 *    已 done 的也算 —— 数据已经在了，没必要再排一次队。
 *  · 其它情况（窗口更大/只是重叠、标的更多、不同 action）→ 建新 Intent。
 *    扩展一条已有 Intent 的窗口会和它同一时刻的结算竞态（结算按旧窗口写 done，
 *    窗口却已经变大），宁可新建；序列覆盖仍然共享，不会重复取数。
 *
 * 只看**未暂停**的 Intent：把新请求并进一条被用户暂停的任务会把它藏起来。
 *
 * @module dsh-invest/host/lake/dedupe
 */

import type { Intent, Selector, Target } from './intents.ts';
import type { DataKind, Timeframe } from './types.ts';

/** 新请求的归一形状（selector 已解析成 symbols）。 */
export interface DedupeRequest {
  readonly venue: string;
  readonly marketType: string;
  readonly kinds: readonly DataKind[];
  readonly tfs: readonly Timeframe[];
  readonly target: Target;
  readonly symbols: readonly string[];
}

/** 已有事实：已结算 done、Intent 级暂停、当前时刻。 */
export interface DedupeFacts {
  readonly doneIds: ReadonlySet<string>;
  readonly suppressedIds: ReadonlySet<string>;
  /** 当前时刻（毫秒）；用来判断旧任务是否还值得合并。 */
  readonly now: number;
  /**
   * 非 done 的旧 Intent 超过这个年龄就不再作为合并目标；缺省 24 小时。
   *
   * 活湖里躺着几百条历史任务（有 done 的、有 400 卡住的、有几天没动的）：
   * 新请求若并进一条卡住的旧 Intent，会被它一起卡住。近期任务才可信。
   */
  readonly maxReuseAgeMs?: number;
}

/** 去重决策。 */
export type DedupeDecision =
  | { readonly kind: 'reuse'; readonly intent: Intent }
  | { readonly kind: 'create' };

function sameSet<T>(left: readonly T[], right: readonly T[]): boolean {
  if (left.length !== right.length) return false;
  const set = new Set(right);
  return left.every((value) => set.has(value));
}

function coversSymbols(existing: readonly string[], requested: readonly string[]): boolean {
  if (existing.length < requested.length) return false;
  const set = new Set(existing);
  return requested.every((symbol) => set.has(symbol));
}

function containsWindow(existing: Target, requested: Target): boolean {
  if (existing.kind !== requested.kind) return false;
  if (existing.kind === 'range' && requested.kind === 'range') {
    return existing.from <= requested.from && existing.to >= requested.to;
  }
  // latest / follow：已有任务从更早（或同一起点）开始，新请求要的区间被它包住。
  return existing.from <= requested.from;
}

/**
 * 选一条可复用的 Intent。
 * @param intents - 当前全部 Intent（任意顺序；内部按创建时间从旧到新选，结果稳定）。
 * @param request - 新请求。
 * @param facts - done / 暂停事实。
 * @returns 复用、合并（返回并集 target）或新建。
 */
export function dedupeIntent(
  intents: readonly Intent[],
  request: DedupeRequest,
  facts: DedupeFacts,
): DedupeDecision {
  const maxAge = facts.maxReuseAgeMs ?? 24 * 3_600_000;
  const ordered = [...intents].sort((left, right) => left.createdAt - right.createdAt);
  const candidates = ordered.filter((intent) => (
    intent.venue === request.venue
    && intent.marketType === request.marketType
    && sameSet(intent.kinds, request.kinds)
    && sameSet(intent.tfs, request.tfs)
    && !facts.suppressedIds.has(intent.id)
    // done 的旧任务可以复用（数据已经在了）；未完成的旧任务只信最近 24 小时。
    && (facts.doneIds.has(intent.id) || facts.now - intent.createdAt <= maxAge)
  ));

  // 第一优先级：包含（含已 done）—— 一次盘都不用下。
  for (const intent of candidates) {
    if (intent.target.kind !== request.target.kind) continue;
    if (!coversSymbols(intent.selector.symbols, request.symbols)) continue;
    if (!containsWindow(intent.target, request.target)) continue;
    return { kind: 'reuse', intent };
  }

  return { kind: 'create' };
}
