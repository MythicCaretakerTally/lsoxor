/**
 * agent 订阅的准入面：哪些 kind / dataset 能被 agent 订。
 *
 * 决定的是**通道**，不是通道里的事件 —— 通道进得来，里面每一条都是推给 agent 的
 * 东西。所以这里只放两种：
 *
 *  1. **行情**：`bars` / `ticker` / `orderbook` / `trades` / … 不在会话日志上，
 *     订了也不回灌；
 *  2. **宿主主动推的**：dataset `session-signals`（trigger/fired）与
 *     `session-execution-events`（自己单子的成交提示，100ms 合并）。
 *
 * 整本日志与页面投影（`exec-view` / `exec-journal` / `exec-equity`、dataset
 * `session-view` / `session-journal`）不给 agent：帧跟着每一次 append 变化，也包括
 * 本次投递自己写下的 `inject/*`，订了就是「投递唤醒投递」。agent 要事实读
 * `executor.snapshot`，要信号订 `session-signals`。
 *
 * 页面走 mux 连接，不经过这里，仍然能看到完整日志（含 inject 与 action 行）。
 *
 * 新增 kind / dataset 必须在两张表里表态：`tests/host/trading/wake-policy.spec.ts`
 * 会逐个比对目录。
 *
 * @module dsh-invest/host/trading/wake-policy
 */

import {
  SESSION_EXECUTION_EVENTS_DATASET_ID,
  SESSION_JOURNAL_DATASET_ID,
  SESSION_LIST_DATASET_ID,
  SESSION_SIGNALS_DATASET_ID,
  SESSION_VIEW_DATASET_ID,
} from '../../shared/invest/session.ts';
import type { KindId } from '../../shared/mux/wire.ts';
import { EXECUTOR_KIND_IDS, type ExecutorKindId } from '../mux/kinds/executor.ts';

/** 执行会话 kind 的 agent 准入；`Record<ExecutorKindId, …>` 让新增 kind 编译期就要求表态。 */
export const AGENT_KIND_DECISIONS: Readonly<Record<ExecutorKindId, 'allow' | 'deny'>> = {
  'exec-view': 'deny',
  'exec-journal': 'deny',
  'exec-equity': 'deny',
};

/** 执行会话 dataset 的 agent 准入；只有推面与列表给 agent，日志与视图都不给。 */
export const AGENT_DATASET_DECISIONS = {
  [SESSION_VIEW_DATASET_ID]: 'deny',
  [SESSION_JOURNAL_DATASET_ID]: 'deny',
  [SESSION_SIGNALS_DATASET_ID]: 'allow',
  [SESSION_EXECUTION_EVENTS_DATASET_ID]: 'allow',
  [SESSION_LIST_DATASET_ID]: 'allow',
} as const;

const EXECUTOR_KINDS: ReadonlySet<string> = new Set(EXECUTOR_KIND_IDS);

function isExecutorKind(kind: KindId): kind is ExecutorKindId {
  return EXECUTOR_KINDS.has(kind);
}

/**
 * 高频行情通道：agent 不能订。
 *
 * 一帧只在那一刻有意义，而 agent 的消费单位是一轮模型调用 —— 两个频率差两个数量级。
 * 2026-12-07 桌面版就崩在一条订阅了 binance 盘口的 agent 会话上：上游每秒多次推送，
 * agent 追不上，两万多条注入堆在它的 inbox 里（host 的 JS heap 到 3.9GB 后 OOM）。
 * 要看行情就订 `bars`（按根推送）；盘口/逐笔由页面消费。
 */
export const AGENT_DENIED_MARKET_KINDS = [
  'orderbook', 'ticker', 'trades', 'markPrice', 'fundingRate', 'liquidations', 'bidsAsks', 'quotes',
] as const satisfies readonly KindId[];

const DENIED_MARKET: ReadonlySet<string> = new Set(AGENT_DENIED_MARKET_KINDS);

/**
 * 这个通道能不能给 agent 订（只看 kind，不看 key）。
 * @param kind - 已校验的 kind id。
 * @returns false 表示 agent 的订阅动作不该列出它。
 */
export function agentKindAllowed(kind: KindId): boolean {
  if (isExecutorKind(kind)) return AGENT_KIND_DECISIONS[kind] !== 'deny';
  return !DENIED_MARKET.has(kind);
}

/**
 * agent 订阅端口的准入：返回说明即拒绝，`undefined` 表示放行。
 * @param kind - 已校验的 kind id。
 * @param key - 客户端给的原始 key（dataset 只在对象里看 `dataset`）。
 * @returns 拒绝原因；放行时 undefined。
 */
export function agentDenyOf(kind: KindId, key: unknown): string | undefined {
  if (DENIED_MARKET.has(kind)) {
    return `${kind} 是每秒多次的推送，agent 的消费是一轮模型调用；订了只会把消息堆在 inbox 里。改订 bars（按根推送），盘口交给页面`;
  }
  if (isExecutorKind(kind) && AGENT_KIND_DECISIONS[kind] === 'deny') {
    return '执行会话的视图与日志是页面/排障面；agent 请用 executor.snapshot，信号订 dsh-invest:session-signals';
  }
  if (kind !== 'dataset') return undefined;
  const dataset = key !== null && typeof key === 'object'
    ? (key as { dataset?: unknown }).dataset
    : undefined;
  if (typeof dataset !== 'string') return undefined;
  const decision = AGENT_DATASET_DECISIONS[dataset as keyof typeof AGENT_DATASET_DECISIONS];
  if (decision !== 'deny') return undefined;
  return dataset === SESSION_JOURNAL_DATASET_ID
    ? 'session-journal 是整本日志；agent 请用 executor.snapshot，信号订 dsh-invest:session-signals'
    : 'session-view 是页面投影；agent 请用 executor.snapshot';
}
