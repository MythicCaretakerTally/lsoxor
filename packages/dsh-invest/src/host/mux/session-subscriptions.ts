// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * agent 的订阅端口：把 `MuxBroker` 包成 executor 的 `SubscriptionPort`。
 *
 * 一条订阅就是 broker 里的一条引用：同 kind+key 的多个 agent 各占一条 ref，broker
 * 仍只开一份上游。帧不进 mux 连接 —— 它们被折成每个订阅者各自的一次投递（inject），
 * 所以订阅者之间不共享投递状态，也没有默认广播。
 *
 * 两条约束：
 *  1. **按订阅保序**。`sink.push` 是同步回调而投递是异步的；每个订阅一条 promise 链，
 *     帧按到达顺序投递，慢投递不会让后一帧超车。
 *  2. **工作区是授权边界**。`workspaceOf` 解析不出工作区就拒绝（fail closed）。
 *
 * @module dsh-invest/host/mux/session-subscriptions
 */

import type { SubscriptionPort } from 'dsh-invest-executor';
import { isKindId, type KindId } from '../../shared/mux/wire.ts';
import type { MuxBroker } from './broker.ts';
import type { MuxHandle, MuxSink } from './server.ts';

/** 一帧的附加信息（与 `MuxSink.push` 的 meta 同形）。 */
export type SubscriptionFrameMeta = NonNullable<Parameters<MuxSink['push']>[1]>;

/** 一次要交给 agent 的投递。 */
export interface MuxSubscriptionDelivery {
  readonly agentSessionId: string;
  readonly subscriptionId: string;
  readonly kind: KindId;
  readonly key: unknown;
  readonly payload: unknown;
  readonly text?: string;
  readonly meta?: SubscriptionFrameMeta;
}

/**
 * 投递端口。返回的 id 是给投影与 UI 用的回执；端口自身不消费它们。
 *
 * 投递失败就是这一次失败：不排队、不重试（重试会让 agent 看到重复的行情）。
 */
export type MuxSubscriptionDeliver = (
  input: MuxSubscriptionDelivery,
) => Promise<{ messageId?: string; agentSeq?: number }>;

/**
 * 端口 + 收尾面。
 *
 * `SubscriptionPort` 只有逐条 open/close；agent 会话结束与宿主关机需要一次释放，
 * 所以另给两个方法。返回值仍满足 `SubscriptionPort`，compose 那边只认它。
 */
export interface PublishFrame {
  readonly kind: KindId;
  readonly key: unknown;
  readonly payload: unknown;
  /** 给 agent 读的那一行；省略 = 投递面把 payload 折成 JSON。 */
  readonly text?: string;
  readonly meta?: SubscriptionFrameMeta;
  /** 只投给这些 agent 会话；省略 = 不投（调用方必须给出归属边界）。 */
  readonly agentSessionIds: readonly string[];
}

export interface MuxSessionSubscriptions extends SubscriptionPort {
  /**
   * 把一帧非上游事件（trigger/fired）投给匹配 kind+key 的订阅者；返回投递条数。
   * 只走已经存在的订阅，不开新上游，也不校验工作区。
   */
  publish(frame: PublishFrame): Promise<number>;
  /** 停掉这个 agent 的全部订阅并返回条数；幂等，不影响别的 agent。 */
  closeAll(agentSessionId: string): Promise<number>;
  /** 停掉全部订阅（宿主关机）；幂等。 */
  dispose(): Promise<void>;
  /** 每条订阅的背压读数（只读快照）。 */
  stats(): readonly MuxSubscriptionStats[];
}

/** 构造参数。 */
/** 一条本地订阅的来源：`start` 同步返回停止函数。 */
export interface LocalSource {
  start(push: (payload: unknown) => void, signal: AbortSignal): () => void;
}

/** 本地订阅的输入。 */
export interface LocalSourceInput {
  readonly executorSessionId: string;
  readonly agentSessionId: string;
  readonly kind: KindId;
  readonly key: unknown;
}

