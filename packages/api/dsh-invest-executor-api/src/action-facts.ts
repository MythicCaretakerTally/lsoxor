// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** actionId → 调用事实；审批与 inbox 回指被审/被调的动作。 */
import type { ActionCall } from 'dsh-invest-executor';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import type { ActionTarget } from 'dsh-invest-executor';
import type { ActionActor, ActionAdmission } from './view.ts';

export interface ActionFact {
  readonly actionId: string;
  readonly seq: number;
  readonly name: string;
  readonly actor: ActionActor;
  readonly admission: ActionAdmission;
  readonly target: ActionTarget;
  readonly args: unknown;
  readonly rationale?: string;
  readonly time: number;
  readonly result?: 'accepted' | 'rejected' | 'unknown';
  /** 拒单/失败码或说明；来自 action/result 的 data.error / data.code。 */
  readonly reason?: string;
  /** 执行器回执的 data.message；比适配层的 code 更具体。 */
  readonly message?: string;
}

function plain(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** 折一条事件；不是 action 组时原样返回。 */
export function foldActionFact(
  facts: ReadonlyMap<string, ActionFact>,
  event: ExecutorEvent,
): Map<string, ActionFact> | undefined {
  const data = plain(event.data);
  const actionId = textOf(data?.['actionId']);
  if (actionId === undefined) return undefined;
  if (event.type === 'action/call') {
    const name = textOf(data?.['name']);
    const actor = data?.['actor'];
    const admission = data?.['admission'];
    const target = plain(data?.['target']);
    if (name === undefined || target === undefined) return undefined;
    if (actor !== 'human' && actor !== 'agent' && actor !== 'loop' && actor !== 'automation') return undefined;
    if (admission !== 'immediate' && admission !== 'next-step' && admission !== 'next-turn' && admission !== 'inject') return undefined;
    const targetValue: ActionTarget = target['kind'] === 'executor'
      && typeof target['executorId'] === 'string' && typeof target['accountId'] === 'string'
      ? { kind: 'executor', executorId: target['executorId'], accountId: target['accountId'] }
      : { kind: 'compose' };
    const next = new Map(facts);
    next.set(actionId, {
      actionId,
      seq: event.seq,
      name,
      actor,
      admission,
      target: targetValue,
      args: data?.['args'],
      ...(typeof data?.['rationale'] === 'string' ? { rationale: data['rationale'] } : {}),
      time: event.at,
    });
    return next;
  }
  const factsOfAction = facts.get(actionId);
  if (factsOfAction === undefined) return undefined;
  const result = event.type === 'action/result'
    ? (data?.['status'] === 'accepted' || data?.['status'] === 'rejected' || data?.['status'] === 'unknown'
      ? data['status'] as ActionFact['result'] : 'unknown')
    : event.type === 'action/rejected' ? 'rejected' : undefined;
  if (result === undefined) return undefined;
  const resultData = plain(data?.['data']);
  const reason = textOf(resultData?.['error']) ?? textOf(resultData?.['code']);
  const message = textOf(resultData?.['message']) ?? reason;
  const next = new Map(facts);
  next.set(actionId, {
    ...factsOfAction, result,
    ...(reason === undefined ? {} : { reason }),
    ...(message === undefined ? {} : { message }),
  });
  return next;
}

/** 冷折：日志 → actionId → 事实。 */
export function actionFactsOf(events: readonly ExecutorEvent[]): Map<string, ActionFact> {
  let facts = new Map<string, ActionFact>();
  for (const event of events) facts = foldActionFact(facts, event) ?? facts;
  return facts;
}

/** 给 view 的窄面；结果顺序不影响调用方。 */
export function actionFactsMap(value: Readonly<Record<string, ActionFact>> | undefined): Map<string, ActionFact> {
  return new Map(Object.entries(value ?? {}));
}

export type { ActionCall };
