/**
 * 浏览器侧的 mux 传输：一条 socket、一次 hello、一套退避。
 *
 * 它只管「连接活着」与「帧进出」，不认识任何 kind。三条约束决定了形状：
 *
 *  1. **没有载体就不启动**。载体由宿主 `connection.openWebSocket` 提供；没有它
 *     说明宿主是旧的或页面不是 DSH 页面 —— 这时一次升级请求都不该发
 *     （不靠「连失败再降级」去探测旧宿主）。
 *  2. **hello 之前不订阅**。所有 `send` 在 ready 之前进本地队列，ready 之后按序
 *     补发；否则订阅帧会赶在握手前面被宿主当成畸形帧丢掉。
 *  3. **失败是连接级事件**。连续 N 次物理失败后进 `down` 并停止重试；`down`
 *     之后由上层决定回退（图表轮询、旧通道），传输层不替它决定。
 *
 * @module dsh-invest/client/mux/transport
 */

import {
  MUX_HANDSHAKE_TIMEOUT_MS,
  MUX_HEARTBEAT_INTERVAL_MS,
  MUX_MAX_ATTEMPTS,
  MUX_PROTOCOL,
  MUX_RECONNECT,
} from '../../shared/mux/limits.ts';
import {
  MUX_PATH,
  parseHostFrame,
  serializeClientFrame,
  type ClientFrame,
  type HostFrame,
  type KindId,
} from '../../shared/mux/wire.ts';
import { carrierSocketImpl } from '../ws-carrier.ts';
import { wsUrlOf } from '../ws-url.ts';

/** 浏览器 `WebSocket` 的最小面（与 `CarrierSocket` 同形，测试可注入）。 */
export interface MuxSocketLike {
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void;
  send(data: string): void;
  close(): void;
}

/** socket 构造器。 */
export type MuxSocketFactory = new (url: string) => MuxSocketLike;

/** 连接状态。`down` 是终态（需要上层显式回退），`closed` 是主动停止。 */
export type MuxTransportState = 'idle' | 'connecting' | 'open' | 'backoff' | 'down' | 'closed';

/** 状态切换的附加信息。 */
export interface MuxStateDetail {
  /** 已经失败过几次。 */
  readonly attempt?: number;
  /** `down` 的原因。 */
  readonly reason?: 'attempts' | 'protocol';
}

/** 回调。全部可选：T1 只有测试用。 */
export interface MuxTransportHandlers {
  /** 收到 `ready`（协议匹配时）。 */
  onReady?(frame: Extract<HostFrame, { ch: 'ready' }>): void;
  /** 每一条解析成功、且不是 `ready` 的帧。 */
  onFrame?(frame: HostFrame): void;
  onState?(state: MuxTransportState, detail?: MuxStateDetail): void;
}

/**
 * 额外订阅者：与 `setHandlers` 并存，互不覆盖。
 *
 * 动作通道（T6）与订阅客户端共用同一条 socket，两者都要看帧与状态，但谁都不该
 * 把对方的回调顶掉 —— 所以 `setHandlers` 保持单槽（客户端注册表独占），lane 走这里。
 */
export interface MuxTransportListener {
  onFrame?(frame: HostFrame): void;
  onState?(state: MuxTransportState, detail?: MuxStateDetail): void;
}

/** 构造参数。 */
export interface MuxTransportOptions {
  /** 端点；返回空串表示当前环境没有可连地址（此时 `start` 直接进 `down`）。 */
  readonly url: () => string;
  /** 页面构建标记，进 `hello.revision`；用于人眼对照版本。 */
  readonly revision: string;
  /** socket 构造器；由 `muxSocketImpl()` 产出。 */
  readonly WebSocketImpl: MuxSocketFactory;
  /** 当前会话；每次握手时读，避免把挂载时的值烧进实例。 */
  readonly sessionId?: () => string | undefined;
  /** 本页关心的 kind；只是提示。 */
  readonly wants?: readonly KindId[];
  handlers?: MuxTransportHandlers;
  readonly reconnect?: { readonly baseMs?: number; readonly maxMs?: number; readonly jitter?: number };
  readonly handshakeTimeoutMs?: number;
  /** 连续失败多少次后 `down`；缺省 5。 */
  readonly maxAttempts?: number;
  /**
   * `down` 之后多久再试一次；缺省 60s，`0` 关闭后台重试。
   *
   * §19：「WS 被中间层拦掉 → 保持后台低频重试（指数退避，不放弃），一旦通了自动切回推送」。
   * 前台那条快退避已经放弃（让页面先回退轮询），这里留一条**很慢**的复查，
   * 否则启动时被拦一次就等于永久轮询到刷新。
   */
  readonly downRetryMs?: number;
  /** 定时器注入（测试用）；返回取消函数。 */
  readonly schedule?: (fn: () => void, ms: number) => () => void;
}

