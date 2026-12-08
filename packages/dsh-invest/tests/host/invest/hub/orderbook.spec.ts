// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createInvestHub } from '../../../../src/host/invest/hub/index.ts';
import type { StreamFrame, StreamRequest } from '../../../../src/shared/invest/stream.ts';

function queueOf() {
  const pending: StreamFrame[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  const frames = (async function* () {
    for (;;) {
      if (pending.length === 0) {
        if (ended) return;
        await new Promise<void>((resolve) => { wake = resolve; });
        continue;
      }
      yield pending.shift()!;
    }
  })();
  return {
    frames,
    push(frame: StreamFrame) { pending.push(frame); wake?.(); wake = undefined; },
    end() { ended = true; wake?.(); wake = undefined; },
  };
}

const request = (timeframe: string): StreamRequest => ({
  series: { venue: 'x', family: 'spot', symbol: 'BTCUSDT', timeframe: timeframe as StreamRequest['series']['timeframe'] },
  channel: 'orderbook',
});

describe('InvestHub 的 orderbook', () => {
  it('周期不进 topic 键：1m 与 5m 共用一条上游、两个 sink 都收帧', async () => {
    const queue = queueOf();
    const driver = {
      ready: Promise.resolve(),
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      frames: queue.frames,
      close: vi.fn(async () => { queue.end(); }),
    };
    const facet = {
      caps: { channels: ['orderbook'] as const, markets: ['spot'], unwatch: true, connKey: () => 'x#depth' },
      connect: vi.fn(async () => driver),
    };
    const hub = createInvestHub({
      streamOf: (venue) => (venue === 'x' ? facet : undefined),
      port: {} as never,
      schedule: () => () => {},
    });

    const one: unknown[] = [];
    const five: unknown[] = [];
    const a = await hub.subscribe('x', request('1m'), { push: (frame) => { one.push(frame); } });
    const b = await hub.subscribe('x', request('5m'), { push: (frame) => { five.push(frame); } });

    expect(a.key).toBe(b.key);
    expect(facet.connect).toHaveBeenCalledTimes(1);
    expect(driver.subscribe).toHaveBeenCalledTimes(1);

    queue.push({ kind: 'frame', key: a.key, payload: { bids: [], asks: [] } });
    await vi.waitFor(() => expect(one).toEqual([{ payload: { bids: [], asks: [] } }]));
    expect(five).toEqual([{ payload: { bids: [], asks: [] } }]);

    a.stop();
    b.stop();
    await hub.dispose();
  });
});
