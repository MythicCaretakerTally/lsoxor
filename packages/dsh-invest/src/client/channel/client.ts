/**
 * 浏览器侧的 WebSocket 通道:把宿主下发的动作执行掉,断线自动重连。
 *
 * 三条决定形状的约束:
 *
 *  1. **失败不冒进 socket 循环**。动作执行抛错必须折成一条 `res`(失败码由调用方
 *     决定),否则同一条连接上的其它在途调用会被一起带走。
 *  2. **重连要重发 ready**。宿主把「页面就绪」记在连接上,断线重连等于一次新连接;
 *     不发 ready 的话,页面画着、宿主却认为没有客户端,所有动作都回 `ui-not-ready`。
 *     但页面已经卸载时(发送过 `not-ready`)不能重发旧的 ready,否则宿主会对着一个
 *     不存在的页面下发请求。
 *  3. **epoch 一页一次**。它必须在重连之间保持不变:重连若重新取 `Date.now()`,
 *     一个只是网络抖动的页面会「接管」另一个真正更新的标签页。
 *
 * @module dsh-invest/client/channel/client
 */

import type { ActionResult, InvestActionInfo, ViewRequest } from '../../shared/actions.ts';
import type { IndicatorEngineInfo } from '../../shared/indicator/engine.ts';
import { describeError } from '../../shared/errors.ts';
import { createLogger, type InvestLogger } from '../../shared/log.ts';
import { reportToHost } from '../diagnostics.ts';
import {
  parseHostFrame,
  serializeClientFrame,
  type ClientFrame,
  type HostFrame,
} from '../../shared/frames.ts';

/** 通道眼里的 WebSocket(浏览器 `WebSocket` 的子集)。 */
export interface WebSocketLike {
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void;
  send(data: string): void;
  close(): void;
}

/** `ready` 的附加清单。 */
export interface ReadyOptions {
  /** 这个页面能渲染的路径集合。 */
  paths?: readonly string[];
  /** 本页注册的引擎。 */
  indicatorEngines?: readonly IndicatorEngineInfo[];
  /** 本页的 epoch;省略时用通道自己的。 */
  epoch?: number;
  /**
   * 本页所属的会话。**新字段**:宿主要靠它把这条连接绑定到会话;旧客户端省略,
   * 宿主退回全局单活动页面的行为。
   */
  sessionId?: string;
  /** 本页所属会话的工作区(`session.header.cwd`);拿不到时省略。 */
  workspace?: string;
}

/** 客户端的通道面。 */
export interface ClientChannel {
  /** 建连接;重复调用是 no-op。 */
  connect(): void;
  /** 记住并(若在线)发送一次 `ready`。 */
  ready(path: string, actions: readonly InvestActionInfo[], options?: ReadyOptions): void;
  /** 页面卸载:清掉记住的 ready,并发送 `not-ready`。 */
  notReady(): void;
  /** 直接发一帧(在线时)。 */
  send(frame: ClientFrame): void;
  /** socket 是否打开着。 */
  readonly connected: boolean;
  /** 本页的 epoch(重连之间稳定)。 */
  readonly epoch: number;
  /** 关连接并清所有定时器;之后不再重连。 */
  dispose(): void;
}

/** 构造选项。 */
export interface ClientChannelOptions {
  /** 观测层 logger;省略时退回 console 后备。 */
  readonly log?: InvestLogger;
  /** 端点；W7 之后由 mux lane 提供，空串表示当前环境没有可连的端点。 */
  readonly url: string;
  /** 执行一条宿主下发的动作;结果由通道回包。 */
  onRequest(id: string, action: string, args: unknown): Promise<ActionResult>;
  /**
   * 宿主要求导航到某个路径。
   * @param path - 目标路径。
   * @param sessionId - 帧里带的会话(旧宿主不带);由 shell 按自己的绑定过滤。
   */
  onNavigate(path: string, sessionId?: string): void;
  /** 本页已被更新的连接接管。 */
  onSuperseded?(): void;
  /**
   * 某个 `display` 类动作已经在**宿主侧**执行完(状态已落盘)。
   *
   * 页面据此重读自己那一份文档 —— 帧里只带动作名,不带文档:一张页面只该刷新
   * 自己正在画的那张图。
   * @param action - 刚执行完的动作名(例如 `chart.set_symbol`)。
   */
  onDisplay?(action: string): void;
  /**
   * 宿主请本页自动展示一个视图(动作成功之后的建议)。
   *
   * 页面壳负责按自己的会话绑定过滤;这条回调只负责把帧交出去。旧宿主不会发这种帧,
   * 所以它永远可选。
   * @param view - 页面 kind 与参数。
   * @param sessionId - 帧里带的调用方会话(没带时 undefined)。
   */
  onView?(view: ViewRequest, sessionId?: string): void;
  /** 可注入的 socket 实现(测试用替身)。 */
  WebSocketImpl?: new (url: string) => WebSocketLike;
  /** 重连参数;缺省 500 ms → 30 s,±20% 抖动。 */
  reconnect?: { baseMs?: number; maxMs?: number; jitter?: number };
}

