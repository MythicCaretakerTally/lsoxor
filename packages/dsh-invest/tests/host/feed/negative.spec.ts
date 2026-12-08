// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 读级负缓存:同一窗口刚因上游不可用失败,短时间内不再重跑整条链路。
 *
 * 失败不是数据,所以它不进 K 线缓存;这里钉的是「重放」这件事本身 —— 5 秒一轮
 * 的调用方在坏窗口里只该拨一枪,而不是每轮拨一枪。
 * @module tests/host/feed/negative
 */

import { describe, expect, it } from 'vitest';
import { createHostFeed, type FetchJson, type FeedBar, type Venue } from '../../../src/host/feed/index.ts';

/** 一个只认一个周期的本地 venue,形状够用即可。 */
const VENUE: Venue = {
  id: 'flaky',
  provider: 'flaky',
  timeframes: ['1'],
  maxLimit: 1000,
  notCoveredStatus: [400],
  request: (query) => ({
    url: `https://flaky.test/kline?limit=${query.limit}&from=${query.from}&to=${query.to}`,
  }),
  parse: (payload) => payload as FeedBar[],
};

/** 造 feed,并记下拨了几枪。 */
function makeFeed(options: { readonly negativeTtlMs?: number } = {}): {
  feed: ReturnType<typeof createHostFeed>;
  calls: () => number;
  advance: (ms: number) => void;
} {
  let at = 1_700_000_000_000;
  let calls = 0;
  const fetchJson: FetchJson = async () => {
    calls += 1;
    throw new TypeError('fetch failed');
  };
  const feed = createHostFeed({
    fetchJson,
    venues: [VENUE],
    now: () => at,
    ...(options.negativeTtlMs === undefined ? {} : { negativeTtlMs: options.negativeTtlMs }),
  });
  return { feed, calls: () => calls, advance: (ms) => { at += ms; } };
}

const QUERY = { venue: 'flaky', ticker: 'X', timeframe: '1', limit: 5 } as const;

describe('读级负缓存', () => {
  it('同一窗口 5 秒内重复失败:只拨一次,错误原样复用', async () => {
    const { feed, calls } = makeFeed();
    const first = await feed.bars(QUERY).catch((error: unknown) => error);
    const second = await feed.bars(QUERY).catch((error: unknown) => error);
    expect(calls()).toBe(1);
    expect(second).toBe(first);
    expect(second).toMatchObject({ code: 'upstream-error' });
  });

  it('过了复用期再拨', async () => {
    const { feed, calls, advance } = makeFeed();
    await expect(feed.bars(QUERY)).rejects.toMatchObject({ code: 'upstream-error' });
    expect(calls()).toBe(1);
    advance(5_001);
    await expect(feed.bars(QUERY)).rejects.toMatchObject({ code: 'upstream-error' });
    expect(calls()).toBe(2);
  });

  it('不同窗口不互相顶:limit 变了就是另一次读', async () => {
    const { feed, calls } = makeFeed();
    await expect(feed.bars(QUERY)).rejects.toMatchObject({ code: 'upstream-error' });
    await expect(feed.bars({ ...QUERY, limit: 6 })).rejects.toMatchObject({ code: 'upstream-error' });
    expect(calls()).toBe(2);
  });

  it('确定性失败(not-covered)不入负缓存:每次都要真的问上游', async () => {
    let calls = 0;
    const fetchJson: FetchJson = async () => {
      calls += 1;
      return { status: 400, body: {} };
    };
    const feed = createHostFeed({ fetchJson, venues: [VENUE], now: () => 1_700_000_000_000 });
    await expect(feed.bars(QUERY)).rejects.toMatchObject({ code: 'not-covered' });
    await expect(feed.bars(QUERY)).rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toBe(2);
  });

  it('negativeTtlMs: 0 关掉它', async () => {
    const { feed, calls } = makeFeed({ negativeTtlMs: 0 });
    await expect(feed.bars(QUERY)).rejects.toMatchObject({ code: 'upstream-error' });
    await expect(feed.bars(QUERY)).rejects.toMatchObject({ code: 'upstream-error' });
    expect(calls()).toBe(2);
  });
});
