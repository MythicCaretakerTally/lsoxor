// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 出站守卫:失败负缓存 + 指数退避 + 并发上限。
 *
 * 这一层存在的理由是一条实测出来的死循环:慢链路上一个大包(1.17 MB 的合约目录)
 * 每次都在 10 秒超时处被掐断 → 失败不进任何缓存 → 5 秒一轮的调用方立刻再来一次。
 * 于是流量全花在「同一份下不完的响应」上,而每一轮都比上一轮更慢。
 *
 * 两条边界:
 *  1. **只对「暂时性」失败退避**:网络错误 / 超时 / 429 / 5xx。`not-covered` 这类
 *     4xx 是调用方的错,退避它只会把一个参数错误藏起来。
 *  2. **键是 host + pathname,不是完整 URL**:同一端点换 query 还是同一份配额与
 *     同一份超时;按完整 URL 分键会让 26 个标的各退各的,风暴照旧。
 *
 * @module dsh-invest/host/feed/guard
 */

/** 一次「能不能发」的判定结果。`number` 是要等的毫秒数。 */
export type AdmitResult = number | undefined;

/** 失败退避面。 */
export interface OutboundGuard {
  /** 放行返回 `undefined`;否则返回还差多少毫秒。 */
  admit(url: string): AdmitResult;
  succeed(url: string): void;
  fail(url: string): void;
  /** 诊断:现在有几个键在冷却。 */
  cooling(): number;
}

/** 构造参数。 */
export interface OutboundGuardOptions {
  readonly now?: () => number;
  /** 第一次失败后的冷却;之后翻倍。缺省 2 秒。 */
  readonly baseTtlMs?: number;
  /** 冷却上限;缺省 60 秒。 */
  readonly maxTtlMs?: number;
}

const DEFAULT_BASE_TTL_MS = 2_000;
const DEFAULT_MAX_TTL_MS = 60_000;

/**
 * 退避键:host + pathname。
 * @param url - 完整 URL。
 * @returns 稳定键;URL 非法时退回原串(仍然比「全都共用一个键」好)。
 */
function keyOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return url;
  }
}

/**
 * 造一个退避守卫。
 * @param options - 时钟与冷却参数。
 * @returns 守卫面。
 */
export function createOutboundGuard(options: OutboundGuardOptions = {}): OutboundGuard {
  const now = options.now ?? Date.now;
  const baseTtlMs = options.baseTtlMs ?? DEFAULT_BASE_TTL_MS;
  const maxTtlMs = options.maxTtlMs ?? DEFAULT_MAX_TTL_MS;
  const entries = new Map<string, { failures: number; retryAt: number }>();

  return {
    admit(url) {
      const key = keyOf(url);
      const entry = entries.get(key);
      if (entry === undefined) return undefined;
      const left = entry.retryAt - now();
      if (left > 0) return left;
      // 冷却到期只放开闸门,**保留失败计数**:下一枪再失败要继续翻倍,而不是回到 2 秒。
      entry.retryAt = 0;
      return undefined;
    },
    succeed(url) {
      entries.delete(keyOf(url));
    },
    fail(url) {
      const key = keyOf(url);
      const entry = entries.get(key);
      const failures = (entry?.failures ?? 0) + 1;
      const ttl = Math.min(maxTtlMs, baseTtlMs * 2 ** (failures - 1));
      entries.set(key, { failures, retryAt: now() + ttl });
    },
    cooling() {
      const at = now();
      let count = 0;
      for (const entry of entries.values()) if (entry.retryAt > at) count += 1;
      return count;
    },
  };
}

/** 并发闸。 */
export interface Semaphore {
  run<T>(task: () => Promise<T>): Promise<T>;
  /** 诊断:当前在跑的与排队的。 */
  stats(): { active: number; waiting: number };
}

/**
 * 造一个 FIFO 信号量。
 *
 * 为什么要它:一次 tick 里对 26 个标的各发一条请求,在慢链路上会互相挤占带宽,
 * 结果是**每一条都变慢**、每一条都超时。压到 6 条并发,单条才有机会在超时前
 * 完成,而总吞吐不会更差。
 * @param limit - 同时最多几条。
 * @returns 闸门。
 */
export function createSemaphore(limit: number): Semaphore {
  const max = Math.max(1, Math.floor(limit));
  let active = 0;
  const queue: Array<() => void> = [];

  const release = (): void => {
    active -= 1;
    const next = queue.shift();
    if (next !== undefined) next();
  };

  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (active >= max) {
        await new Promise<void>((resolve) => { queue.push(resolve); });
      }
      active += 1;
      try {
        return await task();
      } finally {
        release();
      }
    },
    stats() {
      return { active, waiting: queue.length };
    },
  };
}
