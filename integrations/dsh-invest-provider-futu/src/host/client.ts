// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** OpenD 会话：初始化 → 请求行情 / 静态信息；交易连接复用同一套帧与 protobuf。 */

import type { SocketLike } from 'dsh-invest';
import {
  CMD_HISTORY_KL,
  CMD_INIT,
  CMD_KEEP_ALIVE,
  CMD_ORDER_BOOK,
  CMD_STATIC_INFO,
  CMD_SUB,
  CMD_TICKER,
  CMD_UPDATE_ORDER,
  CMD_UPDATE_ORDER_FILL,
  DEFAULT_WS_URL,
} from '../shared/descriptor.ts';
import { responseOf, requestFrame, type ResponseFrame } from './frame.ts';
import { Writer, allBytesOf, bytesField, doubleField, fieldsOf, numberField, textOf, uint64Field, type Field } from './proto.ts';
import type { FutuSymbol } from './symbol.ts';

export interface KLineRow {
  readonly time: string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
}

/** `Qot_GetStaticInfo` 的一行：`SecurityStaticBasic` 里目录需要的字段。 */
export interface StaticInfoRow {
  readonly market: number;
  readonly code: string;
  readonly name: string;
  /** 上游标了退市/停牌；目录只留在市标的。 */
  readonly delisting: boolean;
}

/** 交易推送帧：响应头之后的业务字段已展开。 */
export interface FutuPushFrame {
  readonly cmd: number;
  readonly fields: readonly Field[];
}

export interface FutuClient {
  subscribe(symbol: FutuSymbol, channel: 'orderbook' | 'trades'): Promise<() => Promise<readonly Field[]>>;
  historyKLine(input: {
    readonly symbol: FutuSymbol;
    readonly klType: number;
    readonly beginDate: string;
    readonly endDate: string;
    readonly maxCount: number;
  }): Promise<readonly KLineRow[]>;
  /** 按 `market + secType` 拉全市场静态信息（不传代码表）。 */
  staticInfo(input: {
    readonly marketCode: number;
    readonly secType: number;
  }): Promise<readonly StaticInfoRow[]>;
  /**
   * `InitConnect` 返回的 connID。未连接时为 0；连接断开/关闭后归零。
   */
  connectionId(): bigint;
  /**
   * 下一个写操作的 `Common.PacketID`：connID 取自 `InitConnect`，serialNo 在
   * 每条连接内单调递增（从 1 开始）。只在已初始化的连接上调用。
   */
  nextPacketId(): { readonly connId: bigint; readonly serialNo: number };
  /** 确保连接已初始化（让 `connectionId` / `nextPacketId` 拿到真实 connID）。 */
  ready(): Promise<void>;
  /**
   * 交易请求：与行情 `call` 不同，它会持续读帧直到 cmd 匹配的响应到达，途中的
   * 2208/2218 推送先分发给 `onPush` 的监听者。请求串行化，避免同 cmd 响应串线。
   */
  request(cmd: number, c2s: Uint8Array): Promise<readonly Field[]>;
  /** 注册交易推送监听；返回注销函数。 */
  onPush(handler: (frame: FutuPushFrame) => void): () => void;
  /** 连接意外断开时的通知（显式 close 不触发）。返回注销函数。 */
  onDisconnect(handler: (error: Error) => void): () => void;
  close(): void;
}

/** 上游返回 retType != 0；`notCovered` 供分类用。 */
export class FutuError extends Error {
  readonly retType?: number;
  readonly errCode?: number;
  readonly cmd?: number;

  constructor(
    message: string,
    readonly notCovered: boolean,
    detail: { readonly retType?: number; readonly errCode?: number; readonly cmd?: number } = {},
  ) {
    super(message);
    this.name = 'FutuError';
    if (detail.retType !== undefined) this.retType = detail.retType;
    if (detail.errCode !== undefined) this.errCode = detail.errCode;
    if (detail.cmd !== undefined) this.cmd = detail.cmd;
  }
}

/** 权限/订阅类措辞都在 retMsg 里。 */
function isEntitlement(message: string): boolean {
  return /权限|订阅|额度|未开通|无权限/.test(message);
}

/** OpenD 的 retType：-1 失败、-100 超时、-200 断开、-400 未知、-500 非法。 */
function responseError(cmd: number, fields: readonly Field[]): FutuError | undefined {
  const retType = numberField(fields, 1) ?? -400;
  if (retType === 0) return undefined;
  const message = textOf(bytesField(fields, 2)) ?? '未知错误';
  return new FutuError(`OpenD 请求 ${cmd} 失败：${message}`, isEntitlement(message), {
    retType,
    ...(numberField(fields, 3) === undefined ? {} : { errCode: numberField(fields, 3)! }),
    cmd,
  });
}

