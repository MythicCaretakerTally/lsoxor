// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { SessionFormatError } from './errors.ts';
import { assertLosslessJson, cloneLosslessJson } from './json.ts';
import { isEventType } from './events.ts';
import type { ExecutorEventType } from './events.ts';

export type PluginRecordType = `plugin:${string}`;

export interface ExecutorEvent {
  readonly v: 2;
  readonly seq: number;
  readonly at: number;
  readonly type: ExecutorEventType | PluginRecordType;
  readonly refs?: Readonly<Record<string, string | number>>;
  readonly data: unknown;
  readonly ignorable?: true;
}

const KEYS: ReadonlySet<string> = new Set(['v', 'seq', 'at', 'type', 'refs', 'data', 'ignorable']);

function invalid(detail: string): never {
  throw new SessionFormatError('invalid-envelope', detail);
}

function isPlain(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function parseRefs(value: unknown): Readonly<Record<string, string | number>> {
  if (!isPlain(value)) invalid('refs must be a plain object');
  const entries: Array<[string, string | number]> = [];
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') {
      entries.push([key, entry]);
    } else if (typeof entry === 'number' && Number.isFinite(entry)) {
      entries.push([key, entry]);
    } else {
      invalid(`refs.${key} must be a string or number`);
    }
  }
  // Object.fromEntries 用 CreateDataProperty，__proto__ 这类 ref 名不会被原型 setter 吞掉。
  return Object.freeze(Object.fromEntries(entries));
}

/** 解析并冻结一条事件信封；旧版本信封按 invalid-envelope 拒绝。 */
export function parseExecutorEvent(value: unknown): ExecutorEvent {
  if (!isPlain(value)) invalid('event must be a plain object');
  const extra = Object.keys(value).filter((key) => !KEYS.has(key));
  if (extra.length > 0) invalid(`event has unknown key ${extra[0] ?? ''}`);

  if (value['v'] !== 2) invalid('v must be 2');

  const seq = value['seq'];
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 1) {
    invalid('seq must be a safe integer >= 1');
  }
  const at = value['at'];
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0) {
    invalid('at must be a safe integer >= 0');
  }
  const type = value['type'];
  if (typeof type !== 'string' || type === '') invalid('type must be a non-empty string');
  const ignorable = value['ignorable'];
  if (ignorable !== undefined && ignorable !== true) invalid('ignorable must be true when present');

  let resolved: ExecutorEventType | PluginRecordType;
  if (isEventType(type)) {
    if (ignorable !== undefined) invalid('first-class event must not be ignorable');
    resolved = type;
  } else if (type.startsWith('plugin:')) {
    if (ignorable !== true) invalid('plugin record must be ignorable');
    if (type.length === 'plugin:'.length) invalid('plugin record type must have a suffix');
    resolved = type as PluginRecordType;
  } else {
    throw new SessionFormatError('unknown-event', type);
  }

  if (!('data' in value)) invalid('data is required');
  assertLosslessJson(value['data'], 'invalid-envelope', '$.data');

  const refs = value['refs'];
  return Object.freeze({
    v: 2,
    seq,
    at,
    type: resolved,
    ...(refs !== undefined ? { refs: parseRefs(refs) } : {}),
    data: Object.freeze(cloneLosslessJson(value['data'])),
    ...(ignorable === true ? { ignorable: true as const } : {}),
  });
}
