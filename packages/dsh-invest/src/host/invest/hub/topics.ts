// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Hub 的 topic 账本：订阅单位、扇出、`peek` 与统计。
 *
 * 这一层是**纯内存**的：`push`/`reset`/`status` 必须便宜（不许 await 网络、不许
 * 解析大 JSON、不许写盘）。一个 sink 抛错不能影响其它 sink；错误计入 `dropped`
 * 并把该 sink 摘掉。
 *
 * 两种投递语义（docs/websocket §27.4）:
 * - `latest`：新订阅者立刻拿 `last`；慢消费者只留 1 个待发值；`coalesceMs`
 *   把窗口内的多次 publish 合成一次扇出。
 * - `journal`：按序每一帧；`push` 返回 `false` 表示这一帧没接住，进有界队列，
 *   **下一次 publish 时重试**。溢出时不静默丢：走 `reset(last)`（快照）或断开。
 *
 * @module dsh-invest/host/invest/hub/topics
 */

import type { StreamState } from '../../../shared/invest/stream.ts';

/** 投递语义：`latest` 只要最后一帧，`journal` 要按序每一帧。 */
export type TopicDelivery = 'latest' | 'journal';

/** 一个 topic 的配置。 */
export interface TopicSpec {
  /** `topicKey()`：只放会改变数据的身份。 */
  readonly key: string;
  readonly delivery: TopicDelivery;
  /** latest 的合并窗口；0/缺省 = 不合并。 */
  readonly coalesceMs?: number;
  /*
   * 这里**没有** `idleGraceMs`：每通道的 1→0 宽限属于通道策略 v2（见
   * docs/websocket §21），M3 交付的是 Hub 级 `graceMs` + 全局 `lastTtlMs`。
   * 曾经声明过这个字段但没有任何读者，类型承诺与实现对不上，已删除。
   */
  /** journal 的 per-sink 上限，缺省 64。 */
  readonly maxQueue?: number;
  /** journal 溢出策略：重置到最后一帧，或断开该 sink。 */
  readonly overflow?: 'reset' | 'disconnect';
}

/** 一次 topic 级失败（读失败/上游错误）；与数据帧分开，订阅不必拆。 */
export interface TopicError {
  readonly code: string;
  readonly message: string;
}

/** 一个订阅者的投递目标。方法都必须非阻塞。 */
export interface TopicSink<T> {
  /** 返回 `false` = 这一帧没接住（journal 会入队重试）。 */
  push(frame: T): void | boolean;
  reset?(snapshot: T): void;
  status?(state: StreamState): void;
  /**
   * 上游这次读失败，但订阅还活着（下一拍可能恢复）。
   *
   * 与 `status('down')` 分开：`down` 是订阅断了，这里是「数据这次没取到」。
   * 消费者应当显示可重试的失败，而不是把已有数据抹掉；成功帧到达后自然恢复。
   */
  error?(error: TopicError): void;
}

/** 一个 topic 的统计。 */
export interface TopicStats {
  readonly key: string;
  readonly delivery: TopicDelivery;
  readonly sinks: number;
  readonly dropped: number;
}

/** 造账本的入参；合并窗口与空 topic 清理需要一个注入的定时器。 */
export interface BroadcastPoolOptions {
  schedule?(fn: () => void, ms: number): () => void;
  /**
   * 最后一个 sink 离开后多久删掉 topic 与它的 `last`；缺省 0 = 不清理。
   *
   * 保留 `last` 是给迟到者的（翻页回来、断线重连），但没人再要的 topic 不该永久
   * 占着内存。Hub 会给一个非零值；纯单元测试不需要多一个定时器。
   */
  readonly lastTtlMs?: number;
}

