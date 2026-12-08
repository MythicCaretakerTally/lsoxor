// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { SessionFormatError } from './errors.ts';
import { assertLosslessJson } from './json.ts';

/** 归本文件校验的七组；其余组各有自己的 payload guard。 */
const CONTROL_GROUPS: ReadonlySet<string> = new Set(['session', 'link', 'scheduler', 'trigger', 'cycle', 'market', 'script']);

const CONTROL = /[\u0000-\u001f\u007f]/;
const SCRIPT_BODY_CONTROL = /\u0000/;

const TICK_CAUSES = ['schedule', 'push', 'manual', 'restore'] as const;
const CLOSED_OUTCOMES = ['injected', 'held', 'no-agent', 'expired'] as const;

type FieldKind = 'text' | 'body' | 'time' | 'count' | 'plain' | 'json-object' | 'cause' | 'causes' | 'outcome';

interface Shape {
  readonly required: readonly string[];
  readonly optional: readonly string[];
  readonly kinds: Readonly<Record<string, FieldKind>>;
}

interface ControlPayload {
  readonly [field: string]: unknown;
}

function invalid(group: string, detail: string): never {
  throw new SessionFormatError('invalid-event', `${group} ${detail}`);
}

function plain(value: unknown, group: string): ControlPayload {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalid(group, 'payload must be a plain object');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) invalid(group, 'payload must be a plain object');
  return value as ControlPayload;
}

function text(value: unknown, group: string, label: string, max = 200): void {
  if (typeof value !== 'string' || value === '' || value.length > max || CONTROL.test(value)) {
    invalid(group, `${label} must be a non-empty string of at most ${String(max)} characters`);
  }
}

function body(value: unknown, group: string, label: string): void {
  if (typeof value !== 'string' || value === '' || value.length > 20_000 || SCRIPT_BODY_CONTROL.test(value)) {
    invalid(group, `${label} must be a non-empty script body of at most 20000 characters`);
  }
}

function time(value: unknown, group: string, label: string): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    invalid(group, `${label} must be a non-negative safe integer`);
  }
}

function count(value: unknown, group: string, label: string): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    invalid(group, `${label} must be a safe integer >= 0`);
  }
}

