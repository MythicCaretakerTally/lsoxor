// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { ConnectionInit, StreamSpec } from 'dsh-invest';
import { binanceStream } from '../src/host/channels.ts';
import { connectBinanceStream, MAX_QUEUED_FRAMES } from '../src/host/stream-driver.ts';

const VELA: Readonly<Record<string, string>> = { '1m': '1', '1d': 'D' };
const velaOf = (timeframe: string) => VELA[timeframe];

const spec = (key: string, symbol = 'BTCUSDT'): StreamSpec => ({
  key,
  series: { venue: 'binance', family: 'spot', symbol, timeframe: '1m' },
  channel: 'bars',
});

/** 假 socket：记录 send/close，测试手动触发 open/message/close。 */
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

function init(socket: ReturnType<typeof fakeSocket>, specs: readonly StreamSpec[]): ConnectionInit {
  return {
    connKey: 'binance#public',
    specs,
    port: {} as never,
    signal: new AbortController().signal,
    openSocket: async () => socket,
  };
}

describe('connectBinanceStream', () => {
  it('建连用组合流 URL；open 后 ready 解析；帧按 channel 映射回 spec.key', async () => {
    const stream = binanceStream('binance', 'wss://stream.test');
    const socket = fakeSocket();
    const driver = await connectBinanceStream(stream, velaOf)(init(socket, [spec('t1')]));
    socket.fireOpen();
    await driver.ready;

    const frames = driver.frames[Symbol.asyncIterator]();
    socket.fireMessage({
      stream: 'btcusdt@kline_1m',
      data: { e: 'kline', k: { t: 1, o: '1', h: '2', l: '0.5', c: '1.5', v: '7', x: true } },
    });
    const frame = await frames.next();
    expect(frame.value).toMatchObject({ kind: 'frame', key: 't1', closed: true });
    expect(frame.value).toHaveProperty('payload');
    await driver.close();
    expect(socket.closed).toBe(true);
  });

  it('subscribe 发送 SUBSCRIBE 控制帧；unsubscribe 发送 UNSUBSCRIBE', async () => {
    const stream = binanceStream('binance', 'wss://stream.test');
    const socket = fakeSocket();
    const driver = await connectBinanceStream(stream, velaOf)(init(socket, [spec('t1')]));
    socket.fireOpen();
    await driver.ready;

    driver.subscribe(spec('t2', 'ETHUSDT'));
    expect(socket.sent[0]).toContain('SUBSCRIBE');
    expect(socket.sent[0]).toContain('ethusdt@kline_1m');

    driver.unsubscribe?.(spec('t2', 'ETHUSDT'));
    expect(socket.sent[1]).toContain('UNSUBSCRIBE');
    await driver.close();
  });

  it('宿主没有 socket 端口 → 在建连前失败', async () => {
    const stream = binanceStream('binance', 'wss://stream.test');
    await expect(connectBinanceStream(stream, velaOf)({
      connKey: 'binance#public', specs: [spec('t1')], port: {} as never, signal: new AbortController().signal,
    })).rejects.toThrow(/WebSocket/);
  });

  it('积压超过上限时丢最旧的帧,队列长度不超过上限,只告警一次', async () => {
    const stream = binanceStream('binance', 'wss://stream.test');
    const socket = fakeSocket();
    const warnings: string[] = [];
    const driver = await connectBinanceStream(stream, velaOf, (ticker) => ticker, {
      maxQueued: 3,
      warn: (message) => warnings.push(message),
    })(init(socket, [spec('t1')]));
    socket.fireOpen();
    await driver.ready;

    // 消费者还没开始读:先塞 5 帧进去。
    for (const t of [1, 2, 3, 4, 5]) {
      socket.fireMessage({
        stream: 'btcusdt@kline_1m',
        data: { e: 'kline', k: { t, o: '1', h: '2', l: '0.5', c: '1.5', v: '7', x: false } },
      });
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
    expect(warnings[0]).toContain('3 帧');

    await driver.close();
  });

  it('默认上限是 1024(不是无界)', () => {
    expect(MAX_QUEUED_FRAMES).toBe(1024);
  });
});
