// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type {
  ActionCall, ActionListing, ComposeExecutor, Executor, ExecutorReceipt, ExecutorSummary, InboxItem,
} from 'dsh-invest-executor';
import { inboxItem } from './fixtures.ts';

export interface FakeExecutorRef {
  readonly executorId: string;
  readonly accountId: string;
  readonly mode?: 'paper' | 'live';
  readonly pluginId?: string;
  readonly kind?: string;
}

export interface FakeCompose extends ComposeExecutor {
  readonly submits: ActionCall[];
  readonly ownInbox: InboxItem[];
  readonly executorInboxes: Record<string, InboxItem[]>;
  submitError?: unknown;
}

export function fakeCompose(options: {
  actions?: readonly ActionListing[];
  executors?: readonly FakeExecutorRef[];
  ownInbox?: readonly InboxItem[];
  executorInboxes?: Readonly<Record<string, readonly InboxItem[]>>;
  submitError?: unknown;
} = {}): FakeCompose {
  const submits: ActionCall[] = [];
  const ownInbox: InboxItem[] = [...(options.ownInbox ?? [])];
  const executorInboxes: Record<string, InboxItem[]> = {};
  for (const [id, items] of Object.entries(options.executorInboxes ?? {})) executorInboxes[id] = [...items];
  const refs = options.executors ?? [];
  for (const ref of refs) executorInboxes[ref.executorId] ??= [];

  const compose: FakeCompose = {
    ownActions: () => [],
    actions: () => options.actions ?? [],
    executors: (): readonly ExecutorSummary[] => refs.map((ref) => ({
      executorId: ref.executorId,
      pluginId: ref.pluginId ?? 'binance',
      kind: ref.kind ?? 'perp',
      mode: ref.mode ?? 'paper',
      accountId: ref.accountId,
      venue: ref.pluginId ?? 'binance',
      health: 'ok',
    })),
    executorOf: (target) => {
      if (target.kind !== 'executor') return undefined;
      return refs.some((ref) => ref.executorId === target.executorId && ref.accountId === target.accountId)
        ? ({} as Executor)
        : undefined;
    },
    inbox: () => [...ownInbox, ...refs.flatMap((ref) => executorInboxes[ref.executorId] ?? [])],
    claim: (admission) => {
      const names = admission === 'next-step' ? ['next-step', 'inject'] : [admission];
      return ownInbox.filter((item) => item.status === 'pending' && names.includes(item.admission));
    },
    submit: async (actionCall) => {
      submits.push(actionCall);
      if (compose.submitError !== undefined) throw compose.submitError;
      if (actionCall.target.kind === 'compose') {
        ownInbox.push(inboxItem(actionCall.actionId, { ...actionCall, owner: 'compose' }));
      } else {
        const id = actionCall.target.executorId;
        (executorInboxes[id] ??= []).push(inboxItem(actionCall.actionId, { ...actionCall, owner: 'executor' }));
      }
      return { actionId: actionCall.actionId, status: 'queued' };
    },
    runOwn: async () => ({ status: 'accepted' }),
    recordResult: async (_actionId: string, _receipt: ExecutorReceipt) => {},
    append: async () => {},
    close: async () => {},
    submits,
    ownInbox,
    executorInboxes,
  };
  if (options.submitError !== undefined) compose.submitError = options.submitError;
  return compose;
}
