import type { ActionCall, ActionDescriptor } from './contract.ts';
import { ComposeError } from './contract.ts';
import type { OwnAction, OwnActionResult } from './compose.ts';

export interface SubscriptionPort {
  /**
   * `subscriptionId` 只给恢复用：日志里已经记过这条订阅的 id，重开时要沿用，
   * 否则后续 inject/prepared 与 unsubscribe 都对不上。新订阅省略它，由端口分配。
   */
  open(input: {
    agentSessionId: string;
    kind: string;
    key: unknown;
    subscriptionId?: string;
    /**
     * 经执行会话端口打开时带上。会话自己的账户通道据此改由会话账本供给，
     * 不再去 broker 找交易所凭据。
     */
    executorSessionId?: string;
  }): Promise<{ subscriptionId: string }>;
  close(input: { agentSessionId: string; subscriptionId: string }): Promise<boolean>;
}

/**
 * 一种订阅通道的 key 契约。
 *
 * 通道的 key 形状由宿主决定（行情是结构化身份，dataset 是参数对象）；把它交给
 * 动作面，`view_action` 才能直接给出这个 kind 该写什么，agent 不用去翻代码。
 */
export interface SubscriptionKeyDoc {
  readonly kind: string;
  /** 通道用途，一句话。 */
  readonly title?: string;
  /** key 的 JSON Schema。 */
  readonly schema: Record<string, unknown>;
  /** 一条可直接套用的示例。 */
  readonly example: unknown;
}

/** 没有通道文档时的兜底：至少把 kind 与 key 的形状说清楚。 */
const SUBSCRIBE_SCHEMA: ActionDescriptor['inputSchema'] = Object.freeze({
  type: 'object',
  required: ['kind', 'key'],
  properties: {
    kind: { type: 'string', minLength: 1 },
    key: {},
  },
});

/** 有通道文档时，key 用 `oneOf` 列全每一种通道，并附示例。 */
function subscribeSchemaOf(docs: readonly SubscriptionKeyDoc[]): ActionDescriptor['inputSchema'] {
  return {
    type: 'object',
    required: ['kind', 'key'],
    properties: {
      kind: {
        type: 'string',
        enum: docs.map((doc) => doc.kind),
        description: '订阅通道；key 的形状由它决定',
      },
      key: {
        description: '按 kind 选择对应的 key；每条附示例',
        oneOf: docs.map((doc) => ({
          ...doc.schema,
          ...(doc.title === undefined ? {} : { description: doc.title }),
          examples: [doc.example],
        })),
      },
    },
    examples: docs.map((doc) => ({ kind: doc.kind, key: doc.example })),
  };
}

const UNSUBSCRIBE_SCHEMA: ActionDescriptor['inputSchema'] = Object.freeze({
  type: 'object',
  required: ['subscriptionId'],
  properties: {
    subscriptionId: { type: 'string', minLength: 1 },
  },
});

function rejected(code: string, message: string): OwnActionResult {
  return { status: 'rejected', data: { code, message } };
}

function plainArgs(call: ActionCall): Record<string, unknown> | undefined {
  const args = call.args;
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return undefined;
  return args as Record<string, unknown>;
}

type AgentGate =
  | { readonly ok: true; readonly agentSessionId: string }
  | { readonly ok: false; readonly result: OwnActionResult };

/** 订阅属于某个 agent session：没有它的调用无法归属，也进不了投递。 */
function agentGate(call: ActionCall, args: Record<string, unknown> | undefined): AgentGate {
  if (call.actor !== 'agent') return { ok: false, result: rejected('bad-actor', `${call.name} requires actor agent`) };
  const agentSessionId = call.agentSessionId;
  if (typeof agentSessionId !== 'string' || agentSessionId.trim() === '') {
    return { ok: false, result: rejected('missing-agent-session', `${call.name} requires agentSessionId`) };
  }
  if (args === undefined) return { ok: false, result: rejected('bad-args', `${call.name} args must be a plain object`) };
  return { ok: true, agentSessionId };
}

function subscribeAction(port: SubscriptionPort, docs: readonly SubscriptionKeyDoc[]): OwnAction {
  return {
    descriptor: {
      name: 'subscribe', owner: 'compose', riskClass: 'write',
      inputSchema: docs.length === 0 ? SUBSCRIBE_SCHEMA : subscribeSchemaOf(docs),
      returns: { type: 'object', properties: { subscriptionId: { type: 'string' } } },
      errors: ['bad-actor', 'missing-agent-session', 'bad-args', 'unsupported'],
    },
    async execute(call) {
      const args = plainArgs(call);
      const gate = agentGate(call, args);
      if (!gate.ok) return gate.result;
      const kind = args!['kind'];
      if (typeof kind !== 'string' || kind.trim() === '') return rejected('bad-args', 'subscribe requires kind');
      const key = args!['key'];
      if (key === undefined) return rejected('bad-args', 'subscribe requires key');
      const { subscriptionId } = await port.open({ agentSessionId: gate.agentSessionId, kind, key });
      return { status: 'accepted', data: { subscriptionId } };
    },
  };
}

function unsubscribeAction(port: SubscriptionPort): OwnAction {
  return {
    descriptor: {
      name: 'unsubscribe', owner: 'compose', riskClass: 'write', inputSchema: UNSUBSCRIBE_SCHEMA,
      examples: [{ subscriptionId: 'sub_1' }],
      returns: { type: 'object', properties: { subscriptionId: { type: 'string' } } },
      errors: ['bad-args', 'unknown-subscription'],
    },
    async execute(call) {
      const args = plainArgs(call);
      const gate = agentGate(call, args);
      if (!gate.ok) return gate.result;
      const subscriptionId = args!['subscriptionId'];
      if (typeof subscriptionId !== 'string' || subscriptionId.trim() === '') {
        return rejected('bad-args', 'unsubscribe requires subscriptionId');
      }
      const closed = await port.close({ agentSessionId: gate.agentSessionId, subscriptionId });
      if (!closed) throw new ComposeError('unknown-subscription', subscriptionId);
      return { status: 'accepted', data: { subscriptionId } };
    },
  };
}

export function createSubscriptionActions(
  port: SubscriptionPort,
  docs: readonly SubscriptionKeyDoc[] = [],
): OwnAction[] {
  return [subscribeAction(port, docs), unsubscribeAction(port)];
}
