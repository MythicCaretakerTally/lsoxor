import { describe, expect, it } from 'vitest';
import type { ConnectionInit, ConnectionSocket, StreamSpec } from 'dsh-invest';
import { klineShareStream } from '../src/host/stream.ts';
import { auth } from './helpers.ts';

class FakeSocket implements ConnectionSocket {
  readonly sent: string[] = [];
  private open?: () => void;
  private message?: (data: string) => void;
  private closeHandler?: () => void;
  private error?: (error: unknown) => void;
  onOpen(handler: () => void): void { this.open = handler; }
  onMessage(handler: (data: string) => void): void { this.message = handler; }
  onClose(handler: () => void): void { this.closeHandler = handler; }
  onError(handler: (error: unknown) => void): void { this.error = handler; }
  send(data: string): void { this.sent.push(data); }
  close(): void { this.closeHandler?.(); }
  emitOpen(): void { this.open?.(); }
  emitMessage(data: unknown): void { this.message?.(JSON.stringify(data)); }
  emitError(error: unknown): void { this.error?.(error); }
}

const spec: StreamSpec = {
  key: 'k',
  channel: 'ticker',
  series: { venue: 'klineshare', family: 'stock', symbol: '600519.SS', timeframe: '1m' },
};

describe('klineshare stream', () => {
  it('订阅个股 tick，转换价格与涨跌幅', async () => {
    const socket = new FakeSocket();
    const driver = await klineShareStream(auth).connect({
      connKey: 'k', specs: [spec], openSocket: () => socket,
    } as unknown as ConnectionInit);
    const iterator = driver.frames[Symbol.asyncIterator]();
    socket.emitOpen();
    expect(socket.sent[0]).toContain('600519.SS');
    socket.emitMessage({ type: 'ready' });
    await driver.ready;
    socket.emitMessage({ type: 'tick', symbol: '600519.SS', c: 100, o: 90, h: 101, l: 89, pc: 90, v: 10, to: 1000, t: 1767571200000 });
    const frame = await iterator.next();
    expect(frame.value).toMatchObject({
      kind: 'frame', key: 'k',
      payload: { last: 100, open: 90, high: 101, low: 89, prevClose: 90, changePct: 100 / 9 },
    });
    await driver.close();
  });
});
