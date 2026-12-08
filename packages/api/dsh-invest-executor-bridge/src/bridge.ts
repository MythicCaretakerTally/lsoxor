import type { ActionCall, ActionListing, ActionTarget, ComposeExecutor, InboxItem } from 'dsh-invest-executor';

export type BridgeErrorCode = 'missing-target' | 'foreign-target' | 'unknown-action' | 'bad-admission' | 'rejected' | 'closed';

export type BridgeResult =
  | { readonly ok: true; readonly actionId: string; readonly status: 'queued' }
  | { readonly ok: false; readonly code: BridgeErrorCode; readonly message: string };

export interface ExecutorBridge {
  listActions(): readonly ActionListing[];
  submit(call: ActionCall): Promise<BridgeResult>;
  inbox(): readonly InboxItem[];
}

const COMPOSE_CODES = new Set(['missing-target', 'foreign-target', 'unknown-action', 'bad-admission', 'closed', 'duplicate', 'bad-owner', 'invalid-composition']);
const MESSAGES: Readonly<Record<BridgeErrorCode, string>> = {
  'missing-target': 'target is required',
  'foreign-target': 'target is not routed by this compose',
  'unknown-action': 'action is not exposed by this compose',
  'bad-admission': 'admission is not accepted',
  rejected: 'submit failed',
  closed: 'compose is closed',
};

function freezeTarget(target: ActionTarget): ActionTarget {
  return Object.freeze({ ...target });
}

function freezeListing(listing: ActionListing): ActionListing {
  return Object.freeze({ ...listing, target: freezeTarget(listing.target) });
}

function freezeItem(item: InboxItem): InboxItem {
  return Object.freeze({ ...item, target: freezeTarget(item.target) });
}

interface ComposeErrorLike { readonly code: string }

function isComposeErrorCode(value: unknown): value is ComposeErrorLike {
  return typeof value === 'object' && value !== null && 'code' in value && typeof (value as { code?: unknown }).code === 'string'
    && COMPOSE_CODES.has((value as { code: string }).code);
}

function mapped(code: string): BridgeErrorCode {
  return code === 'foreign-target' || code === 'unknown-action' || code === 'bad-admission' || code === 'closed'
    ? code
    : 'rejected';
}

/** 唯一外部适配器；只读 compose 聚合面，不触碰 executor 内部。 */
export function createExecutorBridge(compose: ComposeExecutor): ExecutorBridge {
  return {
    listActions() {
      return Object.freeze(compose.actions().map(freezeListing));
    },
    async submit(call) {
      if (call === null || typeof call !== 'object' || !('target' in call) || call.target === undefined || call.target === null) {
        return { ok: false, code: 'missing-target', message: MESSAGES['missing-target'] };
      }
      const target = call.target;
      if (target.kind !== 'compose' && target.kind !== 'executor') {
        return { ok: false, code: 'foreign-target', message: MESSAGES['foreign-target'] };
      }
      if (target.kind === 'executor' && (typeof target.executorId !== 'string' || target.executorId === ''
        || typeof target.accountId !== 'string' || target.accountId === '')) {
        return { ok: false, code: 'missing-target', message: MESSAGES['missing-target'] };
      }
      try {
        const result = await compose.submit(call);
        return { ok: true, actionId: result.actionId, status: 'queued' };
      } catch (error) {
        if (isComposeErrorCode(error)) {
          const code = mapped(error.code);
          return { ok: false, code, message: MESSAGES[code] };
        }
        return { ok: false, code: 'rejected', message: MESSAGES.rejected };
      }
    },
    inbox() {
      return Object.freeze(compose.inbox().map(freezeItem));
    },
  };
}
