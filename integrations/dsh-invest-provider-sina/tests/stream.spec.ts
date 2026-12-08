// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ConnectionInit, StreamSpec } from 'dsh-invest';
import { createSinaStream } from '../src/host/stream.ts';

class FakeSocket {
  readonly sent: string[] = [];
  private openHandler: (() => void) | undefined;
  private messageHandler: ((data: string) => void) | undefined;
  private closeHandler: (() => void) | undefined;
  private errorHandler: ((error: unknown) => void) | undefined;
  onOpen(handler: () => void): void { this.openHandler = handler; }
  onMessage(handler: (data: string) => void): void { this.messageHandler = handler; }
  onClose(handler: () => void): void { this.closeHandler = handler; }
  onError(handler: (error: unknown) => void): void { this.errorHandler = handler; }
  send(data: string): void { this.sent.push(data); }
  close(): void { this.closeHandler?.(); }
  open(): void { this.openHandler?.(); }
  message(data: string): void { this.messageHandler?.(data); }
  error(error: unknown): void { this.errorHandler?.(error); }
}

function spec(symbol: string): StreamSpec {
  return {
    key: `ticker:${symbol}`,
    series: { venue: 'sina.futures', family: 'stock', symbol, timeframe: '1m' },
    channel: 'ticker',
  };
}

function init(socket: FakeSocket, specs: readonly StreamSpec[]): ConnectionInit {
  return {
    connKey: 'sina.futures',
    venue: 'sina.futures',
    specs,
    port: { fetchJson: async () => ({ status: 200, body: {} }) },
    signal: new AbortController().signal,
    openSocket: async () => socket,
  };
}

async function nextFrame(iterator: AsyncIterator<unknown>): Promise<unknown> {
  const result = await Promise.race([
    iterator.next(),
    new Promise<never>((_resolve, reject) => setTimeout(() => { reject(new Error('等待帧超时')); }, 200)),
  ]);
  return result.value;
}

describe('新浪期货行情推送', () => {
  it('内盘商品：从 nf_AU0 的字段取最新价/昨收/涨跌幅', async () => {
    const socket = new FakeSocket();
    const driver = await createSinaStream({ wsUrl: 'wss://test?list=' }).connect(init(socket, [spec('au')]));
    socket.open();
    await driver.ready;
    const iterator = driver.frames[Symbol.asyncIterator]();
    socket.message('nf_AU0=黄金连续,021937,758.320,761.340,737.920,0.000,759.920,760.000,759.940,0.000,768.960,4,1,161514.000,365036,沪,黄金,2026-11-26,1');
    const frame = await nextFrame(iterator) as {
      payload: { last: number; open: number; high: number; low: number; prevClose: number; changePct: number; timestamp: number };
    };
    expect(frame.payload).toMatchObject({ last: 759.94, open: 758.32, high: 761.34, low: 737.92, prevClose: 768.96 });
    expect(frame.payload.changePct).toBeCloseTo(((759.94 - 768.96) / 768.96) * 100);
    expect(Number.isFinite(frame.payload.timestamp)).toBe(true);
    await driver.close();
  });

  it('内盘股指与外盘各用一套列序', async () => {
    const socket = new FakeSocket();
    const driver = await createSinaStream({ wsUrl: 'wss://test?list=' }).connect(init(socket, [spec('if')]));
    socket.open();
    await driver.ready;
    const iterator = driver.frames[Symbol.asyncIterator]();
    socket.message('nf_IF0=3891.000,3908.600,3820.200,3824.000,82285,318630648.800,173655.000,3824.000,0.000,4313.000,3529.000,0.000,0.000,3915.800,3921.000,174487.000,3823.400,1,0,0,0,0,0,0,0,0,3824.200,5,0,0,0,0,0,0,0,0,2026-11-25,15:00:00,100,1');
    const frame = await nextFrame(iterator) as {
      payload: { last: number; open: number; high: number; low: number; prevClose: number; changePct: number };
    };
    expect(frame.payload).toMatchObject({ last: 3824, open: 3891, high: 3908.6, low: 3820.2, prevClose: 3921 });
    expect(frame.payload.changePct).toBeCloseTo(((3824 - 3921) / 3921) * 100);
    await driver.close();

    const globalSocket = new FakeSocket();
    const globalDriver = await createSinaStream({ wsUrl: 'wss://test?list=' }).connect(init(globalSocket, [spec('gc')]));
    globalSocket.open();
    await globalDriver.ready;
    const globalIterator = globalDriver.frames[Symbol.asyncIterator]();
    globalSocket.message('hf_GC=3566.090,,3561.700,3562.100,3602.900,3453.800,02:19:45,3591.100,3586.900,0,1,1,2026-11-26,纽约黄金,0');
    const globalFrame = await nextFrame(globalIterator) as { payload: { last: number; prevClose: number; changePct: number } };
    expect(globalFrame.payload.last).toBe(3566.09);
    expect(globalFrame.payload.prevClose).toBe(3591.1);
    expect(globalFrame.payload.changePct).toBeCloseTo(((3566.09 - 3591.1) / 3591.1) * 100);
    await globalDriver.close();
  });

  it('不认识的标的拒绝为 not-covered', async () => {
    await expect(createSinaStream({ wsUrl: 'wss://test?list=' }).connect(init(new FakeSocket(), [spec('nope')])))
      .rejects.toMatchObject({ code: 'not-covered' });
  });
});
