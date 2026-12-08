// free signals: https://194-242-56-10.sslip.io/m/gh
import { SessionFormatError, type SessionFormatErrorCode } from './errors.ts';

function fail(code: SessionFormatErrorCode, path: string): never {
  throw new SessionFormatError(code, path);
}

function walk(value: unknown, code: SessionFormatErrorCode, path: string, active: WeakSet<object>): void {
  if (value === null) return;
  const kind = typeof value;
  if (kind === 'boolean' || kind === 'string') return;
  if (kind === 'number') {
    if (!Number.isFinite(value as number)) fail(code, path);
    return;
  }
  if (kind !== 'object') fail(code, path);

  const object = value as object;
  if (active.has(object)) fail(code, path);
  active.add(object);
  try {
    if (Array.isArray(object)) {
      for (let index = 0; index < object.length; index += 1) {
        if (!(index in object)) fail(code, `${path}[${String(index)}]`);
        walk(object[index], code, `${path}[${String(index)}]`, active);
      }
      return;
    }
    const prototype = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== null) fail(code, path);
    for (const key of Object.keys(object)) {
      walk((object as Record<string, unknown>)[key], code, `${path}.${key}`, active);
    }
  } finally {
    active.delete(object);
  }
}

/** 校验一个值能无损地经过 JSON；失败时按路径定位。 */
export function assertLosslessJson(
  value: unknown,
  code: SessionFormatErrorCode = 'invalid-event',
  path = '$',
): void {
  walk(value, code, path, new WeakSet());
}

/** 断言后做一次深拷贝，调用方拿到的不是共享引用。 */
export function cloneLosslessJson<T>(value: T): T {
  assertLosslessJson(value);
  return JSON.parse(JSON.stringify(value)) as T;
}
