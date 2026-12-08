// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易工作区的纯视图模型。
 *
 * 一个策略 = 「多条 Executor Session + 一个会话挂载点」;它用过的账户从 Executor Session 反查,不是策略的属性
 * (18 §2.3)。把投影放在这里而不是组件里,是为了让「哪些 Executor Session 属于哪个策略」「哪些
 * 账户被它用过」「这个策略现在是什么状态」只有一份可测试的答案。
 *
 * @module dsh-invest/client/trading-workspace
 */

import { accountIdsOfExecutorSessions, type Strategy, type TradingAccount, type ExecutorSession } from '../shared/trading/index.ts';
import type { TradingState } from './trading-api.ts';
import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';

/** 交易工作区的三种页面。 */
export type TradingWorkspaceView =
  | { readonly kind: 'list' }
  | { readonly kind: 'strategy'; readonly strategyId: string }
  | { readonly kind: 'session'; readonly strategyId: string; readonly executorSessionId: string };

/** 列表/详情共用的策略投影。 */
export interface StrategyView {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly strategy: Strategy;
  readonly accounts: readonly TradingAccount[];
  readonly executorSessions: readonly ExecutorSession[];
  readonly dataProviderIds: readonly string[];
  /**
   * 策略级状态 = **最新那条 Executor Session** 的状态;没有 Executor Session 时 `created`(设计稿的 Draft)。
   *
   * 不取 `executorSessions[0]`(数组顺序不是时间顺序),也不取「有一个在跑就算运行中」:
   * 先停止旧 Executor Session 再新建一个,策略就是待启动。
   */
  readonly status: ExecutorSession['status'];
  /** 最后一次活动的时间:所有 Executor Session 的活动时间与 Strategy 自身 `updatedAt` 的最大值。 */
  readonly lastActivityAt: number;
}

/** 一条 Executor Session 的最近活动时间:停止时间优先,其次启动,最后创建。 */
export function lastActivityOf(executorSession: ExecutorSession): number {
  return executorSession.stoppedAt ?? executorSession.startedAt ?? executorSession.createdAt;
}

/**
 * 最新的 Executor Session:按 `createdAt` 取最大;同一毫秒时**后出现的**算更新。
 *
 * 列表的父行胶囊、详情的 About 胶囊与详情文件区的 `sessions/` 最近变更都走这一处,
 * 所以三处不会各自挑一条 Executor Session 而互相矛盾。
 *
 * @param executorSessions - 候选 Executor Session。
 * @returns 最新的一条;没有 Executor Session 时 `undefined`。
 */
export function latestExecutorSessionOf(executorSessions: readonly ExecutorSession[]): ExecutorSession | undefined {
  return executorSessions.reduce<ExecutorSession | undefined>(
    (latest, executorSession) => latest === undefined || executorSession.createdAt >= latest.createdAt ? executorSession : latest,
    undefined,
  );
}

/** 一条会话摘要折成策略投影用的 `ExecutorSession` 形状。 */
function executorSessionOfSummary(row: ExecutorSessionSummaryView): ExecutorSession {
  const accountIds = row.accountIds ?? [];
  const execution = row.mode === 'backtest'
    ? { kind: 'backtest' as const, initialCash: 0 }
    : row.mode === 'live' || row.mode === 'testnet'
      ? { kind: row.mode, accountId: accountIds[0] ?? '' }
      : {
        kind: 'paper' as const,
        accounts: accountIds.map((accountId) => ({ accountId, executorId: '', initialCash: 0 })),
      };
  return {
    id: row.executorSessionId,
    slug: row.executorSessionId,
    name: row.title ?? row.executorSessionId,
    strategyId: row.strategyId ?? '',
    execution,
    sessionId: row.sessionIds?.[0] ?? '',
    status: row.status ?? 'created',
    riskRuleId: row.riskRuleId ?? '',
    createdAt: row.createdAt,
    ...(row.startedAt === undefined ? {} : { startedAt: row.startedAt }),
  } as unknown as ExecutorSession;
}

