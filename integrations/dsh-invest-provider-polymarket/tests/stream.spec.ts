// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ConnectionInit, StreamSpec } from 'dsh-invest';
import { createPolymarketStream } from '../src/host/stream.ts';

class FakeSocket {
  readonly sent: unknown[] = [];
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
  message(data: unknown): void { this.messageHandler?.(JSON.stringify(data)); }
  error(error: unknown): void { this.errorHandler?.(error); }
}

function spec(channel: 'orderbook' | 'trades', symbol = '559652'): StreamSpec {
  return {
    key: `${channel}:${symbol}`,
    series: { venue: 'polymarket', family: 'prediction', symbol, timeframe: '1m' },
    channel,
  };
}

function init(specs: readonly StreamSpec[], socket: FakeSocket): ConnectionInit {
  return {
    connKey: 'polymarket',
    venue: 'polymarket',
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

const resolver = {
  resolve: async () => ({
    marketId: '559652',
    outcomeIndex: 0,
    tokenId: 'TOKEN',
    outcome: 'Yes',
    metadata: { marketId: '559652', tokens: ['TOKEN'], outcomes: ['Yes'], prices: [0.5] },
  }),
} as never;

describe('Polymarket 公开行情', () => {
  it('订阅 token id，book / price_change 维护盘口', async () => {
    const socket = new FakeSocket();
    const driver = await createPolymarketStream({ resolver, wsUrl: 'wss://test' }).connect(init([spec('orderbook')], socket));
    socket.open();
    await driver.ready;
    expect(socket.sent[0]).toBe(JSON.stringify({ type: 'market', assets_ids: ['TOKEN'], custom_feature_enabled: true }));

    const iterator = driver.frames[Symbol.asyncIterator]();
    socket.message({
      event_type: 'book',
      asset_id: 'TOKEN',
      bids: [{ price: '.48', size: '30' }, { price: '.49', size: '10' }],
      asks: [{ price: '.52', size: '25' }],
      timestamp: '123456789000',
    });
    expect(await nextFrame(iterator)).toMatchObject({
      key: 'orderbook:559652',
      payload: {
        bids: [{ price: 0.49, volume: 10 }, { price: 0.48, volume: 30 }],
        asks: [{ price: 0.52, volume: 25 }],
        asOf: 123456789000,
      },
    });

    socket.message({
      event_type: 'price_change',
      price_changes: [
        { asset_id: 'OTHER', price: '.55', size: '99', side: 'BUY' },
        { asset_id: 'TOKEN', price: '.49', size: '0', side: 'BUY' },
        { asset_id: 'TOKEN', price: '.50', size: '5', side: 'BUY' },
        { asset_id: 'TOKEN', price: '.53', size: '7', side: 'SELL' },
      ],
      timestamp: 123456789001,
    });
    expect(await nextFrame(iterator)).toMatchObject({
      payload: {
        bids: [{ price: 0.5, volume: 5 }, { price: 0.48, volume: 30 }],
        asks: [{ price: 0.52, volume: 25 }, { price: 0.53, volume: 7 }],
      },
    });
    await driver.close();
  });

  it('last_trade_price 映射成成交', async () => {
    const socket = new FakeSocket();
    const driver = await createPolymarketStream({ resolver, wsUrl: 'wss://test' }).connect(init([spec('trades')], socket));
    socket.open();
    await driver.ready;
    const iterator = driver.frames[Symbol.asyncIterator]();
    socket.message({ event_type: 'last_trade_price', asset_id: 'OTHER', price: '.31', size: '99', side: 'SELL' });
    socket.message({ event_type: 'last_trade_price', asset_id: 'TOKEN', price: '.57', size: '10', side: 'BUY', timestamp: '123456789000' });
    expect(await nextFrame(iterator)).toMatchObject({
      key: 'trades:559652',
      payload: { price: 0.57, amount: 10, side: 'buy', timestamp: 123456789000 },
    });
    await driver.close();
  });

  it('找不到市场时显式 not-covered', async () => {
    const socket = new FakeSocket();
    const missing = { resolve: async () => undefined } as never;
    await expect(createPolymarketStream({ resolver: missing, wsUrl: 'wss://test' }).connect(init([spec('orderbook')], socket)))
      .rejects.toMatchObject({ code: 'not-covered' });
  });
});
