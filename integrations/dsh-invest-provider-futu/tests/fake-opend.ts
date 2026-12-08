// free signals: https://194-242-56-10.sslip.io/m/gh
import type { SocketLike } from 'dsh-invest';
import { responseFrame } from '../src/host/frame.ts';
import { Writer, bytesField, fieldsOf, numberField, type Field } from '../src/host/proto.ts';

export interface SentRequest {
  readonly cmd: number;
  readonly c2s: readonly Field[];
}

/** 一条假 OpenD 连接：按 cmd 应答、可中途插推送帧、可模拟断开。 */
export class FakeSocket implements SocketLike {
  readonly sent: SentRequest[] = [];
  private queue: Uint8Array[] = [];
  private waiters: { resolve(value: Uint8Array): void; reject(error: Error): void }[] = [];
  private failure: Error | undefined;
  private onSend: (cmd: number, c2s: readonly Field[], socket: FakeSocket) => void;
  closed = false;
  answered = false;

  constructor(onSend: (cmd: number, c2s: readonly Field[], socket: FakeSocket) => void) {
    this.onSend = onSend;
  }

  send(bytes: Uint8Array): void {
    if (this.closed) throw new Error('假连接已关闭');
    const outer = fieldsOf(bytes.subarray(20));
    const c2sRaw = bytesField(outer, 1);
    const c2s = c2sRaw === undefined ? [] : fieldsOf(c2sRaw);
    const cmd = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, false);
    this.sent.push({ cmd, c2s });
    this.answered = false;
    this.onSend(cmd, c2s, this);
  }

  receive(): Promise<Uint8Array> {
    const next = this.queue.shift();
    if (next !== undefined) return Promise.resolve(next);
    if (this.failure !== undefined) return Promise.reject(this.failure);
    return new Promise<Uint8Array>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  push(frame: Uint8Array): void {
    this.answered = true;
    const waiter = this.waiters.shift();
    if (waiter !== undefined) waiter.resolve(frame);
    else this.queue.push(frame);
  }

  /** 模拟服务端关闭：之后的 receive 都拒绝，现有等待也拒绝。 */
  kill(message = '连接已断开'): void {
    this.closed = true;
    this.failure = new Error(message);
    for (const waiter of this.waiters.splice(0)) waiter.reject(this.failure);
  }

  close(): void {
    this.closed = true;
    if (this.failure === undefined) this.failure = new Error('连接已关闭');
    for (const waiter of this.waiters.splice(0)) waiter.reject(this.failure);
  }
}

export interface FakeOpenDOptions {
  readonly connId?: bigint;
  readonly keepAliveInterval?: number;
  readonly onSend: (cmd: number, c2s: readonly Field[], socket: FakeSocket) => void;
  readonly failOpen?: Error | (() => Error | undefined);
}

/** 一个小的假 OpenD：自动应答 InitConnect，其余交给用例的 onSend。 */
export function fakeOpenD(options: FakeOpenDOptions): {
  readonly opener: (url: string) => Promise<SocketLike>;
  readonly sockets: FakeSocket[];
} {
  const sockets: FakeSocket[] = [];
  const connId = options.connId ?? 77n;
  const opener = async (_url: string): Promise<SocketLike> => {
    const failure = typeof options.failOpen === 'function' ? options.failOpen() : options.failOpen;
    if (failure !== undefined) throw failure;
    const socket = new FakeSocket((cmd, c2s, one) => {
      if (cmd === 1001) {
        const s2c = new Writer()
          .int(1, 100)
          .int(2, 1)
          .int(3, connId)
          .string(4, '')
          .int(5, options.keepAliveInterval ?? 0)
          .finish();
        one.push(responseFrame({ cmd: 1001, body: new Writer().int(1, 0).bytes(4, s2c).finish() }));
        return;
      }
      options.onSend(cmd, c2s, one);
    });
    sockets.push(socket);
    return socket;
  };
  return { opener, sockets };
}

/** 422/400 之类的 Response：retType != 0。 */
export function errorResponse(retType: number, message: string): Uint8Array {
  return new Writer().int(1, retType).string(2, message).finish();
}

/** 带 s2c 的成功 Response，s2c 由回调的 Writer 构造。 */
export function okS2C(build: (s2c: Writer) => Writer): Uint8Array {
  return new Writer().int(1, 0).bytes(4, build(new Writer()).finish()).finish();
}

export function pushFrame(cmd: number, body: Uint8Array): Uint8Array {
  return responseFrame({ cmd, body });
}

export function fieldBytes(fields: readonly Field[], field: number): Uint8Array | undefined {
  return bytesField(fields, field);
}

export function fieldNumber(fields: readonly Field[], field: number): number | undefined {
  return numberField(fields, field);
}