function nestedPlain(value: unknown, group: string, label: string): void {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalid(group, `${label} must be a plain object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) invalid(group, `${label} must be a plain object`);
}

function oneOf(value: unknown, allowed: readonly string[], group: string, label: string): void {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    invalid(group, `${label} must be one of ${allowed.join(', ')}`);
  }
}

function jsonObject(value: unknown, group: string, label: string): void {
  nestedPlain(value, group, label);
  assertLosslessJson(value, 'invalid-event', label);
}

function causeList(value: unknown, group: string, label: string): void {
  if (!Array.isArray(value)) invalid(group, `${label} must be an array`);
  // 稀疏数组的洞不会被 forEach 看到，先过一遍 JSON 往返再按索引校验。
  assertLosslessJson(value, 'invalid-event', label);
  for (let index = 0; index < value.length; index += 1) {
    oneOf(value[index], TICK_CAUSES, group, `${label}[${String(index)}]`);
  }
}

function shape(required: readonly string[], optional: readonly string[], kinds: Record<string, FieldKind>): Shape {
  return { required, optional, kinds };
}

/** §09 catalog 的 control 六组；字段即该 type 的全部合法键。 */
const SHAPES: Readonly<Record<string, Shape>> = {
  'session/created': shape(['by'], [], { by: 'text' }),
  'session/started': shape(['by'], [], { by: 'text' }),
  'session/stopped': shape(['reason'], ['by'], { reason: 'text', by: 'text' }),
  'session/failed': shape(['code'], ['by', 'reason'], { code: 'text', by: 'text', reason: 'text' }),
  'session/recovered': shape(['previousOwner', 'gapMs'], ['by', 'reconcileId'], {
    previousOwner: 'text', gapMs: 'count', by: 'text', reconcileId: 'text',
  }),

  'link/agent-opened': shape(['agentSessionId'], ['by'], { agentSessionId: 'text', by: 'text' }),
  'link/agent-closed': shape(['agentSessionId'], ['by', 'reason'], {
    agentSessionId: 'text', by: 'text', reason: 'text',
  }),
  'link/account-opened': shape(['executorId', 'accountId'], ['by'], {
    executorId: 'text', accountId: 'text', by: 'text',
  }),
  'link/account-closed': shape(['executorId', 'accountId'], ['by', 'reason'], {
    executorId: 'text', accountId: 'text', by: 'text', reason: 'text',
  }),

  'scheduler/armed': shape(['schedule', 'committedAt', 'nextAt'], ['timeZone'], {
    schedule: 'plain', committedAt: 'time', nextAt: 'time', timeZone: 'text',
  }),
  'scheduler/tick': shape(['at', 'scheduledAt', 'cause', 'evaluated', 'fired'], ['skipped', 'nextAt'], {
    at: 'time', scheduledAt: 'time', cause: 'cause', evaluated: 'count', fired: 'count', skipped: 'count',
    nextAt: 'time',
  }),
  'scheduler/coalesced': shape(['pendingCount', 'causes'], ['at'], {
    pendingCount: 'count', causes: 'causes', at: 'time',
  }),
  'scheduler/stalled': shape(['lateMs'], ['expectedAt', 'blockedBy'], {
    lateMs: 'count', expectedAt: 'time', blockedBy: 'text',
  }),
  'scheduler/stopped': shape(['reason', 'lastTickAt'], [], { reason: 'text', lastTickAt: 'time' }),

  'trigger/defined': shape(['triggerId'], ['definition'], {
    triggerId: 'text', definition: 'json-object',
  }),
  'trigger/armed': shape(['triggerId'], [], { triggerId: 'text' }),
  'trigger/disarmed': shape(['triggerId'], [], { triggerId: 'text' }),
  'trigger/fired': shape(['triggerId', 'fireId', 'occurrenceKey'], ['evidence'], {
    triggerId: 'text', fireId: 'text', occurrenceKey: 'text', evidence: 'json-object',
  }),
  'trigger/suppressed': shape(['triggerId', 'reason'], [], { triggerId: 'text', reason: 'text' }),
  'trigger/rebased': shape(['triggerId', 'reason'], [], { triggerId: 'text', reason: 'text' }),
  'trigger/rejected': shape(['reason'], [], { reason: 'text' }),
  'trigger/closed': shape(['triggerId', 'outcome'], ['reason'], {
    triggerId: 'text', outcome: 'outcome', reason: 'text',
  }),

  'cycle/start': shape(['cycleId', 'stimulus'], [], { cycleId: 'text', stimulus: 'plain' }),
  'cycle/end': shape(['cycleId', 'reason'], ['counts'], { cycleId: 'text', reason: 'text', counts: 'plain' }),

  'market/watch-opened': shape(['watchId', 'mode'], [], { watchId: 'text', mode: 'text' }),
  'market/watch-degraded': shape(['watchId', 'mode'], ['reason'], { watchId: 'text', mode: 'text', reason: 'text' }),
  'market/watch-closed': shape(['watchId'], ['reason'], { watchId: 'text', reason: 'text' }),
  'market/watch-truncated': shape(['watchId', 'skipped'], [], { watchId: 'text', skipped: 'count' }),
  'market/observation': shape(['watchId', 'at'], [], { watchId: 'text', at: 'time' }),
  'market/gap': shape(['from', 'to', 'missingBars'], ['watchId'], {
    from: 'time', to: 'time', missingBars: 'count', watchId: 'text',
  }),

  'script/written': shape(['scriptId', 'revision', 'body', 'timeframe', 'plot', 'digest', 'chars', 'origin'], ['title', 'strategyId', 'indicatorId'], {
    scriptId: 'text', revision: 'count', body: 'body', timeframe: 'text', plot: 'text',
    digest: 'text', chars: 'count', origin: 'text', title: 'text', strategyId: 'text', indicatorId: 'text',
  }),
  'script/removed': shape(['scriptId'], [], { scriptId: 'text' }),
};

/** 本文件能校验的 type 全集；测试用它钉住「目录里六组的每个 type 都有形状」。 */
export const CONTROL_PAYLOAD_TYPES: readonly string[] = Object.freeze(Object.keys(SHAPES));

function field(group: string, name: string, kind: FieldKind, value: unknown, label: string): void {
  switch (kind) {
    case 'text':
      return text(value, group, `${label}.${name}`);
    case 'body':
      return body(value, group, `${label}.${name}`);
    case 'time':
      return time(value, group, `${label}.${name}`);
    case 'count':
      return count(value, group, `${label}.${name}`);
    case 'plain':
      return nestedPlain(value, group, `${label}.${name}`);
    case 'cause':
      return oneOf(value, TICK_CAUSES, group, `${label}.${name}`);
    case 'causes':
      return causeList(value, group, `${label}.${name}`);
    case 'outcome':
      return oneOf(value, CLOSED_OUTCOMES, group, `${label}.${name}`);
    case 'json-object':
      return jsonObject(value, group, `${label}.${name}`);
    default:
      return invalid(group, `${label}.${name} has no validator`);
  }
}

/**
 * 校验 §09 control 组的一条 payload：必填键、可选键类型、枚举；
 * 不推断跨事件不变量（fired 必须有 closed 之类属于 projection）。
 */
export function assertControlPayload(type: string, data: unknown): void {
  const slash = type.indexOf('/');
  const group = slash < 0 ? type : type.slice(0, slash);
  const shapeOf = slash < 0 ? undefined : SHAPES[type];
  if (shapeOf === undefined || !CONTROL_GROUPS.has(group)) {
    throw new SessionFormatError('unknown-event', `control payload does not cover ${type}`);
  }
  const payload = plain(data, group);
  const label = type.slice(slash + 1);
  const allowed = new Set([...shapeOf.required, ...shapeOf.optional]);
  for (const key of Object.keys(payload)) {
    if (!allowed.has(key)) invalid(group, `${label} has unknown key ${key}`);
  }
  for (const key of shapeOf.required) {
    if (!(key in payload)) invalid(group, `${label}.${key} is required`);
  }
  for (const key of allowed) {
    if (!(key in payload)) continue;
    const value = payload[key];
    if (value === undefined) {
      if (shapeOf.required.includes(key)) invalid(group, `${label}.${key} is required`);
      continue;
    }
    const kind = shapeOf.kinds[key];
    if (kind === undefined) invalid(group, `${label}.${key} has no validator`);
    field(group, key, kind, value, label);
  }
}
