// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * WS 载体：有宿主 Connection 时用它的 `openWebSocket`（桌面端的真实 origin 与
 * 认证由 harness 决定），没有时退回自己按 streamBaseUrl 拼的 URL。
 */

import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { carrierSocketImpl, installWsCarrier, type CarrierSocket, type WsCarrier } from '../../src/client/ws-carrier.ts';

function fakeSocket(): CarrierSocket & {
  addEventListener: Mock<CarrierSocket['addEventListener']>;
  send: Mock<CarrierSocket['send']>;
  close: Mock<CarrierSocket['close']>;
} {
  return {
    addEventListener: vi.fn<CarrierSocket['addEventListener']>(),
    send: vi.fn<CarrierSocket['send']>(),
    close: vi.fn<CarrierSocket['close']>(),
  };
}

afterEach(() => {
  installWsCarrier(undefined);
  delete (globalThis as { WebSocket?: unknown }).WebSocket;
});

describe('ws carrier', () => {
  it('载体在位时构造 socket 走 openWebSocket，路径由调用点决定', () => {
    const socket = fakeSocket();
    const open = vi.fn<WsCarrier['open']>(() => socket);
    installWsCarrier({ open });
    const Impl = carrierSocketImpl('/dsh-invest/mux');
    const made = new Impl('ws://app/dsh-invest/mux');
    expect(open).toHaveBeenCalledWith('/dsh-invest/mux');
    made.send('{"t":1}');
    expect(socket.send).toHaveBeenCalledWith('{"t":1}');
    made.close(1000, 'done');
    expect(socket.close).toHaveBeenCalledWith(1000, 'done');
  });

  it('没有载体时用传入的 url 建原生 WebSocket', () => {
    const urls: string[] = [];
    class FakeSocket {
      constructor(url: string) { urls.push(url); }
      addEventListener(): void { /* noop */ }
      send(): void { /* noop */ }
      close(): void { /* noop */ }
    }
    (globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;
    const Impl = carrierSocketImpl('/dsh-invest/mux');
    new Impl('ws://127.0.0.1:50144/dsh-invest/mux');
    expect(urls).toEqual(['ws://127.0.0.1:50144/dsh-invest/mux']);
  });

  it('载体开 socket 抛错时退回原生实现，下一次重连还会再试载体', () => {
    const urls: string[] = [];
    class FakeSocket {
      constructor(url: string) { urls.push(url); }
      addEventListener(): void { /* noop */ }
      send(): void { /* noop */ }
      close(): void { /* noop */ }
    }
    (globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;
    const open = vi.fn(() => { throw new Error('connection not ready'); });
    installWsCarrier({ open });
    const Impl = carrierSocketImpl('/dsh-invest/mux');
    new Impl('ws://127.0.0.1:50144/dsh-invest/mux');
    expect(open).toHaveBeenCalledTimes(1);
    expect(urls).toEqual(['ws://127.0.0.1:50144/dsh-invest/mux']);
  });

  it('撤销只摘掉自己装的那一个', () => {
    const first = { open: vi.fn<WsCarrier['open']>(() => fakeSocket()) };
    const second = { open: vi.fn<WsCarrier['open']>(() => fakeSocket()) };
    const disposeFirst = installWsCarrier(first);
    installWsCarrier(second);
    disposeFirst();
    const Impl = carrierSocketImpl('/dsh-invest/mux');
    new Impl('ws://x/dsh-invest/mux');
    expect(second.open).toHaveBeenCalledTimes(1);
  });
});
