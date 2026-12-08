/**
 * 腾讯 K 线推送：订阅面就是一条轮询连接，帧只在内容变了时发。
 *
 * 判据是行为：首发、去重、按周期读、休市降频、退订停表。
 * @module tests/bars-stream
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Bar, ConnectionInit, HistoryFacet, StreamSpec } from 'dsh-invest';
import { createTencentBarsStream } from '../src/host/bars-stream.ts';
import { createTencentStream } from '../src/host/stream.ts';

function spec(timeframe = '1m'): StreamSpec {
  return {
    key: `tencent\u0000tencent\u0000stock\u0000600519\u0000${timeframe}\u0000bars`,
    series: { venue: 'tencent', family: 'stock', symbol: '600519', timeframe },
    channel: 'bars',
    session: 'regular',
    workspace: '/ws',
  } as StreamSpec;
}

function init(specs: readonly StreamSpec[]): ConnectionInit {
  return {
    connKey: `tencent#bars#600519#${specs[0]!.series.timeframe}`,
    venue: 'tencent',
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

async function firstFrame(facet: ReturnType<typeof createTencentBarsStream>, tf = '1m') {
  const driver = await facet.connect(init([spec(tf)]));
  const iterator = driver.frames[Symbol.asyncIterator]();
  return { driver, iterator };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('tencent K 线 stream', () => {
  test('声明 bars 通道与历史周期，connKey 含周期', () => {
    const facet = createTencentBarsStream({ history: history(() => []) });
    expect(facet.caps.channels).toContain('bars');
    expect(facet.caps.timeframes).toEqual(['1m', '5m', '1d']);
    expect(facet.caps.connKey(spec('1m'))).toBe('tencent#bars#600519#1m');
    expect(facet.caps.connKey(spec('1d'))).toBe('tencent#bars#600519#1d');
  });

  test('首帧是图表要的形态（time 而不是 eventTime）', async () => {
    const facet = createTencentBarsStream({ history: history(() => [bar(60_000, 10)]) });
    const { driver, iterator } = await firstFrame(facet);
    const frame = await iterator.next();
    expect(frame.value).toMatchObject({
      kind: 'frame',
      key: spec().key,
      payload: { time: 60_000, open: 10, high: 10, low: 10, close: 10, volume: 10 },
    });
    await driver.close();
  });

  test('K 线没变就不发帧，变了才发', async () => {
    vi.useFakeTimers();
    let bars: readonly Bar[] = [bar(60_000, 10)];
    const facet = createTencentBarsStream({ history: history(() => bars) });
    const { driver, iterator } = await firstFrame(facet);
    await iterator.next();

    await vi.advanceTimersByTimeAsync(5_000);
    bars = [bar(60_000, 11), bar(120_000, 11)];
    await vi.advanceTimersByTimeAsync(5_000);

    // 先补发定稿的上一根，再发新的一根。
    const settled = await iterator.next();
    expect(settled.value).toMatchObject({ kind: 'frame', payload: { time: 60_000, close: 11 } });
    const opened = await iterator.next();
    expect(opened.value).toMatchObject({ kind: 'frame', payload: { time: 120_000, close: 11 } });
    await driver.close();
  });

  test('1d 按 60s 读一枪，休市后降到 5 分钟', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const facet = createTencentBarsStream({
      intervals: { '1d': 60_000 },
      history: {
        caps: { timeframes: ['1d'], pageSize: 100, adjust: ['none'], notCoveredStatus: [] },
        async fetch() {
          calls += 1;
          return { bars: [bar(86_400_000, 10)] };
        },
      },
    });
    const { driver } = await firstFrame(facet, '1d');
    expect(calls).toBe(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(2);

    // 内容不变：满 5 分钟后按休市节奏读。
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const idleCalls = calls;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(idleCalls);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(calls).toBe(idleCalls + 1);
    await driver.close();
  });

  test('退订后不再读上游', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const facet = createTencentBarsStream({
      history: {
        caps: { timeframes: ['1m'], pageSize: 100, adjust: ['qfq'], notCoveredStatus: [] },
        async fetch() {
          calls += 1;
          return { bars: [bar(60_000, 10)] };
        },
      },
    });
    const driver = await facet.connect(init([spec()]));
    driver.unsubscribe!(spec());
    const before = calls;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(before);
    await driver.close();
  });

  test('合成切面把 bars 连接交给 bars 驱动', async () => {
    const facet = createTencentStream({ history: history(() => [bar(60_000, 10)]) });
    expect(facet.caps.channels).toEqual(['bars', 'ticker', 'orderbook', 'trades']);
    expect(facet.caps.timeframes).toEqual(['1m', '5m', '1d']);
    expect(facet.caps.connKey(spec('1d'))).toBe('tencent#bars#600519#1d');

    const driver = await facet.connect(init([spec()]));
    const frame = await driver.frames[Symbol.asyncIterator]().next();
    expect(frame.value).toMatchObject({ kind: 'frame', payload: { time: 60_000, close: 10 } });
    await driver.close();
  });

  test('上游说没有这个周期时，订阅以 not-covered 失败', async () => {
    const facet = createTencentBarsStream({
      history: {
        caps: { timeframes: ['1d'], pageSize: 100, adjust: ['none'], notCoveredStatus: [] },
        async fetch() {
          throw Object.assign(new Error('没有分钟线'), { code: 'not-covered' });
        },
      },
    });
    await expect(facet.connect(init([spec('1d')]))).rejects.toMatchObject({ code: 'not-covered' });
  });
});
