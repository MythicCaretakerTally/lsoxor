/**
 * 宿主的 mux 连接层：一条 upgrade、心跳、双车道写、连接级订阅表。
 *
 * 这一层只认识 `MuxSocket` 与一个 `MuxOpener` 端口，不认识 `ws`、不认识行情/详情/
 * 数据集。业务种类由 `kinds/*` 通过 opener 接进来；本文件因此能被一个几十行的
 * 假 socket 完整钉住，不需要起真端口。
 *
 * 三条不变量：
 *  1. **控制帧优先**。所有下行帧排成两条队列，控制队列清空之前不取数据帧；
 *     否则一场行情洪峰会把动作回执堵到 20s 超时（见 next.html §18）。
 *  2. **失败是帧**。开订阅失败、单帧过大、订阅过多都只回 `err`（必要时关这一条
 *     订阅），不断连接；只有「未 hello 就 sub」与 id 空间违规才断。
 *  3. **ack 先于数据**。opener 可能在 `open()` 里同步推帧，这些帧先入队，
 *     ack 发出后按序补发——客户端收到 `frame` 时订阅必须已经 ack 过。
 *
 * @module dsh-invest/host/mux/server
 */

import { createLogger, type InvestLogger } from '../../shared/log.ts';
import {
  DEFAULT_MUX_LIMITS,
  MUX_HEARTBEAT_INTERVAL_MS,
  MUX_MAX_FRAME_BYTES,
  MUX_MAX_MISSED_HEARTBEATS,
  MUX_PROTOCOL,
  type MuxLimits,
} from '../../shared/mux/limits.ts';
import {
  kindOfSubId,
  serializeHostFrame,
  parseClientFrame,
  type HostEvent,
  type HostFrame,
  type KindId,
  type HostEventPayload,
  type KindInfo,
  type ClientFrame,
} from '../../shared/mux/wire.ts';

/**
 * mux 眼里的 socket。
 *
 * `ping`/`terminate`/`bufferedAmount`/`pong` 是 `ws` 才有的能力：测试替身可以不给，
 * 缺 `ping` 时心跳退化成「只按入站帧判活」——仍然可测，只是不模拟协议层 Ping。
 */
export interface MuxSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'message', listener: (data: unknown) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'error', listener: (error: unknown) => void): void;
  on(event: 'pong', listener: () => void): void;
  ping?(): void;
  terminate?(): void;
  readonly bufferedAmount?: number;
}

/** 一条订阅的接收端。`push` 返回 false 表示这一帧没接住（背压）。 */
export interface MuxSink {
  push(payload: unknown, meta?: {
    readonly asOf?: number;
    readonly stale?: true;
    readonly replay?: true;
    readonly source?: string;
    readonly degraded?: true;
    /** 流式驱动声明的「终态帧」；目前只有 K 线收盘会置 true。 */
    readonly closed?: true;
  }): boolean;
  status(state: 'live' | 'retrying' | 'down'): void;
  error(code: string, message: string): void;
}

/** opener 返回的句柄。 */
export interface MuxHandle {
  stop(): void;
  refresh?(): void;
  /**
   * 这条上游**已经死了**（终结错误），不会再产帧。
   *
   * broker 用它做一件事：宽限期内又有人订阅同一身份时，不要复用这条死上游 ——
   * 退役它、开一条新的。没有这个标记时，页面会拿到一个永远不动的订阅，
   * 直到 30s 宽限自己过去（「执行会话被删掉后 30s 内重进页面」就是这个症状）。
   */
  readonly dead?: boolean;
  /** 投递模式；缺省 `stream`。 */
  readonly mode?: 'stream' | 'poll';
  /** 投递语义；缺省按 kind 的 `delivery`。 */
  readonly delivery?: 'latest' | 'journal';
  /** 实际服务的载荷版本（dataset 用）。 */
  readonly version?: number;
  readonly intervalMs?: number;
}

/** 一次开订阅的请求。 */
export interface MuxOpenRequest {
  readonly kind: KindId;
  readonly key: unknown;
  readonly schemaVersion?: number;
  readonly sessionId?: string;
  /**
   * 页面自报的工作区（`page` 帧的 `workspace`）。
   *
   * 只作为「按会话解析不到工作区」时的兜底：侧栏在拿到会话之前就发出了 `hello`，
   * 这条连接于是没有会话；市场订阅缺了工作区会去读全局设置（代理/分片都不对）。
   */
  readonly workspace?: string;
  readonly sink: MuxSink;
  readonly signal: AbortSignal;
}

/** 业务侧的开订阅端口。T2 之后由 broker 实现。 */
export type MuxOpener = (request: MuxOpenRequest) => Promise<MuxHandle>;

/**
 * 逻辑 lane：形状与动作通道的 `ChannelSocket` 相同，但后面是**这条 mux 连接的控制车道**（T6 并轨）。
 *
 * 两套信封的字段本来就同形（`req` 的 id/action/args、`res` 的 id/ok/result、
 * `evt` 的 topic），所以这一层只做转发与一处映射：客户端的 `page` 帧在这里
 * 还原成通道认得的 `ready`。
 */
export interface MuxLaneSocket {
  send(data: string): void;
  close(): void;
  on(event: 'message', listener: (data: unknown) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'error', listener: (error: unknown) => void): void;
}