export function createFutuClient(options: {
  readonly openWebSocket: (url: string) => Promise<SocketLike>;
  readonly url?: string;
  readonly clientId?: string;
  /** 交易请求等待响应的上限；缺省 15 秒。 */
  readonly requestTimeoutMs?: number;
}): FutuClient {
  let socket: SocketLike | undefined;
  let heartbeatMs = 0;
  let nextHeartbeat = Infinity;
  let connecting: Promise<SocketLike> | undefined;
  let connId = 0n;
  let serialNo = 0;

  let reader: { readonly sock: SocketLike } | undefined;
  let pending: {
    readonly cmd: number;
    readonly resolve: (frame: ResponseFrame) => void;
    readonly reject: (error: Error) => void;
    readonly timer: ReturnType<typeof setTimeout> | undefined;
  } | undefined;
  let requestTail: Promise<unknown> = Promise.resolve();
  const pushHandlers = new Set<(frame: FutuPushFrame) => void>();
  const disconnectHandlers = new Set<(error: Error) => void>();
  let keepAliveTimer: ReturnType<typeof setInterval> | undefined;
  const requestTimeoutMs = options.requestTimeoutMs ?? 15_000;

  const init = async (): Promise<SocketLike> => {
    const opened = await options.openWebSocket(options.url ?? DEFAULT_WS_URL);
    try {
      const c2s = new Writer().int(1, 101).string(2, options.clientId ?? 'dsh-invest').finish();
      const body = new Writer().bytes(1, c2s).finish();
      opened.send(requestFrame(CMD_INIT, body));
      const frame = responseOf(await opened.receive());
      if (frame.error !== 0) throw new FutuError('OpenD 握手失败', false);
      if (frame.cmd !== CMD_INIT) throw new FutuError(`初始化响应 cmd=${frame.cmd}，期望 ${CMD_INIT}`, false);
      const fields = fieldsOf(frame.body);
      const retType = numberField(fields, 1) ?? -400;
      if (retType !== 0) {
        const message = textOf(bytesField(fields, 2)) ?? '未知错误';
        throw new FutuError(`OpenD 初始化失败：${message}`, isEntitlement(message), {
          retType,
          ...(numberField(fields, 3) === undefined ? {} : { errCode: numberField(fields, 3)! }),
          cmd: CMD_INIT,
        });
      }
      const initData = bytesField(fields, 4);
      const initFields = initData === undefined ? [] : fieldsOf(initData);
      const id = uint64Field(initFields, 3) ?? 0n;
      const interval = numberField(initFields, 5);
      // 在服务端给定间隔的一半后，随下一次行情轮询串行发送心跳。
      heartbeatMs = interval ? interval * 500 : 0;
      nextHeartbeat = heartbeatMs ? Date.now() + heartbeatMs : Infinity;
      connId = id;
      serialNo = 0;
      return opened;
    } catch (error) {
      // 握手没成交时这条连接无人持有；不关就泄漏到下一次尝试。
      try { opened.close(); } catch { /* 原始错误优先 */ }
      throw error;
    }
  };

  const connect = async (): Promise<SocketLike> => {
    if (socket !== undefined) return socket;
    connecting ??= init();
    const pendingConnect = connecting;
    try {
      const opened = await pendingConnect;
      if (connecting !== pendingConnect) {
        opened.close();
        throw new FutuError('OpenD 连接已关闭', false);
      }
      socket = opened;
      return opened;
    } catch (error) {
      /*
       * 失败不进缓存：下一次调用重新连。这条拒绝只能由调用方消费——宿主对未处理
       * 的拒绝是 fail-loud（直接结束进程），而「OpenD 没开」只是一次上游错误。
       */
      if (connecting === pendingConnect) connecting = undefined;
      throw error;
    }
  };

  const stopKeepAlive = (): void => {
    if (keepAliveTimer !== undefined) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = undefined;
    }
  };

  const startKeepAlive = (): void => {
    if (keepAliveTimer !== undefined || heartbeatMs <= 0) return;
    keepAliveTimer = setInterval(() => {
      if (socket === undefined || reader === undefined) return;
      void request(CMD_KEEP_ALIVE, new Writer().int(1, Math.floor(Date.now() / 1000)).finish()).catch(() => {
        /* 心跳失败交给读循环的断线处理 */
      });
    }, Math.min(5_000, Math.max(1000, heartbeatMs)));
    (keepAliveTimer as unknown as { unref?: () => void }).unref?.();
  };

  const failPending = (error: Error): void => {
    if (pending === undefined) return;
    const one = pending;
    pending = undefined;
    if (one.timer !== undefined) clearTimeout(one.timer);
    one.reject(error);
  };

  const dispatch = (frame: ResponseFrame): void => {
    if (frame.cmd === CMD_UPDATE_ORDER || frame.cmd === CMD_UPDATE_ORDER_FILL) {
      const push: FutuPushFrame = { cmd: frame.cmd, fields: fieldsOf(frame.body) };
      for (const handler of [...pushHandlers]) {
        try { handler(push); } catch { /* 单个监听者失败不影响读循环 */ }
      }
      return;
    }
    if (pending !== undefined && pending.cmd === frame.cmd) {
      const one = pending;
      pending = undefined;
      if (one.timer !== undefined) clearTimeout(one.timer);
      one.resolve(frame);
    }
    // 未匹配的响应（例如已超时请求的迟到回包）丢弃：下一次请求只等自己的 cmd。
  };

  const startReader = (sock: SocketLike): void => {
    if (reader?.sock === sock) return;
    reader = { sock };
    startKeepAlive();
    void (async () => {
      let failure: Error | undefined;
      for (;;) {
        let bytes: Uint8Array;
        try {
          bytes = await sock.receive();
        } catch (error) {
          failure = error instanceof Error ? error : new Error(String(error));
          break;
        }
        if (reader?.sock !== sock) return;
        let frame: ResponseFrame;
        try {
          frame = responseOf(bytes);
          if (frame.error !== 0) throw new FutuError('OpenD WebSocket 响应头错误', false, { cmd: frame.cmd });
          dispatch(frame);
        } catch (error) {
          failure = error instanceof Error ? error : new Error(String(error));
          break;
        }
      }
      if (reader?.sock !== sock) return;
      reader = undefined;
      try { sock.close(); } catch { /* 连接已关闭 */ }
      stopKeepAlive();
      if (socket === sock) {
        socket = undefined;
        connecting = undefined;
      }
      connId = socket === undefined ? 0n : connId;
      const error = failure ?? new FutuError('OpenD 连接已关闭', false);
      failPending(error);
      for (const handler of [...disconnectHandlers]) {
        try { handler(error); } catch { /* 忽略监听者异常 */ }
      }
    })();
  };

  const request = (cmd: number, c2s: Uint8Array): Promise<readonly Field[]> => new Promise((resolve, reject) => {
    const run = requestTail.then(() => enqueueRequest(cmd, c2s)).then(resolve, reject);
    requestTail = run.then(() => undefined, () => undefined);
  });

  const enqueueRequest = async (cmd: number, c2s: Uint8Array): Promise<readonly Field[]> => {
    const opened = await connect();
    startReader(opened);
    const frame = await new Promise<ResponseFrame>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (requestTimeoutMs > 0) {
        timer = setTimeout(() => {
          if (pending?.cmd !== cmd) return;
          pending = undefined;
          reject(new FutuError(`OpenD 请求 ${cmd} 超时`, false, { retType: -100, cmd }));
          // 同一协议号的迟到响应不可分辨，超时后必须在新连接上排队。
          if (socket === opened) {
            socket = undefined;
            connecting = undefined;
            connId = 0n;
            opened.close();
          }
        }, requestTimeoutMs);
        (timer as unknown as { unref?: () => void }).unref?.();
      }
      pending = { cmd, resolve, reject, timer };
      try {
        opened.send(requestFrame(cmd, new Writer().bytes(1, c2s).finish()));
      } catch (error) {
        failPending(error instanceof Error ? error : new Error(String(error)));
        if (socket === opened) {
          socket = undefined;
          connecting = undefined;
        }
      }
    });
    const fields = fieldsOf(frame.body);
    const error = responseError(cmd, fields);
    if (error !== undefined) throw error;
    return fields;
  };

  /** 发一条业务请求并解出 `Response` 的字段；retType 非 0 一律抛。 */
  const call = async (cmd: number, c2s: Uint8Array): Promise<readonly Field[]> => {
    const opened = await connect();
    let frame: ResponseFrame;
    try {
      opened.send(requestFrame(cmd, new Writer().bytes(1, c2s).finish()));
      frame = responseOf(await opened.receive());
    } catch (error) {
      if (socket === opened) {
        socket = undefined;
        connecting = undefined;
        connId = 0n;
      }
      throw error;
    }
    if (frame.cmd !== cmd) throw new FutuError(`响应 cmd=${frame.cmd}，期望 ${cmd}`, false);
    const fields = fieldsOf(frame.body);
    const error = responseError(cmd, fields);
    if (error !== undefined) throw error;
    return fields;
  };

  return {
    async subscribe(symbol, channel) {
      const depth = channel === 'orderbook';
      const security = new Writer().int(1, symbol.marketCode).string(2, symbol.code).finish();
      // 不注册推送，保证此连接上一次请求只对应一条响应。
      await call(CMD_SUB, new Writer().bytes(1, security).int(2, depth ? 2 : 4).int(3, 1).int(4, 0).finish());
      const request = new Writer().bytes(1, security).int(2, depth ? 10 : 1000).finish();
      return async () => {
        if (Date.now() >= nextHeartbeat) {
          await call(CMD_KEEP_ALIVE, new Writer().int(1, Math.floor(Date.now() / 1000)).finish());
          nextHeartbeat = Date.now() + heartbeatMs;
        }
        const fields = await call(depth ? CMD_ORDER_BOOK : CMD_TICKER, request);
        const s2c = bytesField(fields, 4);
        if (!s2c) throw new FutuError('OpenD 行情响应缺少 S2C', false);
        return fieldsOf(s2c);
      };
    },
    async historyKLine(input) {
      const security = new Writer().int(1, input.symbol.marketCode).string(2, input.symbol.code).finish();
      const c2s = new Writer()
        .int(1, 0)
        .int(2, input.klType)
        .bytes(3, security)
        .string(4, input.beginDate)
        .string(5, input.endDate)
        .int(6, input.maxCount)
        .finish();
      const fields = await call(CMD_HISTORY_KL, c2s);
      const s2c = bytesField(fields, 4);
      if (s2c === undefined) return [];
      const rows: KLineRow[] = [];
      for (const raw of allBytesOf(fieldsOf(s2c), 2)) {
        const kl = fieldsOf(raw);
        const time = textOf(bytesField(kl, 1));
        const blank = (numberField(kl, 2) ?? 0) !== 0;
        if (time === undefined || blank) continue;
        const open = doubleField(kl, 4);
        const high = doubleField(kl, 3);
        const low = doubleField(kl, 5);
        const close = doubleField(kl, 6);
        if (open === undefined || high === undefined || low === undefined || close === undefined) continue;
        const volume = numberField(kl, 8);
        rows.push({ time, open, high, low, close, ...(volume === undefined ? {} : { volume }) });
      }
      return rows;
    },
    async staticInfo(input) {
      const c2s = new Writer().int(1, input.marketCode).int(2, input.secType).finish();
      const fields = await call(CMD_STATIC_INFO, c2s);
      const s2c = bytesField(fields, 4);
      if (s2c === undefined) return [];
      const rows: StaticInfoRow[] = [];
      for (const raw of allBytesOf(fieldsOf(s2c), 1)) {
        const basic = bytesField(fieldsOf(raw), 1);
        if (basic === undefined) continue;
        const base = fieldsOf(basic);
        const security = bytesField(base, 1);
        if (security === undefined) continue;
        const securityFields = fieldsOf(security);
        const code = textOf(bytesField(securityFields, 2))?.trim();
        const name = textOf(bytesField(base, 5))?.trim();
        if (code === undefined || code === '' || name === undefined || name === '') continue;
        rows.push({
          market: numberField(securityFields, 1) ?? input.marketCode,
          code,
          name,
          delisting: (numberField(base, 7) ?? 0) !== 0,
        });
      }
      return rows;
    },
    connectionId() {
      return connId;
    },
    nextPacketId() {
      serialNo += 1;
      if (serialNo > 0xffff_ffff) serialNo = 1;
      return { connId, serialNo };
    },
    async ready() {
      await connect();
    },
    request,
    onPush(handler) {
      pushHandlers.add(handler);
      return () => { pushHandlers.delete(handler); };
    },
    onDisconnect(handler) {
      disconnectHandlers.add(handler);
      return () => { disconnectHandlers.delete(handler); };
    },
    close() {
      const current = socket;
      if (reader !== undefined) reader = undefined;
      socket = undefined;
      connecting = undefined;
      connId = 0n;
      serialNo = 0;
      stopKeepAlive();
      failPending(new FutuError('OpenD 连接已关闭', false));
      try { current?.close(); } catch { /* 已关闭 */ }
    },
  };
}
