// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * mux 的订阅路由：把「浏览器上的 N 条订阅」折成「宿主里的一份额上游」。
 *
 * 这是 Hub 的镜像：Hub 数「几个订阅者要这条上游」，broker 数「几个页面要这份数据」。
 * 三层计数各数一件事——页面内（hook）、连接内（mux server 的 `subId`）、进程内（这里
 * 的 identity）。**身份只含会改变数据的字段**：连接 id、页面 id、订阅 id、载荷版本
 * 都不参与，否则「升级一个消费者」会变成「多打一次上游」。
 *
 * 宽限与 last：最后一个引用离开后等 `graceMs` 再真的停上游；`lastTtlMs` 内回来的
 * 订阅直接拿最后一帧（标 `replay`，与「上游没刷新」的 `stale` 是两件事）。
 * 投影（dataset 的多版本）在**扇出**时做，每个订阅者一份，不重打上游。
 *
 * @module dsh-invest/host/mux/broker
 */

import type { MuxHandle, MuxOpenRequest, MuxSink } from './server.ts';

/** 一次订阅的「身份 + 怎么开」。身份在开之前就要定，才能先查表再决定开不开。 */
export interface BrokerPlan {
  /** 相同身份共用一条上游。 */
  readonly identity: string;
  /** 真正开上游；只在没有共享条目时调用一次。 */
  open(sink: MuxSink): Promise<MuxHandle>;
  /** 这一条订阅要的载荷版本（dataset）；同一身份的不同版本各投影一次。 */
  readonly version?: number;
  /** 这一条订阅的投递语义；缺省沿用 handle/kind。 */
  readonly delivery?: 'latest' | 'journal';
  /**
   * 把这一条订阅的载荷投影成它要的版本（dataset 用）。
   * 抛错 = 这条订阅的载荷不合法，只坏它自己。
   */
  project?(payload: unknown): unknown;
}

/** 把一条订阅请求规划成身份 + opener。 */
export type MuxPlanner = (request: MuxOpenRequest) => Promise<BrokerPlan>;

/** 一条订阅者的登记。 */
interface Ref {
  readonly sink: MuxSink;
  readonly project?: (payload: unknown) => unknown;
}

/** 一帧的附加信息；与 `MuxSink.push` 的 meta 同形。 */
type FrameMeta = NonNullable<Parameters<MuxSink['push']>[1]>;

/** 一份共享的上游。 */
interface Entry {
  readonly identity: string;
  readonly refs: Map<number, Ref>;
  handle?: MuxHandle;
  last?: { readonly payload: unknown; readonly meta?: FrameMeta };
  status?: 'live' | 'retrying' | 'down';
  cancelGrace?: () => void;
  cancelLastTtl?: () => void;
  retired?: boolean;
}

/** 构造参数。 */
export interface MuxBrokerOptions {
  readonly plan: MuxPlanner;
  /** 定时器注入（测试用）。 */
  readonly schedule?: (fn: () => void, ms: number) => () => void;
  /** 最后一个引用离开后等多久停上游；缺省 30s。 */
  readonly graceMs?: number;
  /** 最后一帧保留多久；缺省 30s。 */
  readonly lastTtlMs?: number;
  readonly warn?: (message: string) => void;
}

/** 服务面。 */
export interface MuxBroker {
  /**
   * 订阅一份数据；返回的句柄停掉**这一个**引用，最后一个引用离开后走宽限。
   * @param request - server 交来的订阅请求。
   * @returns 该订阅的句柄。
   */
  subscribe(request: MuxOpenRequest): Promise<MuxHandle>;
  stats(): { readonly shared: number; readonly refs: number };
  dispose(): Promise<void>;
}

/** 默认 30s 宽限：与 Hub 的 `lastTtl` 同拍（见规格 §4.4）。 */
const DEFAULT_GRACE_MS = 30_000;
const DEFAULT_LAST_TTL_MS = 30_000;