/** Hub 对内的 topic 面（pump / slot 调用）。 */
export interface BroadcastPool {
  subscribe<T>(spec: TopicSpec, sink: TopicSink<T>): { stop(): void };
  peek<T>(spec: Pick<TopicSpec, 'key'>): T | undefined;
  /**
   * 这个 key 是否已有可回放的 `last`（不复制载荷）。
   *
   * 缓存层要在「topic 真的空着」时才从盘上补一帧；`peek` 的深拷贝在每次新订阅
   * 都做一遍，对一份 512 KiB 的榜单是不必要的开销。
   */
  hasLast(key: string): boolean;
  publish(key: string, payload: unknown): void;
  /** 把一次读失败投给这个 topic 的 sink；没有 sink 或没有主题时无操作。 */
  publishError(key: string, error: TopicError): void;
  status(state: StreamState, keys?: ReadonlySet<string>): void;
  /**
   * venue 卸载：摘掉这些 topic 的全部 sink 并发 `down`。
   *
   * 计数是 pool 级累计，所以这里既不重置也不丢弃 `dropped/coalesced`。topic 本身
   * 也一并移除：provider 已经撤销，留着 `last` 只会让重新订阅的页面先看到旧帧。
   */
  drop(keys: Iterable<string>): void;
  stats(): readonly TopicStats[];
  /** pool 级累计计数（合并/丢弃的帧）；`/health` 的 `coalesced` / `dropped`。 */
  counters(): { readonly coalesced: number; readonly dropped: number };
  /** 取消待扇出的合并窗口；Hub 释放时调用。 */
  dispose(): void;
}

/** 一条已存在的 topic。 */
interface Topic {
  spec: TopicSpec;
  last: unknown;
  readonly entries: Set<Entry>;
  dropped: number;
  /** `publish` 先于订阅建账：第一个订阅者带来实际的 spec（delivery 等）。 */
  synthetic: boolean;
  cancelFlush?: () => void;
  /** 1→0 之后的清理定时器；有订阅者回来就取消。 */
  cancelIdle?: () => void;
}

/** 一个 sink 的账本项。 */
interface Entry {
  readonly sink: TopicSink<unknown>;
  stopped: boolean;
  /** 没被接住的帧（journal 按序，latest 至多 1 个）。 */
  queue: unknown[];
  /** 一次溢出后进入「快照模式」：后续帧走 reset，直到 status('live') 或重新订阅。 */
  overflowed: boolean;
}

const DEFAULT_MAX_QUEUE = 64;

/**
 * 给每个 sink 的独立副本。
 *
 * topic 帧的形状就是 `{ payload, closed? }`，而 market payload 本身是可变对象，
 * orderbook 的 `bids/asks` 更是数组。这里复制到**盘口每一档**为止：一个订阅者
 * 改写自己收到的 bar、对 `bids` 做原地排序，或改写 `bids[0]` 的价格，都不会影响
 * 别的订阅者，也不会污染 `last`。再深一层的元素（档位里的数字）共享引用 ——
 * 盘口格子本身不会被原地改写成另一个数组。
 */
function copyFrame<T>(payload: T): T {
  return copyLevel(payload, FRAME_COPY_LEVELS) as T;
}

/** 信封 → payload → `bids/asks` → 每一档；档位里的标量不再复制。 */
const FRAME_COPY_LEVELS = 4;

function copyLevel(value: unknown, levels: number): unknown {
  if (levels <= 0) return value;
  if (Array.isArray(value)) return value.map((item) => copyLevel(item, levels - 1));
  if (typeof value === 'object' && value !== null) {
    const copy: Record<string, unknown> = { ...(value as Record<string, unknown>) };
    for (const key of Object.keys(copy)) copy[key] = copyLevel(copy[key], levels - 1);
    return copy;
  }
  return value;
}

/**
 * 造一个 topic 账本。
 * @param options - 可选定时器（`coalesceMs` 与空 topic 清理）。
 * @returns 内存账本；不自己造定时器。
 */