/** 构造参数。 */
export interface MuxServerOptions {
  /** opener；缺省时所有订阅都回 `unsupported`。 */
  readonly open?: MuxOpener;
  /** 目录：本宿主支持哪些 kind。 */
  readonly kinds?: () => readonly KindInfo[];
  /** 覆盖默认上限（测试压缩水位用）。 */
  readonly limits?: Partial<MuxLimits>;
  /** 心跳间隔；`0` 表示不关心跳（测试用）。 */
  readonly heartbeatIntervalMs?: number;
  /** 非致命错误的告警出口。 */
  readonly warn?: (message: string) => void;
  /** 诊断日志；缺省从 warn 派生。 */
  readonly log?: InvestLogger;
  /**
   * 把每条连接也挂到动作通道上（T6）。返回值是这条 lane 的清理函数。
   *
   * 有它之后，一个页面只需要一条 `/dsh-invest/mux`：动作请求走控制车道，数据订阅
   * 走数据车道，动作通道也租这条 socket 的控制车道。
   */
  readonly lane?: (socket: MuxLaneSocket) => (() => void) | void;
}

/** 连接句柄：测试用它发控制帧、清理。 */
export interface MuxConnectionHandle {
  /** 连接 id，`request()`/统计用。 */
  readonly id: string;
  /** 关掉这条连接并释放它的订阅；幂等。 */
  dispose(): void;
}

/** 服务面。 */
export interface MuxServer {
  /**
   * 接管一条已经升级好的 socket。
   * @param socket - 升级后的物理连接。
   * @returns 连接句柄。
   */
  attach(socket: MuxSocket): MuxConnectionHandle;
  /**
   * 向一条连接下发控制帧（宿主发起的动作请求）。
   * @param connectionId - `attach()` 返回的 id。
   * @param frame - 除 `ch` 外的请求字段。
   * @returns 该连接是否还在。
   */
  request(connectionId: string, frame: { id: string; action: string; args: unknown; deadlineMs?: number }): boolean;
  /**
   * 向所有连接广播一条 UI 通知。
   * @param event - 通知帧（不含 `ch`）。
   * @returns 实际写入的连接数。
   */
  notify(event: HostEventPayload): number;
  /** 快照。 */
  stats(): MuxServerStats;
  /** 停掉心跳并关闭全部连接；幂等。 */
  close(): void;
}

/** 统计快照。 */
export interface MuxServerStats {
  readonly sockets: number;
  readonly subscriptions: number;
  /** 丢弃的帧数（坏帧、超水位、未知 kind）。 */
  readonly dropped: number;
  /** 成功写入的帧数。 */
  readonly framesOut: number;
  /** 数据车道按 kind 的投递计数（累计）。 */
  readonly pushedByKind?: Readonly<Record<string, number>>;
}

/** 一条连接的内部状态。 */
interface Connection {
  readonly id: string;
  readonly socket: MuxSocket;
  helloed: boolean;
  epoch: number;
  readonly subscriptions: Map<string, Subscription>;
  /** `hello` 带上来的会话；T6 的会话绑定用它。 */
  sessionId?: string;
  /** 页面最近一次自报的工作区（`page.workspace`）；市场/数据集订阅的兜底提示。 */
  pageWorkspace?: string;
  /** `hello` 之前到的 `page` 帧：客户端先发 hello，但顺序不该由客户端保证。 */
  pendingPage?: Extract<ClientFrame, { ch: 'page' }>;
  /** 连续多少个心跳周期没有任何活动。 */
  missed: number;
  /** `hello.wants`：这一页声明的 kind（缺省 = 全都要）。 */
  wants?: readonly string[];
  /** 动作通道租用的逻辑 lane（没有时这条连接只做数据面）。 */
  lane?: MuxLane;
  readonly control: string[];
  /** 数据帧带订阅 id：超水位时要按 kind 的投递语义分别处理（§18）。 */
  readonly data: Array<{ readonly id: string; readonly text: string }>;
  pumping: boolean;
  closed: boolean;
  /** 丢弃计数（坏帧/超水位），随统计上报。 */
  dropped: number;
  framesOut: number;
}

/** 一条连接上的动作 lane：出站进控制车道，入站回调写给通道。 */
interface MuxLane {
  /** 把一帧交给通道（通道的 `message` 监听者）。 */
  deliver(text: string): void;
  /** 连接关了：通知通道把这条 Entry 摘掉。 */
  deliverClose(): void;
  readonly detach: () => void;
}

/** 一帧的附加信息（与线上 `frame` 的可选字段一一对应）。 */
interface FrameMeta {
  asOf?: number;
  stale?: boolean;
  replay?: boolean;
  source?: string;
  degraded?: boolean;
}

/** 复制一帧的附加信息（不复制 `replay`：它只在恢复时临时加）。 */
function copyMeta(meta: { asOf?: number; stale?: true; replay?: true; source?: string; degraded?: true }): FrameMeta {
  return {
    ...(meta.asOf === undefined ? {} : { asOf: meta.asOf }),
    ...(meta.stale === true ? { stale: true } : {}),
    ...(meta.source === undefined ? {} : { source: meta.source }),
    ...(meta.degraded === true ? { degraded: true } : {}),
  };
}

