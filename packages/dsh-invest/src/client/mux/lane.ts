/**
 * 动作通道的 mux 车道：把一条共享 socket 伪装成 `WebSocket`。
 *
 * `client/channel/client.ts` 只认识 `WebSocketLike`（`addEventListener` / `send` /
 * `close`）。它自己会重连、自己发 `ready`、自己给回执 —— 这些语义在并轨之后一条
 * 都不用改，所以并轨的落点是**换一个 socket 实现**，而不是重写通道。
 *
 * 两套信封字段本来就同形（`req` 的 id/action/args、`res` 的 id/ok/result、`evt`
 * 的 topic），这里只补三处差异：
 *  - 页面就绪 `{ch:'evt',topic:'ready'}` → 客户端帧 `{ch:'page',…}`；
 *  - `{ch:'evt',topic:'not-ready'}` → 同一条 `page` 带 `ready:false`；
 *  - 宿主帧里没有的 `doc`（D-52：无生产者，不进新信封）。
 *
 * 连接语义：一条 socket 归传输层，重连由它做。所以这里在传输层 `open` 时向上假报
 * `open`（通道会重发 `ready`），在 `backoff` 时假报 `close`（通道按自己的节奏重连，
 * 拿到的是同一个传输层）。`close()` 只摘监听，**不关** socket。
 *
 * @module dsh-invest/client/mux/lane
 */

import type { WebSocketLike } from '../channel/client.ts';
import type { ClientFrame as ChannelClientFrame, HostFrame as ChannelHostFrame } from '../../shared/frames.ts';
import { parseClientFrame as parseChannelFrame, parseHostFrame as parseChannelHostFrame } from '../../shared/frames.ts';
import type { ClientFrame, HostFrame } from '../../shared/mux/wire.ts';
import type { MuxTransport } from './transport.ts';

/** 一个 lane 的监听面（与 `WebSocketLike` 的事件名一致）。 */
type LaneEvent = 'open' | 'message' | 'close' | 'error';

/** 一条 socket 视图。 */
interface LaneSocket {
  readonly view: WebSocketLike;
  /** 这条视图已经死了：不再投递任何事件。 */
  dead: boolean;
}

/**
 * 造 mux 车道的 socket 工厂。
 * @param transport - 页面级那条 mux 传输。
 * @returns 与 `WebSocketImpl` 同形的构造器。
 */
