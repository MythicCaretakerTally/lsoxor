/**
 * 浏览器侧的订阅客户端：把「页面要的数据」折成一条 socket 上的逻辑订阅。
 *
 * 它只做三件事：
 *  1. **发订阅 / 退订 / 刷新**，并给每条订阅一个符合 `<kind>:` 规则的 id；
 *  2. **把帧路由回订阅者**（按 `id`），状态与错误只影响对应的那条；
 *  3. **重连后按当前订阅集重放**——沿用原 id，所以页面的句柄不会失效。
 *
 * 它不认识行情/详情/数据集，只认识 `kind` 字符串；具体 key 的形状由各 facade 负责。
 * 这一层不建 socket：socket 归 `transport`。
 *
 * @module dsh-invest/client/mux/client
 */

import type { HostFrame, KindId } from '../../shared/mux/wire.ts';
import type { MuxTransport, MuxTransportHandlers, MuxTransportState } from './transport.ts';

/** 一条订阅的状态（与旧数据面同义）。 */
export type MuxStreamStatus = 'live' | 'retrying' | 'down';

/** 页面要什么：kind + 该 kind 自己的身份。 */
export interface MuxNeed {
  readonly kind: KindId;
  readonly key: unknown;
  /** 只对 dataset 有意义：应用层钉住的载荷版本。 */
  readonly schemaVersion?: number;
  /** 这条订阅属于哪个工作区；省略时用页面当前工作区。 */
  readonly workspace?: string;
}

/** 一帧的附加信息。 */
export interface MuxFrameMeta {
  readonly asOf?: number;
  readonly stale?: true;
  readonly replay?: true;
  readonly source?: string;
  readonly degraded?: true;
}

/** 订阅者的回调。 */
/** 宿主对一条订阅的回执（`ack`）。 */
export interface MuxAck {
  /** 宿主实际用哪种投递：`stream` 有上游推送，`poll` 是宿主自己节奏地读。 */
  readonly mode: 'stream' | 'poll';
  /** 宿主实际服务的载荷版本（只对 dataset 有意义）：必须等于订阅时钉住的版本。 */
  readonly version?: number;
  /** `poll` 模式的节流间隔。 */
  readonly intervalMs?: number;
  /** `journal` 从这里续上（断流重连时用）。 */
  readonly resumedFrom?: number;
}

export interface MuxHandlers {
  onFrame(payload: unknown, meta: MuxFrameMeta): void;
  onStatus?(status: MuxStreamStatus): void;
  /**
   * 订阅被宿主接住。
   *
   * `version` 是**宿主实际服务的版本**：钉住 v1 的消费方靠它确认自己拿到的确实是 v1
   * （而不是被静默升版）。
   */
  onAck?(ack: MuxAck): void;
  /**
   * 这条订阅失败。
   * @param details - 宿主附带的结构化信息（例如 `schema-version-unsupported` 的可选版本列表）。
   */
  onError?(code: string, message: string, details?: unknown): void;
}

/** 一条订阅的句柄。 */
export interface MuxSubscription {
  /** 线上 id（`<kind>:<uuid>`）。 */
  readonly id: string;
  /** 退订；幂等。 */
  stop(): void;
  /** 让宿主重读一次（只对支持 refresh 的 kind 有意义）。 */
  refresh(): void;
  /** 此刻的状态；`stop()` 之后是 `down`。 */
  readonly status: MuxStreamStatus;
}

/** 客户端面。 */
export interface MuxClient {
  /** socket 是否打开。 */
  readonly connected: boolean;
  /** 是否已经收到 `ready`。 */
  readonly ready: boolean;
  /** 连接状态变化；立即回调一次当前值。 */
  onStatus(callback: (connected: boolean) => void): () => void;
  /**
   * 订阅一份数据。
   * @param need - kind 与身份。
   * @param handlers - 帧、状态与错误回调。
   * @returns 句柄。
   */
  subscribe(need: MuxNeed, handlers: MuxHandlers): MuxSubscription;
  /**
   * 把页面可见性推给宿主（§18 / D-65）。
   *
   * 隐藏时 `active:false`：宿主停止投递（latest 只留最后一帧、journal 有界缓冲）；
   * 恢复时 `active:true`：宿主补一帧 `replay` 或按序补发。幂等。
   */
  pushVisibility(): void;
  /**
   * 连接级错误（`err` 不带 id，§12）：说明**整条连接**要降级，而不是某条订阅。
   * @param details - 宿主附带的结构化信息。
   */
  onConnError(callback: (code: string, message: string, details?: unknown) => void): () => void;
  /** 连接级状态（`status` 不带 id）。 */
  onConnStatus(callback: (state: MuxStreamStatus) => void): () => void;
  /** 停掉全部订阅并摘掉 transport 回调；幂等。 */
  dispose(): void;
}

