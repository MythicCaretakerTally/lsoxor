// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ActionCall, ActionDescriptor, ActionListing, ExecutorAccount, ActionTarget } from './contract.ts';
import { executorActionKey } from './contract.ts';

export type ActionSetErrorCode = 'duplicate' | 'bad-owner' | 'missing-target' | 'foreign-target';

export class ActionSetError extends Error {
  readonly code: ActionSetErrorCode;

  constructor(code: ActionSetErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'ActionSetError';
    this.code = code;
  }
}

export interface ExecutorActionSource {
  readonly executorId: string;
  readonly pluginId: string;
  readonly kind: string;
  readonly account: ExecutorAccount;
  actions(): readonly ActionDescriptor[];
}

/** own 在前，executor 按输入顺序；每一 variant 保留 owner/target。 */
export function mergeActionSets(
  own: readonly ActionDescriptor[],
  executors: readonly ExecutorActionSource[],
): readonly ActionListing[] {
  const out: ActionListing[] = [];
  const seen = new Set<string>();
  const push = (listing: ActionListing): void => {
    const key = executorActionKey(listing);
    if (seen.has(key)) throw new ActionSetError('duplicate', key);
    seen.add(key);
    out.push(listing);
  };

  for (const descriptor of own) {
    if (descriptor.owner !== 'compose') throw new ActionSetError('bad-owner', descriptor.name);
    const target: ActionTarget = { kind: 'compose' };
    push({
      ...descriptor,
      owner: 'compose',
      target,
      actionId: executorActionKey({ owner: 'compose', name: descriptor.name, target }),
      available: descriptor.available ?? true,
    });
  }

  for (const source of executors) {
    for (const descriptor of source.actions()) {
      if (descriptor.owner === 'compose') throw new ActionSetError('bad-owner', `${source.executorId}:${descriptor.name}`);
      const target: ActionTarget = {
        kind: 'executor',
        executorId: source.executorId,
        accountId: source.account.accountId,
        pluginId: source.pluginId,
        kindLabel: source.kind,
        mode: source.account.mode,
      };
      push({
        ...descriptor,
        owner: 'executor',
        target,
        actionId: executorActionKey({ owner: 'executor', name: descriptor.name, target }),
        executorId: source.executorId,
        accountId: source.account.accountId,
        kind: source.kind,
        mode: source.account.mode,
        available: descriptor.available ?? true,
      });
    }
  }
  return out;
}

/** 校验真实字段；绝不补 target。 */
export function assertActionCallTarget(call: Pick<ActionCall, 'target'>): void {
  const target = call.target;
  if (target === undefined || target === null) throw new ActionSetError('missing-target', 'target is required');
  if (target.kind === 'compose') return;
  if (target.kind !== 'executor') throw new ActionSetError('foreign-target', String((target as { kind?: unknown }).kind));
  if (typeof target.executorId !== 'string' || target.executorId === ''
    || typeof target.accountId !== 'string' || target.accountId === '') {
    throw new ActionSetError('missing-target', 'executor target needs executorId and accountId');
  }
}
