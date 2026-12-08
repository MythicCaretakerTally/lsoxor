/**
 * 晚到服务的可观察单值持有者。
 *
 * `useSyncExternalStore` 要求「没变时返回同一个引用」,所以这里只在 `set` 真的
 * 换了值时通知;`getSnapshot` 两次读取之间不变。
 *
 * @module dsh-invest-me/client/store
 */

/** 一个可观察的单值。 */
export interface ValueStore<T> {
  subscribe(listener: () => void): () => void;
  getSnapshot(): T;
  set(value: T): void;
}

/**
 * 造一个单值持有者。
 * @param initial - 初始值。
 * @returns 持有者。
 */
export function createValueStore<T>(initial: T): ValueStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => value,
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch {
          /* 订阅者抛错不该带走持有者 */
        }
      }
    },
  };
}
