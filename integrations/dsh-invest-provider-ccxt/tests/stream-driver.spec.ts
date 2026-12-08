// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { ConnectionInit, StreamSpec } from 'dsh-invest';
import { hyperliquidStream } from '../src/host/channels.ts';
import { connectCcxtStream } from '../src/host/stream-driver.ts';

const VELA: Readonly<Record<string, string>> = { '1m': '1', '1d': 'D' };
const velaOf = (timeframe: string) => VELA[timeframe];

const spec = (): StreamSpec => ({
  key: 't1',
  series: { venue: 'hyperliquid', family: 'perp', symbol: 'BTC/USDC:USDC', timeframe: '1m' },
  channel: 'bars',
});

function fakeSocket() {
  const sent: string[] = [];
  let open: (() => void) | undefined;
  let message: ((data: string) => void) | undefined;
  let close: (() => void) | undefined;
  return {
    sent,
    closed: false,
    onOpen(handler: () => void) { open = handler; },
    onMessage(handler: (data: string) => void) { message = handler; },
    onClose(handler: () => void) { close = handler; },
    onError() {},
    send(data: string) { sent.push(data); },
    close() { this.closed = true; close?.(); },
    fireOpen() { open?.(); },
    fireMessage(payload: unknown) { message?.(JSON.stringify(payload)); },
  };
}

function init(socket: ReturnType<typeof fakeSocket>): ConnectionInit {
  return {
    connKey: 'hyperliquid#BTC/USDC:USDC#1',
    specs: [spec()],
    port: {} as never,
    signal: new AbortController().signal,
    openSocket: async () => socket,
  };
}

describe('connectCcxtStream', () => {
  it('open 之后才发 subscribe；帧按 spec.key 投递', async () => {
    const socket = fakeSocket();
    const driver = await connectCcxtStream(hyperliquidStream(), velaOf)(init(socket));
    expect(socket.sent).toEqual([]);

    socket.fireOpen();
    await driver.ready;
    driver.subscribe(spec());
    expect(socket.sent).toHaveLength(1);
    expect(socket.sent[0]).toContain('subscribe');
    expect(socket.sent[0]).toContain('BTC');
    expect(socket.sent[0]).toContain('1m');

    const frames = driver.frames[Symbol.asyncIterator]();
    socket.fireMessage({ data: { t: 1, o: '1', h: '2', l: '0.5', c: '1.5', v: '7' } });
    const frame = await frames.next();
    expect(frame.value).toMatchObject({ kind: 'frame', key: 't1' });

    await driver.close();
    expect(socket.closed).toBe(true);
  });

  it('重复 subscribe 幂等；未知帧不产生数据', async () => {
    const socket = fakeSocket();
    const driver = await connectCcxtStream(hyperliquidStream(), velaOf)(init(socket));
    socket.fireOpen();
    await driver.ready;
    driver.subscribe(spec());
    driver.subscribe(spec());
    expect(socket.sent).toHaveLength(1);
    socket.fireMessage({ channel: 'subscriptionResponse' });
    await driver.close();
  });

  it('积压超过上限时丢最旧的帧,队列长度不超过上限', async () => {
    const socket = fakeSocket();
    const warnings: string[] = [];
    const driver = await connectCcxtStream(hyperliquidStream(), velaOf, {
      maxQueued: 3,
      warn: (message) => warnings.push(message),
    })(init(socket));
    socket.fireOpen();
    await driver.ready;

    // 消费者还没开始读:先塞 5 帧进去。
    for (const t of [1, 2, 3, 4, 5]) {
      socket.fireMessage({ data: { t, o: '1', h: '2', l: '0.5', c: '1.5', v: '1' } });
    }

    const frames = driver.frames[Symbol.asyncIterator]();
    const seen: number[] = [];
    for (let index = 0; index < 3; index += 1) {
      const frame = await frames.next();
      seen.push((frame.value!.payload as { readonly time: number }).time);
    }
    // 只剩最新三帧:1、2 被丢,内存队列没有长过上限。
    expect(seen).toEqual([3, 4, 5]);
    expect(warnings).toHaveLength(1);

    await driver.close();
  });

  it('没有 socket 端口 → 建连前失败', async () => {
    await expect(connectCcxtStream(hyperliquidStream(), velaOf)({
      connKey: 'x', specs: [spec()], port: {} as never, signal: new AbortController().signal,
    })).rejects.toThrow(/WebSocket/);
  });
});
