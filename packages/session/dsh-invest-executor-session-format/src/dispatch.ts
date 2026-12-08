import { SessionFormatError } from './errors.ts';
import { parseExecutorEvent } from './envelope.ts';
import type { ExecutorEvent } from './envelope.ts';
import { groupOf, isEventType } from './events.ts';
import type { ExecutorEventGroup } from './events.ts';
import { assertAccountPayload } from './payloads-account.ts';
import { assertControlPayload } from './payloads-control.ts';
import { assertExecutionPayload } from './payloads-execution.ts';

type PayloadGuard = (type: string, data: unknown) => void;

/** 三份 payload guard 各管自己的组；并集正好是目录的 23 组。 */
const GUARD_GROUPS: ReadonlyArray<readonly [PayloadGuard, readonly ExecutorEventGroup[]]> = [
  [assertControlPayload, ['session', 'link', 'scheduler', 'trigger', 'cycle', 'market', 'script']],
  [assertExecutionPayload, ['inject', 'agent', 'action', 'policy', 'risk', 'approval', 'venue']],
  [assertAccountPayload, [
    'order', 'fill', 'book', 'reconcile', 'error', 'checkpoint', 'log', 'title', 'strategy', 'account',
  ]],
];

const GUARDS: ReadonlyMap<ExecutorEventGroup, PayloadGuard> = new Map(
  GUARD_GROUPS.flatMap(([guard, groups]) => groups.map((group) => [group, guard] as const)),
);

function guardOf(group: ExecutorEventGroup): PayloadGuard {
  const guard = GUARDS.get(group);
  // 目录里的组都在表内；这里只防目录与 dispatch 表漂移。
  if (guard === undefined) throw new SessionFormatError('unknown-event', `no payload guard for group ${group}`);
  return guard;
}

/**
 * 校验一条 事件：先过信封（版本、seq/at、type 目录、refs、data 无损），
 * 再按 type 的组派发到对应 payload guard。`plugin:` 记录只过信封。
 */
export function assertExecutorEvent(value: unknown): asserts value is ExecutorEvent {
  const event = parseExecutorEvent(value);
  if (!isEventType(event.type)) return;
  guardOf(groupOf(event.type))(event.type, event.data);
}
