import type { ActionCall, ActionListing, InboxItem } from 'dsh-invest-executor';

export function listing(name: string, executorId: string, accountId = 'a1', overrides: Partial<ActionListing> = {}): ActionListing {
  return {
    actionId: `executor:${name}:${executorId}:${accountId}`,
    name,
    owner: 'executor',
    inputSchema: {},
    riskClass: 'write',
    available: true,
    target: { kind: 'executor', executorId, accountId },
    executorId,
    accountId,
    kind: 'perp',
    mode: 'paper',
    ...overrides,
  };
}

export function call(overrides: Partial<ActionCall> = {}): ActionCall {
  return {
    actionId: 'a1',
    name: 'order.place',
    actor: 'human',
    admission: 'next-step',
    target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' },
    args: {},
    ...overrides,
  };
}

export function inboxItem(actionId: string, overrides: Partial<InboxItem> = {}): InboxItem {
  const target = overrides.target ?? { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' };
  return {
    actionId,
    name: 'order.place',
    target,
    actor: 'human',
    admission: 'next-step',
    args: {},
    status: 'pending',
    seq: 1,
    time: 1,
    owner: target.kind === 'compose' ? 'compose' : 'executor',
    ...overrides,
  };
}
