// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type {
  ActionCall,
  ActionDescriptor,
  RecoveryOrder,
  ActionOwner,
  ActionTarget,
  AuthorizeDecision,
  ClaimableAdmission,
  ExecutorAccount,
  ExecutorReceipt,
  Executor,
  InboxItem,
  RestoredInboxItem,
  PendingExecutorEvent,
} from './contract.ts';
import { ComposeError } from './contract.ts';
import { eventText, optionalEventText } from './text.ts';

export interface ExecutorInbox {
  submit(call: ActionCall): ExecutorReceipt;
  inbox(): readonly InboxItem[];
  claim(admission: ClaimableAdmission): readonly InboxItem[];
  next(): InboxItem | undefined;
  /** 把已 claim 的行放回 pending；审批 deferred 时用，未命中返回 false。 */
  release(actionId: string): boolean;
  settle(actionId: string, receipt: ExecutorReceipt): void;
  restore(items: readonly RestoredInboxItem[]): void;
}

export type InboxOwner = { readonly kind: 'compose' } | { readonly kind: 'executor'; readonly executorId: string; readonly accountId: string };

export function ownerOf(target: ActionTarget): ActionOwner {
  return target.kind === 'compose' ? 'compose' : 'executor';
}

function hasAgentSession(call: Pick<ActionCall, 'actor' | 'agentSessionId'>): boolean {
  return call.actor !== 'agent'
    || (typeof call.agentSessionId === 'string' && call.agentSessionId.trim() !== '');
}

function assertAgentSession(call: Pick<ActionCall, 'actor' | 'agentSessionId' | 'actionId'>): void {
  if (!hasAgentSession(call)) throw new ComposeError('missing-agent-session', call.actionId);
}

function matchesOwner(target: ActionTarget, owner: InboxOwner): boolean {
  if (owner.kind === 'compose') return target.kind === 'compose';
  return target.kind === 'executor' && target.executorId === owner.executorId && target.accountId === owner.accountId;
}

/** 从 projection 的 pending 行重建某个 owner 的 inbox；seq 重编号。 */
export function restoreInboxItems(
  items: readonly RestoredInboxItem[],
  owner: InboxOwner,
): readonly InboxItem[] {
  return items
    .filter((item) => item.status !== 'settled' && matchesOwner(item.target, owner))
    .sort((left, right) => left.seq - right.seq)
    .map((item, index) => ({
      ...item,
      status: 'pending',
      owner: owner.kind === 'compose' ? 'compose' : 'executor',
      seq: index + 1,
    }));
}

/** worker 与 loop 共用的唯一 pump 选择器。 */
export function nextInboxItem(items: readonly InboxItem[]): InboxItem | undefined {
  const claimed = items.filter((item) => item.status === 'claimed').sort((a, b) => a.seq - b.seq)[0];
  if (claimed !== undefined) return claimed;
  const immediate = items.filter((item) => item.status === 'pending' && item.admission === 'immediate').sort((a, b) => a.seq - b.seq)[0];
  if (immediate !== undefined) return immediate;
  return items
    .filter((item) => item.status === 'pending' && (item.admission === 'next-step' || item.admission === 'inject'))
    .sort((a, b) => a.seq - b.seq)[0];
}

function copy(item: InboxItem): InboxItem {
  return Object.freeze({ ...item });
}

