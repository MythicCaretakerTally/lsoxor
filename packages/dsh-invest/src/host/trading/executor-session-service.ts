// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { createHash } from 'node:crypto';
import type { PendingExecutorEvent } from 'dsh-invest-executor';
import {
  assertExecutorEvent,
  type ExecutorEvent,
  type ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import {
  SessionLifecycleError,
  assertEventRefs,
  createEventIndex,
  createExecutorSession,
  isTerminalSessionState,
  rememberEventIndex,
  openExecutorSession,
  reduceExecutorSessionState,
  type EventIndex,
  type ExecutorSessionHandle,
  type ExecutorSessionState,
} from 'dsh-invest-executor-session';
import {
  PersistenceError,
  type ExecutorSessionPersistence,
} from 'dsh-invest-executor-session-persistence';

export interface ExecutorSessionServiceOptions {
  readonly persistence: ExecutorSessionPersistence;
  /** 只给 `append` 盖 `at`；测试靠它钉住时间戳。 */
  readonly now?: () => number;
  /** checkpoint 的间隔；缺省 500 条事件。 */
  readonly checkpointEvery?: number;
  /** 订阅式 listener 抛错时的诊断出口；不影响写链。 */
  readonly onListenerError?: (error: unknown) => void;
}

/**
 * service 的最小接缝：`append` 是唯一写入口，link/stop 只包事件形状与前置判断。
 *
 * 四条边界必须守住：
 *
 * 1. `seq` 与 `at` 只在这里盖。日志的 pending 事件只带 `v`/`type`/`data`，句柄要求
 *    seq 严格连续 —— 调用方自己算 seq 就会和 `lastSeq` 分叉。
 * 2. 事件在交给句柄之前先过 `assertExecutorEvent`。句柄内部也会校验信封，但 payload
 *    的组派发只有 format 的 guard 有；不过一次 guard 就把坏数据挡在日志之外。
 * 3. **所有写入都走同一条 per-session 串行链**（`append`/`link`/`unlink`）：seq 在链内盖，
 *    所以并发的 append 不会拿到同一个号。`stop` 在链排空之后才写终态，`stoppingIds` 在
 *    第一个 await 之前同步置位，之后开始的写入一律 fail closed（`closed`）。
 * 4. `stop` 的尾声是「先把还开着的 link 关掉，再写 stopped」：终态之后不允许再写 link
 *    事件，所以两者必须是同一批（同一个 seq 块），且 stopped 永远是最后一条。
 */
export interface ExecutorSessionService {
  create(header: ExecutorSessionHeader): Promise<ExecutorSessionHandle>;
  open(sessionId: string): Promise<ExecutorSessionHandle | undefined>;
  append(handle: ExecutorSessionHandle, event: PendingExecutorEvent): Promise<void>;
  /**
   * 订阅本会话的成功 append（只为提示流，不是第二份日志）。
   * 不校验会话是否存在；返回幂等 disposer。listener 同步调用，抛错被隔离。
   */
  watchAppend(sessionId: string, listener: (event: ExecutorEvent) => void): () => void;
  /**
   * 订阅本工作区**全部会话**的成功 append；组合订阅用它接成交。
   * 与 `watchAppend` 同样不补历史、同步调用、抛错隔离。
   */
  watchAppendAll(listener: (sessionId: string, event: ExecutorEvent) => void): () => void;
  /** 终态返回 false；`created` 不可停（状态机只允许 created -> running）。 */
  stop(sessionId: string, reason?: string): Promise<boolean>;
  /** 已打开的 agent、终态或 session 不存在都返回 false。 */
  link(sessionId: string, agentSessionId: string): Promise<boolean>;
  /** 省略 agentSessionId = 关掉全部打开的 link；没有可关的返回 false。 */
  unlink(sessionId: string, agentSessionId?: string): Promise<boolean>;
  /** 仍然打开的 agent，按打开顺序；终态或未知 session 返回空数组。 */
  listAgents(sessionId: string): Promise<readonly string[]>;
  /**
   * 释放句柄与 session.lock，不写任何生命周期事件（日志保持原样）。
   * 等在途 opening/stopping/写入结算之后再关，幂等。
   */
  close(sessionId: string): Promise<void>;
  /** 插件卸载/重挂：等在途任务结算，关掉所有句柄并清空内部表；之后仍可继续 open。 */
  dispose(): Promise<void>;
}

interface LinkState {
  readonly state: ExecutorSessionState;
  readonly agents: readonly string[];
}

/** append 闸门的增量状态：id 索引、已接受的订阅、actionId → name（判断退订）。 */
interface SessionGate {
  readonly index: EventIndex;
  readonly subscriptions: Set<string>;
  readonly actionNames: Map<string, string>;
}

function dataOf(event: ExecutorEvent): Record<string, unknown> | undefined {
  const data = event.data;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return undefined;
  return data as Record<string, unknown>;
}

/**
 * 按 link 事件折叠仍然打开的 agent。同名 agent 可以 closed 之后再 opened，
 * 所以 opened 只在缺席时追加、closed 只删第一个匹配。
 */
function foldAgents(events: readonly ExecutorEvent[]): readonly string[] {
  const open: string[] = [];
  for (const event of events) {
    if (event.type !== 'link/agent-opened' && event.type !== 'link/agent-closed') continue;
    const value = dataOf(event)?.['agentSessionId'];
    if (typeof value !== 'string' || value === '') continue;
    const index = open.indexOf(value);
    if (event.type === 'link/agent-opened') {
      if (index < 0) open.push(value);
    } else if (index >= 0) {
      open.splice(index, 1);
    }
  }
  return open;
}

export function createExecutorSessionService(
  options: ExecutorSessionServiceOptions,
): ExecutorSessionService {
  const handles = new Map<string, ExecutorSessionHandle>();
  const opening = new Map<string, Promise<ExecutorSessionHandle | undefined>>();
  const stopping = new Map<string, Promise<boolean>>();
  /** 已开始的 stop：在任何 await 之前同步置位，新来的 link/unlink 立即让路。 */
  const stoppingIds = new Set<string>();
  /** 每条会话一条写入串行链（append/link/unlink）；stop 在它排空之后才写终态。 */
  const chains = new Map<string, Promise<void>>();
  const now = options.now ?? Date.now;
  const checkpointEvery = options.checkpointEvery ?? 500;
  /** 上次 checkpoint 盖到的 seq；它只是加速器，缺了也不影响正确性。 */
  const checkpoints = new Map<string, number>();
  /** 每条会话的 append 闸门；open/create 时建好，append 时增量维护。 */
  const gates = new Map<string, SessionGate>();
  /** 会话 → append 监听者；since 保证订阅前的历史不会补发。 */
  const appendWatchers = new Map<string, Set<{ listener: (event: ExecutorEvent) => void; since: number }>>();
  /** 工作区级 append 监听者（组合订阅）；只收注册之后的事件。 */
  const appendAnyWatchers = new Set<(sessionId: string, event: ExecutorEvent) => void>();

  function gateOfHeader(header: ExecutorSessionHeader): SessionGate {
    return { index: createEventIndex([], header), subscriptions: new Set(), actionNames: new Map() };
  }

  /** 把一条已写入的事件并进闸门；订阅的 open/close 只看 accepted 的 result。 */
  function rememberGate(gate: SessionGate, event: PendingExecutorEvent | ExecutorEvent): void {
    rememberEventIndex(gate.index, event);
    const data = dataOf(event as ExecutorEvent);
    if (data === undefined) return;
    if (event.type === 'action/call') {
      const actionId = data['actionId'];
      const name = data['name'];
      if (typeof actionId === 'string' && actionId !== '' && typeof name === 'string') {
        gate.actionNames.set(actionId, name);
      }
      return;
    }
    if (event.type !== 'action/result' || data['status'] !== 'accepted') return;
    const actionId = data['actionId'];
    // action/result 的业务回执在嵌套的 data 里（订阅 action 返回 {subscriptionId}）。
    const result = data['data'];
    const subscriptionId = result !== null && typeof result === 'object' && !Array.isArray(result)
      ? (result as Record<string, unknown>)['subscriptionId']
      : data['subscriptionId'];
    if (typeof subscriptionId !== 'string' || subscriptionId === '') return;
    if (typeof actionId === 'string' && gate.actionNames.get(actionId) === 'unsubscribe') {
      gate.subscriptions.delete(subscriptionId);
    } else {
      gate.subscriptions.add(subscriptionId);
    }
  }

  function gateFrom(header: ExecutorSessionHeader, events: readonly ExecutorEvent[]): SessionGate {
    const gate = gateOfHeader(header);
    for (const event of events) rememberGate(gate, event);
    return gate;
  }

  async function gateOf(sessionId: string, header: ExecutorSessionHeader): Promise<SessionGate> {
    const cached = gates.get(sessionId);
    if (cached !== undefined) return cached;
    let events: readonly ExecutorEvent[] = [];
    try {
      events = await options.persistence.read(sessionId);
    } catch (error) {
      if (!(error instanceof PersistenceError && error.code === 'not-found')) throw error;
    }
    const gate = gateFrom(header, events);
    gates.set(sessionId, gate);
    return gate;
  }

  function rejectionOf(actionId: string, reason: string): PendingExecutorEvent {
    return { v: 2, type: 'action/rejected', data: { actionId, reason } };
  }

  /**
   * append 的业务闸门：refs 必须先于本事件存在；agent action 要有 open link；
   * actionId 不许重复；inject 的订阅必须是已 accepted 的。
   *
   * 拒绝也留痕：agent 未绑定与重复 actionId 先写 action/rejected，再抛给调用方；
   * inject 没有对应的 rejected 事件，直接拒绝写入。
   */
  async function gateAppend(
    handle: ExecutorSessionHandle,
    event: PendingExecutorEvent,
    gate: SessionGate,
  ): Promise<void> {
    assertEventRefs(gate.index, event);
    const data = dataOf(event as ExecutorEvent);
    if (event.type === 'action/call') {
      const actionId = typeof data?.['actionId'] === 'string' ? data['actionId'] : '';
      if (actionId !== '' && gate.index.ids.has(actionId)) {
        await appendAll(handle, [rejectionOf(actionId, 'duplicate-action')]);
        throw new SessionLifecycleError('duplicate-action', actionId);
      }
      if (data?.['actor'] === 'agent') {
        const agentSessionId = typeof data['agentSessionId'] === 'string' ? data['agentSessionId'] : '';
        const link = await linkStateOf(handle.id);
        if (agentSessionId === '' || link === undefined || !link.agents.includes(agentSessionId)) {
          const id = actionId === '' ? 'action' : actionId;
          await appendAll(handle, [rejectionOf(id, 'agent-unbound')]);
          throw new SessionLifecycleError('agent-unbound', agentSessionId === '' ? id : agentSessionId);
        }
      }
      return;
    }
    if (event.type === 'inject/prepared') {
      const subscriptionId = typeof data?.['subscriptionId'] === 'string' ? data['subscriptionId'] : '';
      if (!gate.subscriptions.has(subscriptionId)) {
        throw new SessionLifecycleError('unknown-subscription', subscriptionId);
      }
    }
  }

  /** 一条 append 一批：连续编号 → 全量 guard → 一次交给句柄（句柄按批原子推进 lastSeq）。 */
  const appendAll = async (
    handle: ExecutorSessionHandle,
    events: readonly PendingExecutorEvent[],
  ): Promise<void> => {
    if (events.length === 0) return;
    const stamped: ExecutorEvent[] = [];
    let seq = handle.lastSeq;
    for (const event of events) {
      seq += 1;
      stamped.push({ ...event, v: 2, seq, at: now() });
    }
    for (const event of stamped) assertExecutorEvent(event);
    await handle.append(stamped);
    notifyAppend(handle.id, stamped);
    await maybeCheckpoint(handle, events[events.length - 1]!);
  };

  /** 通知监听者；单个 listener 抛错不阻断其它订阅者，也不阻断写链。 */
  function notifyAppend(sessionId: string, events: readonly ExecutorEvent[]): void {
    for (const event of events) {
      for (const entry of [...appendAnyWatchers]) {
        try {
          entry(sessionId, event);
        } catch (error) {
          options.onListenerError?.(error);
        }
      }
    }
    const listeners = appendWatchers.get(sessionId);
    if (listeners === undefined) return;
    for (const event of events) {
      for (const entry of [...listeners]) {
        if (event.seq < entry.since) continue;
        try {
          entry.listener(event);
        } catch (error) {
          options.onListenerError?.(error);
        }
      }
    }
  }

  /**
   * 每 `checkpointEvery` 条事件写一次 `checkpoint/created`。digest 覆盖到当前 seq 的整份
   * 日志：投影是日志的确定性折叠，digest 不一致就从头上重放（spec §11.1）。
   */
  const maybeCheckpoint = async (
    handle: ExecutorSessionHandle,
    last: PendingExecutorEvent,
  ): Promise<void> => {
    if (last.type === 'checkpoint/created' || last.type === 'session/stopped' || last.type === 'session/failed') return;
    const covered = handle.lastSeq;
    const previous = checkpoints.get(handle.id) ?? 0;
    if (covered - previous < checkpointEvery) return;
    await appendCheckpoint(handle);
  }

  async function appendCheckpoint(handle: ExecutorSessionHandle): Promise<void> {
    const covered = handle.lastSeq;
    // 同一条已盖过的 seq 不再写第二份：stop 的终局 checkpoint 与间隔 checkpoint 可能重合。
    if (checkpoints.get(handle.id) === covered) return;
    checkpoints.set(handle.id, covered);
    const events = await options.persistence.read(handle.id);
    const digest = createHash('sha256').update(JSON.stringify(events)).digest('hex');
    await appendAll(handle, [{
      v: 2,
      type: 'checkpoint/created',
      data: { coversThroughSeq: handle.lastSeq, projectionDigest: `sha256:${digest}` },
    }]);
  }

  const openOnce = async (sessionId: string): Promise<ExecutorSessionHandle | undefined> => {
    const cached = handles.get(sessionId);
    if (cached !== undefined) return cached;
    const inFlight = opening.get(sessionId);
    if (inFlight !== undefined) return inFlight;
    const run = (async (): Promise<ExecutorSessionHandle | undefined> => {
      let handle: ExecutorSessionHandle;
      try {
        handle = await openExecutorSession({ sessionId, persistence: options.persistence });
      } catch (error) {
        if (error instanceof PersistenceError && error.code === 'not-found') return undefined;
        throw error;
      }
      handles.set(handle.id, handle);
      let events: readonly ExecutorEvent[] = [];
      try {
        events = await options.persistence.read(handle.id);
      } catch (error) {
        if (!(error instanceof PersistenceError && error.code === 'not-found')) throw error;
      }
      gates.set(handle.id, gateFrom(handle.header, events));
      return handle;
    })();
    opening.set(sessionId, run);
    try {
      return await run;
    } finally {
      opening.delete(sessionId);
    }
  };

  /**
   * link 的读侧入口：状态与打开的 agent 都从同一份事件折叠。
   *
   * 读不到日志有两种情况，不能混为一谈：`not-found` 且本进程有句柄，说明会话刚 create、
   * 一条事件都还没物化（日志文件尚不存在），状态取句柄、link 为空；没有句柄就是真的未知。
   */
  const linkStateOf = async (sessionId: string): Promise<LinkState | undefined> => {
    const cached = handles.get(sessionId);
    let events: readonly ExecutorEvent[];
    try {
      events = await options.persistence.read(sessionId);
    } catch (error) {
      if (error instanceof PersistenceError && error.code === 'not-found') {
        return cached === undefined
          ? undefined
          : { state: cached.state, agents: [...cached.header.agents] };
      }
      throw error;
    }
    const header = cached?.header ?? await options.persistence.readHeader?.(sessionId);
    // header.agents 是出生名单；link 事件之后覆盖它（opened 追加 / closed 删除）。
    const agents = [...(header?.agents ?? [])];
    for (const event of events) {
      if (event.type !== 'link/agent-opened' && event.type !== 'link/agent-closed') continue;
      const value = dataOf(event)?.['agentSessionId'];
      if (typeof value !== 'string' || value === '') continue;
      const index = agents.indexOf(value);
      if (event.type === 'link/agent-opened') {
        if (index < 0) agents.push(value);
      } else if (index >= 0) {
        agents.splice(index, 1);
      }
    }
    return { state: reduceExecutorSessionState(events), agents };
  };

  const serialized = <T>(sessionId: string, work: () => Promise<T>): Promise<T> => {
    const previous = chains.get(sessionId) ?? Promise.resolve();
    const run = previous.then(work);
    const tail = run.then(() => undefined, () => undefined);
    chains.set(sessionId, tail);
    void tail.then(() => {
      if (chains.get(sessionId) === tail) chains.delete(sessionId);
    });
    return run;
  };

  /** 释放一个会话的句柄与锁；不写事件、不补 flush，幂等。 */
  const closeOnce = async (sessionId: string): Promise<void> => {
    await (opening.get(sessionId) ?? Promise.resolve()).catch(() => undefined);
    await (stopping.get(sessionId) ?? Promise.resolve()).catch(() => undefined);
    await (chains.get(sessionId) ?? Promise.resolve()).catch(() => undefined);
    const handle = handles.get(sessionId);
    if (handle === undefined) return;
    handles.delete(sessionId);
    gates.delete(sessionId);
    await handle.close();
  };

  const disposeAll = async (): Promise<void> => {
    // 先冻结新任务：等在途的 open/stop/写入全部结算，再逐个关；关的过程中新起来的句柄由 closeOnce 兜。
    const ids = new Set([...handles.keys(), ...opening.keys(), ...stopping.keys(), ...chains.keys()]);
    await Promise.allSettled([...opening.values()]);
    await Promise.allSettled([...stopping.values()]);
    await Promise.allSettled([...chains.values()]);
    await Promise.allSettled([...ids].map((id) => closeOnce(id)));
    handles.clear();
    opening.clear();
    stopping.clear();
    chains.clear();
    stoppingIds.clear();
    appendWatchers.clear();
    appendAnyWatchers.clear();
  };

  return {
    async create(header) {
      const handle = await createExecutorSession({ header, persistence: options.persistence });
      handles.set(handle.id, handle);
      gates.set(handle.id, gateOfHeader(header));
      return handle;
    },

    open: openOnce,

    watchAppendAll(listener) {
      appendAnyWatchers.add(listener);
      return () => { appendAnyWatchers.delete(listener); };
    },

    watchAppend(sessionId, listener) {
      let disposed = false;
      let added = false;
      const entry = { listener, since: 0 };
      /*
       * 注册排进本会话的写链：在它之前已经写完（甚至已经落盘）的事件都属于历史，
       * 不能因为通知还在微任务里就补发给新订阅者。之后的 append 排在注册之后，
       * 不会被漏掉。
       */
      void serialized(sessionId, async () => {
        if (disposed) return;
        entry.since = (handles.get(sessionId)?.lastSeq ?? 0) + 1;
        let set = appendWatchers.get(sessionId);
        if (set === undefined) {
          set = new Set();
          appendWatchers.set(sessionId, set);
        }
        set.add(entry);
        added = true;
      });
      return () => {
        if (disposed) return;
        disposed = true;
        if (!added) return;
        const current = appendWatchers.get(sessionId);
        if (current === undefined) return;
        current.delete(entry);
        if (current.size === 0) appendWatchers.delete(sessionId);
      };
    },

    async append(handle, event) {
      // 判据放在入链之前：stop 已开始的写入 fail closed，而 stop 之前已经排队的写入由
      // `stop` 等链排空，仍旧落在终态之前（入链之后不再判，免得把在途写入误判成 closed）。
      if (stoppingIds.has(handle.id)) throw new SessionLifecycleError('closed', handle.id);
      // 写入与 link/unlink 共用一个串行链：seq 在链内盖，两个并发 append 不会撞号。
      await serialized(handle.id, async () => {
        const gate = await gateOf(handle.id, handle.header);
        await gateAppend(handle, event, gate);
        await appendAll(handle, [event]);
        rememberGate(gate, event);
      });
    },

    async stop(sessionId, reason = 'user') {
      const inFlight = stopping.get(sessionId);
      if (inFlight !== undefined) {
        await inFlight.catch(() => undefined);
        return false;
      }
      const run = (async (): Promise<boolean> => {
        // 必须在第一个 await 之前置位：之后开始的 link/unlink 立即返回 false。
        stoppingIds.add(sessionId);
        try {
          const cached = handles.get(sessionId);
          // 只为本次 stop 打开的句柄由 finally 收尾：锁不能留在本实例手里。
          const openedHere = cached === undefined;
          const handle = cached ?? await openOnce(sessionId);
          if (handle === undefined) return false;
          try {
            if (isTerminalSessionState(handle.state)) return false;
            // 等在途 link/unlink/append 结算，否则 stopped 会排在它们前面、写入落在终态之后。
            await (chains.get(sessionId) ?? Promise.resolve()).catch(() => undefined);
            // 链已排空：此刻还开着的 link 必须与 stopped 同批关掉——终态之后不能再写 link 事件。
            const current = await linkStateOf(sessionId);
            const open = current === undefined ? [] : current.agents;
            // 终态前的 checkpoint 是最后一次加速机会；只给真的会写终态的 running 会话写。
            if (handle.state === 'running') await appendCheckpoint(handle);
            // failed 不在这里补写：failed 也是终态，日志已经结束。
            await appendAll(handle, [
              ...open.map((id): PendingExecutorEvent => ({
                v: 2,
                type: 'link/agent-closed',
                data: { agentSessionId: id, reason: 'stopped' },
              })),
              { v: 2, type: 'session/stopped', data: { reason, by: 'host' } },
            ]);
            await handle.flush();
            await handle.close();
            handles.delete(sessionId);
            return true;
          } finally {
            if (openedHere) {
              await handle.close().catch(() => undefined);
              if (handles.get(sessionId) === handle) handles.delete(sessionId);
            }
          }
        } finally {
          stoppingIds.delete(sessionId);
        }
      })();
      stopping.set(sessionId, run);
      try {
        return await run;
      } finally {
        stopping.delete(sessionId);
      }
    },

    async link(sessionId, agentSessionId) {
      // 空 id 会被 payload guard 拒绝，提前退；stop 已开始时也不写。
      if (agentSessionId === '' || stoppingIds.has(sessionId)) return false;
      return serialized(sessionId, async () => {
        if (stoppingIds.has(sessionId)) return false;
        const current = await linkStateOf(sessionId);
        if (current === undefined || isTerminalSessionState(current.state)) return false;
        // 已打开的 agent 不再重复写 opened：fold 是追加语义，重复会变成两条 opened 一条 closed。
        if (current.agents.includes(agentSessionId)) return false;
        const handle = await openOnce(sessionId);
        if (handle === undefined) return false;
        // open 期间可能刚好开始一次 stop：让路，不写终态之后的 link。
        if (stoppingIds.has(sessionId) || isTerminalSessionState(handle.state)) return false;
        await appendAll(handle, [{
          v: 2,
          type: 'link/agent-opened',
          data: { agentSessionId, by: 'host' },
        }]);
        return true;
      });
    },

    async unlink(sessionId, agentSessionId) {
      if (agentSessionId === '' || stoppingIds.has(sessionId)) return false;
      return serialized(sessionId, async () => {
        if (stoppingIds.has(sessionId)) return false;
        const current = await linkStateOf(sessionId);
        if (current === undefined || isTerminalSessionState(current.state)) return false;
        const targets = agentSessionId === undefined
          ? current.agents
          : current.agents.filter((id) => id === agentSessionId);
        if (targets.length === 0) return false;
        const handle = await openOnce(sessionId);
        if (handle === undefined) return false;
        if (stoppingIds.has(sessionId) || isTerminalSessionState(handle.state)) return false;
        // `link/agent-closed` 的 agentSessionId 是必填字段：省略参数时一个 agent 一条。
        await appendAll(handle, targets.map((id): PendingExecutorEvent => ({
          v: 2,
          type: 'link/agent-closed',
          data: { agentSessionId: id, reason: 'user' },
        })));
        return true;
      });
    },

    async listAgents(sessionId) {
      const current = await linkStateOf(sessionId);
      return current === undefined || isTerminalSessionState(current.state) ? [] : current.agents;
    },

    close: closeOnce,
    dispose: disposeAll,
  };
}
