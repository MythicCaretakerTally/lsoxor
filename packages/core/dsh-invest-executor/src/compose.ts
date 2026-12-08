// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type {
  ActionCall,
  ActionDescriptor,
  ActionListing,
  ActionTarget,
  ClaimableAdmission,
  ExecutorReceipt,
  ExecutorSummary,
  Executor,
  InboxItem,
  RestoredInboxItem,
  PendingExecutorEvent,
} from './contract.ts';
import { ComposeError } from './contract.ts';
import { ActionSetError, assertActionCallTarget, mergeActionSets } from './action-set.ts';
import { restoreInboxItems } from './executor-inbox.ts';
import { optionalEventText } from './text.ts';

export interface OwnAction {
  readonly descriptor: ActionDescriptor;
  execute(call: ActionCall): Promise<{ status: 'accepted' | 'rejected'; data?: unknown }> | { status: 'accepted' | 'rejected'; data?: unknown };
}

export type OwnActionResult = { status: 'accepted' | 'rejected'; data?: unknown };

export interface ComposeExecutorOptions {
  readonly ownActions: readonly OwnAction[];
  readonly executors: readonly Executor[];
  readonly append: (event: PendingExecutorEvent) => Promise<void>;
  readonly restore?: readonly RestoredInboxItem[];
  readonly now?: () => number;
}

export interface ComposeExecutor {
  ownActions(): readonly ActionDescriptor[];
  actions(): readonly ActionListing[];
  executors(): readonly ExecutorSummary[];
  executorOf(target: ActionTarget): Executor | undefined;
  inbox(): readonly InboxItem[];
  claim(admission: ClaimableAdmission): readonly InboxItem[];
  submit(call: ActionCall): Promise<{ actionId: string; status: 'queued' }>;
  runOwn(call: ActionCall): Promise<OwnActionResult>;
  recordResult(actionId: string, receipt: ExecutorReceipt, refs?: PendingExecutorEvent['refs']): Promise<void>;
  append(event: PendingExecutorEvent): Promise<void>;
  close(): Promise<void>;
}

function freezeTarget(target: ActionTarget): ActionTarget {
  return Object.freeze({ ...target });
}

/**
 * 事件载荷里的 target 只允许 `kind/executorId/accountId`。
 *
 * 动作清单给界面的 target 还带着 `pluginId/kindLabel/mode`（选型用）；agent 把
 * 清单里的 target 原样回传给 `executor.submit` 时，那些键会被格式层判成未知键，
 * 整条提交以 `invalid-event` 落空。写入日志前在这里收窄一次。
 * @param target - 调用方给的 target。
 * @returns 事件载荷允许的最小形状。
 */
function eventTargetOf(target: ActionTarget): ActionTarget {
  return target.kind === 'compose'
    ? { kind: 'compose' }
    : { kind: 'executor', executorId: target.executorId, accountId: target.accountId };
}

function freezeListing(listing: ActionListing): ActionListing {
  return Object.freeze({ ...listing, target: freezeTarget(listing.target) });
}

function freezeItem(item: InboxItem): InboxItem {
  return Object.freeze({ ...item, target: freezeTarget(item.target) });
}

function asComposeError(error: ActionSetError): ComposeError {
  return new ComposeError(error.code, error.message);
}

/** `actor:'agent'` 的调用必须能归属到一个 agent session。 */
function hasAgentSession(call: Pick<ActionCall, 'actor' | 'agentSessionId'>): boolean {
  return call.actor !== 'agent'
    || (typeof call.agentSessionId === 'string' && call.agentSessionId.trim() !== '');
}

