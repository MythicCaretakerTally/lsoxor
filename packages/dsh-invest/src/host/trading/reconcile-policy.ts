// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 对账策略：差异出现之后按策略决定 adopt / ignore / halt / escalate。
 *
 * 裁定只写在策略里，对账不派单、不给 agent 建任务 —— 订阅者自己读 `reconcile/*`。
 * 未知 id 回落 `record`：差异照常落盘，不因为一个拼错的 id 静默拉闸。
 *
 * @module dsh-invest/host/trading/reconcile-policy
 */

/** 内置策略 id。 */
export const RECONCILE_POLICY_IDS = ['record', 'auto-review', 'halt'] as const;
export type ReconcilePolicyId = (typeof RECONCILE_POLICY_IDS)[number];

/** 没有选策略时的默认值。 */
export const DEFAULT_RECONCILE_POLICY_ID: ReconcilePolicyId = 'record';

/** 一条对账策略。 */
export interface ReconcilePolicy {
  readonly id: ReconcilePolicyId;
  /** 人读名字；缺省时界面退回 id。 */
  readonly label: string;
  readonly description: string;
  readonly builtin: true;
}

/** 内置策略清单。顺序即界面顺序。 */
export const RECONCILE_POLICIES: readonly ReconcilePolicy[] = Object.freeze([
  {
    id: 'record',
    label: 'Record only',
    description: '差异只写进执行会话，留给订阅者自己读。',
    builtin: true,
  },
  {
    id: 'auto-review',
    label: 'Auto review',
    description: '交易所多出来的单直接采纳；本地多出来的挂单忽略；其余差异留待人工。',
    builtin: true,
  },
  {
    id: 'halt',
    label: 'Halt on drift',
    description: '出现差异先拉总闸（新开仓被拒），再写差异与 resolved。',
    builtin: true,
  },
] as const satisfies readonly ReconcilePolicy[]);

/**
 * 差异类别；决定策略给什么 decision。
 *
 * `external-order` 是交易所侧多出来的挂单，`external-position` 是交易所侧多出来的
 * 持仓（外部成交的结果）；两者都属于「账本必须等于交易所」，无条件采纳。
 */
export type ReconcileDriftClass = 'external-order' | 'external-position' | 'missing-order' | 'venue-mismatch';

export type ReconcileDecision = 'adopt' | 'ignore' | 'halt' | 'escalate';

/** 未知 id 回落默认；返回的永远是清单里的一条。 */
export function reconcilePolicyOf(id: string | undefined): ReconcilePolicy {
  const found = RECONCILE_POLICIES.find((policy) => policy.id === id);
  return found ?? RECONCILE_POLICIES[0]!;
}

/**
 * 一条差异在这条策略下的裁决。
 *
 * `record` 只信交易所事实的“外部单”，其余留待人工；`auto-review` 额外忽略本地多出的
 * 挂单（通常是撤单延迟，不是账本错误）；`halt` 一律拉闸。
 */
export function reconcileDecisionOf(
  id: string | undefined,
  driftClass: ReconcileDriftClass,
): ReconcileDecision {
  const policy = reconcilePolicyOf(id);
  if (policy.id === 'halt') return 'halt';
  if (driftClass === 'external-order' || driftClass === 'external-position') return 'adopt';
  if (policy.id === 'auto-review' && driftClass === 'missing-order') return 'ignore';
  return 'escalate';
}