/** 构造参数。 */
export interface MuxClientOptions {
  readonly transport: MuxTransport;
  /** id 后缀生成器（测试可注入确定性实现）。 */
  readonly uuid?: () => string;
  /**
   * 页面当下的工作区；每次发 `sub` 现读。
   *
   * 不缓存、也不等 `page` 帧：页面绑定发生在渲染期，而首条行情订阅紧接着
   * 就发出去了。宿主靠它选代理与分片。
   */
  readonly workspace?: () => string | undefined;
}

/** 一条订阅的内部状态。 */
interface Sub {
  readonly id: string;
  readonly need: MuxNeed;
  readonly handlers: MuxHandlers;
  status: MuxStreamStatus;
  /** 已经在这个连接代次里发过 `sub` 的代号。 */
  sentGeneration: number;
  stopped: boolean;
}

/** 默认 id 后缀。 */
function randomSuffix(): string {
  const crypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/**
 * 造一个 mux 客户端。
 * @param options - transport 与 id 生成器。
 * @returns 客户端面。
 */
export function createMuxClient(options: MuxClientOptions): MuxClient {
  const transport = options.transport;
  const uuid = options.uuid ?? randomSuffix;
  const workspaceOf = options.workspace ?? (() => undefined);
  const subs = new Map<string, Sub>();
  const statusListeners = new Set<(connected: boolean) => void>();
  /** 连接级事件（无 id 的 err/status）：与逐订阅回调分开。 */
  const connHandlers: {
    onConnError?: (code: string, message: string, details?: unknown) => void;
    onConnStatus?: (state: MuxStreamStatus) => void;
  } = {};
  let generation = 0;
  let disposed = false;

  /** 当前是否「socket 打开着」。 */
  const isConnected = (): boolean => !disposed && transport.connected;

  /** 通知连接状态。 */
  function notify(): void {
    const connected = isConnected();
    for (const listener of [...statusListeners]) {
      try {
        listener(connected);
      } catch {
        // 单个订阅者抛错不该让其他监听者停在旧状态上。
      }
    }
  }

  /** 把一条订阅的状态推给它的回调。 */
  function setStatus(sub: Sub, status: MuxStreamStatus): void {
    if (sub.stopped || sub.status === status) return;
    sub.status = status;
    sub.handlers.onStatus?.(status);
  }

  /** 发一条 `sub`。 */
  function sendSub(sub: Sub, active?: boolean): void {
    sub.sentGeneration = generation;
    const workspace = sub.need.workspace?.trim() ?? workspaceOf()?.trim();
    transport.send({
      ch: 'sub',
      id: sub.id,
      kind: sub.need.kind,
      key: sub.need.key,
      ...(sub.need.schemaVersion === undefined ? {} : { schemaVersion: sub.need.schemaVersion }),
      ...(workspace === undefined || workspace === '' ? {} : { workspace }),
      ...(active === undefined ? {} : { active }),
    });
  }

  /*
   * 页面可见性（§18 / D-65）：隐藏时把所有订阅标成 inactive，宿主停止投递
   * （latest 只留最后一帧、journal 有界缓冲），恢复时再发一次 `active:true` 拿回补帧。
   *
   * 放在这一层而不是每个消费方：kind 从两种变成多种之后，「隐藏就暂停」如果由每个页面
   * 自己实现，漏一处就漏一条上游。
   */
  // 每次现读：模块加载时抓一个 document 会让"之后换掉的文档"（测试、内嵌载体）不生效。
  const hiddenNow = (): boolean =>
    (globalThis as { document?: { visibilityState?: string } }).document?.visibilityState === 'hidden';
  function pushVisibility(): void {
    if (transport.state !== 'open') return;
    const active = !hiddenNow();
    for (const sub of subs.values()) {
      if (sub.stopped) continue;
      sendSub(sub, active);
    }
  }

  /** 帧路由。 */
  function onFrame(frame: HostFrame): void {
    const id = 'id' in frame && typeof frame.id === 'string' ? frame.id : undefined;
    if (id === undefined) {
      /*
       * 连接级帧（§12：不带 id 才是连接级）。以前这里直接 return，等于把
       * 「连接要降级/为什么断」这类信息全丢了。现在交给 `onConnError` / `onConnStatus`。
       */
      if (frame.ch === 'err') connHandlers.onConnError?.(frame.code, frame.message, frame.details);
      else if (frame.ch === 'status') connHandlers.onConnStatus?.(frame.state);
      return;
    }
    const sub = subs.get(id);
    if (sub === undefined || sub.stopped) return;
    switch (frame.ch) {
      case 'ack':
        sub.sentGeneration = generation;
        setStatus(sub, 'live');
        sub.handlers.onAck?.({
          mode: frame.mode,
          ...(frame.version === undefined ? {} : { version: frame.version }),
          ...(frame.intervalMs === undefined ? {} : { intervalMs: frame.intervalMs }),
          ...(frame.resumedFrom === undefined ? {} : { resumedFrom: frame.resumedFrom }),
        });
        return;
      case 'frame':
        sub.handlers.onFrame(frame.payload, {
          ...(frame.asOf === undefined ? {} : { asOf: frame.asOf }),
          ...(frame.stale === true ? { stale: true } : {}),
          ...(frame.replay === true ? { replay: true } : {}),
          ...(frame.source === undefined ? {} : { source: frame.source }),
          ...(frame.degraded === true ? { degraded: true } : {}),
        });
        return;
      case 'status':
        setStatus(sub, frame.state);
        return;
      case 'err':
        sub.handlers.onError?.(frame.code, frame.message, frame.details);
        // 不可重试的拒绝是这条订阅的终态；`retryable` 的只是「这次没读到」，
        // 状态由随后的 status 帧决定（与旧数据面的语义一致）。
        if (frame.retryable !== true) setStatus(sub, 'down');
        return;
      default:
        return;
    }
  }

  /** 连接状态变化时，维护每条订阅的发送与状态。 */
  function onTransportState(state: MuxTransportState): void {
    if (disposed) return;
    if (state === 'open') {
      generation += 1;
      const active = hiddenNow() ? false : undefined;
      for (const sub of subs.values()) {
        if (sub.stopped) continue;
        // 重放也要带上当前可见性（§18）：隐藏中的页面重连后不该被当成 active。
        sendSub(sub, active);
        setStatus(sub, 'retrying');
      }
      notify();
      return;
    }
    if (state === 'down' || state === 'closed') {
      for (const sub of subs.values()) setStatus(sub, 'down');
    } else if (state === 'backoff') {
      for (const sub of subs.values()) setStatus(sub, 'retrying');
    }
    notify();
  }

  transport.setHandlers({
    onFrame: (frame) => { onFrame(frame); },
    onState: (state) => { onTransportState(state); },
  });

  return {
    get connected() { return isConnected(); },
    get ready() { return isConnected(); },
    /** 页面可见性变化后把 active 推给宿主（幂等；外部也可主动调）。 */
    pushVisibility,
    onConnError(callback) {
      connHandlers.onConnError = callback;
      return () => { if (connHandlers.onConnError === callback) delete connHandlers.onConnError; };
    },
    onConnStatus(callback) {
      connHandlers.onConnStatus = callback;
      return () => { if (connHandlers.onConnStatus === callback) delete connHandlers.onConnStatus; };
    },
    onStatus(callback) {
      if (disposed) {
        callback(false);
        return () => {};
      }
      statusListeners.add(callback);
      callback(isConnected());
      return () => { statusListeners.delete(callback); };
    },
    subscribe(need, handlers) {
      const id = `${need.kind}:${uuid()}`;
      const sub: Sub = { id, need, handlers, status: 'retrying', sentGeneration: 0, stopped: false };
      subs.set(id, sub);
      // 与既有数据面一致：注册时立即回调一次当前状态，消费方不必猜初始值。
      handlers.onStatus?.(sub.status);
      if (transport.state === 'open') {
        sendSub(sub, hiddenNow() ? false : undefined);
        setStatus(sub, 'retrying');
      }
      let released = false;
      return {
        id,
        stop: () => {
          if (released) return;
          released = true;
          sub.stopped = true;
          subs.delete(id);
          sub.status = 'down';
          if (transport.state === 'open') transport.send({ ch: 'unsub', id });
        },
        refresh: () => {
          if (sub.stopped || transport.state !== 'open') return;
          transport.send({ ch: 'refresh', id });
        },
        get status() { return sub.stopped ? 'down' : sub.status; },
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const sub of [...subs.values()]) {
        sub.stopped = true;
        sub.status = 'down';
      }
      subs.clear();
      statusListeners.clear();
      transport.setHandlers({});
    },
  };
}