export function createComposeExecutor(options: ComposeExecutorOptions): ComposeExecutor {
  if (options.executors.length === 0) throw new ComposeError('invalid-composition', 'at least one executor is required');
  const executorIds = new Set<string>();
  const accountIds = new Set<string>();
  for (const executor of options.executors) {
    if (executorIds.has(executor.executorId)) throw new ComposeError('invalid-composition', `duplicate executor ${executor.executorId}`);
    if (accountIds.has(executor.account.accountId)) throw new ComposeError('invalid-composition', `duplicate account ${executor.account.accountId}`);
    executorIds.add(executor.executorId);
    accountIds.add(executor.account.accountId);
  }
  const ownNames = new Set<string>();
  for (const action of options.ownActions) {
    if (ownNames.has(action.descriptor.name)) throw new ComposeError('duplicate', action.descriptor.name);
    ownNames.add(action.descriptor.name);
  }
  let catalog: readonly ActionListing[];
  try {
    catalog = mergeActionSets(options.ownActions.map((action) => action.descriptor), options.executors);
  } catch (error) {
    if (error instanceof ActionSetError) throw asComposeError(error);
    throw error;
  }
  const byId = new Map(options.executors.map((executor) => [executor.executorId, executor]));
  const ownHandlers = new Map(options.ownActions.map((action) => [action.descriptor.name, action]));
  const composeItems: InboxItem[] = [...restoreInboxItems(options.restore ?? [], { kind: 'compose' })];
  const known = new Set<string>();
  const ids = new Set<string>();
  const results = new Set<string>();
  for (const item of options.restore ?? []) { known.add(item.actionId); ids.add(item.actionId); }
  let admissionSeq = composeItems.at(-1)?.seq ?? 0;
  let closed = false;
  /** 未准入的调用也留一条 action/rejected，别让「被拒绝」只活在 HTTP 500 里。 */
  async function reject(call: ActionCall, reason: string): Promise<void> {
    // 被拒绝的 actionId 也要记住：否则同一个 id 重试时会再写一条 action/call。
    known.add(call.actionId);
    ids.add(call.actionId);
    if (call.target === undefined || call.target === null) return;
    if (call.target.kind !== 'compose' && call.target.kind !== 'executor') return;
    try {
      // 日志的 action/rejected 只有 { actionId, reason }；归属字段留给 action/call。
      await options.append({
        v: 2,
        type: 'action/rejected',
        ...(call.refs === undefined ? {} : { refs: call.refs }),
        data: { actionId: call.actionId, reason },
      });
    } catch {
      // 日志写不进去时仍以原错误为准，不把 reject 的失败盖到调用方身上。
    }
  }
  let closePromise: Promise<void> | undefined;

  return {
    ownActions() {
      return Object.freeze(options.ownActions.map((action) => action.descriptor));
    },
    actions() {
      return Object.freeze(catalog.map(freezeListing));
    },
    executors() {
      return options.executors.map((executor) => ({
        executorId: executor.executorId,
        pluginId: executor.pluginId,
        kind: executor.kind,
        mode: executor.account.mode,
        accountId: executor.account.accountId,
        venue: executor.account.venue,
        health: executor.health ?? 'ok',
      }));
    },
    executorOf(target) {
      if (target.kind !== 'executor') return undefined;
      const executor = byId.get(target.executorId);
      return executor?.account.accountId === target.accountId ? executor : undefined;
    },
    inbox() {
      const items = [
        ...composeItems,
        ...options.executors.flatMap((executor) => executor.inbox()),
      ].map(freezeItem);
      return Object.freeze(items);
    },
    claim(admission) {
      if (closed) throw new ComposeError('closed', 'compose');
      const selected = composeItems
        .filter((item) => item.status === 'pending'
          && (item.admission === admission || (admission === 'next-step' && item.admission === 'inject')))
        .sort((left, right) => left.seq - right.seq);
      const idsToClaim = new Set(selected.map((item) => item.actionId));
      for (let index = 0; index < composeItems.length; index += 1) {
        const item = composeItems[index]!;
        if (idsToClaim.has(item.actionId)) composeItems[index] = Object.freeze({ ...item, status: 'claimed' });
      }
      return Object.freeze(selected.map((item) => freezeItem({ ...item, status: 'claimed' })));
    },
    async submit(call) {
      if (closed) throw new ComposeError('closed', 'compose');
      try {
        assertActionCallTarget(call);
      } catch (error) {
        if (error instanceof ActionSetError) {
          await reject(call, error.code);
          throw asComposeError(error);
        }
        throw error;
      }
      if (call.admission !== 'immediate' && call.admission !== 'next-step' && call.admission !== 'next-turn' && call.admission !== 'inject') {
        await reject(call, 'bad-admission');
        throw new ComposeError('bad-admission', String(call.admission));
      }
      if (!hasAgentSession(call)) {
        await reject(call, 'missing-agent-session');
        throw new ComposeError('missing-agent-session', call.name);
      }
      if (ids.has(call.actionId)) {
        await reject(call, 'duplicate-action');
        throw new ComposeError('duplicate', call.actionId);
      }
      // rationale / requestId 是来自外部的短文本，先折叠与截断再过格式层的 text 校验。
      const rationale = optionalEventText(call.rationale);
      const requestId = optionalEventText(call.requestId);
      if (call.target.kind === 'compose') {
        if (!ownHandlers.has(call.name)) {
          await reject(call, 'unknown-action');
          throw new ComposeError('unknown-action', call.name);
        }
        await options.append({
          v: 2,
          type: 'action/call',
          ...(call.refs === undefined ? {} : { refs: call.refs }),
          data: {
            actionId: call.actionId, name: call.name, actor: call.actor, admission: call.admission,
            target: eventTargetOf(call.target), args: call.args,
            ...(rationale === undefined ? {} : { rationale }),
            ...(requestId === undefined ? {} : { requestId }),
            ...(call.agentSessionId === undefined ? {} : { agentSessionId: call.agentSessionId }),
          },
        });
        admissionSeq += 1;
        composeItems.push(Object.freeze({
          actionId: call.actionId, name: call.name, target: call.target, actor: call.actor,
          admission: call.admission, args: call.args,
          ...(rationale === undefined ? {} : { rationale }),
          ...(call.agentSessionId === undefined ? {} : { agentSessionId: call.agentSessionId }),
          status: 'pending', seq: admissionSeq, time: options.now?.() ?? Date.now(), owner: 'compose',
        }));
      } else {
        const executor = byId.get(call.target.executorId);
        if (executor === undefined || executor.account.accountId !== call.target.accountId) {
          await reject(call, 'foreign-target');
          throw new ComposeError('foreign-target', call.target.executorId);
        }
        if (!executor.actions().some((descriptor) => descriptor.name === call.name)) {
          await reject(call, 'unknown-action');
          throw new ComposeError('unknown-action', call.name);
        }
        await options.append({
          v: 2,
          type: 'action/call',
          ...(call.refs === undefined ? {} : { refs: call.refs }),
          data: {
            actionId: call.actionId, name: call.name, actor: call.actor, admission: call.admission,
            target: eventTargetOf(call.target), args: call.args,
            ...(rationale === undefined ? {} : { rationale }),
            ...(requestId === undefined ? {} : { requestId }),
            ...(call.agentSessionId === undefined ? {} : { agentSessionId: call.agentSessionId }),
          },
        });
        await executor.submit(call);
      }
      known.add(call.actionId);
      ids.add(call.actionId);
      return { actionId: call.actionId, status: 'queued' };
    },
    async runOwn(call) {
      if (closed) throw new ComposeError('closed', 'compose');
      if (!hasAgentSession(call)) throw new ComposeError('missing-agent-session', call.actionId);
      if (call.target.kind !== 'compose') throw new ComposeError('foreign-target', call.target.kind);
      const action = ownHandlers.get(call.name);
      if (action === undefined) throw new ComposeError('unknown-action', call.name);
      const item = composeItems.find((entry) => entry.actionId === call.actionId);
      if (item === undefined) throw new ComposeError('unknown-action', call.actionId);
      let result: OwnActionResult;
      try {
        result = await action.execute(call);
      } catch (error) {
        result = error instanceof ComposeError
          ? { status: 'rejected', data: { code: error.code, error: error.message } }
          : { status: 'rejected', data: { error: error instanceof Error ? error.message : String(error) } };
      }
      await this.recordResult(call.actionId, {
        requestId: `own:${call.actionId}`,
        actionId: call.actionId,
        status: result.status,
        ...(result.data === undefined ? {} : { data: result.data }),
      }, call.refs);
      return result;
    },
    async recordResult(actionId, receipt, refs) {
      if (closed) throw new ComposeError('closed', 'compose');
      if (!known.has(actionId)) throw new ComposeError('unknown-action', actionId);
      if (receipt.status === 'queued' || receipt.status === 'pending') throw new ComposeError('bad-admission', receipt.status);
      if (results.has(actionId)) throw new ComposeError('unknown-action', actionId);
      const status = receipt.status === 'accepted' || receipt.status === 'filled'
        ? 'accepted'
        : receipt.status === 'rejected' ? 'rejected' : 'unknown';
      // 日志的审批是独立事件：receipt 里即便带着 approval 也不进 action/result。
      await options.append({
        v: 2,
        type: 'action/result',
        ...(refs === undefined ? {} : { refs }),
        data: {
          actionId, status,
          ...(receipt.data === undefined ? {} : { data: receipt.data }),
        },
      });
      results.add(actionId);
      const index = composeItems.findIndex((entry) => entry.actionId === actionId);
      if (index >= 0) composeItems.splice(index, 1);
    },
    async append(event) {
      if (closed) throw new ComposeError('closed', 'compose');
      await options.append(event);
    },
    async close() {
      if (closePromise !== undefined) return closePromise;
      closed = true;
      closePromise = Promise.all(options.executors.map((executor) => executor.close())).then(() => undefined);
      return closePromise;
    },
  };
}

export function actionCallOf(item: InboxItem): ActionCall {
  return {
    actionId: item.actionId,
    name: item.name,
    actor: item.actor,
    admission: item.admission,
    target: item.target,
    args: item.args,
    ...(item.rationale === undefined ? {} : { rationale: item.rationale }),
    ...(item.agentSessionId === undefined ? {} : { agentSessionId: item.agentSessionId }),
  };
}