/** 默认调度器。 */
function defaultSchedule(fn: () => void, ms: number): () => void {
  const timer = setTimeout(fn, ms);
  return () => { clearTimeout(timer); };
}

/** 失败消息的文本投影。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 造订阅路由。
 * @param options - 规划器、宽限与定时器。
 * @returns 服务面。
 */
export function createMuxBroker(options: MuxBrokerOptions): MuxBroker {
  const schedule = options.schedule ?? defaultSchedule;
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  const lastTtlMs = options.lastTtlMs ?? DEFAULT_LAST_TTL_MS;
  const warn = options.warn ?? ((): void => {});
  const entries = new Map<string, Entry>();
  let refSeq = 0;
  let disposed = false;

  /** 把一帧投给一条订阅者：投影失败只坏它自己。 */
  function deliver(ref: Ref, payload: unknown, meta?: FrameMeta): void {
    let value = payload;
    if (ref.project !== undefined) {
      try {
        value = ref.project(payload);
      } catch (error) {
        ref.sink.error('dataset-invalid', messageOf(error));
        return;
      }
    }
    try {
      ref.sink.push(value, meta);
    } catch (error) {
      // 单条订阅者的投递异常不该影响同一份数据的其他订阅者。
      warn(`[mux] 投递失败:${messageOf(error)}`);
    }
  }

  /** 共享条目的广播端：一份上游 → N 个订阅者。 */
  function sinkOf(entry: Entry): MuxSink {
    return {
      push(payload, meta) {
        // 已退役条目的迟到帧（主要来自还在打开中的上游）不能再排 lastTtl 或分发给后来的订阅。
        if (entry.retired === true) return false;
        // `replay` 只在迟到者补发时临时加，不能进 last。
        entry.last = {
          payload,
          ...(meta === undefined ? {} : { meta: { ...meta, replay: undefined } }),
        };
        entry.cancelLastTtl?.();
        entry.cancelLastTtl = schedule(() => {
          entry.cancelLastTtl = undefined;
          entry.last = undefined;
        }, lastTtlMs);
        for (const ref of entry.refs.values()) deliver(ref, payload, meta);
        return true;
      },
      status(state) {
        entry.status = state;
        for (const ref of entry.refs.values()) ref.sink.status(state);
      },
      error(code, message) {
        for (const ref of entry.refs.values()) ref.sink.error(code, message);
      },
    };
  }

  /** 停掉一份上游并把它从表里摘掉。 */
  function retire(entry: Entry): void {
    if (entry.retired === true) return;
    entry.retired = true;
    entry.cancelGrace?.();
    entry.cancelGrace = undefined;
    entry.cancelLastTtl?.();
    entry.cancelLastTtl = undefined;
    entry.last = undefined;
    try {
      entry.handle?.stop();
    } catch (error) {
      warn(`[mux] 停上游失败:${messageOf(error)}`);
    }
    entry.handle = undefined;
    entries.delete(entry.identity);
  }

  /**
   * 每条 entry 的 opener：由 `subscribe()` 在规划后写入。
   *
   * 开的过程中就可能有第二个订阅进来：共用同一个 promise，保证「一个身份只开一次」。
   */
  const entryOpening = new WeakMap<Entry, Promise<MuxHandle>>();

  /** 等这一条共享条目开好（并发订阅共用一次开）。 */
  function ensureOpened(entry: Entry): Promise<MuxHandle> {
    if (entry.handle !== undefined) return Promise.resolve(entry.handle);
    const opening = entryOpening.get(entry);
    if (opening === undefined) return Promise.reject(new Error('mux: 订阅没有 opener'));
    return opening;
  }

  return {
    async subscribe(request) {
      if (disposed) throw Object.assign(new Error('mux broker 已停止'), { code: 'internal' });
      const plan = await options.plan(request);
      if (disposed) throw Object.assign(new Error('mux broker 已停止'), { code: 'internal' });
      if (request.signal.aborted) throw Object.assign(new Error('mux: 订阅在打开期间已取消'), { code: 'internal' });
      let entry = entries.get(plan.identity);
      /*
       * 宽限期内回来的订阅如果碰上的是一条**已死**的上游，不能复用：退役它、重开一条。
       * 这是 `MuxHandle.dead` 唯一消费者 —— 没有它，终结错误之后的 30 秒里
       * 同身份的新订阅拿到的是一个永远不动的句柄。
       */
      if (entry !== undefined && entry.handle?.dead === true) {
        retire(entry);
        entry = undefined;
      }
      if (entry === undefined) {
        const created: Entry = { identity: plan.identity, refs: new Map() };
        entry = created;
        entries.set(plan.identity, created);
        // 先登记 refs 再 open：opener 可能在 await 里同步推帧。
        entryOpening.set(created, plan.open(sinkOf(created)));
      }
      // 宽限内回来的订阅：取消关闭，直接复用。
      entry.cancelGrace?.();
      entry.cancelGrace = undefined;
      refSeq += 1;
      const refId = refSeq;
      const ref: Ref = {
        sink: request.sink,
        ...(plan.project === undefined ? {} : { project: plan.project }),
      };
      entry.refs.set(refId, ref);

      let handle: MuxHandle;
      try {
        handle = await ensureOpened(entry);
      } catch (error) {
        entry.refs.delete(refId);
        if (entry.refs.size === 0) entries.delete(entry.identity);
        throw error;
      }
      const stillCurrent = !disposed && entry.retired !== true && entries.get(plan.identity) === entry;
      if (!stillCurrent || request.signal.aborted) {
        entry.refs.delete(refId);
        const stopLate = (): void => {
          if (entry.handle !== undefined) return;
          entry.handle = handle;
          try {
            handle.stop();
          } catch (error) {
            warn(`[mux] 停晚到的上游失败:${messageOf(error)}`);
          }
        };
        if (!stillCurrent) {
          stopLate();
          throw Object.assign(new Error('mux: 订阅在打开期间已被取消'), { code: 'internal' });
        }
        if (entry.refs.size === 0) {
          if (entry.handle === undefined) entry.handle = handle;
          retire(entry);
          throw Object.assign(new Error('mux: 订阅在打开期间已被取消'), { code: 'internal' });
        }
        if (entry.handle === undefined) entry.handle = handle;
        throw Object.assign(new Error('mux: 订阅在打开期间已被取消'), { code: 'internal' });
      }
      entry.handle = handle;
      // 迟到者先拿最后一帧（标 replay），再进入正常投递。
      if (entry.last !== undefined) {
        deliver(ref, entry.last.payload, { ...(entry.last.meta ?? {}), replay: true });
      }
      if (entry.status !== undefined) request.sink.status(entry.status);

      const target = entry;
      let released = false;
      return {
        stop: () => {
          if (released) return;
          released = true;
          target.refs.delete(refId);
          if (target.refs.size > 0) return;
          target.cancelGrace = schedule(() => {
            target.cancelGrace = undefined;
            retire(target);
          }, graceMs);
        },
        ...(handle.refresh === undefined ? {} : { refresh: () => { handle.refresh?.(); } }),
        ...(handle.mode === undefined ? {} : { mode: handle.mode }),
        ...((plan.delivery ?? handle.delivery) === undefined ? {} : { delivery: plan.delivery ?? handle.delivery }),
        ...((plan.version ?? handle.version) === undefined ? {} : { version: plan.version ?? handle.version }),
        ...(handle.intervalMs === undefined ? {} : { intervalMs: handle.intervalMs }),
      };
    },
    stats() {
      let refs = 0;
      for (const entry of entries.values()) refs += entry.refs.size;
      return { shared: entries.size, refs };
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of [...entries.values()]) retire(entry);
    },
  };
}
