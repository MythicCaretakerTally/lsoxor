/**
 * 执行会话摘要行的构造：把宿主读取的会话条目折成列表里的一行。
 *
 * `sessionIds` 除了执行会话自己绑定的 agent 会话，还带上它所属策略挂载的会话：
 * 策略的 executor session 由策略页创建时可能没有写 agent 关联，但当前对话仍
 * 应该能在会话面板看到这条策略的会话。
 */
import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';

/** 执行会话条目（宿主 list 的最小字段）。 */
export interface ExecutorSessionSummaryEntry {
  readonly sessionId: string;
  readonly createdAt: number;
  readonly lastSeq: number;
  readonly state: ExecutorSessionSummaryView['status'];
}

/** inspect 返回的列表行字段（缺省 inspect 时为 undefined）。 */
export interface ExecutorSessionSummaryInspection {
  readonly title?: string;
  readonly strategyId?: string;
  readonly mode?: ExecutorSessionSummaryView['mode'];
  readonly riskMode?: string;
  readonly agents: readonly string[];
  readonly header: { readonly accounts: readonly { readonly accountId: string }[] };
}

/** 构造一行执行会话摘要。 */
export function executorSessionSummaryOf(
  entry: ExecutorSessionSummaryEntry,
  inspection: ExecutorSessionSummaryInspection | undefined,
  strategyAttachedSessionId?: string,
): ExecutorSessionSummaryView {
  const sessionIds = [
    ...new Set([
      ...(inspection?.agents ?? []),
      ...(strategyAttachedSessionId === undefined || strategyAttachedSessionId === '' ? [] : [strategyAttachedSessionId]),
    ]),
  ];
  return {
    executorSessionId: entry.sessionId,
    createdAt: entry.createdAt,
    lastSeq: entry.lastSeq,
    ...(inspection?.title === undefined ? {} : { title: inspection.title }),
    ...(inspection?.strategyId === undefined ? {} : { strategyId: inspection.strategyId }),
    ...(inspection?.mode === undefined ? {} : { mode: inspection.mode }),
    ...(inspection?.riskMode === undefined ? {} : { riskRuleId: inspection.riskMode }),
    status: entry.state,
    ...(sessionIds.length === 0 ? {} : { sessionIds }),
    ...(inspection === undefined || inspection.header.accounts.length === 0
      ? {}
      : { accountIds: inspection.header.accounts.map((account) => account.accountId) }),
  };
}