/** 一条订阅的内部状态。 */
interface Subscription {
  readonly kind: KindId;
  /** 开这条订阅时的身份；页面晚报 workspace 时按它重建。 */
  readonly key: unknown;
  readonly schemaVersion?: number;
  /** 这条订阅实际用的工作区（`sub.workspace` 或 `page.workspace`）。 */
  readonly workspace?: string;
  delivery: 'latest' | 'journal';
  readonly abort: AbortController;
  /** 已写出的最大序号；`latest` 可以跳号。 */
  seq: number;
  acked: boolean;
  stopped: boolean;
  handle?: MuxHandle;
  /** 页面是否可见（§18）：隐藏时不投递，只留缓冲。 */
  active: boolean;
  /** 隐藏期间攒下的帧（latest 只留最后一帧）。 */
  readonly paused: Array<{ readonly payload: unknown; readonly meta?: FrameMeta }>;
  /** 隐藏期间因为 journal 溢出而丢过帧。 */
  pausedDropped: boolean;
  /** ack 之前到达的帧，按序补发；上限同 `maxQueue`。 */
  readonly pending: string[];
  /** ack 之前 pending 溢出过；ack 后给客户端一条可重试的说明。 */
  pendingDropped: boolean;
  /** 页面切换可见性（同一个 sub id 的重复帧）。 */
  setActive(next: boolean): void;
  /** 最近一次真正写出的帧（数据车道丢帧后用它补一帧 `replay`）。 */
  lastPushed?: { readonly payload: unknown; readonly meta?: FrameMeta };
  /** 数据车道丢过帧，下一次水位回落时补一帧 `replay`。 */
  replayPending: boolean;
  /** 补那帧 `replay`（由 `startSubscription` 的闭包实现）。 */
  replay(): void;
}

/** 默认 opener：没有业务接进来时，任何订阅都是 `unsupported`。 */
const NO_OPENER: MuxOpener = async () => {
  throw Object.assign(new Error('mux: 没有注册任何订阅种类'), { code: 'unsupported' });
};

/**
 * 把 socket 交上来的载荷解成文本。
 *
 * `ws` 对文本帧默认给 `Buffer`；替身可能直接给字符串或 `Uint8Array`。
 * 用解码器而不是 `String(value)`，后者对 `Uint8Array` 会给出逗号分隔的数字。
 * @param data - 入站载荷。
 * @returns 文本；解不出来时返回空串（随后按坏帧丢弃）。
 */
function decodeText(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data instanceof Uint8Array) {
    try {
      return new TextDecoder().decode(data);
    } catch {
      return '';
    }
  }
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(data));
  return '';
}

/** 把一个异常折成 `{code,message}`。 */
function failureOf(error: unknown): { code: string; message: string; details?: Record<string, unknown> } {
  const record = typeof error === 'object' && error !== null
    ? error as { code?: unknown; message?: unknown; details?: unknown }
    : undefined;
  const code = typeof record?.code === 'string' && record.code !== '' ? record.code : 'internal';
  const message = typeof record?.message === 'string' ? record.message : String(error);
  const details = typeof record?.details === 'object' && record?.details !== null && !Array.isArray(record.details)
    ? record.details as Record<string, unknown>
    : undefined;
  return { code, message, ...(details === undefined ? {} : { details }) };
}

/**
 * 造一个 mux 服务。
 * @param options - opener、目录、上限与告警出口。
 * @returns 服务面。
 */
