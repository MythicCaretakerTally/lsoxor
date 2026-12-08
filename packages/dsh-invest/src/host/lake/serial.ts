// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 进程内按序列串行化。
 *
 * 单写者锁只解决跨进程；同一个湖里「压实读 tail → 清 tail」与「同步追加 tail」
 * 是两个定时器上的并发动作，必须按序列互斥，否则压实会 rename 掉刚追加的那一行。
 *
 * **锁不可重入**：同一个 key 的 fn 内部再 `withSeriesLock` 同一个 key 会**永久等待**
 * —— 新的链排在自己后面。需要复用的逻辑要拆出不取锁的 `*Unlocked` 变体（见
 * `compact.ts` / `indexer.ts` 的写法），不要在锁内调用会自己取锁的公开函数。
 *
 * @module dsh-invest/host/lake/serial
 */

const chains = new Map<string, Promise<unknown>>();

/** 同一个 key 的 fn 串行执行；不同 key 互不影响。 */
export function withSeriesLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = chains.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(fn);
  const tail = next.catch(() => undefined);
  chains.set(key, tail);
  void tail.finally(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });
  return next;
}
