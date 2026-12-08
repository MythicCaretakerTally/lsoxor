// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Hub → 服务端盯盘的桥。
 *
 * 这里钉住的是一条很容易再犯的缺陷:Hub 的 topic 层发的是 `{ payload, closed? }`,
 * 而驱动的 `StreamFrame` 才带 `kind:'frame'`。桥若照驱动形状解帧,浏览器仍然正常
 * （它直接透传 payload），只有服务端盯盘会静默丢帧 —— 没有报错、没有状态变化。
 */

import { describe, expect, it } from 'vitest';

import { createManifestLive } from '../../../src/host/invest/live.ts';
import type { InvestRouter } from '../../../src/host/invest/router.ts';
import type { TopicSink } from '../../../src/host/invest/hub/topics.ts';

/** 一条只记录 sink、不建连接的假 Router.open。 */
function fakeOpen(): {
  open: InvestRouter['open'];
  sink: () => TopicSink<unknown>;
  query: () => Parameters<InvestRouter['open']>[0];
  stopped: () => boolean;
} {
  let captured: TopicSink<unknown> | undefined;
  let capturedQuery: Parameters<InvestRouter['open']>[0] | undefined;
  let stopped = false;
  const open: InvestRouter['open'] = (query, sink) => {
    captured = sink;
    capturedQuery = query;
    return Promise.resolve({ ok: true, data: { stop: () => { stopped = true; } }, asOf: 1 });
  };
  return {
    open,
    sink: () => {
      if (captured === undefined) throw new Error('Router 还没有收到订阅');
      return captured;
    },
    query: () => {
      if (capturedQuery === undefined) throw new Error('Router 还没有收到订阅');
      return capturedQuery;
    },
    stopped: () => stopped,
  };
}

const query = { venue: 'binance', ticker: 'BTCUSDT', timeframe: '1m' } as const;
const bar = { time: 1_700_000_000_000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 };

describe('manifest 盯盘桥', () => {
  it('消费 Router 的 {payload,closed} 信封，而不是驱动层的 kind:frame', async () => {
    const { open, sink } = fakeOpen();
    const live = createManifestLive({
      open,
    });
    const seen: unknown[] = [];
    const handle = live.subscribe(query, (event) => seen.push(event));
    await Promise.resolve();
    await Promise.resolve();

    sink().push?.({ payload: bar });
    sink().push?.({ payload: bar, closed: true });

    expect(seen).toHaveLength(2);
    expect(seen).toMatchObject([
      { bar, closed: false, transport: 'websocket' },
      { bar, closed: true, transport: 'websocket' },
    ]);
    handle.stop();
  });

  it('retrying 报 connecting、down 报 polling，状态只降不冒充', async () => {
    const { open, sink } = fakeOpen();
    const live = createManifestLive({
      open,
    });
    const events: { transport: string }[] = [];
    live.subscribe(query, (event) => events.push(event));
    await Promise.resolve();
    await Promise.resolve();

    const status = sink().status as (state: 'live' | 'retrying' | 'down') => void;
    status('retrying');
    sink().push?.({ payload: bar });
    status('live');
    sink().push?.({ payload: bar });
    status('down');
    sink().push?.({ payload: bar });

    expect(events.map((one) => one.transport)).toEqual(['connecting', 'websocket', 'polling']);
    expect(live.transports()[0]?.transport).toBe('polling');
  });

  it('Hub 拒绝时退回轮询源，transport 变成 polling 且 stop 会停掉 fallback', async () => {
    let fallbackStopped = false;
    const live = createManifestLive({
      open: async () => ({ ok: false, code: 'not-covered', message: '没有 WS' }),
      fallback: {
        subscribe: (q, onBar) => {
          // 轮询源立刻给一帧，证明消费者拿到的是同一条回调。
          onBar({ bar, closed: false, transport: 'polling' });
          return { query: q, transport: () => 'polling', stop: () => { fallbackStopped = true; } };
        },
      },
    });
    const seen: unknown[] = [];
    const handle = live.subscribe(query, (event) => seen.push(event));
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toMatchObject([{ bar, closed: false, transport: 'polling' }]);
    expect(live.transports()[0]?.transport).toBe('polling');
    handle.stop();
    expect(fallbackStopped).toBe(true);
  });

  it('query.session 原样透传给 Router.open（盯盘与浏览器看同一个时段）', async () => {
    const { open, query: seen } = fakeOpen();
    const live = createManifestLive({ open });
    const handle = live.subscribe({ ...query, session: 'extended' }, () => {});
    await Promise.resolve();
    await Promise.resolve();
    expect(seen()).toMatchObject({ venue: 'binance', ticker: 'BTCUSDT', session: 'extended' });
    handle.stop();
  });

  it('query.market 原样透传给 Router.open（多市场 venue 不丢市场轴）', async () => {
    const { open, query: seen } = fakeOpen();
    const live = createManifestLive({ open });
    const handle = live.subscribe({ ...query, ticker: 'NVDA/USDT:USDT', market: 'linear-usdt' }, () => {});
    await Promise.resolve();
    await Promise.resolve();
    expect(seen()).toMatchObject({ ticker: 'NVDA/USDT:USDT', market: 'linear-usdt' });
    handle.stop();
  });

  it('LiveBars 的 Vela 周期在进 Router 前翻成契约写法', async () => {
    const { open, query: seen } = fakeOpen();
    const live = createManifestLive({ open });
    const hourly = live.subscribe({ ...query, timeframe: '60' }, () => {});
    await Promise.resolve();
    await Promise.resolve();
    expect(seen().timeframe).toBe('1h');
    hourly.stop();

    const daily = live.subscribe({ ...query, timeframe: 'D' }, () => {});
    await Promise.resolve();
    await Promise.resolve();
    expect(seen().timeframe).toBe('1d');
    daily.stop();

    const literal = live.subscribe({ ...query, timeframe: '5m' }, () => {});
    await Promise.resolve();
    await Promise.resolve();
    expect(seen().timeframe).toBe('5m');
    literal.stop();
  });

  it('stop 之后不再把迟到的订阅留在 Hub 里', async () => {
    const { open, stopped } = fakeOpen();
    const live = createManifestLive({
      open,
    });
    const handle = live.subscribe(query, () => {});
    handle.stop();
    await Promise.resolve();
    await Promise.resolve();
    expect(stopped()).toBe(true);
    expect(live.transports()).toHaveLength(0);
  });
});