export function createExecutorInbox(options: {
  executorId: string;
  accountId: string;
  now?: () => number;
}): ExecutorInbox {
  const now = options.now ?? (() => Date.now());
  let items: InboxItem[] = [];
  const known = new Set<string>();
  let seq = 0;

  return {
    submit(call) {
      if (call.target.kind !== 'executor'
        || call.target.executorId !== options.executorId
        || call.target.accountId !== options.accountId) {
        throw new ComposeError('foreign-target', `${call.target.kind === 'executor' ? call.target.executorId : 'compose'}`);
      }
      if (call.name === '') throw new ComposeError('unknown-action', 'empty action name');
      if (call.admission !== 'immediate' && call.admission !== 'next-step' && call.admission !== 'next-turn' && call.admission !== 'inject') {
        throw new ComposeError('bad-admission', String(call.admission));
      }
      assertAgentSession(call);
      if (known.has(call.actionId)) throw new ComposeError('duplicate', call.actionId);
      const rationale = optionalEventText(call.rationale);
      seq += 1;
      known.add(call.actionId);
      items.push(Object.freeze({
        actionId: call.actionId,
        name: call.name,
        target: call.target,
        actor: call.actor,
        admission: call.admission,
        args: call.args,
        ...(rationale === undefined ? {} : { rationale }),
        ...(call.agentSessionId === undefined ? {} : { agentSessionId: call.agentSessionId }),
        status: 'pending',
        seq,
        time: now(),
        owner: 'executor',
      }));
      return { requestId: `queued:${call.actionId}`, actionId: call.actionId, status: 'queued' };
    },
    inbox() {
      return items.map(copy);
    },
    claim(admission) {
      const selected = items
        .filter((item) => item.status === 'pending'
          && (item.admission === admission || (admission === 'next-step' && item.admission === 'inject')))
        .sort((left, right) => left.seq - right.seq);
      const ids = new Set(selected.map((item) => item.actionId));
      items = items.map((item) => ids.has(item.actionId) ? Object.freeze({ ...item, status: 'claimed' as const }) : item);
      return selected.map((item) => copy({ ...item, status: 'claimed' }));
    },
    next() {
      const candidate = nextInboxItem(items);
      if (candidate === undefined) return undefined;
      if (candidate.status === 'pending') {
        items = items.map((item) => item.actionId === candidate.actionId ? Object.freeze({ ...item, status: 'claimed' as const }) : item);
      }
      return copy({ ...candidate, status: 'claimed' });
    },
    release(actionId) {
      let released = false;
      items = items.map((item) => {
        if (item.actionId !== actionId || item.status !== 'claimed') return item;
        released = true;
        return Object.freeze({ ...item, status: 'pending' as const });
      });
      return released;
    },
    settle(actionId, receipt) {
      if (!known.has(actionId)) throw new ComposeError('unknown-action', actionId);
      items = items.filter((item) => item.actionId !== actionId);
      void receipt;
    },
    restore(restored) {
      const next = restoreInboxItems(restored, { kind: 'executor', executorId: options.executorId, accountId: options.accountId });
      items = next.map((item) => Object.freeze({ ...item }));
      for (const item of next) known.add(item.actionId);
      seq = next.at(-1)?.seq ?? 0;
    },
  };
}

export interface ExecutorWorkerOptions {
  readonly executorId: string;
  readonly pluginId: string;
  readonly kind: string;
  readonly account: ExecutorAccount;
  actions(): readonly ActionDescriptor[];
  execute(call: ActionCall): Promise<ExecutorReceipt>;
  append?(event: PendingExecutorEvent): Promise<void>;
  drain?(): Promise<void>;
  recover?(input: { readonly orders: readonly RecoveryOrder[] }): Promise<void>;
  syncOrders?(input: {
    readonly orders: readonly RecoveryOrder[];
    readonly knownOrderIds?: readonly string[];
  }): Promise<void>;
  now?(): number;
  restore?: readonly RestoredInboxItem[];
}

