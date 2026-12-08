import { SessionFormatError } from './errors.ts';
import { assertInstrumentField } from './instrument.ts';
import { assertLosslessJson } from './json.ts';

/** 归本文件校验的七组；其余组各有自己的 payload guard。 */
const EXECUTION_GROUPS: ReadonlySet<string> = new Set([
  'inject', 'agent', 'action', 'policy', 'risk', 'approval', 'venue',
]);

const CONTROL = /[\u0000-\u001f\u007f]/;

/** inject/prepared.text 是提示正文，允许换行，上限按 UTF-8 字节算。 */
const MAX_BODY = 16_384;

const TURN_DECISIONS = ['act', 'hold', 'ask'] as const;
const ACTORS = ['human', 'agent', 'loop', 'automation'] as const;
const ADMISSIONS = ['immediate', 'next-step', 'next-turn', 'inject'] as const;
const ACTION_STATUSES = ['accepted', 'rejected', 'unknown'] as const;
const RISK_VERDICTS = ['allow', 'deny', 'ask'] as const;
const APPROVAL_OUTCOMES = ['approved', 'rejected'] as const;
const APPROVAL_DECIDERS = ['policy', 'human', 'timeout'] as const;
const TARGET_KINDS = ['compose', 'executor'] as const;

type FieldKind =
  | 'text'
  | 'body'
  | 'time'
  | 'count'
  | 'version'
  | 'boolean'
  | 'json-object'
  | 'lossless'
  | 'instrument'
  | 'strings'
  | 'source'
  | 'target'
  | 'decision'
  | 'actor'
  | 'admission'
  | 'action-status'
  | 'verdict'
  | 'side'
  | 'liquidation-reason'
  | 'amount'
  | 'nonnegative'
  | 'positive'
  | 'approval-outcome'
  | 'approval-by';

interface Shape {
  readonly required: readonly string[];
  readonly optional: readonly string[];
  readonly kinds: Readonly<Record<string, FieldKind>>;
}

interface ExecutionPayload {
  readonly [field: string]: unknown;
}

function invalid(group: string, detail: string): never {
  throw new SessionFormatError('invalid-event', `${group} ${detail}`);
}

function plain(value: unknown, group: string): ExecutionPayload {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalid(group, 'payload must be a plain object');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) invalid(group, 'payload must be a plain object');
  return value as ExecutionPayload;
}

