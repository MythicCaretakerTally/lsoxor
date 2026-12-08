/**
 * `sina.cn` 的 stream：ticker WS 字段 + bars 轮询帧。
 */

import { describe, expect, it } from 'vitest';
import type { ConnectionInit, ConnectionSocket, HistoryFacet, Resolution, StreamFrame, StreamSpec } from 'dsh-invest';
import { createSinaStockStream } from '../src/host/stock-stream.ts';

function spec(channel: 'ticker' | 'bars'): StreamSpec {
  return {
    key: `k-${channel}`,
    series: { venue: 'sina.cn', family: 'stock', symbol: 'sh600519', timeframe: '1' as Resolution },
    channel,
  };
}

function init(specs: StreamSpec[], extras: Partial<ConnectionInit> = {}): ConnectionInit {
  return {
    connKey: 'sina.cn#x',
    specs,
    port: {} as ConnectionInit['port'],
    signal: new AbortController().signal,
    ...extras,
  };
}

function fakeSocket() {
  let open: (() => void) | undefined;
  let message: ((text: string) => void) | undefined;
  const socket: ConnectionSocket = {
    onOpen(handler) { open = handler; },
    send() { /* no-op */ },
    close() { /* no-op */ },
    onMessage(handler) { message = handler; },
    onClose() { /* no-op */ },
    onError() { /* no-op */ },
  };
  return {
    socket,
    open: () => open?.(),
    emit: (text: string) => message?.(text),
  };
}

function fieldsOf(values: string[]): string {
  const base = Array.from({ length: 32 }, () => '0');
  values.forEach((value, index) => { base[index] = value; });
  return base.join(',');
}

const TICKER_TEXT = `sh600519=${fieldsOf([
  'Moutai', '1477.070', '1485.000', '1513.000', '1518.000', '1477.070', '0', '0', '5751546', '8640000000',
].concat(Array.from({ length: 20 }, () => '0')).concat(['2026-12-04', '15:00:00']))}`;

describe('sina.cn stock stream', () => {
  it('caps：bars + ticker，1m', () => {
    const stream = createSinaStockStream();
    expect(stream.caps.channels).toEqual(['bars', 'ticker']);
    expect(stream.caps.timeframes).toEqual(['1m']);
    expect(stream.caps.push).toBeUndefined();
  });

  it('ticker：WS 帧 → StreamTicker', async () => {
    const fake = fakeSocket();
    const stream = createSinaStockStream();
    const driver = await stream.connect(init([spec('ticker')], {
      openSocket: async () => fake.socket,
    }));
    fake.open();
    await driver.ready;
    fake.emit(TICKER_TEXT);
    const iterator = driver.frames[Symbol.asyncIterator]();
    const frame = await iterator.next();
    expect(frame.done).toBe(false);
    expect((frame.value as Extract<StreamFrame, { kind: 'frame' }>).payload).toMatchObject({
      last: 1513,
      prevClose: 1485,
      baseVolume: 5751546,
      quoteVolume: 8640000000,
    });
    await driver.close();
  });

  it('bars：轮询 history 的 1m，amount → quoteVolume', async () => {
    const bar = { eventTime: 1000, open: 10, high: 11, low: 9, close: 10.5, volume: 100, amount: 1050 };
    const history = {
      caps: { timeframes: ['1m'], pageSize: 10, adjust: ['none'] },
      async fetch() { return { bars: [bar] }; },
    } as unknown as HistoryFacet;
    const stream = createSinaStockStream({ history, barsIntervalMs: 60_000 });
    const driver = await stream.connect(init([spec('bars')]));
    const iterator = driver.frames[Symbol.asyncIterator]();
    const frame = await iterator.next();
    expect((frame.value as Extract<StreamFrame, { kind: 'frame' }>).payload).toEqual({
      time: 1000, open: 10, high: 11, low: 9, close: 10.5, volume: 100, quoteVolume: 1050,
    });
    await driver.close();
  });
});