export function createMuxChannelLane(transport: MuxTransport): new (url: string) => WebSocketLike {
  /** 当前活着的视图；通道重连会换一个，旧的必须停投，否则同一帧会被处理两次。 */
  let current: LaneSocket | undefined;
  /** 最近一次就绪账本：`not-ready` 帧本身不带 path，只能沿用最后一次的。 */
  let lastPage: Extract<ClientFrame, { ch: 'page' }> | undefined;

  function translateOutbound(frame: ChannelClientFrame): ClientFrame | undefined {
    if (frame.ch === 'res') {
      // `revision` 只在动作回执里给页面自用，宿主不认；其余字段逐字相同。
      return frame.ok
        ? { ch: 'res', id: frame.id, ok: true, result: frame.result }
        : { ch: 'res', id: frame.id, ok: false, code: frame.code, message: frame.message };
    }
    if (frame.ch !== 'evt') return undefined;
    if (frame.topic === 'ready') {
      const page: Extract<ClientFrame, { ch: 'page' }> = {
        ch: 'page',
        path: frame.path,
        paths: [...frame.paths],
        actions: [...frame.actions],
        indicatorEngines: [...frame.indicatorEngines],
        epoch: frame.epoch,
        // 「这一页画的是哪个会话」必须逐字带过去：路由用它，不能用 hello 的会话顶替。
        ...(frame.sessionId === undefined ? {} : { sessionId: frame.sessionId }),
        ...(frame.workspace === undefined ? {} : { workspace: frame.workspace }),
      };
      lastPage = page;
      return page;
    }
    // `not-ready`：沿用最后一次的账本，只翻 ready 位。
    if (lastPage === undefined) return undefined;
    return { ...lastPage, ready: false };
  }

  /**
   * 入站：宿主帧 → 通道帧。`req` 与 `evt` 的字段同形，只把 `doc` 挡掉。
   * @param frame - mux 宿主帧。
   * @returns 通道认得的帧，或 undefined（这条 lane 不关心）。
   */
  function translateInbound(frame: HostFrame): ChannelHostFrame | undefined {
    switch (frame.ch) {
      case 'req':
        return {
          ch: 'req',
          id: frame.id,
          action: frame.action,
          args: frame.args,
          ...(frame.deadlineMs === undefined ? {} : { deadlineMs: frame.deadlineMs }),
        };
      case 'evt':
        // 新信封的 evt 已经没有 `doc`（D-52）；这里只做形状转交。
        return frame as unknown as ChannelHostFrame;
      default:
        return undefined;
    }
  }

  return class MuxLaneSocket implements WebSocketLike {
    private readonly listeners = new Map<LaneEvent, Set<(event: any) => void>>();
    private readonly mine: LaneSocket;
    private readonly offTap: () => void;
    private closed = false;
    /** `open` 只报一次:补报与状态回调可能双双命中。 */
    private opened = false;

    constructor(_url: string) {
      // 通道每次重连都会 new 一个：旧视图立刻停投，避免同一条帧被两个视图处理。
      if (current !== undefined) current.dead = true;
      this.mine = { view: this as unknown as WebSocketLike, dead: false };
      current = this.mine;

      this.offTap = transport.subscribe({
        onFrame: (frame) => {
          const translated = translateInbound(frame);
          if (translated === undefined) return;
          this.emit('message', { data: JSON.stringify(translated) });
        },
        onState: (state) => {
          if (state === 'open') {
            // 每次重连都要重新自报：宿主那边的连接级账本随旧 socket 一起没了。
            this.reportOpen();
            return;
          }
          if (state === 'backoff' || state === 'down') {
            // 先派发再销毁：销毁之后这条视图不再投递任何事件（包括这一条）。
            this.emit('close', {});
            this.destroy();
          }
        },
      });
      /*
       * 通道的重连（500ms）通常比传输层的（同样 500ms 起步）晚一步：new 这个视图时
       * 传输层已经回到 `open`，而 `subscribe` 只转发**之后**的状态变化 —— 不补这一下，
       * 通道永远等不到 `open`，`ready` 不再重发，宿主那边这一页就一直是「没就绪」。
       *
       * 推到微任务里报：调用方（`channel.connect`）是先 new 再 `addEventListener`，
       * 同步报会撞在监听器注册之前的一次性事件上。
       */
      if (transport.connected) {
        queueMicrotask(() => { this.reportOpen(); });
      }
    }

    /** 把「链路就绪」报给通道，只报一次。 */
    private reportOpen(): void {
      if (this.opened) return;
      this.opened = true;
      this.emit('open', {});
    }

    addEventListener(type: LaneEvent, listener: (event: any) => void): void {
      let set = this.listeners.get(type);
      if (set === undefined) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(listener);
    }

    send(data: string): void {
      if (this.closed) return;
      const frame = parseChannelFrame(data);
      if (frame === undefined) return;
      const translated = translateOutbound(frame);
      if (translated === undefined) return;
      transport.send(translated);
    }

    close(): void {
      this.emit('close', {});
      this.destroy();
    }

    /** 停投并摘掉传输层回调；`close()` 之后不再有任何事件。 */
    private destroy(): void {
      if (this.closed) return;
      this.closed = true;
      this.mine.dead = true;
      this.offTap();
      if (current === this.mine) current = undefined;
    }

    private emit(type: LaneEvent, event: unknown): void {
      if (this.mine.dead) return;
      for (const listener of [...(this.listeners.get(type) ?? [])]) {
        try {
          listener(event);
        } catch {
          // 单个监听者抛错不影响其他监听者（与浏览器 WebSocket 派发一致）。
        }
      }
    }
  };
}

/** 页面级 lane 工厂单例：`mountShell` 在建通道时按需取。 */
let installedLane: (new (url: string) => WebSocketLike) | undefined;
/** 等 lane 装上的订阅者（页面壳要等它决定「要不要开旧通道」）。 */
const laneWaiters = new Set<() => void>();

/**
 * 等 lane 装上。
 *
 * 页面壳用它做**一次性**决定：新宿主上 lane 会在这个 tick 内装好，那就不该先开一条
 * 独立动作通道（E1 的判据）。
 * @param listener - 装好时回调一次。
 * @returns 撤销。
 */
export function onMuxChannelLane(listener: () => void): () => void {
  if (installedLane !== undefined) {
    listener();
    return () => {};
  }
  laneWaiters.add(listener);
  return () => { laneWaiters.delete(listener); };
}

/**
 * 装上/卸下页面级 lane 工厂。
 * @param lane - 工厂；undefined 表示卸下。
 * @returns 幂等撤销（只摘自己装的那一个）。
 */
export function installMuxChannelLane(lane: (new (url: string) => WebSocketLike) | undefined): () => void {
  installedLane = lane;
  if (lane !== undefined) {
    for (const listener of [...laneWaiters]) {
      laneWaiters.delete(listener);
      try {
        listener();
      } catch {
        // 订阅者抛错不该让 lane 装不上。
      }
    }
  }
  return () => {
    if (installedLane === lane) installedLane = undefined;
  };
}

/** 取页面级 lane 工厂；没有 mux 时 undefined。 */
export function muxChannelLane(): (new (url: string) => WebSocketLike) | undefined {
  return installedLane;
}

export type { ChannelClientFrame, ChannelHostFrame };