export interface MuxSessionSubscriptionsOptions {
  readonly broker: Pick<MuxBroker, 'subscribe'>;
  /** agent 会话 → 工作区；解析不出即拒绝开订阅。 */
  readonly workspaceOf: (agentSessionId: string) => string | undefined | Promise<string | undefined>;
  readonly deliver: MuxSubscriptionDeliver;
  /**
   * agent 面的准入：返回说明即在 `open` 阶段拒绝，不碰上游。
   *
   * 页面投影（`exec-view` / `dataset session-view`）不能投给 agent：它们的帧会因为
   * 本次投递写下的 `inject/*` 记账事件而变化，投回去就是「自己唤醒自己」。agent 读
   * 快照走 `executor.snapshot`，跟踪事件走 `exec-journal` / `session-journal`。
   */
  readonly agentDeny?: (kind: KindId, key: unknown) => string | undefined;
  /**
   * 用会话自己的账本供给的订阅（账户通道）。
   *
   * 返回 undefined = 这条订阅照旧走 broker；返回源 = 由源推送，`push` 与
   * broker 共用同一条有界队列与投递面。`executorSessionId` 在经会话端口打开时
   * 一定存在；直接从 broker 侧打开（页面订阅）时缺席。
   */
  readonly localSourceOf?: (input: LocalSourceInput) => LocalSource | undefined;
  /** 非致命失败的出口（停上游失败、投递失败）。 */
  readonly warn?: (message: string) => void;
  /**
   * 每条订阅最多攒多少帧。投递慢于上游时，超出的帧丢最旧的；缺省 8。
   * 最新值语义的 kind 实际只会留 1 帧（见 `LATEST_KINDS`）。
   */
  readonly maxPending?: number;
  /** 每个 agent 的行情通知地板；缺省 60s。 */
  readonly marketFloorMs?: number;
}

/** 一条待投递的帧。 */
interface PendingFrame {
  readonly payload: unknown;
  readonly text?: string;
  readonly meta?: SubscriptionFrameMeta;
  /** 同一条订阅里可以互相替换的帧（最新值胜出）；undefined = 不可合并。 */
  readonly coalesceKey?: string;
}

/** 一条 agent 订阅的登记。 */
interface Subscription {
  readonly subscriptionId: string;
  readonly owner: string;
  readonly kind: KindId;
  readonly key: unknown;
  readonly abort: AbortController;
  /** 有界待投递队列：投递慢时只保留有限的帧，溢出丢最旧的。 */
  pending: PendingFrame[];
  /** 单飞标记：同一时刻只有一条投递链在跑。 */
  pumping: boolean;
  /** K 线的跨帧状态：只投「已收盘/已被下一根替换」的那一根。 */
  bar?: { lastTime?: number; pending?: { time: number; frame: PendingFrame } };
  /** 被行情地板挡住的最后一帧；窗口到点再投。 */
  held?: PendingFrame;
  heldTimer?: ReturnType<typeof setTimeout>;
  delivered: number;
  coalesced: number;
  dropped: number;
  stopped: boolean;
  handle?: MuxHandle;
  localStop?: () => void;
}

/** 背压读数；给诊断与测试看，不参与投递判定。 */
export interface MuxSubscriptionStats {
  readonly subscriptionId: string;
  readonly kind: KindId;
  readonly pending: number;
  readonly delivered: number;
  readonly coalesced: number;
  readonly dropped: number;
}

/**
 * agent 的行情通知地板：一条会话每分钟最多收一条行情帧。
 *
 * 行情是连续流，而一次投递就是一条 agent 消息、一个 turn。把每根 K 线都推过去，
 * 20 个标的每分钟就是 20 个 turn。这里按**会话**限流：窗内后来的帧留在各自订阅里
 * 等下一窗（同一订阅只留最新一帧），需要精确数字时 agent 自己读。
 */
const DEFAULT_MARKET_FLOOR_MS = 60_000;

/** 走地板的 kind：行情推送面。 */
const MARKET_KINDS: ReadonlySet<string> = new Set([
  'bars', 'ticker', 'orderbook', 'trades', 'markPrice', 'fundingRate', 'liquidations', 'bidsAsks', 'quotes',
]);

/** 最新值语义的 kind：只保留最后一帧。 */
const LATEST_KINDS: ReadonlySet<string> = new Set([
  'ticker', 'orderbook', 'markPrice', 'bidsAsks',
  'balance', 'portfolios', 'positions', 'orders',
  'catalog', 'watchlist', 'detail',
]);

/** 读 K 线帧的 bar time；不是 K 线帧就返回 undefined。 */
function barTimeOf(payload: unknown): number | undefined {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const time = (payload as { time?: unknown }).time;
  return typeof time === 'number' && Number.isFinite(time) ? time : undefined;
}

/** 失败消息的文本投影。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 造订阅端口。
 * @param options - 上游 broker、工作区解析与投递。
 * @returns 逐条订阅面 + 一次释放的收尾面。
 */
