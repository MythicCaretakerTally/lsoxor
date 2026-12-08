// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主 Connection 提供的 WebSocket 载体(桌面端的「自带 ws」)。
 *
 * 我们的三条 WS(动作通道 / 行情 Hub / 详情推送)都是插件自己在宿主的
 * `webServer.registerUpgrade` 上注册的路由。端点 URL 与认证**不该**由插件拼:
 * 桌面端把页面装进 `dsh-app://app`,只有 harness 的 Connection 知道真实的
 * `streamBaseUrl` 与宿主 cookie。DSH 客户端为此提供了
 * `connection.openWebSocket(path)`,它按载体解析 origin、按需注入认证,并覆盖
 * 桌面 / 浏览器 / 未来的 in-process 载体。
 *
 * 这个模块把它装成一个可选的全局:连接服务晚到时装上,没装(旧宿主/测试)时
 * 退回自己按 `wsUrlOf` 拼出来的 URL。`url` 参数在载体存在时被忽略 —— 路径由
 * 调用点给,载体负责 origin。
 *
 * ⚠️ 这里没有走 `/api/remote.mux`:那条 mux 承载的是 **Typert Remote** 的
 * 一元/流式调用(需要 generator 生成 descriptor、注册进 gateway、并有权限与
 * lookup 模型)。行情 bar 推送不是 Remote 方法,塞进去等于把一个 5 秒级的推送
 * 流伪装成 RPC,版本耦合远大于收益。插件自定义 WS 的正规接缝就是
 * host `webServer.registerUpgrade` + client `connection.openWebSocket`。
 *
 * @module dsh-invest/client/ws-carrier
 */

/** 连接载体给出的最小 socket 面(与 `ConnectionWebSocket` 同形)。 */
export interface CarrierSocket {
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** 载体:按逻辑路径开一条 socket(origin/认证由 Connection 决定)。 */
export interface WsCarrier {
  open(path: string): CarrierSocket;
}

/** 浏览器/测试里 `WebSocket` 的最小构造面。 */
type SocketConstructor = new (url: string) => CarrierSocket;

let carrier: WsCarrier | undefined;

/**
 * 安装/替换载体;返回撤销函数(只摘掉自己装的那一个)。
 * @param next - 载体;undefined 表示卸载。
 * @returns 幂等撤销。
 */
export function installWsCarrier(next: WsCarrier | undefined): () => void {
  carrier = next;
  return () => {
    if (carrier === next) carrier = undefined;
  };
}

/**
 * 一条 socket:载体在位时走载体(忽略 url),否则用给定 url 建原生 WebSocket。
 * @param path - 逻辑路径(`/dsh-invest/mux` 这类绝对路径)。
 * @param url - 回退用的绝对 ws(s) URL。
 * @returns socket。
 */
function socketOf(path: string, url: string): CarrierSocket {
  const current = carrier;
  if (current !== undefined) {
    try {
      return current.open(path);
    } catch {
      // 载体还没连上/拒绝开 socket:退回原生实现,下一次重连会再试载体。
    }
  }
  const Impl = (globalThis as { WebSocket?: SocketConstructor }).WebSocket;
  if (Impl === undefined) throw new Error('当前环境没有 WebSocket');
  return new Impl(url);
}

/**
 * 给 `WebSocketImpl` 用的构造器:签名与原生 WebSocket 一致,内部优先走载体。
 *
 * 返回值在**构造时**才读载体:动作通道在连接服务到位之前就建了,不能把
 * 「那一刻没有载体」永久烧进实例。
 * @param path - 这条通道的逻辑路径。
 * @returns `new (url) => socket`。
 */
export function carrierSocketImpl(path: string): SocketConstructor {
  return class CarrierBackedSocket implements CarrierSocket {
    private readonly inner: CarrierSocket;

    constructor(url: string) {
      this.inner = socketOf(path, url);
    }

    addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void {
      this.inner.addEventListener(type, listener);
    }

    send(data: string): void {
      this.inner.send(data);
    }

    close(code?: number, reason?: string): void {
      this.inner.close(code, reason);
    }
  };
}