function nestedPlain(value: unknown, group: string, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalid(group, `${label} must be a plain object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) invalid(group, `${label} must be a plain object`);
  return value as Record<string, unknown>;
}

function text(value: unknown, group: string, label: string, max = 200): void {
  if (typeof value !== 'string' || value === '' || value.length > max || CONTROL.test(value)) {
    invalid(group, `${label} must be a non-empty string of at most ${String(max)} characters`);
  }
}

/** UTF-8 字节数：中文一个字占 3 字节，不能按 UTF-16 码元算 16 KiB。 */
function utf8Length(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code < 0x1_0000) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

function body(value: unknown, group: string, label: string): void {
  if (typeof value !== 'string' || value === '') {
    invalid(group, `${label} must be a non-empty string`);
  }
  if (utf8Length(value) > MAX_BODY) {
    invalid(group, `${label} must be at most ${String(MAX_BODY)} UTF-8 bytes`);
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

function version(value: unknown, group: string, label: string): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    invalid(group, `${label} must be a safe integer >= 1`);
  }
}

function boolean(value: unknown, group: string, label: string): void {
  if (typeof value !== 'boolean') invalid(group, `${label} must be a boolean`);
}

function amount(value: unknown, group: string, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalid(group, `${label} must be a finite number`);
  }
}

function nonnegative(value: unknown, group: string, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    invalid(group, `${label} must be a finite number >= 0`);
  }
}

function positive(value: unknown, group: string, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    invalid(group, `${label} must be a finite number > 0`);
  }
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

function lossless(value: unknown, group: string, label: string): void {
  assertLosslessJson(value, 'invalid-event', label);
}

function textList(value: unknown, group: string, label: string): void {
  if (!Array.isArray(value)) invalid(group, `${label} must be an array`);
  // 稀疏数组的洞不会被 forEach 看到，先过一遍 JSON 往返再按索引校验。
  assertLosslessJson(value, 'invalid-event', label);
  for (let index = 0; index < value.length; index += 1) {
    text(value[index], group, `${label}[${String(index)}]`);
  }
}

/** 注入来源：kind + key 指回订阅，at 是被投递那一帧的时间。 */
function source(value: unknown, group: string, label: string): void {
  const record = nestedPlain(value, group, label);
  const allowed: ReadonlySet<string> = new Set(['kind', 'key', 'at']);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) invalid(group, `${label}.${key} has unknown key`);
  }
  if (record.kind === undefined) invalid(group, `${label}.kind is required`);
  if (record.key === undefined) invalid(group, `${label}.key is required`);
  text(record.kind, group, `${label}.kind`);
  text(record.key, group, `${label}.key`);
  if (record.at !== undefined) time(record.at, group, `${label}.at`);
}

/** action 目标只有两种：组合门面，或指定执行器账户。 */
function target(value: unknown, group: string, label: string): void {
  const record = nestedPlain(value, group, label);
  oneOf(record.kind, TARGET_KINDS, group, `${label}.kind`);
  const allowed: ReadonlySet<string> = record.kind === 'compose'
    ? new Set(['kind'])
    : new Set(['kind', 'executorId', 'accountId']);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) invalid(group, `${label}.${key} has unknown key`);
  }
  if (record.kind !== 'executor') return;
  if (record.executorId === undefined) invalid(group, `${label}.executorId is required`);
  if (record.accountId === undefined) invalid(group, `${label}.accountId is required`);
  text(record.executorId, group, `${label}.executorId`);
  text(record.accountId, group, `${label}.accountId`);
}

function shape(required: readonly string[], optional: readonly string[], kinds: Record<string, FieldKind>): Shape {
  return { required, optional, kinds };
}

/** §09 catalog 的 execution 七组；字段即该 type 的全部合法键。 */
const SHAPES: Readonly<Record<string, Shape>> = {
  'inject/prepared': shape(
    ['injectionId', 'subscriptionId', 'agentSessionId', 'source', 'messageId', 'digest', 'text'],
    [],
    {
      injectionId: 'text', subscriptionId: 'text', agentSessionId: 'text', source: 'source',
      messageId: 'text', digest: 'text', text: 'body',
    },
  ),
  'inject/sent': shape([], ['injectionId', 'at'], { injectionId: 'text', at: 'time' }),
  'inject/delivered': shape(['agentSeq'], ['injectionId'], {
    injectionId: 'text', agentSeq: 'count',
  }),
  'inject/failed': shape(['reason'], ['injectionId'], { injectionId: 'text', reason: 'text' }),

  'agent/turn': shape(
    ['agentSessionId', 'decision', 'seqFrom', 'seqTo'],
    ['toolCalls', 'digest'],
    {
      agentSessionId: 'text', decision: 'decision', seqFrom: 'count', seqTo: 'count',
      toolCalls: 'strings', digest: 'text',
    },
  ),

  'action/call': shape(
    ['actionId', 'name', 'actor', 'args'],
    ['agentSessionId', 'requestId', 'admission', 'target', 'rationale'],
    {
      actionId: 'text', name: 'text', actor: 'actor', args: 'json-object',
      agentSessionId: 'text', requestId: 'text', admission: 'admission', target: 'target',
      rationale: 'text',
    },
  ),
  'action/result': shape(['actionId', 'status'], ['data'], {
    actionId: 'text', status: 'action-status', data: 'lossless',
  }),
  'action/rejected': shape(['actionId', 'reason'], [], { actionId: 'text', reason: 'text' }),

  'policy/set': shape(['policyId', 'version', 'value', 'by'], [], {
    policyId: 'text', version: 'version', value: 'lossless', by: 'text',
  }),

  'risk/assess': shape(['verdict', 'scope', 'policyVersion'], ['actionId', 'reason'], {
    verdict: 'verdict', scope: 'text', policyVersion: 'version', actionId: 'text', reason: 'text',
  }),
  'risk/kill-switch': shape(['latched', 'reason'], [], { latched: 'boolean', reason: 'text' }),
  'risk/liquidation': shape(
    ['executorId', 'accountId', 'instrument', 'currency', 'side', 'qty', 'price', 'reason', 'clientOrderId'],
    ['fee', 'markPrice', 'equity', 'maintenanceMargin', 'liquidationPrice', 'badDebt', 'at'],
    {
      executorId: 'text', accountId: 'text', instrument: 'instrument', currency: 'text',
      side: 'side', qty: 'positive', price: 'positive', reason: 'liquidation-reason',
      clientOrderId: 'text', fee: 'nonnegative', markPrice: 'positive', equity: 'amount',
      maintenanceMargin: 'nonnegative', liquidationPrice: 'positive', badDebt: 'nonnegative', at: 'time',
    },
  ),

  'approval/request': shape(['approvalId', 'actionId', 'policyId', 'dueAt'], [], {
    approvalId: 'text', actionId: 'text', policyId: 'text', dueAt: 'time',
  }),
  'approval/decided': shape(['approvalId', 'outcome', 'by', 'policyVersion'], ['reason'], {
    approvalId: 'text', outcome: 'approval-outcome', by: 'approval-by', policyVersion: 'version',
    reason: 'text',
  }),
  'approval/withdrawn': shape(['approvalId', 'by', 'reason'], [], {
    approvalId: 'text', by: 'text', reason: 'text',
  }),

  'venue/call': shape(['executorId', 'method'], ['at'], {
    executorId: 'text', method: 'text', at: 'time',
  }),
  'venue/result': shape(['executorId', 'method'], ['ok', 'latencyMs', 'error'], {
    executorId: 'text', method: 'text', ok: 'boolean', latencyMs: 'count', error: 'text',
  }),
  'venue/error': shape(['executorId', 'method', 'error'], [], {
    executorId: 'text', method: 'text', error: 'text',
  }),
};

/** 本文件能校验的 type 全集；测试用它钉住「目录里七组的每个 type 都有形状」。 */
export const EXECUTION_PAYLOAD_TYPES: readonly string[] = Object.freeze(Object.keys(SHAPES));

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
    case 'version':
      return version(value, group, `${label}.${name}`);
    case 'boolean':
      return boolean(value, group, `${label}.${name}`);
    case 'json-object':
      return jsonObject(value, group, `${label}.${name}`);
    case 'lossless':
      return lossless(value, group, `${label}.${name}`);
    case 'instrument':
      return assertInstrumentField(value, group, `${label}.${name}`);
    case 'strings':
      return textList(value, group, `${label}.${name}`);
    case 'source':
      return source(value, group, `${label}.${name}`);
    case 'target':
      return target(value, group, `${label}.${name}`);
    case 'decision':
      return oneOf(value, TURN_DECISIONS, group, `${label}.${name}`);
    case 'actor':
      return oneOf(value, ACTORS, group, `${label}.${name}`);
    case 'admission':
      return oneOf(value, ADMISSIONS, group, `${label}.${name}`);
    case 'action-status':
      return oneOf(value, ACTION_STATUSES, group, `${label}.${name}`);
    case 'verdict':
      return oneOf(value, RISK_VERDICTS, group, `${label}.${name}`);
    case 'side':
      return oneOf(value, ['buy', 'sell'], group, `${label}.${name}`);
    case 'liquidation-reason':
      return oneOf(value, ['maintenance-margin', 'adl', 'settlement'], group, `${label}.${name}`);
    case 'amount':
      return amount(value, group, `${label}.${name}`);
    case 'nonnegative':
      return nonnegative(value, group, `${label}.${name}`);
    case 'positive':
      return positive(value, group, `${label}.${name}`);
    case 'approval-outcome':
      return oneOf(value, APPROVAL_OUTCOMES, group, `${label}.${name}`);
    case 'approval-by':
      return oneOf(value, APPROVAL_DECIDERS, group, `${label}.${name}`);
    default:
      return invalid(group, `${label}.${name} has no validator`);
  }
}

/** 单条 payload 内部的字段依赖；跨事件不变量不在格式层。 */
function dependent(group: string, type: string, payload: ExecutionPayload, label: string): void {
  if (type === 'inject/prepared' && payload.messageId !== `msg_${String(payload.injectionId)}`) {
    invalid(group, `${label}.messageId must be msg_<injectionId>`);
  }
  if (type === 'action/call' && payload.actor === 'agent' && payload.agentSessionId === undefined) {
    invalid(group, `${label}.agentSessionId is required when actor is agent`);
  }
}

/**
 * 校验 §09 execution 组的一条 payload：必填键、可选键类型、枚举；
 * 不推断跨事件不变量（action 必有 result、审批生命周期之类属于 projection）。
 */
export function assertExecutionPayload(type: string, data: unknown): void {
  const slash = type.indexOf('/');
  const group = slash < 0 ? type : type.slice(0, slash);
  const shapeOf = slash < 0 ? undefined : SHAPES[type];
  if (shapeOf === undefined || !EXECUTION_GROUPS.has(group)) {
    throw new SessionFormatError('unknown-event', `execution payload does not cover ${type}`);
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
  dependent(group, type, payload, label);
}