export function createBroadcastPool(options: BroadcastPoolOptions = {}): BroadcastPool {
  const topics = new Map<string, Topic>();
  const schedule = options.schedule;
  const lastTtlMs = Math.max(0, options.lastTtlMs ?? 0);
  let coalesced = 0;
  /**
   * pool 级丢弃计数。不能挂在 topic 上：最后一个 sink 离开后 topic 会从 stats 里
   * 消失，而 `/health` 要回答的是「这个进程一共丢过多少帧」。
   */
  let dropped = 0;

  const topicOf = (spec: TopicSpec): Topic => {
    const existing = topics.get(spec.key);
    if (existing !== undefined) {
      if (existing.synthetic) {
        existing.spec = spec;
        existing.synthetic = false;
        return existing;
      }
      if (existing.spec.delivery !== spec.delivery) {
        throw new Error(`topic ${spec.key} 的 delivery 不一致：已有 ${existing.spec.delivery}，新来 ${spec.delivery}`);
      }
      return existing;
    }
    const created: Topic = { spec, last: undefined, entries: new Set(), dropped: 0, synthetic: false };
    topics.set(spec.key, created);
    return created;
  };

  /** 把一个 sink 从 topic 上摘掉（幂等）。 */
  const remove = (topic: Topic, entry: Entry): void => {
    if (entry.stopped) return;
    entry.stopped = true;
    topic.entries.delete(entry);
    if (topic.entries.size === 0) armIdle(topic);
  };

  /** 有订阅者回来：取消待执行的清理，`last` 继续服务这个迟到者。 */
  const disarmIdle = (topic: Topic): void => {
    topic.cancelIdle?.();
    topic.cancelIdle = undefined;
  };

  /**
   * 1→0 后按注入的定时器删掉空 topic。
   *
   * 不这样做时 `last` 会跟 topic key 一起永久留在内存里（key 含标的/区间/周期，
   * 长时间开着的页面会攒出很多个），而 `peek` 也会把一份早已过期的「现在是什么」
   * 回答给下一个订阅者。
   */
  const armIdle = (topic: Topic): void => {
    if (lastTtlMs <= 0 || schedule === undefined) return;
    if (topic.cancelIdle !== undefined || topic.entries.size > 0) return;
    topic.cancelIdle = schedule(() => {
      topic.cancelIdle = undefined;
      if (topic.entries.size > 0 || topics.get(topic.spec.key) !== topic) return;
      topics.delete(topic.spec.key);
    }, lastTtlMs);
  };

  /** 投一帧；抛错的 sink 摘掉并计入 dropped。每个 sink 收到独立副本。 */
  const deliver = (topic: Topic, entry: Entry, payload: unknown): 'ok' | 'retry' | 'dropped' => {
    try {
      return entry.sink.push(copyFrame(payload)) === false ? 'retry' : 'ok';
    } catch {
      topic.dropped += 1;
      dropped += 1;
      remove(topic, entry);
      try {
        entry.sink.status?.('down');
      } catch {
        // 状态回调本身失败也只能吞掉：它不能反过来打断扇出。
      }
      return 'dropped';
    }
  };

  /** 按序重试队列；遇到 `retry` 停下，等下一次 publish。 */
  const drain = (topic: Topic, entry: Entry): void => {
    while (entry.queue.length > 0 && !entry.stopped) {
      const result = deliver(topic, entry, entry.queue[0]);
      if (result === 'retry') return;
      entry.queue.shift();
      if (result === 'dropped') {
        entry.queue.length = 0;
        return;
      }
    }
  };

  /** journal 溢出：清队列，发快照或断开；被清掉的帧计入 dropped。 */
  const overflow = (topic: Topic, entry: Entry, payload: unknown): void => {
    const discarded = entry.queue.length;
    entry.queue.length = 0;
    if ((topic.spec.overflow ?? 'reset') === 'disconnect' || entry.sink.reset === undefined) {
      // 连当前这一帧也没交出去：队列里的 + 刚到的都算丢弃。
      topic.dropped += discarded + 1;
      dropped += discarded + 1;
      remove(topic, entry);
      try {
        entry.sink.status?.('down');
      } catch {
        // 同上。
      }
      return;
    }
    // 快照替换掉了队列里的旧帧；当前帧本身通过 reset 送达，不算丢。
    topic.dropped += discarded;
    dropped += discarded;
    entry.overflowed = true;
    try {
      entry.sink.reset(copyFrame(payload));
    } catch {
      topic.dropped += 1;
      dropped += 1;
      remove(topic, entry);
    }
  };

  /** 这一帧是不是「已收盘」终态（pump 把驱动的 `closed` 原样塞进信封）。 */
  const isClosedFrame = (value: unknown): boolean =>
    typeof value === 'object' && value !== null && (value as { closed?: unknown }).closed === true;

  const fanout = (topic: Topic, payload: unknown): void => {
    const isJournal = topic.spec.delivery === 'journal';
    const maxQueue = Math.max(1, topic.spec.maxQueue ?? DEFAULT_MAX_QUEUE);
    for (const entry of [...topic.entries]) {
      if (entry.stopped) continue;
      if (!isJournal) {
        /*
         * latest 只有一个待发位。慢消费者时**已收盘**那一帧优先保留：它不会被随后
         * 形成中的帧覆盖；形成中的帧可以直接丢（下一次 publish 会带来更新值）。
         * 这也是本协议能给出的最大保证 —— 位仍只有一个，消费者长期不可写时连续
         * 多根收盘只保得住**最新**一根。需要强一致的收盘动作应走 REST/湖，不要只靠推送。
         */
        if (entry.queue.length > 0 && isClosedFrame(entry.queue[0])) {
          const delivered = deliver(topic, entry, entry.queue[0]);
          if (delivered === 'retry') {
            /*
             * 已收盘那帧还没接住。新来的形成中帧被合并掉，不覆盖它；如果新来的
             * 也是收盘帧，则在唯一待发位里保留**最新**一根（更旧的收盘已被更新值
             * 取代，没有单独送达的价值）。
             */
            if (isClosedFrame(payload)) entry.queue[0] = copyFrame(payload);
            coalesced += 1;
            continue;
          }
          entry.queue.shift();
          if (delivered === 'dropped') {
            entry.queue.length = 0;
            continue;
          }
          if (deliver(topic, entry, payload) === 'retry') entry.queue.push(copyFrame(payload));
          continue;
        }
        // latest：只留最新的待发值，慢消费者不堆积。被替换掉的那一帧是合并。
        const replaced = entry.queue.length;
        entry.queue.length = 0;
        coalesced += replaced;
        if (deliver(topic, entry, payload) === 'retry') entry.queue.push(copyFrame(payload));
        continue;
      }
      if (entry.overflowed) {
        if (entry.sink.reset === undefined) {
          remove(topic, entry);
          continue;
        }
        try {
          entry.sink.reset(copyFrame(payload));
        } catch {
          topic.dropped += 1;
          dropped += 1;
          remove(topic, entry);
        }
        continue;
      }
      if (entry.queue.length >= maxQueue) {
        overflow(topic, entry, payload);
        continue;
      }
      entry.queue.push(copyFrame(payload));
      drain(topic, entry);
    }
  };

  return {
    subscribe(spec, sink) {
      const topic = topicOf(spec);
      const entry: Entry = { sink: sink as TopicSink<unknown>, stopped: false, queue: [], overflowed: false };
      topic.entries.add(entry);
      disarmIdle(topic);
      if (topic.last !== undefined) {
        if (topic.spec.delivery === 'journal') {
          if (entry.sink.reset !== undefined) {
            try {
              entry.sink.reset(copyFrame(topic.last));
            } catch {
              topic.dropped += 1;
              dropped += 1;
            }
          }
        } else if (deliver(topic, entry, topic.last) === 'retry') {
          entry.queue.push(copyFrame(topic.last));
        }
      }
      let active = true;
      return {
        stop() {
          if (!active) return;
          active = false;
          remove(topic, entry);
        },
      };
    },

    peek<T>(spec: Pick<TopicSpec, 'key'>): T | undefined {
      const last = topics.get(spec.key)?.last;
      if (last === undefined) return undefined;
      // 和扇出一样给副本：调用方拿到的是「现在是什么」的答案，不是账本内部对象。
      // 直接返回引用时，一个 `peek(...).payload.x = ...` 就会改掉后续所有读者的 last。
      return copyFrame(last) as T;
    },

    hasLast(key) {
      return topics.get(key)?.last !== undefined;
    },

    publish(key, payload) {
      let topic = topics.get(key);
      if (topic === undefined) {
        // 没有订阅者也要留住 last：迟到者靠 peek 拿到「现在是什么」。
        topic = { spec: { key, delivery: 'latest' }, last: undefined, entries: new Set(), dropped: 0, synthetic: true };
        topics.set(key, topic);
      }
      /*
       * `last` 存副本，不是调用方那个引用：发布者随后改写自己的对象（采集驱动
       * 复用同一个 buffer 是常见做法）不能反过来改掉迟到者拿到的历史帧。
       */
      const frame = copyFrame(payload);
      topic.last = frame;
      /*
       * 只有发布者、没有订阅者的 topic 也要能过期。`armIdle` 在 1→0 时已经排过，
       * 但「先 publish 后 subscribe」的 synthetic topic 没有经历过 1→0 —— 采集
       * 驱动对没人看的序列持续发布时，这里不排就永远不会清理。
       *
       * TTL 从**最后一帧**算起：每次 publish 先取消再重排，否则一个每秒都在发布
       * 的序列会在第一帧之后 30 秒被删，而 `last` 明明刚刚更新过。
       */
      if (topic.entries.size === 0) {
        disarmIdle(topic);
        armIdle(topic);
      }
      if (topic.spec.delivery === 'journal') {
        fanout(topic, frame);
        return;
      }
      const coalesceMs = topic.spec.coalesceMs ?? 0;
      if (coalesceMs > 0 && schedule !== undefined && topic.entries.size > 0) {
        // 窗口内只扇出一次；`last` 已被最新值覆盖。被覆盖掉的帧数就是 coalesced。
        if (topic.cancelFlush !== undefined) coalesced += 1;
        topic.cancelFlush ??= schedule(() => {
          topic.cancelFlush = undefined;
          fanout(topic, topic.last);
        }, coalesceMs);
        return;
      }
      fanout(topic, frame);
    },

    publishError(key, failure) {
      const topic = topics.get(key);
      if (topic === undefined) return;
      for (const entry of [...topic.entries]) {
        if (entry.stopped) continue;
        try {
          entry.sink.error?.(failure);
        } catch {
          // 读失败的通知抛错只摘这个 sink，不打断其它 sink。
          topic.dropped += 1;
          dropped += 1;
          remove(topic, entry);
          try {
            entry.sink.status?.('down');
          } catch {
            // 状态回调本身失败也只能吞掉。
          }
        }
      }
    },

    status(state, keys) {
      for (const topic of topics.values()) {
        if (keys !== undefined && !keys.has(topic.spec.key)) continue;
        for (const entry of [...topic.entries]) {
          if (entry.stopped) continue;
          if (state === 'live') {
            // 恢复：清掉快照模式的标记，下一次 publish 重新从 push 开始。
            entry.overflowed = false;
            entry.queue.length = 0;
          }
          try {
            entry.sink.status?.(state);
          } catch {
            // 同上。
          }
        }
      }
    },

    counters() {
      return { coalesced, dropped };
    },

    drop(keys) {
      for (const key of keys) {
        const topic = topics.get(key);
        if (topic === undefined) continue;
        topic.cancelFlush?.();
        topic.cancelFlush = undefined;
        disarmIdle(topic);
        for (const entry of [...topic.entries]) {
          remove(topic, entry);
          try {
            entry.sink.status?.('down');
          } catch {
            // 卸载时的状态通知失败不能反过来卡住释放。
          }
        }
        topics.delete(key);
      }
    },

    stats() {
      return [...topics.values()]
        .filter((topic) => topic.entries.size > 0)
        .map((topic) => ({
          key: topic.spec.key,
          delivery: topic.spec.delivery,
          sinks: topic.entries.size,
          dropped: topic.dropped,
        }));
    },

    dispose() {
      for (const topic of topics.values()) {
        topic.cancelFlush?.();
        topic.cancelIdle?.();
      }
      topics.clear();
    },
  };
}

/** journal 的默认上限；导出给 slot/pump 的测试与文档共用。 */
export const JOURNAL_MAX_QUEUE = DEFAULT_MAX_QUEUE;
