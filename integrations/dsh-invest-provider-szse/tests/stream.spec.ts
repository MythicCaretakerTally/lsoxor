// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 深交所 K 线推送：一条按 (标的, 周期) 分开的轮询连接，内容不变不发帧。
 * @module tests/stream
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Bar, ConnectionInit, HistoryFacet, StreamSpec } from 'dsh-invest';
import { createSzseStream } from '../src/host/stream.ts';

function spec(timeframe = '1d'): StreamSpec {
  return {
    key: `szse\u0000szse\u0000etf\u0000510300\u0000${timeframe}\u0000bars`,
    series: { venue: 'szse', family: 'etf', symbol: '510300', timeframe },
    channel: 'bars',
    session: 'regular',
    workspace: '/ws',
  } as StreamSpec;
}

function init(specs: readonly StreamSpec[]): ConnectionInit {
  return {
    connKey: `szse#bars#510300#${specs[0]!.series.timeframe}`,
    venue: 'szse',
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
    caps: { timeframes: ['1d', '1w', '1M'], pageSize: 5000, adjust: ['none'], notCoveredStatus: [] },
    async fetch() {
      if (fail !== undefined) throw fail();
      return { bars: bars() };
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('szse K 线 stream', () => {
  test('caps 与 connKey', () => {
    const facet = createSzseStream({ history: history(() => []) });
    expect(facet.caps.channels).toEqual(['bars']);
    expect(facet.caps.timeframes).toEqual(['1d', '1w', '1M']);
    expect(facet.caps.connKey(spec('1d'))).toBe('szse#bars#510300#1d');
    expect(facet.caps.connKey(spec('1M'))).toBe('szse#bars#510300#1M');
  });

  test('首帧是图表形态，内容不变不重发', async () => {
    vi.useFakeTimers();
    const facet = createSzseStream({
      history: history(() => [bar(86_400_000, 4.151)]),
      activeIntervalMs: 1_000,
    });
    const driver = await facet.connect(init([spec()]));
    const iterator = driver.frames[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value).toMatchObject({
      kind: 'frame',
      key: spec().key,
      payload: { time: 86_400_000, close: 4.151, volume: 10 },
    });

    await vi.advanceTimersByTimeAsync(1_000);
    const raced = await Promise.race([iterator.next(), Promise.resolve('pending' as const)]);
    expect(raced).toBe('pending');
    await driver.close();
  });

  test('上游说没有这条 K 线时订阅以 not-covered 失败', async () => {
    const facet = createSzseStream({
      history: history(() => [], () => Object.assign(new Error('404'), { code: 'not-covered' })),
    });
    await expect(facet.connect(init([spec()]))).rejects.toMatchObject({ code: 'not-covered' });
  });

  test('退订后不再读上游', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const facet = createSzseStream({
      activeIntervalMs: 1_000,
      history: {
        caps: { timeframes: ['1d'], pageSize: 5000, adjust: ['none'], notCoveredStatus: [] },
        async fetch() {
          calls += 1;
          return { bars: [bar(86_400_000, 4.151)] };
        },
      },
    });
    const driver = await facet.connect(init([spec()]));
    driver.unsubscribe!(spec());
    const before = calls;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toBe(before);
    await driver.close();
  });
});
