// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 共享实时订阅:同一个 (root, venue, market, ticker, timeframe) 只允许一条上游订阅。
 *
 * @module tests/host/feed/live-registry
 */

import { describe, expect, it } from 'vitest';
import { createLiveRegistry } from '../../../src/host/feed/live-registry.ts';
import type { LiveBarEvent } from '../../../src/host/feed/live.ts';

const KEY = { root: '/ws', venue: 'binance', ticker: 'BTCUSDT', timeframe: '1' } as const;

/** 一个记下 subscribe/stop 的假实时源。 */
function fakeSource() {
  const calls: Array<{ query: { ticker: string; market?: string }; stopped: boolean }> = [];
  const listeners: Array<(event: LiveBarEvent) => void> = [];
  const source = {
    subscribe: (query: { ticker: string; market?: string }, onBar: (event: LiveBarEvent) => void) => {
      const record = { query, stopped: false };
      calls.push(record);
      listeners.push(onBar);
      return { transport: () => 'websocket', stop: () => { record.stopped = true; } };
    },
  };
  const emit = (event: LiveBarEvent): void => { for (const listener of listeners) listener(event); };
  return { calls, source, emit };
}

describe('live registry', () => {
  it('同一个 key 的两个订阅者只打一次上游', () => {
    const { calls, source } = fakeSource();
    const registry = createLiveRegistry({ liveFor: () => source });
    const first = registry.subscribe(KEY, () => {});
    const second = registry.subscribe(KEY, () => {});
    expect(calls).toHaveLength(1);
    expect(registry.stats()).toEqual({ keys: 1, listeners: 2 });
    first.stop();
    second.stop();
    registry.stop();
  });

  it('同一 ticker 的不同市场分开(现货与永续是两条上游)', () => {
    const { calls, source } = fakeSource();
    const registry = createLiveRegistry({ liveFor: () => source });
    registry.subscribe({ ...KEY, ticker: 'NVDAUSDT', market: 'spot' }, () => {});
    registry.subscribe({ ...KEY, ticker: 'NVDAUSDT', market: 'linear-usdt' }, () => {});
    expect(calls).toHaveLength(2);
    expect(calls[0]?.query.market).toBe('spot');
    expect(calls[1]?.query.market).toBe('linear-usdt');
    registry.stop();
  });

  it('不同 root 的同一条序列分开(代理/数据源可以不同)', () => {
    const { calls, source } = fakeSource();
    const registry = createLiveRegistry({ liveFor: () => source });
    registry.subscribe(KEY, () => {});
    registry.subscribe({ ...KEY, root: '/other' }, () => {});
    expect(calls).toHaveLength(2);
    registry.stop();
  });

  it('每个订阅者都会收到推送;一个订阅者抛错不影响另一个', () => {
    const { source, emit } = fakeSource();
    const registry = createLiveRegistry({ liveFor: () => source });
    const seen: number[] = [];
    registry.subscribe(KEY, () => { throw new Error('boom'); });
    registry.subscribe(KEY, (event) => { seen.push(event.bar.close); });
    emit({ bar: { time: 10, open: 1, high: 2, low: 0.5, close: 1.5 }, closed: false, transport: 'websocket' });
    expect(seen).toEqual([1.5]);
    registry.stop();
  });

  it('last() 给最近一帧,新订阅者能立刻读到', () => {
    const { source, emit } = fakeSource();
    const registry = createLiveRegistry({ liveFor: () => source });
    registry.subscribe(KEY, () => {});
    expect(registry.last(KEY)).toBeUndefined();
    emit({ bar: { time: 10, open: 1, high: 2, low: 0.5, close: 1.5 }, closed: false, transport: 'websocket' });
    expect(registry.last(KEY)?.bar.close).toBe(1.5);
    registry.stop();
  });

  it('最后一个订阅者走后上游被停掉;宽限期内回来则复用', async () => {
    const { calls, source } = fakeSource();
    const registry = createLiveRegistry({ liveFor: () => source, idleGraceMs: 10 });
    const first = registry.subscribe(KEY, () => {});
    first.stop();
    // 宽限期内重新订阅:还是那一条上游。
    const second = registry.subscribe(KEY, () => {});
    expect(calls).toHaveLength(1);
    second.stop();
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    expect(calls[0]?.stopped).toBe(true);
    expect(registry.stats()).toEqual({ keys: 0, listeners: 0 });
    registry.stop();
  });
});

describe('session 在实时注册表里', () => {
  it('regular 与 extended 各一条上游，session 原样传给实时源', () => {
    const { calls, source } = fakeSource();
    const registry = createLiveRegistry({ liveFor: () => source });
    registry.subscribe({ ...KEY, session: 'regular' }, () => {});
    registry.subscribe({ ...KEY, session: 'extended' }, () => {});
    expect(calls).toHaveLength(2);
    expect(calls[1]?.query).toMatchObject({ session: 'extended' });
    registry.stop();
  });
});
