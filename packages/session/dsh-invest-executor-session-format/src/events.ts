// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 日志的 24 个事件组，顺序即 spec §09 的分类树顺序。 */
export const EXECUTOR_EVENT_GROUPS = [
  'session', 'link', 'scheduler', 'trigger', 'cycle', 'market', 'inject', 'agent',
  'action', 'policy', 'risk', 'approval', 'venue', 'order', 'fill', 'book',
  'reconcile', 'error', 'checkpoint', 'log', 'title', 'strategy', 'script', 'account',
] as const;

export type ExecutorEventGroup = (typeof EXECUTOR_EVENT_GROUPS)[number];

/** 日志的 73 个一等事件类型。 */
export const EXECUTOR_EVENT_TYPES = [
  'session/created', 'session/started', 'session/stopped', 'session/failed', 'session/recovered',
  'link/agent-opened', 'link/agent-closed', 'link/account-opened', 'link/account-closed',
  'scheduler/armed', 'scheduler/tick', 'scheduler/coalesced', 'scheduler/stalled', 'scheduler/stopped',
  'trigger/defined', 'trigger/armed', 'trigger/disarmed', 'trigger/fired', 'trigger/suppressed',
  'trigger/rebased', 'trigger/rejected', 'trigger/closed',
  'cycle/start', 'cycle/end',
  'market/watch-opened', 'market/watch-degraded', 'market/watch-closed', 'market/watch-truncated',
  'market/observation', 'market/gap',
  'inject/prepared', 'inject/sent', 'inject/delivered', 'inject/failed',
  'agent/turn',
  'action/call', 'action/result', 'action/rejected',
  'policy/set',
  'risk/assess', 'risk/kill-switch', 'risk/liquidation',
  'approval/request', 'approval/decided', 'approval/withdrawn',
  'venue/call', 'venue/result', 'venue/error',
  'order/intent', 'order/ack', 'order/partial', 'order/filled', 'order/canceled', 'order/rejected',
  'order/unknown', 'order/adopted',
  'fill/fill',
  'book/snapshot',
  'reconcile/started', 'reconcile/snapshot', 'reconcile/drift', 'reconcile/resolved',
  'reconcile/finished', 'reconcile/failed',
  'error/raised', 'error/cleared',
  'checkpoint/created',
  'log/repaired',
  'title/title',
  'strategy/revision',
  'script/written', 'script/removed',
  'account/config',
] as const;

export type ExecutorEventType = (typeof EXECUTOR_EVENT_TYPES)[number];

const TYPE_SET: ReadonlySet<string> = new Set(EXECUTOR_EVENT_TYPES);

/** 类型名前缀。 */
export function groupOf(type: ExecutorEventType): ExecutorEventGroup {
  return type.slice(0, type.indexOf('/')) as ExecutorEventGroup;
}

/** 判断一个字符串是否是 一等事件类型。 */
export function isEventType(value: string): value is ExecutorEventType {
  return TYPE_SET.has(value);
}

/** action/call 与执行器归属的目标；compose 是主 agent 面。 */
export type ActionTarget =
  | { readonly kind: 'compose' }
  | {
    readonly kind: 'executor';
    readonly executorId: string;
    readonly accountId: string;
    /** 执行器身份；旧事件没有，展示层才需要拆 `executorId`。 */
    readonly pluginId?: string;
    readonly kindLabel?: string;
    readonly mode?: string;
  };
