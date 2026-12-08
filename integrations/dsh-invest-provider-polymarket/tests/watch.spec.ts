// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import {
  CLOB_BASE,
  DATA_API_BASE,
  FIXED_NOW,
  GAMMA_BASE,
  credentialsOf,
  defaultCredentials,
  liveAccount,
} from './clob-mock.ts';
import { createPolymarketLiveExecutor, type PolymarketSocket } from '../src/host/executor.ts';

const ACCOUNT = liveAccount();

class FakeSocket implements PolymarketSocket {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  readonly sent: string[] = [];
  closed = false;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  open(): void {
    this.onopen?.({});
  }

  emit(data: unknown): void {
    this.onmessage?.({ data });
  }

  fail(): void {
    this.onclose?.({});
  }
}

const sleep = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('Polymarket user WebSocket', () => {
  it('connects with the documented auth frame, emits order/trade events and unsubscribes cleanly', async () => {
    const socket = new FakeSocket();
    const urls: string[] = [];
    let fetchCalls = 0;
    const executor = createPolymarketLiveExecutor({
      credentials: credentialsOf(defaultCredentials()),
      fetch: async () => {
        fetchCalls += 1;
        throw new Error('watch must not call REST after full L2 credentials');
      },
      connectOf: async (url) => {
        urls.push(url);
        return socket;
      },
      wsUrl: 'wss://ws.test/user',
      now: () => FIXED_NOW,
      clobBase: CLOB_BASE,
      gammaBase: GAMMA_BASE,
      dataApiBase: DATA_API_BASE,
    });
    const events: Array<{ readonly kind: string; readonly at: number; readonly clientOrderId?: string }> = [];
    const off = executor.watch!(ACCOUNT, (event) => {
      events.push(event);
    });
    await sleep();
    expect(urls).toEqual(['wss://ws.test/user']);
    expect(fetchCalls).toBe(0);

    socket.open();
    expect(socket.sent).toHaveLength(1);
    const frame = JSON.parse(socket.sent[0]!) as Record<string, unknown>;
    expect(frame).toEqual({
      auth: { apiKey: 'test-api-key', secret: expect.any(String), passphrase: 'test-passphrase' },
      type: 'user',
    });
    expect((frame['auth'] as Record<string, unknown>)['address']).toBeUndefined();
    expect((frame['auth'] as Record<string, unknown>)['apiSecret']).toBeUndefined();
    expect((frame['auth'] as Record<string, unknown>)['secret']).toHaveLength(44);
    // 认证帧不包含 POLY_ADDRESS / 私钥。
    expect(JSON.stringify(frame)).not.toContain('f39fd6e51aad88f6f4ce6ab8827279cfffb92266');

    socket.emit(JSON.stringify({ event_type: 'order', id: '0xorder', timestamp: '1700000000000', status: 'LIVE' }));
    socket.emit(JSON.stringify({ event_type: 'trade', timestamp: '1700000001000' }));
    socket.emit('PONG');
    socket.emit('not json');
    expect(events).toEqual([
      { kind: 'order', at: 1700000000000 },
      { kind: 'account', at: 1700000001000 },
    ]);

    // 二进制帧与数组帧同样能解析。
    socket.emit(new TextEncoder().encode(JSON.stringify([
      { event_type: 'order', id: '0xorder2', timestamp: '1700000002000' },
    ])));
    expect(events.at(-1)).toEqual({ kind: 'order', at: 1700000002000 });

    off();
    expect(socket.closed).toBe(true);
    socket.fail();
    await sleep();
    expect(urls).toHaveLength(1);
  });

  it('warns and does not connect when credentials are missing', async () => {
    const socket = new FakeSocket();
    const warnings: string[] = [];
    const executor = createPolymarketLiveExecutor({
      fetch: async () => { throw new Error('should not fetch'); },
      connectOf: async () => socket,
      warn: (message) => warnings.push(message),
      wsUrl: 'wss://ws.test/user',
      now: () => FIXED_NOW,
      clobBase: CLOB_BASE,
      gammaBase: GAMMA_BASE,
      dataApiBase: DATA_API_BASE,
    });
    const off = executor.watch!(ACCOUNT, () => { /* noop */ });
    await sleep();
    expect(socket.sent).toEqual([]);
    expect(warnings.join(' ')).toContain('credentials');
    off();
  });
});

it('reconnect requests a fresh snapshot, ignores stale sockets and releases heartbeat', async () => {
  vi.useFakeTimers();
  const sockets: FakeSocket[] = [];
  const events: string[] = [];
  const executor = createPolymarketLiveExecutor({
    credentials: credentialsOf(defaultCredentials()),
    fetch: async () => { throw new Error('no REST'); },
    connectOf: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
  });
  const stop = executor.watch!(ACCOUNT, (event) => events.push(event.kind));
  try {
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.open();
    sockets[0]!.fail();
    await vi.advanceTimersByTimeAsync(1000);
    sockets[1]!.open();
    sockets[0]!.emit(JSON.stringify({ event_type: 'trade' }));
    sockets[0]!.fail();
    await vi.advanceTimersByTimeAsync(10000);
    expect(events).toEqual(['account']);
    expect(sockets[1]!.sent.at(-1)).toBe('PING');
    stop();
    await vi.advanceTimersByTimeAsync(60000);
    expect(sockets).toHaveLength(2);
    expect(sockets[1]!.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    stop();
    vi.useRealTimers();
  }
});
