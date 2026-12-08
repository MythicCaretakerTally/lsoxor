/**
 * 共享实时订阅注册表:一条序列一条上游。
 *
 * 为什么要有这一层:`host/feed/live.ts` 每次 `subscribe` 都建**自己**的连接。于是
 * 同一个 `(venue, BTCUSDT, 1m)` 会同时被盯盘(给 Executor Session 喂价/触发保护单)和浏览器推送
 * (`market-stream`)各订一次 —— 两条 WS、两套轮询回退、两倍流量,而它们要的是同一
 * 份数据。实测时这个进程对 fapi 挂着 60+ 条并发连接,其中一半是这种重复。
 *
 * 三条边界:
 *  1. **键里必须有工作区**:不同工作区可以给同一个 venue 配不同的代理/数据源地址,
 *     共用一条上游会让一边看到另一边的数据(与 `market-stream` 同一条理由)。
 *  2. **宽限期,不是立即拆**:WS 抖动时「拆了又建」比「多留 30 秒」贵得多(一次
 *     TLS + 一次订阅,而且重建期间的 bar 要补)。最后一个订阅者走了先挂起,宽限内
 *     回来就复用。
 *  3. **一个订阅者抛错不拖垮别人**:上游只有一条,监听器是多份;逐个 try/catch。
 *
 * @module dsh-invest/host/feed/live-registry
 */

import type { LiveBarEvent } from './live.ts';

/** 一条序列的身份。 */
export interface LiveKey {
  readonly root: string;
  readonly venue: string;
  readonly ticker: string;
  readonly timeframe: string;
  /** 多市场 venue 的市场键；同一 ticker 的现货与永续是两条上游。 */
  readonly market?: string;
  /** 交易时段；缺省 = `regular`。regular 与 extended 各自一条上游。 */
  readonly session?: 'regular' | 'extended';
}

/** 一条订阅的查询(不含工作区)。 */
export interface LiveQuery {
  readonly venue: string;
  readonly ticker: string;
  readonly timeframe: string;
  readonly market?: string;
  readonly session?: 'regular' | 'extended';
}

/** 实时源(生产实现是 `createLiveBars`)。 */
export interface LiveSource {
  subscribe(
    query: LiveQuery,
    onBar: (event: LiveBarEvent) => void,
  ): { transport(): string; stop(): void };
}

/** 订阅句柄。 */
export interface LiveHandle {
  stop(): void;
  transport(): string;
}

/** 注册表面。 */
export interface LiveRegistry {
  subscribe(key: LiveKey, onBar: (event: LiveBarEvent) => void): LiveHandle;
  /** 最近一帧(没有订阅或还没收到时 `undefined`)。读尾巴的消费者靠它省一次 REST。 */
  last(key: LiveKey): LiveBarEvent | undefined;
  stats(): { keys: number; listeners: number };
  stop(): void;
}

/** 构造参数。 */
export interface LiveRegistryOptions {
  /** 按工作区取实时源;同一个 root 应返回同一个实例(调用方自己缓存)。 */
  readonly liveFor: (root: string) => LiveSource;
  readonly warn?: (message: string) => void;
  /** 最后一个订阅者走后再等多久才真的停上游;缺省 30 秒。 */
  readonly idleGraceMs?: number;
}

const DEFAULT_IDLE_GRACE_MS = 30_000;

/** 键的拼接:与 `market-stream` 同一套(`\u0000` 分隔,各段都不可能含它)。 */
function keyOf(key: LiveKey): string {
  return [key.root, key.venue, key.market ?? '', key.ticker, key.timeframe, key.session ?? 'regular'].join('\u0000');
}

interface Entry {
  readonly key: LiveKey;
  readonly subscription: { transport(): string; stop(): void };
  readonly listeners: Set<(event: LiveBarEvent) => void>;
  last: LiveBarEvent | undefined;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * 造一个注册表。
 * @param options - 实时源、诊断出口、宽限期。
 * @returns 注册表面。
 */
export function createLiveRegistry(options: LiveRegistryOptions): LiveRegistry {
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  const graceMs = options.idleGraceMs ?? DEFAULT_IDLE_GRACE_MS;
  const entries = new Map<string, Entry>();

  const retire = (entry: Entry): void => {
    try {
      entry.subscription.stop();
    } catch (error) {
      warn(`[dsh-invest] 停实时订阅失败(已忽略):${String(error)}`);
    }
    entries.delete(keyOf(entry.key));
  };

  const handleOf = (entry: Entry, listener: (event: LiveBarEvent) => void): LiveHandle => {
    let stopped = false;
    return {
      transport: () => entry.subscription.transport(),
      stop() {
        if (stopped) return;
        stopped = true;
        entry.listeners.delete(listener);
        if (entry.listeners.size > 0) return;
        // 宽限期:抖动时「拆了又建」比多留半分钟贵得多。
        entry.idleTimer = setTimeout(() => {
          entry.idleTimer = undefined;
          if (entry.listeners.size === 0 && entries.get(keyOf(entry.key)) === entry) retire(entry);
        }, graceMs);
        entry.idleTimer.unref?.();
      },
    };
  };

  return {
    subscribe(key, onBar) {
      const id = keyOf(key);
      let entry = entries.get(id);
      if (entry === undefined) {
        const source = options.liveFor(key.root);
        const listeners = new Set<(event: LiveBarEvent) => void>();
        const created: Entry = {
          key,
          subscription: source.subscribe(
            {
              venue: key.venue,
              ticker: key.ticker,
              timeframe: key.timeframe,
              ...(key.market === undefined ? {} : { market: key.market }),
              ...(key.session === undefined ? {} : { session: key.session }),
            },
            (event) => {
              created.last = event;
              for (const listener of [...listeners]) {
                try {
                  listener(event);
                } catch (error) {
                  warn(`[dsh-invest] 实时订阅的回调抛错(已忽略):${String(error)}`);
                }
              }
            },
          ),
          listeners,
          last: undefined,
          idleTimer: undefined,
        };
        entries.set(id, created);
        entry = created;
      }
      if (entry.idleTimer !== undefined) {
        clearTimeout(entry.idleTimer);
        entry.idleTimer = undefined;
      }
      entry.listeners.add(onBar);
      return handleOf(entry, onBar);
    },
    last(key) {
      return entries.get(keyOf(key))?.last;
    },
    stats() {
      let listeners = 0;
      for (const entry of entries.values()) listeners += entry.listeners.size;
      return { keys: entries.size, listeners };
    },
    stop() {
      for (const entry of [...entries.values()]) {
        if (entry.idleTimer !== undefined) clearTimeout(entry.idleTimer);
        retire(entry);
      }
    },
  };
}
