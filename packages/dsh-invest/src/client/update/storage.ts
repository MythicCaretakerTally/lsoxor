// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 更新状态的本地持有:一个「正在装」标记 + 一条一次性结果。
 *
 * 为什么必须是两处而不是一处:
 *
 * · **pending 进 localStorage**。更新会把发起它的那个插件卸掉重挂,HMR 期间还
 *   可能整页重载;标记得活过这些。
 * · **receipt 进 sessionStorage**。结果是给「这次会话」看的:重启 DSH 之后
 *   「重启生效」这句话就不该再出现,而浏览器重开一个新窗口也不该继承昨天的一条
 *   更新提示。同一个标签页里刷新仍会保留(此时它仍然准确)。
 *
 * 三个动作都**永不抛错**:localStorage 在隐私模式/配额满时会抛,一个更新提示
 * 不该让整页挂掉。
 *
 * @module dsh-invest/client/update/storage
 */

import type { InvestUpdatePending, InvestUpdateReceipt } from './types.ts';

/** 存储面;测试可以塞内存实现。 */
export interface UpdateStoragePort {
  readPending(): InvestUpdatePending | undefined;
  writePending(value: InvestUpdatePending): void;
  clearPending(): void;
  readReceipt(): InvestUpdateReceipt | undefined;
  writeReceipt(value: InvestUpdateReceipt): void;
  clearReceipt(): void;
}

/** 浏览器 `Storage` 的最小切面。 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** pending 的键。 */
export const PENDING_KEY = 'dsh-invest:update:v1';

/** receipt 的键(按会话存活)。 */
export const RECEIPT_KEY = 'dsh-invest:update:receipt:v1';

/** 一个值的普通对象视图。 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** 读一个 JSON 对象;读不到/坏了都当没有。 */
function readJson(storage: StorageLike | undefined, key: string): Record<string, unknown> | undefined {
  if (storage === undefined) return undefined;
  try {
    const raw = storage.getItem(key);
    if (raw === null || raw.trim() === '') return undefined;
    return asRecord(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

/** 写一个 JSON 对象;写不进去就静默放弃。 */
function writeJson(storage: StorageLike | undefined, key: string, value: unknown): void {
  if (storage === undefined) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    /* 配额满/隐私模式:提示丢了不影响更新本身。 */
  }
}

/** 删一个键;删不掉也一样静默。 */
function remove(storage: StorageLike | undefined, key: string): void {
  if (storage === undefined) return;
  try {
    storage.removeItem(key);
  } catch {
    /* 同上。 */
  }
}

/** `pending` 的形状校验。 */
function pendingOf(record: Record<string, unknown> | undefined): InvestUpdatePending | undefined {
  if (record === undefined) return undefined;
  const bundle = textOf(record['bundle']);
  const from = textOf(record['from']);
  const to = textOf(record['to']);
  const at = record['at'];
  if (bundle === undefined || from === undefined || to === undefined || typeof at !== 'number' || !Number.isFinite(at)) {
    return undefined;
  }
  return { bundle, from, to, at };
}

/** `receipt` 的形状校验。 */
function receiptOf(record: Record<string, unknown> | undefined): InvestUpdateReceipt | undefined {
  const pending = pendingOf(record);
  if (pending === undefined || record === undefined) return undefined;
  const outcome = record['outcome'];
  if (outcome !== 'applied' && outcome !== 'restart-required' && outcome !== 'cancelled' && outcome !== 'failed') {
    return undefined;
  }
  const message = textOf(record['message']);
  return {
    ...pending,
    outcome,
    ...(message === undefined ? {} : { message }),
    ...(record['restored'] === true ? { restored: true } : {}),
  };
}

/** 取一个 `Storage`;拿不到就返回 undefined(整个持有退化成「什么都没有」)。 */
function resolveStorage(kind: 'localStorage' | 'sessionStorage'): StorageLike | undefined {
  try {
    const candidate = (globalThis as { [key: string]: unknown })[kind];
    if (typeof candidate !== 'object' || candidate === null) return undefined;
    const storage = candidate as Partial<StorageLike>;
    return typeof storage.getItem === 'function' && typeof storage.setItem === 'function'
      && typeof storage.removeItem === 'function'
      ? storage as StorageLike
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 造一份本地持有。
 * @param env - 注入的两个存储(测试);缺省取 `globalThis` 上的。
 * @returns 读写面。
 */
export function createUpdateStorage(env: {
  readonly local?: StorageLike;
  readonly session?: StorageLike;
} = {}): UpdateStoragePort {
  const local = env.local ?? resolveStorage('localStorage');
  const session = env.session ?? resolveStorage('sessionStorage');
  return {
    readPending: () => pendingOf(readJson(local, PENDING_KEY)),
    writePending: (value) => { writeJson(local, PENDING_KEY, value); },
    clearPending: () => { remove(local, PENDING_KEY); },
    readReceipt: () => receiptOf(readJson(session, RECEIPT_KEY)),
    writeReceipt: (value) => { writeJson(session, RECEIPT_KEY, value); },
    clearReceipt: () => { remove(session, RECEIPT_KEY); },
  };
}