function retryableOf(error: unknown): boolean {
  return error !== null && typeof error === 'object' && (error as { retryable?: unknown }).retryable === true;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 每个 Executor 的 worker：唯一执行入口是 pumpOne，venue 事件写成 日志载荷。 */
export function createExecutorWorker(options: ExecutorWorkerOptions): Executor {
  const now = options.now ?? (() => Date.now());
  const inbox = createExecutorInbox({ executorId: options.executorId, accountId: options.account.accountId, now });
  let closed = false;
  if (options.restore !== undefined) inbox.restore(options.restore);

  function assertOpen(): void {
    if (closed) throw new ComposeError('closed', options.executorId);
  }

  return {
    executorId: options.executorId,
    pluginId: options.pluginId,
    kind: options.kind,
    account: options.account,
    actions: () => options.actions(),
    inbox: () => inbox.inbox(),
    claim: (admission) => { assertOpen(); return inbox.claim(admission); },
    submit: async (call) => {
      assertOpen();
      if (!options.actions().some((descriptor) => descriptor.name === call.name)) {
        throw new ComposeError('unknown-action', call.name);
      }
      return inbox.submit(call);
    },
    async drain() {
      if (options.drain !== undefined) await options.drain();
    },
    async recover(input) {
      if (options.recover !== undefined) await options.recover(input);
    },
    async syncOrders(input) {
      if (options.syncOrders !== undefined) await options.syncOrders(input);
    },
    async pumpOne(authorize) {
      assertOpen();
      // 先看再 claim：缺 agentSessionId 的 agent 条目是坏数据，不能落成 claimed 卡住 inbox。
      const pendingItem = nextInboxItem(inbox.inbox());
      if (pendingItem !== undefined) assertAgentSession(pendingItem);
      const item = inbox.next();
      if (item === undefined) return undefined;
      let decision: AuthorizeDecision = { outcome: 'allow' };
      if (authorize !== undefined) decision = await authorize(item);
      if (decision.outcome === 'deny') {
        const receipt: ExecutorReceipt = {
          requestId: `authorize:${item.actionId}`, actionId: item.actionId, status: 'rejected',
          data: { code: 'authorize-denied', reason: decision.reason },
          ...(decision.approval === undefined ? {} : { approval: decision.approval }),
        };
        inbox.settle(item.actionId, receipt);
        return receipt;
      }
      if (decision.outcome === 'ask') {
        // 延迟审批：item 放回 pending，cycle 以 blocked 结束；裁决后由 loop 唤醒重泵。
        if (decision.defer === true) inbox.release(item.actionId);
        return {
          requestId: `authorize:${item.actionId}`, actionId: item.actionId, status: 'pending',
          data: { code: 'awaiting-approval', pendingInteraction: decision.request },
          ...(decision.approval === undefined ? {} : { approval: decision.approval }),
        };
      }

      const startedAt = now();
      const method = item.name;
      await options.append?.({
        v: 2,
        type: 'venue/call',
        data: { executorId: options.executorId, method },
      });
      try {
        const executed = await options.execute({
          actionId: item.actionId, name: item.name, actor: item.actor, admission: item.admission,
          target: item.target, args: item.args,
          ...(item.rationale === undefined ? {} : { rationale: item.rationale }),
          ...(item.agentSessionId === undefined ? {} : { agentSessionId: item.agentSessionId }),
        });
        await options.append?.({
          v: 2,
          type: 'venue/result',
          data: {
            executorId: options.executorId,
            method,
            ok: executed.status !== 'rejected',
            latencyMs: now() - startedAt,
          },
        });
        const receipt: ExecutorReceipt = { ...executed, actionId: item.actionId, ...(decision.approval === undefined ? {} : { approval: decision.approval }) };
        inbox.settle(item.actionId, receipt);
        return receipt;
      } catch (error) {
        const retryable = retryableOf(error);
        await options.append?.({
          v: 2,
          type: 'venue/error',
          data: { executorId: options.executorId, method, error: eventText(messageOf(error), 'venue-error') },
        });
        const receipt: ExecutorReceipt = {
          requestId: `req-${options.executorId}-${item.actionId}`, actionId: item.actionId, status: 'rejected',
          data: { message: messageOf(error) },
          failure: { code: 'executor-error', retryable, message: messageOf(error) },
        };
        inbox.settle(item.actionId, receipt);
        return receipt;
      }
    },
    async close() {
      closed = true;
    },
  };
}
