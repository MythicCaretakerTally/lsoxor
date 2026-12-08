/**
 * 内存 LRU。
 *
 * 用 `Map` 的插入序当 recency 序:读与写都先 `delete` 再 `set`,于是迭代器的
 * 第一个 key 恒为最久未用。这样不需要额外的双向链表,而代价每次操作是 O(1)。
 *
 * 容量在构造时校验成**正整数**而不是运行时钳制:一个容量 0 或 1.5 的缓存意味着
 * 配置写错了 —— 让它静默退化,读方会以为缓存生效。
 * @module dsh-invest/host/feed/lru
 */

/** LRU 的公开面。 */
export interface Lru<K, V> {
  /** 读并刷新顺序;没有时 `undefined`。 */
  get(key: K): V | undefined;
  /** 写入/更新并刷新顺序;超容量时淘汰最久未用。 */
  set(key: K, value: V): void;
  /** 当前条目数。 */
  size(): number;
}

/** 构造参数。 */
export interface LruOptions {
  /** 条目上限,必须是正整数。 */
  readonly capacity: number;
}

/**
 * 造一个内存 LRU。
 * @param options - 容量。
 * @returns 缓存。
 */
export function createLru<K, V>(options: LruOptions): Lru<K, V> {
  if (!Number.isInteger(options.capacity) || options.capacity < 1) {
    throw new RangeError(`LRU 容量必须是正整数,收到 ${String(options.capacity)}。`);
  }
  const capacity = options.capacity;
  // Map 的迭代序即插入序:最前面的 key 就是最久未用的那一条。
  const entries = new Map<K, V>();

  return {
    get(key) {
      if (!entries.has(key)) return undefined;
      const value = entries.get(key) as V;
      // 读也算一次使用:删掉再塞回去,把它挪到队尾。
      entries.delete(key);
      entries.set(key, value);
      return value;
    },

    set(key, value) {
      // 先删再写:已有 key 时这既是「更新」也是「刷新」,不会让 size 增长。
      entries.delete(key);
      entries.set(key, value);
      while (entries.size > capacity) {
        const oldest = entries.keys().next();
        if (oldest.done === true) break;
        entries.delete(oldest.value);
      }
    },

    size() {
      return entries.size;
    },
  };
}