export function createMuxSessionSubscriptions(options: MuxSessionSubscriptionsOptions): MuxSessionSubscriptions {
  const warn = options.warn ?? ((): void => {});
  const maxPending = Number.isSafeInteger(options.maxPending) && (options.maxPending ?? 0) > 0 ? options.maxPending! : 8;
  const marketFloorMs = Number.isSafeInteger(options.marketFloorMs) && (options.marketFloorMs ?? 0) > 0
    ? options.marketFloorMs!
    : DEFAULT_MARKET_FLOOR_MS;
  const records = new Map<string, Subscription>();
  /** 每个 agent 上一次收到行情帧的时刻；地板按会话算，不按订阅。 */
  const marketFloor = new Map<string, number>();
  let seq = 0;

  function report(subscriptionId: string, code: string, message: string): void {
    warn(`[mux] 订阅 ${subscriptionId} ${code}:${message}`);
  }

  /** 工作区解析；抛错等同于解析不出。 */
  async function workspaceFor(agentSessionId: string): Promise<string | undefined> {
    try {
      return await options.workspaceOf(agentSessionId);
    } catch {
      return undefined;
    }
  }

  /** 投一帧；失败只记账，队列继续往下走。返回是否投递成功。 */
  async function flush(record: Subscription, frame: PendingFrame): Promise<boolean> {
    if (record.stopped) return false;
    try {
      await options.deliver({
        agentSessionId: record.owner,
        subscriptionId: record.subscriptionId,
        kind: record.kind,
        key: record.key,
        payload: frame.payload,
        ...(frame.text === undefined ? {} : { text: frame.text }),
        ...(frame.meta === undefined ? {} : { meta: frame.meta }),
      });
      record.delivered += 1;
      return true;
    } catch (error) {
      report(record.subscriptionId, 'deliver-failed', messageOf(error));
      return false;
    }
  }

  /** 帧的合并键：最新值语义的 kind 同一时刻只留最后一帧。 */
  function coalesceKeyOf(kind: KindId): string | undefined {
    return LATEST_KINDS.has(kind) ? 'latest' : undefined;
  }

  /** 单飞投递：一帧投完再投下一帧，保证到达顺序即投递顺序。 */
  function pump(record: Subscription): void {
    if (record.pumping || record.stopped) return;
    record.pumping = true;
    void (async () => {
      try {
        while (!record.stopped) {
          const frame = record.pending.shift();
          if (frame === undefined) break;
          await flush(record, frame);
        }
      } finally {
        record.pumping = false;
        // 退出循环与置位之间没有 await，但 push 可能在最后一次 await 之后到达；
        // 补一次调度，避免留下一帧永远不投。
        if (!record.stopped && record.pending.length > 0) pump(record);
      }
    })();
  }

  /** 距离这个 agent 下一次能收行情帧还有多久；0 = 现在就可以。 */
  function floorWait(owner: string): number {
    return Math.max(0, (marketFloor.get(owner) ?? 0) + marketFloorMs - Date.now());
  }

  function scheduleHeld(record: Subscription, wait: number): void {
    if (record.heldTimer !== undefined) return;
    record.heldTimer = setTimeout(() => {
      record.heldTimer = undefined;
      const held = record.held;
      if (record.stopped || held === undefined) return;
      const remaining = floorWait(record.owner);
      if (remaining > 0) {
        scheduleHeld(record, remaining);
        return;
      }
      record.held = undefined;
      marketFloor.set(record.owner, Date.now());
      enqueueNow(record, held);
    }, wait);
    (record.heldTimer as { unref?: () => void }).unref?.();
  }

  /** 行情帧：地板内只留最新一帧；窗口到点投这一帧。 */
  function enqueueMarket(record: Subscription, frame: PendingFrame): void {
    if (floorWait(record.owner) === 0) {
      marketFloor.set(record.owner, Date.now());
      enqueueNow(record, frame);
      return;
    }
    if (record.held !== undefined) record.coalesced += 1;
    record.held = frame;
    scheduleHeld(record, floorWait(record.owner));
  }

  function enqueue(record: Subscription, frame: PendingFrame): void {
    if (MARKET_KINDS.has(record.kind)) {
      enqueueMarket(record, frame);
      return;
    }
    enqueueNow(record, frame);
  }

  /** 入队；同键替换、超限丢最旧，都在这里记账。 */
  function enqueueNow(record: Subscription, frame: PendingFrame): void {
    if (record.stopped) return;
    if (frame.coalesceKey !== undefined) {
      const index = record.pending.findIndex((entry) => entry.coalesceKey === frame.coalesceKey);
      if (index >= 0) {
        record.pending[index] = frame;
        record.coalesced += 1;
        pump(record);
        return;
      }
    }
    if (record.pending.length >= maxPending) {
      record.pending.shift();
      record.dropped += 1;
    }
    record.pending.push(frame);
    pump(record);
  }

  /**
   * K 线面向 agent 的背压：一根 bar 只投一次。
   *
   * - 带 `closed` 的帧（流式源收盘）立刻投，后续同一根的更新丢掉；
   * - 没有 `closed` 的源（HTTP 轮询）攒着当前根，等下一根到来时投上一根的最后快照；
   * - 同一根里的更新只保留最后一帧，计入 coalesced。
   *
   * 这样 1m 订阅每分钟最多一条，不会把每个 tick 都塞进 agent 的消息队列。
   */
  function enqueueBar(record: Subscription, frame: PendingFrame, time: number): void {
    const slot = record.bar ?? (record.bar = {});
    if (slot.lastTime !== undefined && time <= slot.lastTime) {
      // 已经投过更晚的根：迟到的旧帧只记账，不再投。
      record.coalesced += 1;
      return;
    }
    if (frame.meta?.closed === true) {
      slot.lastTime = time;
      slot.pending = undefined;
      enqueue(record, frame);
      return;
    }
    if (slot.pending === undefined) {
      slot.pending = { time, frame };
      return;
    }
    if (time > slot.pending.time) {
      const previous = slot.pending.frame;
      slot.lastTime = slot.pending.time;
      slot.pending = { time, frame };
      enqueue(record, previous);
      return;
    }
    // 同一根：最新快照胜出。
    slot.pending = { time, frame };
    record.coalesced += 1;
  }

  /** 稳定序列化：kind 的 key 是小对象，顺序不同不该算不同订阅。 */
  function stableKey(value: unknown): string {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value);
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, stableKey(entry)]);
    return JSON.stringify(entries);
  }

  /** 这条订阅的接收端：同步入队，按顺序单飞投递。 */
  function createSink(record: Subscription): MuxSink {
    return {
      push(payload, meta) {
        if (record.stopped) return false;
        const time = barTimeOf(payload);
        if (record.kind === 'bars' && time !== undefined) {
          enqueueBar(record, { payload, ...(meta === undefined ? {} : { meta }) }, time);
          return true;
        }
        enqueue(record, {
          payload,
          ...(meta === undefined ? {} : { meta }),
          ...(coalesceKeyOf(record.kind) === undefined ? {} : { coalesceKey: 'latest' }),
        });
        return true;
      },
      status() {
        // 投递面只有 inject 的四个状态；live/retrying/down 只对浏览器订阅者有意义。
      },
      error(code, message) {
        report(record.subscriptionId, code, message);
      },
    };
  }

  /** 停掉一条订阅（幂等）。先断信号再停上游，与 mux server 的顺序一致。 */
  function stop(record: Subscription): void {
    if (record.stopped) return;
    record.stopped = true;
    if (record.heldTimer !== undefined) {
      clearTimeout(record.heldTimer);
      record.heldTimer = undefined;
    }
    record.abort.abort(new Error('mux: 订阅已停止'));
    try {
      record.localStop?.();
    } catch (error) {
      report(record.subscriptionId, 'stop-failed', messageOf(error));
    }
    record.localStop = undefined;
    try {
      record.handle?.stop();
    } catch (error) {
      report(record.subscriptionId, 'stop-failed', messageOf(error));
    }
    record.handle = undefined;
  }

  /** 停掉一批记录并返回条数；closeAll 与 dispose 共用。 */
  function closeWhere(match: (record: Subscription) => boolean): number {
    let closed = 0;
    // 先拷一份：循环里会删账本。
    for (const record of [...records.values()]) {
      if (!match(record)) continue;
      records.delete(record.subscriptionId);
      stop(record);
      closed += 1;
    }
    return closed;
  }

  return {
    stats() {
      return [...records.values()].map((record) => ({
        subscriptionId: record.subscriptionId,
        kind: record.kind,
        pending: record.pending.length + (record.bar?.pending === undefined ? 0 : 1),
        delivered: record.delivered,
        coalesced: record.coalesced,
        dropped: record.dropped,
      }));
    },
    async publish(frame) {
      const allowed = new Set(frame.agentSessionIds);
      if (allowed.size === 0) return 0;
      const wanted = stableKey(frame.key);
      let delivered = 0;
      for (const record of [...records.values()]) {
        if (record.stopped || record.kind !== frame.kind || !allowed.has(record.owner)) continue;
        if (stableKey(record.key) !== wanted) continue;
        enqueue(record, {
          payload: frame.payload,
          ...(frame.text === undefined ? {} : { text: frame.text }),
          ...(frame.meta === undefined ? {} : { meta: frame.meta }),
        });
        delivered += 1;
      }
      return delivered;
    },
    async open({ agentSessionId, kind, key, subscriptionId, executorSessionId }) {
      if (!isKindId(kind)) {
        throw Object.assign(new Error(`未知订阅 kind '${kind}'`), { code: 'unsupported' });
      }
      const denial = options.agentDeny?.(kind, key);
      if (denial !== undefined) {
        throw Object.assign(new Error(denial), { code: 'forbidden' });
      }
      // 工作区只在这里当授权判据；转发给 kind 的是 agent 会话 id（见下）。
      if ((await workspaceFor(agentSessionId)) === undefined) {
        throw Object.assign(new Error(`agent 会话 ${agentSessionId} 没有工作区`), { code: 'forbidden' });
      }
      if (subscriptionId !== undefined) {
        const existing = records.get(subscriptionId);
        if (existing !== undefined) {
          // 恢复会被重复调用（手动 open + 开机 restore）；同一条订阅只开一次。
          if (existing.owner === agentSessionId && existing.kind === kind
            && !existing.stopped && stableKey(existing.key) === stableKey(key)) {
            return { subscriptionId };
          }
          throw Object.assign(new Error(`订阅 ${subscriptionId} 已被占用`), { code: 'conflict' });
        }
      }
      const id = subscriptionId ?? `sub_${String(++seq)}`;
      if (subscriptionId !== undefined) {
        const minted = /^sub_(\d+)$/.exec(subscriptionId);
        if (minted !== null) seq = Math.max(seq, Number(minted[1]));
      }
      const record: Subscription = {
        subscriptionId: id,
        owner: agentSessionId,
        kind,
        key,
        abort: new AbortController(),
        pending: [],
        pumping: false,
        delivered: 0,
        coalesced: 0,
        dropped: 0,
        stopped: false,
      };
      const sink = createSink(record);
      records.set(record.subscriptionId, record);
      const local = executorSessionId === undefined
        ? undefined
        : options.localSourceOf?.({ executorSessionId, agentSessionId, kind, key });
      try {
        if (local !== undefined) {
          record.localStop = local.start((payload) => { sink.push(payload); }, record.abort.signal);
        } else {
          /*
           * `sessionId` 传 agent 会话 id：kind 的规划器拿它经同一个 `workspaceOf` 解析工作区，
           * 并把它算进共享身份。缺了它，不同工作区的两个 agent 会话会共用一条上游。
           */
          record.handle = await options.broker.subscribe({
            kind,
            key,
            sessionId: agentSessionId,
            sink,
            signal: record.abort.signal,
          });
        }
      } catch (error) {
        record.stopped = true;
        records.delete(record.subscriptionId);
        throw error;
      }
      /*
       * 开的过程中被 closeAll/dispose 收走（agent 会话在订阅还没开好时就结束了）：
       * 这条句柄没人能再 close，自己停掉，别把上游留成孤儿。
       */
      if (record.stopped) {
        try {
          record.localStop?.();
          record.handle?.stop();
        } catch (error) {
          report(record.subscriptionId, 'stop-failed', messageOf(error));
        }
        record.localStop = undefined;
        record.handle = undefined;
        throw Object.assign(new Error('订阅在打开期间被关闭'), { code: 'aborted' });
      }
      return { subscriptionId: record.subscriptionId };
    },
    async close({ agentSessionId, subscriptionId }) {
      const record = records.get(subscriptionId);
      if (record === undefined) return false;
      if (record.owner !== agentSessionId) return false;
      records.delete(subscriptionId);
      stop(record);
      return true;
    },
    async closeAll(agentSessionId) {
      const closed = closeWhere((record) => record.owner === agentSessionId);
      marketFloor.delete(agentSessionId);
      return closed;
    },
    async dispose() {
      closeWhere(() => true);
      marketFloor.clear();
    },
  };
}
