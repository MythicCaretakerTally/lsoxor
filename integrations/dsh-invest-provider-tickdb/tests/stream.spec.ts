import { describe, expect, it } from 'vitest';
import type { ConnectionInit, ConnectionSocket, StreamSpec } from 'dsh-invest';
import { tickDbStream } from '../src/host/stream.ts';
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
}

const spec: StreamSpec = {
  key: 'k',
  channel: 'ticker',
  series: { venue: 'tickdb', family: 'stock', symbol: '600519.SH', timeframe: '1m' },
};

describe('tickdb stream', () => {
  it('按标的订阅 ticker，只转发本连接关心的标的', async () => {
    const socket = new FakeSocket();
    const driver = await tickDbStream(auth).connect({
      connKey: 'k', specs: [spec], openSocket: () => socket,
    } as unknown as ConnectionInit);
    const iterator = driver.frames[Symbol.asyncIterator]();
    socket.emitOpen();
    await driver.ready;
    expect(socket.sent[0]).toContain('600519.SH');
    socket.emitMessage([
      { cmd: 'ticker', data: { symbol: '600519.SH', last_price: '1300', timestamp: 1767571200000 } },
      { cmd: 'ticker', data: { symbol: '000001.SZ', last_price: '12' } },
    ]);
    const frame = await iterator.next();
    expect(frame.value).toMatchObject({ kind: 'frame', key: 'k', payload: { last: 1300 } });
    await driver.close();
  });
});