/**
 * 合并两份会话摘要：`overlay`（dataset 推送）覆盖 `primary`（`/trading/state`）里同 id 的行。
 *
 * 推送带的是最新的状态；状态接口带的是「页面刚打开时就能画」的底稿。
 */
export function mergeSessionRows(
  primary: readonly ExecutorSessionSummaryView[] | undefined,
  overlay: readonly ExecutorSessionSummaryView[],
): readonly ExecutorSessionSummaryView[] {
  const byId = new Map<string, ExecutorSessionSummaryView>();
  for (const row of primary ?? []) byId.set(row.executorSessionId, row);
  for (const row of overlay) byId.set(row.executorSessionId, row);
  return [...byId.values()];
}

/**
 * 一条策略的会话行。
 *
 * 有 `executorSessionIds` 时按它取（那是策略自己落盘的关系，重启后仍成立）；
 * 旧记录没有这份索引，退回按会话的 `strategyId` 反查。
 */
export function sessionRowsOfStrategy(
  strategy: Strategy,
  rows: readonly ExecutorSessionSummaryView[],
): readonly ExecutorSessionSummaryView[] {
  const ids = strategy.executorSessionIds;
  if (ids === undefined) return rows.filter((row) => row.strategyId === strategy.id);
  const byId = new Map(rows.map((row) => [row.executorSessionId, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
}

/**
 * 按 Strategy 顺序投影策略。
 *
 * 会话行来自两份同一事实：`/trading/state.sessionSummaries` 与 dataset 推送；归属以
 * `strategy.executorSessionIds` 为准。账户从会话的 `accountIds` 反查，不挂到策略属性上。
 */
export function listStrategies(
  state: TradingState,
  sessions: readonly ExecutorSessionSummaryView[] = [],
): readonly StrategyView[] {
  const strategies = state.strategies.items;
  const accounts = new Map<string, TradingAccount>();
  for (const account of state.accounts.items) accounts.set(account.id, account);
  for (const account of state.paperAccounts ?? []) accounts.set(account.id, account);
  return strategies.map((strategy) => {
    const own = sessionRowsOfStrategy(strategy, sessions).map(executorSessionOfSummary);
    const ownAccounts = accountIdsOfExecutorSessions(own, strategy.id)
      .map((id) => accounts.get(id))
      .filter((account): account is TradingAccount => account !== undefined);
    return {
      id: strategy.id,
      slug: strategy.slug,
      name: strategy.name,
      strategy,
      accounts: ownAccounts,
      executorSessions: own,
      dataProviderIds: strategy.sourceIds ?? [],
      status: latestExecutorSessionOf(own)?.status ?? 'created',
      lastActivityAt: own.reduce((latest, row) => Math.max(latest, lastActivityOf(row)), strategy.updatedAt),
    };
  });
}

/** 按 id 取策略投影。 */
export function findStrategy(
  state: TradingState,
  strategyId: string,
  sessions: readonly ExecutorSessionSummaryView[] = [],
): StrategyView | undefined {
  return listStrategies(state, sessions).find((strategy) => strategy.id === strategyId);
}

/** 数据刷新后把失效的页面退回列表。 */
export function resolveView(
  state: TradingState,
  view: TradingWorkspaceView,
  knownSessionIds?: ReadonlySet<string>,
): TradingWorkspaceView {
  if (view.kind === 'list') return view;
  if (view.kind === 'strategy') {
    return findStrategy(state, view.strategyId) === undefined ? { kind: 'list' } : view;
  }
  /*
   * 新建的会话在 create 返回前就写进了策略；调用方给得出当前宿主认识的会话 id
   * 集合时，不能把它判成「不存在」—— 那会把刚打开的页在下一拍退回列表。
   */
  return knownSessionIds?.has(view.executorSessionId) === true ? view : { kind: 'list' };
}
