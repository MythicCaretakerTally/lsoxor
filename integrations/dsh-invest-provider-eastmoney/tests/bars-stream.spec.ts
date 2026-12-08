// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 东财 K 线推送：订阅面就是一条轮询连接，帧只在内容变了时发。
 * @module tests/bars-stream
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Bar, ConnectionInit, HistoryFacet, StreamSpec } from 'dsh-invest';
import { createEastmoneyBarsStream } from '../src/host/bars-stream.ts';
import { createEastmoneyStream } from '../src/host/stream.ts';

function spec(timeframe = '1m', ticker = '600519'): StreamSpec {
  return {
    key: `eastmoney.sh.stock\u0000eastmoney.sh.stock\u0000stock\u0000${ticker}\u0000${timeframe}\u0000bars`,
    series: { venue: 'eastmoney.sh.stock', family: 'stock', symbol: ticker, timeframe },
    channel: 'bars',
    session: 'regular',
    workspace: '/ws',
  } as StreamSpec;
}

function init(specs: readonly StreamSpec[]): ConnectionInit {
  return {
    connKey: `eastmoney.sh.stock#bars#600519#${specs[0]!.series.timeframe}`,
    venue: 'eastmoney.sh.stock',
    specs,
    port: { fetchJson: vi.fn() } as unknown as ConnectionInit['port'],
    signal: new AbortController().signal,
  };
}

function bar(time: number, close: number): Bar {
  return { eventTime: time as Bar['eventTime'], open: close, high: close, low: close, close, volume: 10 };
}

function history(bars: () => readonly Bar[], fail?: () => Error): HistoryFacet {
  return {
    caps: { timeframes: ['1m', '5m', '1d'], pageSize: 100, adjust: ['qfq'], notCoveredStatus: [] },
    async fetch() {
      if (fail !== undefined) throw fail();
      return { bars: bars() };
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('eastmoney K 线 stream', () => {
  test('声明 bars 通道与历史周期，connKey 含周期', () => {
    const facet = createEastmoneyBarsStream({ history: history(() => []) });
    expect(facet.caps.channels).toContain('bars');
    expect(facet.caps.timeframes).toEqual(['1m', '5m', '1d']);
    expect(facet.caps.connKey(spec('1m'))).toBe('eastmoney.sh.stock#bars#600519#1m');
    expect(facet.caps.connKey(spec('1d'))).toBe('eastmoney.sh.stock#bars#600519#1d');
  });

  test('首帧是图表要的形态，内容不变不重发', async () => {
    vi.useFakeTimers();
    const facet = createEastmoneyBarsStream({ history: history(() => [bar(60_000, 10)]) });
    const driver = await facet.connect(init([spec()]));
    const iterator = driver.frames[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value).toMatchObject({
      kind: 'frame',
      key: spec().key,
      payload: { time: 60_000, close: 10, volume: 10 },
    });

    let next: Promise<IteratorResult<unknown>> | undefined;
    await vi.advanceTimersByTimeAsync(5_000);
    next = iterator.next();
    await vi.advanceTimersByTimeAsync(5_000);
    // 没有变化：只有一根帧，迭代器仍挂着。
    const raced = await Promise.race([next, Promise.resolve('pending' as const)]);
    expect(raced).toBe('pending');
    await driver.close();
  });

  test('合成切面把 bars 连接交给 bars 驱动', async () => {
    const facet = createEastmoneyStream({ history: history(() => [bar(60_000, 10)]) });
    expect(facet.caps.channels).toEqual(['bars', 'ticker', 'orderbook']);
    expect(facet.caps.timeframes).toEqual(['1m', '5m', '1d']);
    expect(facet.caps.connKey(spec('1d'))).toBe('eastmoney.sh.stock#bars#600519#1d');

    const driver = await facet.connect(init([spec()]));
    const frame = await driver.frames[Symbol.asyncIterator]().next();
    expect(frame.value).toMatchObject({ kind: 'frame', payload: { time: 60_000, close: 10 } });
    await driver.close();
  });

  test('上游说没有这个周期时，订阅以 not-covered 失败', async () => {
    const facet = createEastmoneyBarsStream({
      history: history(() => [], () => Object.assign(new Error('没有分钟线'), { code: 'not-covered' })),
    });
    await expect(facet.connect(init([spec('1d')]))).rejects.toMatchObject({ code: 'not-covered' });
  });
});