export function createMuxServer(options: MuxServerOptions = {}): MuxServer {
  const limits: MuxLimits = { ...DEFAULT_MUX_LIMITS, ...options.limits };
  const log = options.log ?? createLogger(undefined, 'dsh-invest/mux');
  const warn = options.warn ?? ((message: string): void => { log.warn(message); });
  const open = options.open ?? NO_OPENER;
  const connections = new Map<string, Connection>();
  let connectionSeq = 0;
  let epochSeq = 0;
  let dropped = 0;
  let framesOut = 0;
  /** 数据车道按 kind 的投递计数;一根订阅把宿主跑满时,这里能说出是哪一种。 */
  const pushedByKind = new Map<string, number>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  /** 目录快照；目录变了由上层用 `kinds()` 的闭包自然跟上。 */
  function readyFrame(conn: Connection, epoch: number): HostFrame {
    return {
      ch: 'ready',
      protocol: MUX_PROTOCOL,
      epoch,
      // `hello.wants` 收窄目录（§12）：页面没声明的 kind 不必回给它。
      kinds: (options.kinds?.() ?? []).filter((info) => conn.wants === undefined || conn.wants.includes(info.id)),
      limits,
    };
  }

  /** 写一条文本；失败即关这条连接。 */
  function write(conn: Connection, text: string): void {
    if (conn.closed) return;
    try {
      conn.socket.send(text);
      conn.framesOut += 1;
      framesOut += 1;
    } catch (error) {
      warn(`[mux] 写入失败,关闭连接 ${conn.id}:${String(error)}`);
      closeConnection(conn, 1011, 'write failed');
    }
  }

  /**
   * 两条队列的泵：控制优先，数据每轮限量。
   *
   * 用 `queueMicrotask` 而不是同步写：一次 `push` 风暴里，同一个 tick 内到达的
   * 控制帧必须有机会排在已排队的数据帧之前——这正是「动作回执不被行情堵住」
   * 的实现点。
   */
  function schedulePump(conn: Connection): void {
    if (conn.pumping || conn.closed) return;
    conn.pumping = true;
    queueMicrotask(() => {
      conn.pumping = false;
      if (conn.closed) return;
      const buffered = conn.socket.bufferedAmount ?? 0;
      if (conn.control.length > 0 && buffered > limits.controlHighWaterBytes) {
        // 控制帧积压说明对端根本没在读；留着只会让所有订阅一起恶化。
        warn(`[mux] 控制帧积压超过 ${String(limits.controlHighWaterBytes)}B,关闭连接 ${conn.id}`);
        // 关闭之前先给一条**连接级** err（无 id，§12）：页面能拿到"为什么断了"，
        // 而不是只有 close code。写不出去也无所谓 —— 下一行就断了。
        write(conn, serializeHostFrame({
          ch: 'err',
          code: 'control-backpressure',
          message: '接收端没有在读，连接已断开',
        }));
        closeConnection(conn, 1011, 'control backpressure');
        return;
      }
      while (conn.control.length > 0) write(conn, conn.control.shift() as string);
      /*
       * 数据车道**限量轮转**（§12.1）：一轮最多 `dataFramesPerTick` 帧，然后回头看一眼
       * 控制车道。一口排干的话，一次洪峰会把控制帧压到好几个 microtask 之后。
       */
      let written = 0;
      while (conn.data.length > 0 && written < limits.dataFramesPerTick) {
        if ((conn.socket.bufferedAmount ?? 0) > limits.dataHighWaterBytes) {
          /*
           * 数据帧积压（§18 两行，按投递语义分开）：
           *  - `latest`：丢掉中间帧，只留最后一帧；水位回落时补一帧 `replay`（不通知页面）；
           *  - `journal`：`status:down` + `err(subscription-overflow, retryable)`，并停掉
           *    这条订阅 —— 页面自己决定 refresh 还是显示旧值。
           */
          const droppedEntries = conn.data.splice(0, conn.data.length);
          dropped += droppedEntries.length;
          conn.dropped += droppedEntries.length;
          const seen = new Set<string>();
          for (const entry of droppedEntries) {
            if (seen.has(entry.id)) continue;
            seen.add(entry.id);
            const sub = conn.subscriptions.get(entry.id);
            if (sub === undefined) continue;
            if (sub.delivery === 'journal') {
              enqueue(conn, 'control', serializeHostFrame({ ch: 'status', id: entry.id, state: 'down' }));
              errorFrame(conn, entry.id, 'subscription-overflow', '这条订阅的接收端跟不上，已停止', true);
              stopSubscription(sub);
              conn.subscriptions.delete(entry.id);
              continue;
            }
            // latest：记住"欠一帧"，水位回落时用 `replay` 补上。
            sub.replayPending = true;
          }
          break;
        }
        const nextFrame = conn.data.shift() as { id: string; text: string };
        write(conn, nextFrame.text);
        written += 1;
        if (conn.control.length > 0) break;
      }
      /*
       * 水位回落：把「欠一帧」的 latest 订阅补上（§18：恢复后补一帧并标 `replay`，
       * 不通知页面 —— 它本来就只有"最新值"有意义）。
       */
      if ((conn.socket.bufferedAmount ?? 0) <= limits.dataHighWaterBytes) {
        for (const sub of conn.subscriptions.values()) {
          if (!sub.replayPending) continue;
          sub.replayPending = false;
          sub.replay();
        }
      }
      if (conn.control.length > 0 || conn.data.length > 0) schedulePump(conn);
    });
  }

  /** 入队一条帧。 */
  function enqueue(conn: Connection, lane: 'control' | 'data', text: string, id?: string): void {
    if (conn.closed) return;
    if (lane === 'control') {
      conn.control.push(text);
    } else {
      conn.data.push({ id: id ?? '', text });
      if (id !== undefined) {
        const kind = conn.subscriptions.get(id)?.kind;
        if (kind !== undefined) pushedByKind.set(kind, (pushedByKind.get(kind) ?? 0) + 1);
      }
    }
    schedulePump(conn);
  }

  /**
   * 把客户端 `page` 帧还原成动作通道的 `ready`（D-60）。
   *
   * 通道那边一行不改：它认的仍是 `{ch:'evt',topic:'ready',…}` 与 `not-ready`。
   */
  function readyOfPage(conn: Connection, frame: Extract<ClientFrame, { ch: 'page' }>): unknown {
    if (frame.ready === false) return { ch: 'evt', topic: 'not-ready' };
    // 页面自报的绑定优先；没自报（旧客户端/壳未绑定）才用 hello 的会话。
    const sessionId = frame.sessionId ?? conn.sessionId;
    return {
      ch: 'evt',
      topic: 'ready',
      path: frame.path,
      paths: [...frame.paths],
      actions: [...frame.actions],
      indicatorEngines: [...frame.indicatorEngines],
      epoch: frame.epoch,
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(frame.workspace === undefined ? {} : { workspace: frame.workspace }),
    };
  }

  /**
   * 给一条连接挂上动作 lane。
   *
   * 出站（通道 → 浏览器）只放行 `req`/`evt`；`doc` 按 D-52 不进 mux。
   * 入站（浏览器 → 通道）由 `receive` 的 `res`/`page` 分支喂给 `deliver`。
   */
  function createLane(
    conn: Connection,
    attachLane: (socket: MuxLaneSocket) => (() => void) | void,
  ): MuxLane {
    const messageListeners = new Set<(data: unknown) => void>();
    const closeListeners = new Set<() => void>();
    let detached = false;
    let dispose: (() => void) | undefined;

    const detach = (): void => {
      if (detached) return;
      detached = true;
      messageListeners.clear();
      closeListeners.clear();
      try {
        dispose?.();
      } catch (error) {
        warn(`[mux] 摘动作 lane 失败:${String(error)}`);
      }
    };

    const socket: MuxLaneSocket = {
      send(data) {
        if (detached || conn.closed) return;
        let decoded: unknown;
        try {
          decoded = JSON.parse(data);
        } catch {
          conn.dropped += 1;
          dropped += 1;
          return;
        }
        if (typeof decoded !== 'object' || decoded === null) return;
        const frame = decoded as { ch?: unknown; topic?: unknown };
        // `doc` 没有生产者也进不了新信封（D-52）：丢掉比让它换一副面孔更重要。
        if (frame.ch === 'evt' && frame.topic === 'doc') return;
        if (frame.ch !== 'req' && frame.ch !== 'evt') return;
        enqueue(conn, 'control', JSON.stringify(decoded));
      },
      close() {
        // 只摘 lane，**不**关连接：socket 是所有数据订阅共用的那条。
        detach();
      },
      on(event, listener) {
        if (event === 'message') messageListeners.add(listener as (data: unknown) => void);
        else if (event === 'close') closeListeners.add(listener as () => void);
        // `error` 没有对应事件：lane 的关闭只走 close 一条路。
      },
    };

    dispose = attachLane(socket) ?? undefined;
    return {
      deliver(text) {
        if (detached) return;
        for (const listener of [...messageListeners]) {
          try {
            listener(text);
          } catch (error) {
            warn(`[mux] 动作通道处理帧失败:${String(error)}`);
          }
        }
      },
      deliverClose() {
        if (detached) return;
        for (const listener of [...closeListeners]) {
          try {
            listener();
          } catch (error) {
            warn(`[mux] 动作通道收尾失败:${String(error)}`);
          }
        }
        detach();
      },
      detach,
    };
  }

  /** 发一条错误帧。 */
  function errorFrame(
    conn: Connection,
    id: string | undefined,
    code: string,
    message: string,
    retryable?: true,
    details?: Record<string, unknown>,
  ): void {
    enqueue(conn, 'control', serializeHostFrame({
      ch: 'err',
      ...(id === undefined ? {} : { id }),
      code,
      message,
      ...(retryable === true ? { retryable: true } : {}),
      ...(details === undefined ? {} : { details }),
    }));
  }

  /** 断一条连接：先停订阅，再关 socket。 */
  function closeConnection(conn: Connection, code: number, reason: string): void {
    if (conn.closed) return;
    conn.closed = true;
    // 先摘动作 lane：通道那边会把这条 Entry 当成「页面关了」。
    conn.lane?.deliverClose();
    for (const sub of conn.subscriptions.values()) stopSubscription(sub);
    conn.subscriptions.clear();
    if (connections.get(conn.id) === conn) connections.delete(conn.id);
    try {
      conn.socket.close(code, reason);
    } catch {
      // 已经断了：没有可补救的动作。
    }
  }

  /** 停一条订阅（幂等）。 */
  function stopSubscription(sub: Subscription): void {
    if (sub.stopped) return;
    sub.stopped = true;
    sub.abort.abort(new Error('mux: subscription stopped'));
    try {
      sub.handle?.stop();
    } catch (error) {
      warn(`[mux] 停止订阅失败:${String(error)}`);
    }
    sub.handle = undefined;
  }

  /** 开始一条订阅：先入账（防重复），再等 opener，最后 ack。 */
  /** 一份 kind 的投递语义（缺省按 journal：宁可告知丢帧，也不假装最新）。 */
  function deliveryOf(kind: KindId): 'latest' | 'journal' {
    return options.kinds?.().find((info) => info.id === kind)?.delivery ?? 'journal';
  }

  function startSubscription(conn: Connection, frame: { id: string; kind: KindId; key: unknown; schemaVersion?: number; active?: boolean }, sessionId: string | undefined, workspace: string | undefined): void {
    const abort = new AbortController();
    const sub: Subscription = {
      kind: frame.kind,
      key: frame.key,
      ...(frame.schemaVersion === undefined ? {} : { schemaVersion: frame.schemaVersion }),
      ...(workspace === undefined ? {} : { workspace }),
      delivery: deliveryOf(frame.kind),
      abort,
      seq: 0,
      acked: false,
      stopped: false,
      active: frame.active !== false,
      paused: [],
      pausedDropped: false,
      pending: [],
      pendingDropped: false,
      replayPending: false,
      setActive: () => {},
      replay: () => {},
    };
    conn.subscriptions.set(frame.id, sub);
    /** 写一帧（分配 seq、检查大小、按 ack 状态入队或暂存）。 */
    const writeFrame = (payload: unknown, meta?: {
      asOf?: number; stale?: boolean; replay?: boolean; source?: string; degraded?: boolean;
    }): boolean => {
      if (sub.stopped || conn.closed) return false;
      sub.seq += 1;
      const text = serializeHostFrame({
        ch: 'frame',
        id: frame.id,
        seq: sub.seq,
        payload,
        ...(meta?.asOf === undefined ? {} : { asOf: meta.asOf }),
        ...(meta?.stale === true ? { stale: true as const } : {}),
        ...(meta?.replay === true ? { replay: true as const } : {}),
        ...(meta?.source === undefined ? {} : { source: meta.source }),
        ...(meta?.degraded === true ? { degraded: true as const } : {}),
      });
      if (text.length > limits.maxFrameBytes) {
        // 单帧过大只关这条订阅：分页是 kind 的职责。
        errorFrame(conn, frame.id, 'frame-too-large', `单帧 ${String(text.length)} 字节超过上限`);
        stopSubscription(sub);
        conn.subscriptions.delete(frame.id);
        return false;
      }
      if (sub.acked) enqueue(conn, 'data', text, frame.id);
      else {
        if (sub.pending.length >= limits.maxQueue) {
          sub.pending.shift();
          sub.pendingDropped = true;
        }
        sub.pending.push(text);
      }
      return true;
    };
    /*
     * 页面重新可见：先把隐藏期间攒下的东西交出去。
     * latest 只补一帧并标 `replay`（它不是"上游故障"）；journal 按序补，若期间丢过帧，
     * 先用 `subscription-overflow` 告诉页面（可重试，页面自己决定 refresh 还是显示旧值）。
     */
    const resume = (): void => {
      sub.active = true;
      if (sub.pausedDropped) {
        sub.pausedDropped = false;
        errorFrame(conn, frame.id, 'subscription-overflow', '页面隐藏期间的帧超过上限', true);
      }
      const buffered = sub.paused.splice(0, sub.paused.length);
      const journal = sub.delivery === 'journal';
      for (const item of buffered) {
        if (!journal) { writeFrame(item.payload, { ...(item.meta ?? {}), replay: true }); continue; }
        writeFrame(item.payload, item.meta);
      }
    };
    const sink: MuxSink = {
      push(payload, meta) {
        if (sub.stopped || conn.closed) return false;
        // 最后一帧**在投递之前**就记下：水位高时这一帧可能一帧都写不出去，
        // 回头补 `replay` 用的就是它。
        sub.lastPushed = {
          payload,
          ...(meta === undefined ? {} : { meta: { ...copyMeta(meta), replay: undefined } }),
        };
        /*
         * 页面隐藏（§18 / D-65）：不投递，只留缓冲。
         * latest 只保留最后一帧（它本来就只有"最新值"有意义）；journal 按序留，
         * 超过 `maxQueue` 就记一次丢弃，恢复时用 `subscription-overflow` 告诉页面。
         */
        if (!sub.active) {
          const journal = sub.delivery === 'journal';
          if (!journal) sub.paused.splice(0, sub.paused.length, { payload, ...(meta === undefined ? {} : { meta }) });
          else if (sub.paused.length < limits.maxQueue) sub.paused.push({ payload, ...(meta === undefined ? {} : { meta }) });
          else sub.pausedDropped = true;
          return true;
        }
        return writeFrame(payload, meta);
      },
      status(state) {
        if (sub.stopped || conn.closed) return;
        enqueue(conn, 'control', serializeHostFrame({ ch: 'status', id: frame.id, state }));
      },
      error(code, message) {
        if (sub.stopped || conn.closed) return;
        errorFrame(conn, frame.id, code, message, true);
      },
    };
    sub.replay = (): void => {
      const last = sub.lastPushed;
      if (last === undefined) return;
      writeFrame(last.payload, { ...(last.meta ?? {}), replay: true });
    };
    sub.setActive = (next: boolean): void => {
      if (!next) {
        sub.active = false;
        return;
      }
      if (sub.active) return;
      resume();
    };
    void (async (): Promise<void> => {
      let handle: MuxHandle;
      try {
        handle = await open({
          kind: frame.kind,
          key: frame.key,
          ...(frame.schemaVersion === undefined ? {} : { schemaVersion: frame.schemaVersion }),
          ...(sessionId === undefined ? {} : { sessionId }),
          ...(workspace === undefined ? {} : { workspace }),
          sink,
          signal: abort.signal,
        });
      } catch (error) {
        if (sub.stopped || conn.closed || conn.subscriptions.get(frame.id) !== sub) return;
        const failure = failureOf(error);
        errorFrame(conn, frame.id, failure.code, failure.message, undefined, failure.details);
        conn.subscriptions.delete(frame.id);
        return;
      }
      // opener 可能在 await 期间就被退订/断连：句柄没人要了，直接停。
      if (sub.stopped || conn.closed || conn.subscriptions.get(frame.id) !== sub) {
        try {
          handle.stop();
        } catch {
          // 没有补救动作。
        }
        return;
      }
      sub.handle = handle;
      sub.delivery = handle.delivery ?? deliveryOf(frame.kind);
      sub.acked = true;
      enqueue(conn, 'control', serializeHostFrame({
        ch: 'ack',
        id: frame.id,
        mode: handle.mode ?? 'stream',
        ...(handle.version === undefined ? {} : { version: handle.version }),
        ...(handle.intervalMs === undefined ? {} : { intervalMs: handle.intervalMs }),
      }));
      if (sub.pendingDropped) {
        sub.pendingDropped = false;
        errorFrame(conn, frame.id, 'subscription-overflow', '订阅打开期间的帧超过上限', true);
      }
      for (const text of sub.pending) enqueue(conn, 'data', text, frame.id);
      sub.pending.length = 0;
    })();
  }

  /**
   * 页面晚报的工作区：把此前按别的（通常是空的）工作区开的订阅按新值重建。
   *
   * 代理与分片在 `open` 时定格，只更新 `conn.pageWorkspace` 不会迁移已经建好的
   * 上游。订阅自己留着 key/kind，所以可以在同一 sub id 上重启；客户端句柄不变。
   */
  function reopenForWorkspace(conn: Connection): void {
    const workspace = conn.pageWorkspace;
    if (workspace === undefined) return;
    for (const [id, sub] of [...conn.subscriptions]) {
      if (sub.stopped || sub.workspace === workspace) continue;
      const active = sub.active;
      stopSubscription(sub);
      startSubscription(conn, {
        id,
        kind: sub.kind,
        key: sub.key,
        ...(sub.schemaVersion === undefined ? {} : { schemaVersion: sub.schemaVersion }),
        ...(active ? {} : { active: false }),
      }, conn.sessionId, workspace);
    }
  }

  /** 处理一条入站文本。 */
  function receive(conn: Connection, text: string): void {
    /*
     * 入站帧的大小上限（§18）：`ws` 的 `maxPayload` 在真实部署里先挡一道，这里是可测的那道，
     * 也保证替身/内嵌载体走同一条规则。超限只拒这一帧，不断连。
     */
    if (text.length > MUX_MAX_FRAME_BYTES) {
      const maybe = parseClientFrame(text) as { id?: unknown } | undefined;
      const id = typeof maybe?.id === 'string' ? maybe.id : undefined;
      errorFrame(conn, id, 'frame-too-large', `单帧 ${String(text.length)} 字节超过上限`);
      return;
    }
    conn.missed = 0;
    const frame = parseClientFrame(text);
    if (frame === undefined) {
      // 坏帧不毁连接：文本帧是原子的，丢一条不会让后续帧错位。
      conn.dropped += 1;
      dropped += 1;
      return;
    }
    switch (frame.ch) {
      case 'hello': {
        if (conn.helloed) return;
        conn.helloed = true;
        conn.sessionId = frame.sessionId ?? conn.sessionId;
        conn.wants = frame.wants;
        conn.epoch = ++epochSeq;
        enqueue(conn, 'control', serializeHostFrame(readyFrame(conn, conn.epoch)));
        if (conn.pendingPage !== undefined) {
          const pending = conn.pendingPage;
          conn.pendingPage = undefined;
          conn.lane?.deliver(JSON.stringify(readyOfPage(conn, pending)));
        }
        return;
      }
      case 'sub': {
        if (!conn.helloed) {
          closeConnection(conn, 1008, 'sub-before-hello');
          return;
        }
        /*
         * 同一个 id 再发一次 `sub`（kind 相同）= **更新可见性**（§18 / D-65），不是重复订阅。
         * 页面隐藏时发 `active:false` 让宿主停止投递，恢复时发 `active:true` 让它补帧。
         * kind 不同仍然按违规断连（id 空间规则不放宽）。
         */
        const existing = conn.subscriptions.get(frame.id);
        if (existing !== undefined) {
          if (existing.kind !== frame.kind) {
            closeConnection(conn, 1008, 'duplicate-sub');
            return;
          }
          const workspace = frame.workspace ?? conn.pageWorkspace;
          if (workspace !== undefined && existing.workspace !== workspace) {
            const active = existing.active;
            stopSubscription(existing);
            startSubscription(conn, {
              id: frame.id,
              kind: frame.kind,
              key: frame.key,
              ...(frame.schemaVersion === undefined ? {} : { schemaVersion: frame.schemaVersion }),
              ...(active ? {} : { active: false }),
            }, conn.sessionId, workspace);
            return;
          }
          existing.setActive(frame.active !== false);
          return;
        }
        if (kindOfSubId(frame.id) !== frame.kind) {
          closeConnection(conn, 1008, 'bad-id');
          return;
        }
        if (conn.subscriptions.size >= limits.maxSubscriptions) {
          errorFrame(conn, frame.id, 'too-many-subscriptions', `一条连接最多 ${String(limits.maxSubscriptions)} 条订阅`);
          return;
        }
        startSubscription(conn, frame, conn.sessionId, frame.workspace ?? conn.pageWorkspace);
        return;
      }
      case 'unsub': {
        const sub = conn.subscriptions.get(frame.id);
        if (sub === undefined) return;
        conn.subscriptions.delete(frame.id);
        stopSubscription(sub);
        return;
      }
      case 'refresh': {
        try {
          conn.subscriptions.get(frame.id)?.handle?.refresh?.();
        } catch (error) {
          warn(`[mux] 刷新订阅失败:${String(error)}`);
        }
        return;
      }
      case 'ping': {
        // 无条件回:浏览器侧靠这一帧判定连接还活着,而它没有协议层 pong 可读。
        enqueue(conn, 'control', serializeHostFrame({ ch: 'pong' }));
        return;
      }
      case 'res': {
        // 动作回执转给通道；没有 lane 的连接（纯数据面）丢弃。
        conn.lane?.deliver(JSON.stringify(frame));
        return;
      }
      case 'page': {
        /*
         * 页面自报的工作区随手记下来：这条连接可能没有会话（`hello` 早于侧栏渲染），
         * 而市场/数据集订阅需要它来选代理与分片。空串不覆盖已知值。
         */
        const workspace = typeof frame.workspace === 'string' ? frame.workspace.trim() : '';
        const moved = workspace !== '' && workspace !== conn.pageWorkspace;
        if (workspace !== '') conn.pageWorkspace = workspace;
        /*
         * 页面绑定的会话比 `hello` 的新：`hello` 在侧栏渲染之前就发出去了，常常
         * 没有会话。订阅的代理/分片要按页面此刻画着的那个会话来解析。
         */
        if (typeof frame.sessionId === 'string' && frame.sessionId.trim() !== '') {
          conn.sessionId = frame.sessionId.trim();
        }
        if (!conn.helloed) {
          conn.pendingPage = frame;
          return;
        }
        conn.lane?.deliver(JSON.stringify(readyOfPage(conn, frame)));
        // 工作区晚到：此前按空工作区开的订阅要按新值重建（代理在 open 时定格）。
        if (moved) reopenForWorkspace(conn);
        return;
      }
      default: {
        const unknown: never = frame;
        warn(`[mux] 未知客户端帧:${JSON.stringify(unknown)}`);
      }
    }
  }

  /** 心跳：任何入站帧或 pong 都算活。 */
  function startHeartbeat(intervalMs: number): void {
    if (intervalMs <= 0 || timer !== undefined) return;
    timer = setInterval(() => {
      for (const conn of connections.values()) {
        if (conn.closed) continue;
        conn.missed += 1;
        if (conn.missed >= MUX_MAX_MISSED_HEARTBEATS) {
          // 两个完整周期都没有活动：先 terminate 再走统一的关闭路径。
          warn(`[mux] 连接 ${conn.id} 连续 ${String(conn.missed)} 个周期无活动,回收`);
          if (typeof conn.socket.terminate === 'function') {
            try {
              conn.socket.terminate();
            } catch {
              // 已经断了。
            }
          }
          closeConnection(conn, 1001, 'heartbeat timeout');
          continue;
        }
        try {
          conn.socket.ping?.();
        } catch {
          // ping 失败会在随后的 close 里体现。
        }
      }
    }, intervalMs);
    // 心跳不该把进程留住（测试/短命进程）。
    (timer as { unref?: () => void }).unref?.();
  }

  return {
    attach(socket) {
      connectionSeq += 1;
      const conn: Connection = {
        id: `c${String(connectionSeq)}`,
        socket,
        helloed: false,
        epoch: 0,
        subscriptions: new Map(),
        missed: 0,
        control: [],
        data: [],
        pumping: false,
        closed: false,
        dropped: 0,
        framesOut: 0,
      };
      connections.set(conn.id, conn);
      if (options.lane !== undefined) conn.lane = createLane(conn, options.lane);
      socket.on('message', (data) => { receive(conn, decodeText(data)); });
      socket.on('close', () => { closeConnection(conn, 1000, 'closed'); });
      socket.on('error', (error) => { warn(`[mux] 连接出错:${String(error)}`); closeConnection(conn, 1011, 'error'); });
      socket.on('pong', () => { conn.missed = 0; });
      startHeartbeat(options.heartbeatIntervalMs ?? MUX_HEARTBEAT_INTERVAL_MS);
      return {
        id: conn.id,
        dispose: () => { closeConnection(conn, 1000, 'disposed'); },
      };
    },
    request(connectionId, frame) {
      const conn = connections.get(connectionId);
      if (conn === undefined) return false;
      enqueue(conn, 'control', serializeHostFrame({
        ch: 'req',
        id: frame.id,
        action: frame.action,
        args: frame.args,
        ...(frame.deadlineMs === undefined ? {} : { deadlineMs: frame.deadlineMs }),
      }));
      return true;
    },
    notify(event) {
      let written = 0;
      for (const conn of connections.values()) {
        enqueue(conn, 'control', serializeHostFrame({ ch: 'evt', ...event } as HostFrame));
        written += 1;
      }
      return written;
    },
    stats() {
      let subscriptions = 0;
      for (const conn of connections.values()) subscriptions += conn.subscriptions.size;
      return {
        sockets: connections.size,
        subscriptions,
        dropped,
        framesOut,
        pushedByKind: Object.fromEntries(pushedByKind),
      };
    },
    close() {
      if (closed) return;
      closed = true;
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
      for (const conn of [...connections.values()]) closeConnection(conn, 1000, 'server closed');
    },
  };
}