/** 同页内 epoch 的单调游标。 */
let lastEpoch = 0;

/**
 * 造一个客户端通道。
 * @param options - 端点、动作执行入口与重连参数。
 * @returns 通道。
 */
export function createClientChannel(options: ClientChannelOptions): ClientChannel {
  const { url, onRequest, onNavigate, onSuperseded, onDisplay, onView, WebSocketImpl } = options;
  const log = options.log ?? createLogger(undefined, 'dsh-invest');
  const baseMs = options.reconnect?.baseMs ?? 500;
  const maxMs = options.reconnect?.maxMs ?? 30_000;
  const jitter = options.reconnect?.jitter ?? 0.2;
  const Impl = WebSocketImpl
    ?? (globalThis as { WebSocket?: new (url: string) => WebSocketLike }).WebSocket;

  // 一次 create 只取一次:重连不重新取,否则一次网络抖动就会让本页「接管」更新的标签页。
  lastEpoch = Math.max(Date.now(), lastEpoch + 1);
  const epoch = lastEpoch;

  let socket: WebSocketLike | undefined;
  let opened = false;
  let disposed = false;
  let attempts = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastReady: Extract<ClientFrame, { topic: 'ready' }> | undefined;
  /** 断线期间页面卸载了:重连后要发 not-ready,而不是旧的 ready。 */
  let notReadyOnOpen = false;

  /** 发一帧;不在线或发送失败都只是「没发出去」。 */
  function sendFrame(frame: ClientFrame): boolean {
    if (!opened || socket === undefined) return false;
    try {
      socket.send(serializeClientFrame(frame));
      return true;
    } catch (error) {
      log.warn(`通道发送失败(会随重连重试):${describeError(error)}`);
      return false;
    }
  }

  /** 安排一次重连(已有定时器时不重复排)。 */
  function scheduleReconnect(): void {
    if (disposed || timer !== undefined) return;
    const delay = Math.min(baseMs * 2 ** attempts, maxMs);
    attempts += 1;
    // ±jitter:多个标签页同时断线时不要在同一毫秒集体重连。
    const wobble = delay * jitter * (Math.random() * 2 - 1);
    // 抖动之后仍要落在上限内:否则 30 s 的封顶会被 +20% 突破。
    const wait = Math.max(0, Math.min(maxMs, Math.round(delay + wobble)));
    timer = setTimeout(() => {
      timer = undefined;
      connect();
    }, wait);
  }

  /** 当前 socket 作废。 */
  function dropSocket(): void {
    socket = undefined;
    opened = false;
  }

  /** 执行一条 req 并回包。 */
  async function reply(frame: Extract<HostFrame, { ch: 'req' }>): Promise<void> {
    let outcome: ClientFrame;
    try {
      const result = await onRequest(frame.id, frame.action, frame.args);
      outcome = result.ok
        ? {
            ch: 'res',
            id: frame.id,
            ok: true,
            result: result.result,
            ...(typeof result.revision === 'number' ? { revision: result.revision } : {}),
          }
        : { ch: 'res', id: frame.id, ok: false, code: result.code, message: result.message };
    } catch (error) {
      // 调用方没有把异常折成失败码 —— 兜底成 script-error,而不是让一条回包消失。
      outcome = {
        ch: 'res',
        id: frame.id,
        ok: false,
        code: 'script-error',
        message: describeError(error),
      };
    }
    sendFrame(outcome);
  }

  /** 处理一条宿主帧。 */
  function handleMessage(event: { data?: unknown }): void {
    if (typeof event.data !== 'string') return;
    const frame = parseHostFrame(event.data);
    if (frame === undefined) return;
    if (frame.ch === 'req') {
      void reply(frame);
      return;
    }
    if (frame.topic === 'navigate') {
      // 会话是否匹配由 shell 判断(通道不知道这一页绑定的是哪个会话)。
      onNavigate(frame.path, frame.sessionId);
      return;
    }
    if (frame.topic === 'superseded') {
      // 被接管后不能再自报 ready:重连若把旧的 ready 重发出去,宿主会看到一个
      // 同 epoch 的“新连接”,把实际的 owner 挤掉。清掉记忆,只保留 onSuperseded。
      lastReady = undefined;
      onSuperseded?.();
      return;
    }
    if (frame.topic === 'display') {
      onDisplay?.(frame.action);
      return;
    }
    if (frame.topic === 'view') {
      onView?.(
        {
          kind: frame.kind,
          ...(frame.params === undefined ? {} : { params: frame.params }),
          ...(frame.title === undefined ? {} : { title: frame.title }),
        },
        frame.sessionId,
      );
    }
  }

  /** 建连接。 */
  function connect(): void {
    if (disposed || socket !== undefined) return;
    if (Impl === undefined) {
      // 没有 socket 实现（SSR/产物验证/宿主没给载体）：不拨号，也不留重连定时器。
      log.warn('没有可用的 WebSocket 实现,实时通道未建立。');
      return;
    }
    let next: WebSocketLike;
    try {
      next = new Impl(url);
    } catch (error) {
      log.warn(`WebSocket 连接失败,稍后重试:${describeError(error)}`);
      scheduleReconnect();
      return;
    }
    socket = next;
    next.addEventListener('open', () => {
      if (disposed || socket !== next) return;
      opened = true;
      attempts = 0;
      // 连上 / 断开 / 出错都落一条：通道到底通没通，看这个文件就够了。
      reportToHost('ws.open', { url });
      if (lastReady !== undefined) {
        sendFrame(lastReady);
      } else if (notReadyOnOpen) {
        notReadyOnOpen = false;
        sendFrame({ ch: 'evt', topic: 'not-ready' });
      }
    });
    next.addEventListener('message', (event: { data?: unknown }) => {
      // 已经 dispose / 已被新 socket 替换的旧连接不能再把帧送进消息循环。
      if (disposed || socket !== next) return;
      handleMessage(event);
    });
    next.addEventListener('close', (event: { code?: number; reason?: string }) => {
      reportToHost('ws.close', { code: event?.code, reason: event?.reason });
      if (socket !== next) return;
      dropSocket();
      scheduleReconnect();
    });
    next.addEventListener('error', () => {
      reportToHost('ws.error', { url });
      // 主动关闭坏连接,让 close 路径统一负责 drop + 重连;有的实现只发 error
      // 不发 close,所以 close 不生效时这里再兜一次(两个分支只安排一个定时器)。
      if (socket !== next) return;
      try {
        next.close();
      } catch {
        /* 已经断开的连接:清理/重连路径不能因为一次 close 抛错中断 */
      }
      if (socket !== next) return;
      dropSocket();
      scheduleReconnect();
    });
  }

  return {
    connect,

    ready(path, actions, readyOptions) {
      lastReady = {
        ch: 'evt',
        topic: 'ready',
        path,
        paths: [...(readyOptions?.paths ?? [])],
        actions: [...actions],
        indicatorEngines: [...(readyOptions?.indicatorEngines ?? [])],
        epoch: readyOptions?.epoch ?? epoch,
        // 省略时不写这两个键:旧客户端/没有会话的页面发出去的帧必须与第一版逐字一致。
        ...(readyOptions?.sessionId === undefined ? {} : { sessionId: readyOptions.sessionId }),
        ...(readyOptions?.workspace === undefined ? {} : { workspace: readyOptions.workspace }),
      };
      notReadyOnOpen = false;
      sendFrame(lastReady);
    },

    notReady() {
      lastReady = undefined;
      if (!sendFrame({ ch: 'evt', topic: 'not-ready' })) notReadyOnOpen = true;
    },

    send(frame) {
      sendFrame(frame);
    },

    get connected() {
      return opened;
    },

    get epoch() {
      return epoch;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      const current = socket;
      dropSocket();
      try {
        current?.close();
      } catch {
        /* 已经断开的连接:清理路径不该因为一次 close 抛错中断。 */
      }
    },
  };
}
