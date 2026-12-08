// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { ConnectionInit, ProviderCredentials, StreamSpec } from 'dsh-invest';
import { createBinancePrivateStream } from '../src/host/private-stream.ts';

class FakeSocket {
  private openHandler: (() => void) | undefined;
  private messageHandler: ((data: string) => void) | undefined;
  private closeHandler: (() => void) | undefined;
  private errorHandler: ((error: unknown) => void) | undefined;
  onOpen(handler: () => void): void { this.openHandler = handler; }
  onMessage(handler: (data: string) => void): void { this.messageHandler = handler; }
  onClose(handler: () => void): void { this.closeHandler = handler; }
  onError(handler: (error: unknown) => void): void { this.errorHandler = handler; }
  send(): void {}
  close(): void { this.closeHandler?.(); }
  open(): void { this.openHandler?.(); }
  message(data: unknown): void { this.messageHandler?.(JSON.stringify(data)); }
  error(error: unknown): void { this.errorHandler?.(error); }
}

function spec(channel: StreamSpec['channel'], symbol = 'BTCUSDT'): StreamSpec {
  return {
    key: `${channel}:${symbol}`,
    series: { venue: 'binance', family: 'perp', contract: { margin: 'linear', settle: 'USDT' }, symbol, timeframe: '1m' },
    channel,
    credentialRef: 'conn-1',
  };
}

function init(specs: readonly StreamSpec[], socket: FakeSocket, port = {
  fetchJson: async () => ({ status: 200, body: { listenKey: 'LISTEN' } }),
}): ConnectionInit {
  return {
    connKey: 'binance#private',
    venue: 'binance',
    specs,
    port,
    signal: new AbortController().signal,
    openSocket: async () => socket,
  };
}

const credentials: ProviderCredentials = {
  read: vi.fn(async () => ({ apiKey: 'key', apiSecret: 'secret' })),
  write: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
};

async function nextFrame(iterator: AsyncIterator<unknown>): Promise<unknown> {
  const result = await Promise.race([
    iterator.next(),
    new Promise<never>((_resolve, reject) => setTimeout(() => { reject(new Error('等待帧超时')); }, 200)),
  ]);
  return result.value;
}

describe('Binance 私有流', () => {
  it('listenKey 建连；ACCOUNT_UPDATE / ORDER_TRADE_UPDATE 映射到四个通道', async () => {
    const socket = new FakeSocket();
    const seen: string[] = [];
    const driver = await createBinancePrivateStream({ credentials }).connect({
      ...init([spec('balance'), spec('positions'), spec('orders'), spec('myTrades')], socket),
      openSocket: async (url) => { seen.push(url); return socket; },
    });
    socket.open();
    await driver.ready;
    expect(seen[0]).toBe('wss://fstream.binance.com/private/ws/LISTEN');
    const iterator = driver.frames[Symbol.asyncIterator]();

    socket.message({
      e: 'ACCOUNT_UPDATE',
      E: 10,
      a: {
        B: [{ a: 'USDT', wb: '100' }],
        P: [{ s: 'BTCUSDT', pa: '-2', ep: '99', up: '1.5', leverage: '5' }],
      },
    });
    const balance = await nextFrame(iterator) as { key: string; payload: unknown };
    const position = await nextFrame(iterator) as { key: string; payload: unknown };
    expect(balance).toMatchObject({ key: 'balance:BTCUSDT', payload: { total: { USDT: 100 }, timestamp: 10 } });
    expect(position).toMatchObject({
      key: 'positions:BTCUSDT',
      payload: { symbol: 'BTCUSDT', side: 'short', contracts: 2, entryPrice: 99, unrealizedPnl: 1.5, leverage: 5, timestamp: 10 },
    });

    // ACCOUNT_UPDATE 的 B 只带变化的资产；balance 要保留上一帧的 USDT。
    socket.message({ e: 'ACCOUNT_UPDATE', E: 12, a: { B: [{ a: 'BTC', wb: '0.5' }], P: [] } });
    const merged = await nextFrame(iterator) as { key: string; payload: unknown };
    expect(merged).toMatchObject({ key: 'balance:BTCUSDT', payload: { total: { USDT: 100, BTC: 0.5 }, timestamp: 12 } });

    socket.message({
      e: 'ORDER_TRADE_UPDATE',
      E: 11,
      o: {
        i: 7, c: 'c1', s: 'BTCUSDT', S: 'BUY', o: 'LIMIT', q: '3', z: '1', p: '100', x: 'TRADE', X: 'PARTIALLY_FILLED', T: 11, t: 9, L: '101', l: '1',
      },
    });
    const order = await nextFrame(iterator) as { key: string; payload: unknown };
    const trade = await nextFrame(iterator) as { key: string; payload: unknown };
    expect(order).toMatchObject({
      key: 'orders:BTCUSDT',
      payload: { id: '7', clientOrderId: 'c1', symbol: 'BTCUSDT', side: 'buy', amount: 3, filled: 1, remaining: 2, status: 'PARTIALLY_FILLED' },
    });
    expect(trade).toMatchObject({
      key: 'myTrades:BTCUSDT',
      payload: { id: '9', orderId: '7', symbol: 'BTCUSDT', side: 'buy', price: 101, amount: 1, timestamp: 11 },
    });
    await driver.close();
  });

  it('凭据缺失/现货/非私有通道都拒绝', async () => {
    const missing: ProviderCredentials = {
      read: async () => undefined,
      write: async () => {},
      remove: async () => {},
    };
    await expect(createBinancePrivateStream({ credentials: missing }).connect(init([spec('balance')], new FakeSocket())))
      .rejects.toMatchObject({ code: 'forbidden' });

    const spot = {
      ...spec('balance'),
      series: { venue: 'binance', family: 'spot' as const, symbol: 'BTCUSDT', timeframe: '1m' as const },
    };
    await expect(createBinancePrivateStream({ credentials }).connect(init([spot], new FakeSocket())))
      .rejects.toMatchObject({ code: 'not-covered' });

    await expect(createBinancePrivateStream({ credentials }).connect(init([{ ...spec('balance'), channel: 'bars' }], new FakeSocket())))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});