/** 传输面。 */
export interface MuxTransport {
  /** 开始连接；重复调用是 no-op。 */
  start(): void;
  /** 停止并关连接；之后不再重连。 */
  stop(): void;
  /** 替换回调（客户端注册表在装配后接管帧路由）。 */
  setHandlers(handlers: MuxTransportHandlers): void;
  /**
   * 追加一个旁路订阅者（动作通道 lane）。返回撤销函数；幂等。
   * @param listener - 帧/状态回调。
   */
  subscribe(listener: MuxTransportListener): () => void;
  /**
   * 发一帧（`hello` 之外的）。ready 之前进队列，ready 之后直接写。
   * @param frame - 客户端帧。
   * @returns 是否接受（`down`/`closed` 之后返回 false）。
   */
  send(frame: ClientFrame): boolean;
  readonly state: MuxTransportState;
  readonly connected: boolean;
  stats(): MuxTransportStats;
}

/** 统计快照。 */
export interface MuxTransportStats {
  readonly state: MuxTransportState;
  readonly attempts: number;
  readonly sent: number;
  readonly received: number;
  readonly queued: number;
}

/** 默认调度器。 */
function defaultSchedule(fn: () => void, ms: number): () => void {
  const timer = setTimeout(fn, ms);
  return () => { clearTimeout(timer); };
}

/**
 * 造一条 mux 传输。
 * @param options - 端点、构造器、会话与退避参数。
 * @returns 传输面。
 */
