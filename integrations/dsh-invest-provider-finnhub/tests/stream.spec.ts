// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finnhubTradesFacet } from '../src/host/stream.ts';
import { envAuth, openGate, portOf } from './helpers.ts';

afterEach(() => vi.useRealTimers());

function socketOf() {
  let onOpen: (() => void) | undefined;
  let onMessage: ((data: string) => void) | undefined;
  let onClose: (() => void) | undefined;
  let onError: ((error: unknown) => void) | undefined;
  const sent: string[] = [];
  let closed = false;
  return {
    sent,
    get closed() { return closed; },
    socket: {
      onOpen(handler: () => void) { onOpen = handler; },
      onMessage(handler: (data: string) => void) { onMessage = handler; },
      onClose(handler: () => void) { onClose = handler; },
      onError(handler: (error: unknown) => void) { onError = handler; },
      send(data: string) { sent.push(data); },
      close() { closed = true; },
    },
    open() { onOpen?.(); },
    message(data: unknown) { onMessage?.(JSON.stringify(data)); },
    fail(error: unknown) { onError?.(error); },
    end() { onClose?.(); },
  };
}

const spec = (key: string, symbol: string) => ({
  key,
  series: { venue: 'finnhub', family: 'stock' as const, symbol, timeframe: '1m' as const },
  channel: 'trades' as const,
});

const connect = async (fake: ReturnType<typeof socketOf>, specs = [spec('a', 'AAPL')]) => {
  const facet = finnhubTradesFacet({ auth: envAuth('k'), markets: ['stock'] });
  const driver = await facet.connect({
    connKey: 'finnhub#trades',
    specs,
    port: portOf(() => ({ status: 500, body: {} })).port,
    signal: new AbortController().signal,
    openSocket: async () => fake.socket,
  } as never);
  return { facet, driver };
};

describe('trades 推送', () => {
  it('caps 与 connKey', () => {
    const facet = finnhubTradesFacet({ auth: envAuth('k'), markets: ['stock'] });
    expect(facet.caps.channels).toEqual(['trades']);
    expect(facet.caps.unwatch).toBe(true);
    expect(facet.caps.connKey(spec('a', 'AAPL'))).toBe('finnhub#trades');
  });

  it('连上后按 spec 订阅，trade 帧映射成 StreamTrade', async () => {
    const fake = socketOf();
    const { driver } = await connect(fake);
    fake.open();
    await driver.ready;
    expect(fake.sent[0]).toBe(JSON.stringify({ type: 'subscribe', symbol: 'AAPL' }));

    const iterator = driver.frames[Symbol.asyncIterator]();
    expect((await iterator.next()).value).toEqual({ kind: 'status', state: 'live' });
    fake.message({ type: 'trade', data: [{ s: 'AAPL', p: 101.5, t: 1790000000000, v: 3 }] });
    const frame = await iterator.next();
    expect(frame.value).toEqual({
      kind: 'frame',
      key: 'a',
      payload: { price: 101.5, amount: 3, timestamp: 1790000000000 },
    });
  });

  it('退订、心跳与 close 后不再产帧', async () => {
    vi.useFakeTimers();
    const fake = socketOf();
    const { driver } = await connect(fake);
    fake.open();
    await driver.ready;
    vi.advanceTimersByTime(30_000);
    expect(fake.sent).toContain(JSON.stringify({ type: 'ping' }));

    driver.unsubscribe?.(spec('a', 'AAPL'));
    expect(fake.sent).toContain(JSON.stringify({ type: 'unsubscribe', symbol: 'AAPL' }));

    const iterator = driver.frames[Symbol.asyncIterator]();
    await driver.close();
    expect(fake.closed).toBe(true);
    expect((await iterator.next()).done).toBe(true);
  });

  it('缺 Key 时不建连', async () => {
    const facet = finnhubTradesFacet({ auth: envAuth(undefined), markets: ['stock'] });
    await expect(facet.connect({
      connKey: 'finnhub#trades',
      specs: [spec('a', 'AAPL')],
      port: portOf(() => ({ status: 500, body: {} })).port,
      signal: new AbortController().signal,
      openSocket: async () => socketOf().socket,
    } as never)).rejects.toThrow(/FINNHUB_API_KEY/);
  });
});
