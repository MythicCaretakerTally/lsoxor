// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 内存桥:把**真的**客户端通道接到**真的**宿主通道上,中间只隔两个 socket 替身。
 *
 * 为什么值得一个共享文件:凡是「一次调用要从 agent 侧一路走到浏览器再回来」的用例
 * (接管、全栈场景)都必须跨过这条缝;每份拷贝各写一遍 socket 替身,就会各漏一条
 * 事件(`open` 没发、`close` 没接、`error` 没有监听者),而症状各不相同。
 *
 * 它**不是** mock:两条通道的帧解析、epoch 账本、超时与在途请求结算全部跑真代码。
 * 被替掉的只有传输层 —— 一个内存函数调用代替了 TCP。
 *
 * @module tests/client/helpers/bridge
 */

import type { WebSocketLike } from '../../../src/client/channel/client.ts';
import type { Channel, ChannelSocket } from '../../../src/host/channel/server.ts';

/** 浏览器一侧的 socket(客户端通道看到的那个)。 */
export class ClientSide implements WebSocketLike {
  readonly url: string;
  /** 客户端→宿主帧。 */
  readonly frames: Array<Record<string, unknown>> = [];
  /** 宿主→客户端帧。 */
  readonly received: Array<Record<string, unknown>> = [];
  private readonly listeners = new Map<string, Array<(event: any) => void>>();
  host?: HostSide;

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  send(data: string): void {
    this.frames.push(JSON.parse(data) as Record<string, unknown>);
    this.host?.deliver(data);
  }

  close(): void {
    this.host?.drop();
  }

  /** 模拟握手完成。 */
  open(): void {
    this.emit('open', {});
  }

  /** 从宿主收一帧。 */
  deliver(data: string): void {
    this.received.push(JSON.parse(data) as Record<string, unknown>);
    this.emit('message', { data });
  }

  /** 连上宿主一侧。 */
  attachHost(host: HostSide): void {
    this.host = host;
  }

  /** 收到的客户端→宿主帧。 */
  only(topic: string): Array<Record<string, unknown>> {
    return this.frames.filter((frame) => frame.topic === topic);
  }

  private emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

/** 宿主一侧的 socket。 */
export class HostSide implements ChannelSocket {
  readonly sent: string[] = [];
  private readonly listeners = new Map<string, Array<(value?: unknown) => void>>();
  private readonly client: ClientSide;

  constructor(client: ClientSide) {
    this.client = client;
  }

  send(data: string): void {
    this.sent.push(data);
    this.client.deliver(data);
  }

  close(): void {
    this.client.close();
  }

  on(event: 'message', listener: (data: unknown) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'error', listener: (error: unknown) => void): void;
  on(event: string, listener: (value?: unknown) => void): void {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
  }

  /** 从客户端收一帧。 */
  deliver(data: string): void {
    for (const listener of [...(this.listeners.get('message') ?? [])]) listener(data);
  }

  /** 模拟连接断开。 */
  drop(): void {
    for (const listener of [...(this.listeners.get('close') ?? [])]) listener();
  }
}

/**
 * 造一个把客户端通道接到宿主通道上的 socket 类。
 * @param host - 宿主通道(每条新连接都会 attach 上去)。
 * @param sockets - 造出来的客户端 socket 会追加到这里(用例从它上面 `open()`)。
 * @returns 可交给 `mountShell`/`createClientChannel` 的 `WebSocketImpl`。
 */
export function bridgeFactory(
  host: Channel,
  sockets: ClientSide[],
): new (url: string) => WebSocketLike {
  return class Bridge extends ClientSide {
    constructor(url: string) {
      super(url);
      const hostSide = new HostSide(this);
      this.attachHost(hostSide);
      host.attach(hostSide);
      sockets.push(this);
    }
  };
}