export function createMuxTransport(options: MuxTransportOptions): MuxTransport {
  const reconnect = {
    baseMs: options.reconnect?.baseMs ?? MUX_RECONNECT.baseMs,
    maxMs: options.reconnect?.maxMs ?? MUX_RECONNECT.maxMs,
    jitter: options.reconnect?.jitter ?? MUX_RECONNECT.jitter,
  };
  const handshakeTimeoutMs = options.handshakeTimeoutMs ?? MUX_HANDSHAKE_TIMEOUT_MS;
  const maxAttempts = options.maxAttempts ?? MUX_MAX_ATTEMPTS;
  const downRetryMs = options.downRetryMs ?? 60_000;
  let cancelDownRetry: (() => void) | undefined;
  const schedule = options.schedule ?? defaultSchedule;
  let handlers = options.handlers;
  const taps = new Set<MuxTransportListener>();

  let state: MuxTransportState = 'idle';
  let running = false;
  let socket: MuxSocketLike | undefined;
  let ready = false;
  let attempts = 0;
  let sent = 0;
  let received = 0;
  let cancelHandshake: (() => void) | undefined;
  let cancelRetry: (() => void) | undefined;
  /** ready 之前排队的帧。 */
  let outbox: string[] = [];
  /**
   * 本代次上**活着的订阅 id**（`sub` 加、`unsub` 减）。
   *
   * 只为一件事存在：链路存活探针要有东西可刷 —— 见 `startWatchdog`。
   */
  const liveSubs = new Set<string>();
  /** 最近一次收到任何帧的时刻；`0` = 还没收到过。 */
  let lastInboundAt = 0;
  /** 连续多少次探针没有换来任何入站帧。 */
  let missedProbes = 0;
  /**
   * 这条连接**曾经**就绪过。
   *
   * 它决定「放弃」的语义（next.html §19）：旧宿主/代理拦死属于**能力缺失**，快速 down
   * 让上层回退轮询；而「通过一次之后又断」是**运行期抖动**（合盖、Wi-Fi 切换、NAT 过期），
   * 那必须一直退避重试——放弃它等于把页面永久停在旧数据上。
   */
  let everReady = false;
  let cancelWatchdog: (() => void) | undefined;

  /**
   * 链路存活看门狗（规格 §5.1 把这条列进了 transport 的职责）。
   *
   * 为什么必须有：宿主 15s 发一次 ping、连续 2 次无活动就回收连接与订阅；而浏览器**不暴露
   * pong 事件**，挂死的 socket 既不 close 也不来帧 —— 没有这个表，客户端会一直以为链路还在，
   * 于是永远不重连，用户看到的是「页面停在旧数据、没有任何提示」（e2e 实测 90s 都回不来，见 D-63）。
   *
   * 判据只用**入站帧**（任何帧都算活）：一个心跳周期没有入站，就发一次 `ping`
   * ——宿主无条件回 `pong`，所以它换来的一帧就是这条连接还活着的证据。连着三拍
   * 都没有入站帧，按一次物理失败处理（关 socket → 退避重连）。没有订阅时不探：
   * 那种页面也没有数据可丢，等它下次 `sub` 时自然会重新握手。
   *
   * 探针**不能**用 `refresh` 顶替（v0.5.0 就是这么写的）：它只对实现了 `refresh`
   * 的 kind 有效，安静的 catalog 订阅上一帧也不会吐，一条好连接每 45s 被自己
   * 判死、重连、重推快照，永不停歇。
   */
  function startWatchdog(): void {
    cancelWatchdog?.();
    cancelWatchdog = schedule(() => {
      cancelWatchdog = undefined;
      if (!running || state !== 'open') return;
      const idleMs = Date.now() - lastInboundAt;
      if (idleMs < MUX_HEARTBEAT_INTERVAL_MS) {
        startWatchdog();
        return;
      }
      if (liveSubs.size > 0) {
        missedProbes += 1;
        if (missedProbes > 2) {
          // 三次探针都没换来一帧：按物理失败处理，走同一条退避链。
          fail('attempts');
          return;
        }
        try {
          socket?.send(serializeClientFrame({ ch: 'ping' }));
          sent += 1;
        } catch {
          // 写失败本身就是 morte 的证据：交给退避。
          fail('attempts');
          return;
        }
      }
      startWatchdog();
    }, MUX_HEARTBEAT_INTERVAL_MS);
  }

  function setState(next: MuxTransportState, detail?: MuxStateDetail): void {
    if (state === next) return;
    state = next;
    handlers?.onState?.(next, detail);
    for (const tap of [...taps]) {
      try {
        tap.onState?.(next, detail);
      } catch {
        // 旁路订阅者抛错不影响主回调与连接状态机。
      }
    }
  }

  /** 关掉当前 socket（不触发重连）。 */
  function dropSocket(): void {
    cancelWatchdog?.();
    cancelWatchdog = undefined;
    liveSubs.clear();
    lastInboundAt = 0;
    missedProbes = 0;
    ready = false;
    cancelHandshake?.();
    cancelHandshake = undefined;
    const current = socket;
    socket = undefined;
    ready = false;
    if (current !== undefined) {
      try {
        current.close();
      } catch {
        // 已经关了。
      }
    }
  }

  /** 一次失败的物理尝试：退避或终态。 */
  function fail(reason: 'attempts' | 'protocol'): void {
    dropSocket();
    if (!running) return;
    if (reason === 'protocol') {
      // 信封版本对不上：重试也不会变，直接进终态，由上层回退。
      setState('down', { reason: 'protocol' });
      return;
    }
    attempts += 1;
    // 只有「从没就绪过」才会耗尽：那是能力缺失；就绪过之后永不放弃（退避封顶）。
    if (!everReady && attempts >= maxAttempts) {
      setState('down', { reason: 'attempts', attempt: attempts });
      scheduleDownRetry();
      return;
    }
    const base = Math.min(reconnect.maxMs, reconnect.baseMs * 2 ** (attempts - 1));
    const wobble = base * reconnect.jitter * (Math.random() * 2 - 1);
    const wait = Math.max(0, Math.round(base + wobble));
    setState('backoff', { attempt: attempts });
    cancelRetry = schedule(() => {
      cancelRetry = undefined;
      connect();
    }, wait);
  }

  /**
   * `down` 之后的后台复查（§19）。
   *
   * 与前台退避分开：前台已经放弃并让页面回退轮询，这里只负责「网络/代理恢复了就自己
   * 好起来」。间隔固定且很长（默认 60s），成功一次即回到 `open`，之后不再安排。
   */
  function scheduleDownRetry(): void {
    if (!running || downRetryMs <= 0) return;
    cancelDownRetry?.();
    cancelDownRetry = schedule(() => {
      cancelDownRetry = undefined;
      if (!running || state !== 'down') return;
      attempts = 0;
      connect();
    }, downRetryMs);
  }

  /** 起一次物理尝试。 */
  function connect(): void {
    if (!running) return;
    const url = options.url();
    if (url === '') {
      // 没有可连地址（例如页面不在浏览器里）：不空转，直接终态。
      setState('down', { reason: 'attempts', attempt: attempts + 1 });
      return;
    }
    setState('connecting', { attempt: attempts });
    let impl: MuxSocketLike;
    try {
      impl = new options.WebSocketImpl(url);
    } catch {
      fail('attempts');
      return;
    }
    socket = impl;
    ready = false;
    cancelHandshake = schedule(() => {
      cancelHandshake = undefined;
      // 握手超时按一次失败的物理尝试算：关掉它，走退避。
      fail('attempts');
    }, handshakeTimeoutMs);

    impl.addEventListener('open', () => {
      if (socket !== impl || !running) return;
      // 会话在**握手时**读：挂载时可能还没有会话，重连时可能已经换了会话。
      const sessionId = options.sessionId?.();
      const frame: ClientFrame = {
        ch: 'hello',
        protocol: MUX_PROTOCOL,
        revision: options.revision,
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(options.wants === undefined ? {} : { wants: options.wants }),
      };
      try {
        impl.send(serializeClientFrame(frame));
        sent += 1;
      } catch {
        fail('attempts');
      }
    });

    impl.addEventListener('message', (event: { readonly data?: unknown }) => {
      if (socket !== impl || !running) return;
      const data = event.data;
      if (typeof data !== 'string') {
        // 二进制帧不在协议里：当成一次坏连接，退避后重来。
        fail('attempts');
        return;
      }
      lastInboundAt = Date.now();
      missedProbes = 0;
      const frame = parseHostFrame(data);
      received += 1;
      if (frame === undefined) return;
      if (frame.ch === 'ready') {
        if (frame.protocol !== MUX_PROTOCOL) {
          fail('protocol');
          return;
        }
        if (ready) return;
        ready = true;
        everReady = true;
        attempts = 0;
        lastInboundAt = Date.now();
        missedProbes = 0;
        cancelHandshake?.();
        cancelHandshake = undefined;
        setState('open');
        startWatchdog();
        handlers?.onReady?.(frame);
        flushOutbox();
        return;
      }
      handlers?.onFrame?.(frame);
      for (const tap of [...taps]) {
        try {
          tap.onFrame?.(frame);
        } catch {
          // 同上。
        }
      }
    });

    impl.addEventListener('close', () => {
      if (socket !== impl) return;
      fail('attempts');
    });
    impl.addEventListener('error', () => {
      if (socket !== impl) return;
      fail('attempts');
    });
  }

  /** ready 之后把队列补发出去；写失败时把没发出去的部分留回队列。 */
  function flushOutbox(): void {
    const pending = outbox;
    outbox = [];
    for (let index = 0; index < pending.length; index += 1) {
      const text = pending[index] as string;
      if (socket === undefined) {
        outbox = pending.slice(index);
        return;
      }
      try {
        socket.send(text);
        sent += 1;
      } catch {
        // 写失败会在 close 事件里统一处理；这一条与后面的留在队列里。
        outbox = pending.slice(index);
        return;
      }
    }
  }

  return {
    subscribe(listener) {
      taps.add(listener);
      return () => { taps.delete(listener); };
    },
    setHandlers(next) {
      handlers = next;
    },
    start() {
      if (running) return;
      running = true;
      connect();
    },
    stop() {
      if (!running && state === 'closed') return;
      running = false;
      cancelRetry?.();
      cancelRetry = undefined;
      cancelDownRetry?.();
      cancelDownRetry = undefined;
      dropSocket();
      outbox = [];
      setState('closed');
    },
    send(frame) {
      if (state === 'down' || state === 'closed') return false;
      if (frame.ch === 'sub') liveSubs.add(frame.id);
      else if (frame.ch === 'unsub') liveSubs.delete(frame.id);
      const text = serializeClientFrame(frame);
      if (!ready || socket === undefined) {
        outbox.push(text);
        return true;
      }
      try {
        socket.send(text);
        sent += 1;
        return true;
      } catch {
        return false;
      }
    },
    get state() { return state; },
    get connected() { return state === 'open'; },
    stats() {
      return { state, attempts, sent, received, queued: outbox.length };
    },
  };
}
