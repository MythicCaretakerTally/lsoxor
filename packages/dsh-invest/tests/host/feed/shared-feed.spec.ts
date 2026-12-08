// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 共享行情面:读穿行情湖、实时尾巴、单飞与 `ttlMs`。
 *
 * @module tests/host/feed/shared-feed
 */

import { describe, expect, it } from 'vitest';
import { createSharedFeed } from '../../../src/host/feed/shared-feed.ts';
import { createFlightLedger } from '../../../src/host/feed/flight.ts';
import { lakeStats } from '../../../src/host/feed/lake-stats.ts';
import { FeedError } from '../../../src/host/feed/index.ts';
import type { FeedBar, FeedQuery, HostFeed, Venue } from '../../../src/host/feed/index.ts';

const VENUE: Venue = {
  id: 'binance',
  provider: 'binance',
  timeframes: ['1'],
  maxLimit: 1500,
  notCoveredStatus: [400],
  lake: {
    venue: 'binance',
    marketType: 'usdm',
    ticker: (ticker) => ticker,
    timeframe: (tf) => (tf === '1' ? '1m' : tf === 'D' ? '1d' : undefined),
  },
};

const QUERY: FeedQuery = { venue: 'binance', ticker: 'BTCUSDT', timeframe: '1' };

/** 一个记账用的内层 feed。 */
function fakeInner(rows: readonly FeedBar[] = []) {
  const calls: FeedQuery[] = [];
  const inner = {
    bars: async (query: FeedQuery) => { calls.push(query); return { bars: [...rows], asOf: 1_000 }; },
    symbols: async () => ({ symbols: [], asOf: 0 }),
    symbolInfo: async () => { throw new Error('n/a'); },
    venues: [VENUE],
  } as unknown as HostFeed;
  return { calls, inner };
}

describe('shared feed', () => {
  it('同一 ticker 的不同 market 不共用热窗口', async () => {
    const seen: Array<string | undefined> = [];
    const inner = {
      bars: async (query: FeedQuery) => {
        seen.push(query.market);
        return { bars: [{ time: 60_000, open: 1, high: 2, low: 1, close: 1.5 }], asOf: 1_000 };
      },
      symbols: async () => ({ symbols: [], asOf: 0 }),
      venues: [VENUE],
    } as unknown as HostFeed;
    const feed = createSharedFeed({ inner, lake: () => undefined, now: () => 70_000 });
    await feed.bars({ ...QUERY, market: 'spot', from: 0, to: 60_000, limit: 2 });
    await feed.bars({ ...QUERY, market: 'linear-usdt', from: 0, to: 60_000, limit: 2 });
    expect(seen).toEqual(['spot', 'linear-usdt']);
  });

  it('多市场 venue 用查询的市场键选湖序列，不从上游 symbol 反推', async () => {
    /*
     * 永续的规范写法是 `NVDA/USDT:USDT`，落湖时变成 `NVDAUSDT` —— 永续的
     * `:USDT` 段已经没了。只按上游写法推断市场会把它当成现货。
     */
    const { inner } = fakeInner();
    const seen: Array<{ marketType?: string; symbol?: string }> = [];
    const venue = {
      ...VENUE,
      lake: {
        venue: 'binance',
        marketType: 'spot',
        markets: {
          spot: { venue: 'binance', marketType: 'spot' },
          'linear-usdt': { venue: 'binance', marketType: 'linear-usdt' },
        },
        ticker: (ticker: string) => ticker.replace('/', '').replace(':USDT', ''),
        marketOf: (ticker: string) => ticker.includes(':')
          ? { venue: 'binance', marketType: 'linear-usdt' }
          : { venue: 'binance', marketType: 'spot' },
        timeframe: (tf: string) => (tf === '1' ? '1m' : undefined),
      },
    } as Venue;
    const feed = createSharedFeed({
      inner: { ...inner, venues: [venue] } as HostFeed,
      lake: () => ({
        supportsSeries: () => true,
        readSeries: async (key: { marketType?: string; symbol?: string }) => {
          seen.push(key);
          return [{ eventTime: 60_000, open: 1, high: 1, low: 1, close: 1 }];
        },
        coverage: async () => undefined,
        touch: async () => {},
        ensure: async () => ({ complete: true, missing: [] }),
      }) as never,
      now: () => 120_000,
    });
    await feed.bars({
      venue: 'binance',
      ticker: 'NVDA/USDT:USDT',
      market: 'linear-usdt',
      timeframe: '1',
      from: 60_000,
      to: 120_000,
      limit: 2,
    });
    expect(seen[0]?.marketType).toBe('linear-usdt');
    expect(seen[0]?.symbol).toBe('NVDAUSDT');
  });

  it('marketOf 返回 undefined 时不回退到第一个湖市场', async () => {
    const { calls, inner } = fakeInner([{ time: 60_000, open: 1, high: 2, low: 1, close: 1.5 }]);
    let reads = 0;
    const venue = {
      ...VENUE,
      lake: { ...VENUE.lake!, marketOf: () => undefined },
    } as Venue;
    const feed = createSharedFeed({
      inner: { ...inner, venues: [venue] } as HostFeed,
      lake: () => ({ readSeries: async () => { reads += 1; return []; } }) as never,
      now: () => 120_000,
    });
    await feed.bars({ ...QUERY, from: 60_000, to: 120_000, limit: 2 });
    expect(reads).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('ttl 内同一个窗口只打一次上游', async () => {
    let now = 10_000;
    const { calls, inner } = fakeInner([{ time: 9_940, open: 1, high: 2, low: 1, close: 1.5 }]);
    const feed = createSharedFeed({ inner, lake: () => undefined, now: () => now });
    await feed.bars({ ...QUERY, limit: 2 });
    now = 12_000;
    await feed.bars({ ...QUERY, limit: 2 });
    expect(calls).toHaveLength(1);
    now = 16_000;
    await feed.bars({ ...QUERY, limit: 2 });
    expect(calls).toHaveLength(2);
  });

  it('窗口缓存有上限：超过上限后旧键被淘汰，不会无限增长', async () => {
    let now = 10_000;
    let calls = 0;
    const inner = {
      bars: async () => {
        calls += 1;
        return { bars: [{ time: 60_000, open: 1, high: 2, low: 1, close: 1.5 }], asOf: 1_000 };
      },
      symbols: async () => ({ symbols: [], asOf: 0 }),
      venues: [VENUE],
    } as unknown as HostFeed;
    const feed = createSharedFeed({ inner, lake: () => undefined, now: () => now, maxWindows: 2 });
    await feed.bars({ ...QUERY, from: 0, to: 60_000, limit: 2 });
    await feed.bars({ ...QUERY, from: 60_000, to: 120_000, limit: 2 });
    await feed.bars({ ...QUERY, from: 120_000, to: 180_000, limit: 2 });
    expect(calls).toBe(3);

    now += 6_000;
    // 第一个窗口已经被挤出去：它必须重新回源，而不是假装还缓存着。
    await feed.bars({ ...QUERY, from: 0, to: 60_000, limit: 2 });
    expect(calls).toBe(4);
  });

  it('负缓存也有上限：更旧的失败被淘汰后重试会重新回源', async () => {
    let now = 10_000;
    let calls = 0;
    const inner = {
      bars: async () => { calls += 1; throw new FeedError('upstream-error', 'ETIMEDOUT'); },
      symbols: async () => ({ symbols: [], asOf: 0 }),
      venues: [VENUE],
    } as unknown as HostFeed;
    const feed = createSharedFeed({ inner, lake: () => undefined, now: () => now, maxFailures: 1 });
    await expect(feed.bars({ ...QUERY, from: 0, to: 60_000, limit: 2 })).rejects.toThrow();
    await expect(feed.bars({ ...QUERY, from: 60_000, to: 120_000, limit: 2 })).rejects.toThrow();
    expect(calls).toBe(2);
    // 第一次的失败已被挤出负缓存，因此这一读重新回源（而不是直接重抛旧错误）。
    await expect(feed.bars({ ...QUERY, from: 0, to: 60_000, limit: 2 })).rejects.toThrow();
    expect(calls).toBe(3);
  });

  it('已收盘的窗口优先读湖,不打上游', async () => {
    const { calls, inner } = fakeInner();
    const recorded: unknown[] = [];
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => [{ eventTime: 60_000, open: 1, high: 1, low: 1, close: 1 }],
      coverage: async () => undefined,
      record: async (key: unknown, bars: unknown) => { recorded.push([key, bars]); },
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 200_000 });
    const result = await feed.bars({ ...QUERY, from: 60_000, to: 120_000, limit: 10 });
    expect(result.bars).toHaveLength(1);
    expect(calls).toHaveLength(0);
  });

  it('online 读跳过湖，也不复用湖上那份窗口缓存', async () => {
    const { calls, inner } = fakeInner([{ time: 60_000, open: 1, high: 1, low: 1, close: 9 }]);
    let reads = 0;
    let touches = 0;
    const lake = {
      readSeries: async () => {
        reads += 1;
        return [{ eventTime: 60_000, open: 1, high: 1, low: 1, close: 1 }];
      },
      touch: async () => { touches += 1; },
      ensure: async () => ({ complete: true, missing: [] }),
      coverage: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 120_000 });
    // 同一窗口先走湖（完全已收盘，一根上游都不用打）。
    const local = await feed.bars({ ...QUERY, from: 60_000, to: 120_000, limit: 2 });
    expect(local.bars[0]?.close).toBe(1);
    expect(calls).toHaveLength(0);
    // 线上读要的是交易所此刻的价：不能命中湖上那份，也不能去读湖。
    const online = await feed.bars({ ...QUERY, from: 60_000, to: 120_000, limit: 2, online: true });
    expect(online.bars[0]?.close).toBe(9);
    expect(calls).toHaveLength(1);
    expect(reads).toBe(1);
    // 线上读不读湖、也不排「读即订阅」。
    expect(touches).toBe(0);
  });

  it('读路径只 touch 冷段，不写湖：已收盘的 bar 也不 record', async () => {
    const { inner } = fakeInner([
      { time: 60_000, open: 1, high: 1, low: 1, close: 1 },
      { time: 120_000, open: 1, high: 1, low: 1, close: 2 },
    ]);
    const recorded: Array<{ eventTime: number }> = [];
    let touched = 0;
    let touchSince: number | undefined;
    const lake = {
      ensure: async () => ({ complete: false, missing: [] }),
      readSeries: async () => [],
      coverage: async () => undefined,
      record: async (_key: unknown, bars: readonly { eventTime: number }[]) => { recorded.push(...bars); },
      touch: async (_key: unknown, sinceMs: number) => { touched += 1; touchSince = sinceMs; },
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 120_500 });
    await feed.bars({ ...QUERY, limit: 2 });
    // 写湖是采集驱动的职责：一次普通查询不能顺手改盘。
    expect(recorded).toEqual([]);
    expect(touched).toBe(1);
    // 第二参是窗口起点的绝对时间戳（不是「多久以前」）：120_000 是两根 1m 的右界。
    expect(touchSince).toBe(60_000);
  });

  it('湖不支持该周期时，读路径既不读湖也不 touch', async () => {
    const { calls, inner } = fakeInner([{ time: 60_000, open: 1, high: 1, low: 1, close: 1 }]);
    let reads = 0;
    let touches = 0;
    const lake = {
      supportsSeries: () => false,
      readSeries: async () => { reads += 1; return []; },
      touch: async () => { touches += 1; },
      ensure: async () => ({ complete: false, missing: [] }),
      coverage: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 120_500 });
    await feed.bars({ ...QUERY, limit: 2 });
    // history 能读 1m、湖只归档 1d：不该白读湖，更不该排一条永远 blocked 的回填。
    expect(reads).toBe(0);
    expect(touches).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('实时尾巴在,就不为那一根打上游', async () => {
    let now = 100_000;
    const { calls, inner } = fakeInner();
    const feed = createSharedFeed({
      inner,
      lake: () => undefined,
      now: () => now,
      live: () => ({
        last: () => ({ bar: { time: 99_960, open: 1, high: 2, low: 1, close: 1.25 }, closed: false, transport: 'websocket' }),
        subscribe: () => ({ stop: () => {}, transport: () => 'websocket' }),
        stats: () => ({ keys: 1, listeners: 1 }),
        stop: () => {},
      }),
    });
    const result = await feed.bars({ ...QUERY, limit: 2 });
    expect(result.bars.at(-1)?.close).toBe(1.25);
    expect(calls).toHaveLength(0);
  });

  it('上游失败时,下一次读在负缓存里不再拨号', async () => {
    let now = 10_000;
    let calls = 0;
    const inner = {
      bars: async () => { calls += 1; throw new FeedError('upstream-error', 'ETIMEDOUT'); },
      symbols: async () => ({ symbols: [], asOf: 0 }),
      venues: [VENUE],
    } as unknown as HostFeed;
    const feed = createSharedFeed({ inner, lake: () => undefined, now: () => now, negativeTtlMs: 5_000 });
    await expect(feed.bars({ ...QUERY, limit: 2 })).rejects.toThrow(/ETIMEDOUT/);
    await expect(feed.bars({ ...QUERY, limit: 2 })).rejects.toThrow();
    expect(calls).toBe(1);
    now += 6_000;
    await expect(feed.bars({ ...QUERY, limit: 2 })).rejects.toThrow(/ETIMEDOUT/);
    expect(calls).toBe(2);
  });
});

describe('湖的范围错误（LakeRangeError）', () => {
  /** 湖读面的范围错误：名字是 Router 认的那个（`host/lake/read.ts` 的约定）。 */
  const rangeError = () => Object.assign(new Error('lake: last 超过上限 10001'), { name: 'LakeRangeError' });

  it('bars 原样抛出，不回落上游（否则 Router 的 bad-args 分支永远到不了）', async () => {
    const range = rangeError();
    const { calls, inner } = fakeInner();
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => { throw range; },
      coverage: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 200_000 });
    await expect(feed.bars({ ...QUERY, from: 60_000, to: 120_000, limit: 10 })).rejects.toBe(range);
    expect(calls).toHaveLength(0);
  });

  it('coverage 原样抛出，不折成「零覆盖」', async () => {
    const range = rangeError();
    const { inner } = fakeInner();
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => { throw range; },
      coverage: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 200_000 });
    await expect(feed.coverage!({
      venue: 'binance', ticker: 'BTCUSDT', timeframe: '1', from: 0, to: 60_000,
    })).rejects.toBe(range);
  });
});

describe('湖里的数据不完整时', () => {
  it('只用盘上那几根,缺的那段单独补(而不是整段重下)', async () => {
    // 内层(网络)与湖(盘上)的 bar 形状不同:一个 `time`,一个 `eventTime`。
    const rows = Array.from({ length: 10 }, (_, index) => ({
      time: 60_000 + index * 60_000,
      open: 1, high: 1, low: 1, close: 1,
    }));
    const { calls, inner } = fakeInner(rows);
    const lakeRows = Array.from({ length: 2 }, (_, index) => ({
      eventTime: 60_000 + index * 60_000,
      open: 1, high: 1, low: 1, close: 1,
    }));
    const written: number[] = [];
    const lake = {
      ensure: async () => ({ complete: false, missing: [] }),
      // 湖里只有最早两根:缺的是后面 8 根。
      readSeries: async () => lakeRows,
      coverage: async () => undefined,
      record: async (_key: unknown, bars: readonly { eventTime: number }[]) => { written.push(...bars.map((bar) => bar.eventTime)); },
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 700_000 });
    const result = await feed.bars({ ...QUERY, from: 60_000, to: 660_000, limit: 10 });
    expect(result.bars.map((bar) => bar.time)).toEqual(rows.map((bar) => bar.time));
    // 只补一次,而且只补缺口那一窗(从第三根开始),不是整段。
    expect(calls).toHaveLength(1);
    expect(calls[0]?.from).toBe(180_000);
    // 补到的那几段也不写回冷段：读路径没有写盘职责。
    expect(written).toEqual([]);
  });

  it('湖中间有空洞时整窗回源一次，而不是把两段接起来当连续数据', async () => {
    // 真实事故（2026-11-23，日线）：湖在 11-06..11-20 停了 15 天，读面只补了
    // 头尾（其实头尾都在），中间那 15 天被当成「湖里有」原样回给图表。
    const all = [60_000, 120_000, 180_000, 240_000, 300_000, 360_000, 420_000, 480_000]
      .map((time) => ({ time, open: 2, high: 2, low: 2, close: 2 }));
    const lakeTimes = [60_000, 120_000, 180_000, 420_000, 480_000];
    const lakeRows = lakeTimes.map((eventTime) => ({
      eventTime, open: 1, high: 1, low: 1, close: 1,
    }));
    const { calls, inner } = fakeInner(all);
    const lake = {
      ensure: async () => ({ complete: false, missing: [] }),
      readSeries: async () => lakeRows,
      coverage: async () => undefined,
      record: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 700_000 });
    const result = await feed.bars({ ...QUERY, from: 60_000, to: 480_000, limit: 10 });
    expect(result.bars.map((bar) => bar.time)).toEqual(all.map((bar) => bar.time));
    // 洞在中间：不吃盘上那份、也不逐段补，整窗只打一次上游。
    expect(calls).toHaveLength(1);
    expect(calls[0]?.from).toBe(60_000);
    expect(calls[0]?.to).toBe(480_000);
    expect(result.stale).toBeUndefined();
  });

  it('湖只差形成中的那一根时仍然补它（容差不能吃掉最后一根）', async () => {
    const lakeRows = [60_000, 120_000, 180_000, 240_000].map((eventTime) => ({
      eventTime, open: 1, high: 1, low: 1, close: 1,
    }));
    const forming = { time: 300_000, open: 1, high: 1, low: 1, close: 9 };
    const { calls, inner } = fakeInner([forming]);
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => lakeRows,
      coverage: async () => undefined,
      record: async () => undefined,
    };
    // 现在时刻落在 300_000 那根形成中的 K 线内(300_000 < 320_000):湖只存
    // 收盘 bar,所以这一根一定不在盘上,而 1.5 根的容差会把它当成「边界抖动」。
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 320_000 });
    const result = await feed.bars({ ...QUERY, from: 60_000, to: 320_000, limit: 10 });
    expect(result.bars.map((bar) => bar.time)).toEqual([60_000, 120_000, 180_000, 240_000, 300_000]);
    expect(result.bars.at(-1)?.close).toBe(9);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.from).toBe(300_000);
    expect(calls[0]?.to).toBe(320_000);
  });

  it('窗口被夹到一个上游页大小：5000 根的请求按 venue 上限算窗口', async () => {
    // Vela 的向后补历史会要 10001 根（客户端夹到 5000）。交易所一页只回 1000
    // （这里 VENUE.maxLimit 是 1500），窗口若按 5000 算，拿回来的会是窗口**最早**
    // 的那一页，远离 `to`，还会让找洞按 5000 根去扫。
    const ranges: Array<{ from?: number; to?: number; last?: number }> = [];
    const { inner } = fakeInner([{ time: 60_000, open: 1, high: 1, low: 1, close: 1 }]);
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async (_key: unknown, range: { from?: number; to?: number; last?: number }) => {
        ranges.push(range);
        return [];
      },
      coverage: async () => undefined,
      record: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 10_000 });
    await feed.bars({ ...QUERY, limit: 5_000 });
    expect(ranges).toHaveLength(1);
    expect(ranges[0]?.last).toBe(1_500);
    expect(ranges[0]?.from).toBe(60_000 - 1_500 * 60_000);
    // 湖只读到「现在」，不读到未来那一根的收盘。
    expect(ranges[0]?.to).toBe(10_000);
  });

  it('先画后补：partial 只回盘上现成的（带洞），不补洞也不打上游', async () => {
    const lakeRows = [60_000, 120_000, 180_000, 420_000, 480_000].map((eventTime) => ({
      eventTime, open: 1, high: 1, low: 1, close: 1,
    }));
    const full = [60_000, 120_000, 180_000, 240_000, 300_000, 360_000, 420_000, 480_000]
      .map((time) => ({ time, open: 2, high: 2, low: 2, close: 2 }));
    const { calls, inner } = fakeInner(full);
    const lake = {
      ensure: async () => ({ complete: false, missing: [] }),
      readSeries: async () => lakeRows,
      coverage: async () => undefined,
      record: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 700_000 });

    const partial = await feed.bars({ ...QUERY, from: 60_000, to: 480_000, limit: 10, partial: true });
    expect(partial.bars.map((bar) => bar.time)).toEqual(lakeRows.map((bar) => bar.eventTime));
    expect(calls).toHaveLength(0);

    // 随后那次不带 partial 的读才是答案：湖不连续 → 整窗回源一次，洞补上。
    const complete = await feed.bars({ ...QUERY, from: 60_000, to: 480_000, limit: 10 });
    expect(calls).toHaveLength(1);
    expect(complete.bars.map((bar) => bar.time)).toEqual(full.map((bar) => bar.time));
  });

  it('先画后补：湖里没有就回空，不为首屏多打一次上游', async () => {
    const { calls, inner } = fakeInner([{ time: 60_000, open: 1, high: 1, low: 1, close: 1 }]);
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => [],
      coverage: async () => undefined,
      record: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 700_000 });
    const partial = await feed.bars({ ...QUERY, limit: 5, partial: true });
    expect(partial.bars).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('盘上那段整段在窗口之前：按窗口走上游，不拿旧 bar 当答案', async () => {
    // 湖停在两小时前（真实事故：1m 序列停在 11-09，窗口是今天）。
    const lakeRows = Array.from({ length: 2 }, (_, index) => ({
      eventTime: 60_000 + index * 60_000,
      open: 1, high: 1, low: 1, close: 1,
    }));
    const fresh = [{ time: 660_000, open: 1, high: 1, low: 1, close: 7 }];
    const { calls, inner } = fakeInner(fresh);
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => lakeRows,
      coverage: async () => undefined,
      record: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 700_000 });
    const result = await feed.bars({ ...QUERY, from: 600_000, to: 660_000, limit: 2 });
    expect(result.bars.map((bar) => bar.time)).toEqual([660_000]);
    expect(result.stale).toBeUndefined();
    // 补取窗口必须就是调用方要的那段，而不是从湖末尾往后推。
    expect(calls).toHaveLength(1);
    expect(calls[0]?.from).toBe(600_000);
    expect(calls[0]?.to).toBe(660_000);
  });

  it('湖有数据但某段补取失败：保留盘上那份并标 stale', async () => {
    const lakeRows = Array.from({ length: 2 }, (_, index) => ({
      eventTime: 60_000 + index * 60_000,
      open: 1, high: 1, low: 1, close: 1,
    }));
    const inner = {
      bars: async () => { throw new FeedError('upstream-error', '补取失败'); },
      symbols: async () => ({ symbols: [], asOf: 0 }),
      venues: [VENUE],
    } as unknown as HostFeed;
    const lake = {
      ensure: async () => ({ complete: false, missing: [] }),
      readSeries: async () => lakeRows,
      coverage: async () => undefined,
      record: async () => undefined,
      touch: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 700_000 });
    const result = await feed.bars({ ...QUERY, from: 60_000, to: 660_000, limit: 10 });
    expect(result.stale).toBe(true);
    // 盘上那两根仍然可用：旧数据不是错数据。
    expect(result.bars.map((bar) => bar.time)).toEqual([60_000, 120_000]);

    // 5 秒内再读走的是内存窗口：`stale` 必须跟着窗口一起返回，
    // 否则第二次读会把「旧数据」答成「新鲜数据」。
    const again = await feed.bars({ ...QUERY, from: 60_000, to: 660_000, limit: 10 });
    expect(again.stale).toBe(true);
    expect(again.bars.map((bar) => bar.time)).toEqual([60_000, 120_000]);
  });

  it('盘上够、只差形成中的那一根时打一次上游补尾巴', async () => {
    const lakeRows = Array.from({ length: 3 }, (_, index) => ({
      eventTime: 60_000 + index * 60_000,
      open: 1, high: 1, low: 1, close: 1,
    }));
    const tail = { time: 240_000, open: 1, high: 1, low: 1, close: 2 };
    const { calls, inner } = fakeInner([tail]);
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => lakeRows,
      coverage: async () => undefined,
      record: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 300_000 });
    const result = await feed.bars({ ...QUERY, from: 60_000, to: 300_000, limit: 5 });
    expect(result.bars.map((bar) => bar.time)).toEqual([60_000, 120_000, 180_000, 240_000]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.from).toBe(240_000);
  });
});

describe('窗口落在未来时(自选日线的 today+DAY)', () => {
  it('湖仍然可用,并且把实时那一根并进来', async () => {
    // 湖里存的是 LakeBar(`eventTime`),不是 FeedBar(`time`)。
    const rows = Array.from({ length: 3 }, (_, index) => ({
      eventTime: index * 86_400_000,
      open: 1, high: 1, low: 1, close: 1,
    }));
    const { calls, inner } = fakeInner();
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => rows,
      coverage: async () => undefined,
      record: async () => undefined,
    };
    const now = 2 * 86_400_000 + 1_000;
    const feed = createSharedFeed({
      inner,
      lake: () => lake as never,
      now: () => now,
      live: () => ({
        last: () => ({ bar: { time: now - 1_000, open: 1, high: 1, low: 1, close: 9 }, closed: false, transport: 'websocket' }),
        subscribe: () => ({ stop: () => {}, transport: () => 'websocket' }),
        stats: () => ({ keys: 1, listeners: 1 }),
        stop: () => {},
      }),
    });
    // to 在未来(今天 + 一天):湖里只有已收盘的日线,实时那根来自推送。
    const result = await feed.bars({ ...QUERY, timeframe: 'D', from: 0, to: now + 86_400_000, limit: 10 });
    expect(calls).toHaveLength(0);
    expect(result.bars.at(-1)?.close).toBe(9);
  });
});

describe('负缓存的错误语义', () => {
  it('not-covered 不进负缓存,而且原样抛出 FeedError(不是裸 Error)', async () => {
    let calls = 0;
    const inner = {
      bars: async () => { calls += 1; throw new FeedError('not-covered', '没有这个标的'); },
      symbols: async () => ({ symbols: [], asOf: 0 }),
      venues: [VENUE],
    } as unknown as HostFeed;
    const feed = createSharedFeed({ inner, lake: () => undefined, now: () => 10_000 });
    await expect(feed.bars({ ...QUERY, limit: 2 })).rejects.toBeInstanceOf(FeedError);
    await expect(feed.bars({ ...QUERY, limit: 2 })).rejects.toBeInstanceOf(FeedError);
    // 参数/标的类的错不该被缓存:两次都该打到上游。
    expect(calls).toBe(2);
  });
});

describe('湖命中率', () => {
  it('盘上命中记 lake,缺口补取单独记,全空走上游记 upstream', async () => {
    lakeStats().reset();
    const lakeRows = [{ eventTime: 60_000, open: 1, high: 1, low: 1, close: 1 }];
    const { inner } = fakeInner([{ time: 120_000, open: 1, high: 1, low: 1, close: 2 }]);
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => lakeRows,
      coverage: async () => undefined,
      record: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 200_000 });
    await feed.bars({ ...QUERY, from: 60_000, to: 180_000, limit: 3 });
    const snapshot = lakeStats().snapshot();
    expect(snapshot.hits.lake).toBe(1);
    expect(snapshot.gapFetches).toBe(1);
    expect(snapshot.gapBars).toBe(1);
  });
});

describe('shared feed 的 venue 元数据透传', () => {
  it('单飞账本与统计原样转出内层（Router 的 singleFlight 依赖它）', async () => {
    const ledger = createFlightLedger();
    const { inner } = fakeInner([{ time: 60_000, open: 1, high: 1, low: 1, close: 1 }]);
    const withFlights = {
      ...inner,
      fly: <T>(key: string, work: () => Promise<T>) => ledger.run(key, work),
      flightStats: () => ledger.stats(),
    } as unknown as HostFeed;
    const feed = createSharedFeed({ inner: withFlights, lake: () => undefined });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const first = feed.fly!('k', async () => { await gate; return 1; });
    const second = feed.fly!('k', async () => { await gate; return 2; });
    expect(second.joined).toBe(true);
    release();
    await expect(Promise.all([first.promise, second.promise])).resolves.toEqual([1, 1]);
    expect(feed.flightStats!()).toMatchObject({ joined: 1 });
  });

  it('inner 有 calendar 时外层有；没有时外层没有', async () => {
    const { inner } = fakeInner();
    const withCalendar = {
      ...inner,
      calendar: async () => ({ windows: [[1, 2]] as Array<[number, number]> }),
    } as unknown as HostFeed;
    const feed = createSharedFeed({ inner: withCalendar, lake: () => undefined });
    await expect(feed.calendar!('binance', 'BTCUSDT', {
      from: 1, to: 2, session: 'regular',
    })).resolves.toEqual({ windows: [[1, 2]] });

    const none = createSharedFeed({ inner: inner as HostFeed, lake: () => undefined });
    expect(none.calendar).toBeUndefined();
  });
});

describe('session 在共享层', () => {
  it('内存窗口键按 session 分开', async () => {
    const { calls, inner } = fakeInner([{ time: 60_000, open: 1, high: 2, low: 1, close: 1.5 }]);
    const feed = createSharedFeed({ inner, lake: () => undefined, now: () => 100_000 });
    await feed.bars({ ...QUERY, session: 'regular' });
    await feed.bars({ ...QUERY, session: 'extended' });
    expect(calls.map((query) => query.session)).toEqual(['regular', 'extended']);
  });

  it('实时尾巴按 session 取：extended 读不会拿到 regular 的那根 bar', async () => {
    const asked: Array<{ session?: string }> = [];
    const { inner } = fakeInner();
    const feed = createSharedFeed({
      inner,
      lake: () => undefined,
      now: () => 100_000,
      live: () => ({
        last: (key: { session?: string }) => { asked.push(key); return undefined; },
        subscribe: () => ({ stop: () => {}, transport: () => 'websocket' }),
        stats: () => ({ keys: 1, listeners: 1 }),
        stop: () => {},
      }),
    });
    await feed.bars({ ...QUERY, session: 'extended', limit: 2 });
    expect(asked[0]?.session).toBe('extended');
  });

  it('extended 不读湖、不写湖', async () => {
    const { inner } = fakeInner([{ time: 60_000, open: 1, high: 2, low: 1, close: 1.5 }]);
    const reads: number[] = [];
    const writes: number[] = [];
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => { reads.push(1); return []; },
      coverage: async () => undefined,
      record: async () => { writes.push(1); },
      touch: async () => { writes.push(1); },
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 200_000 });
    await feed.bars({ ...QUERY, session: 'extended', from: 60_000, to: 120_000, limit: 10 });
    expect(reads).toHaveLength(0);
    expect(writes).toHaveLength(0);
  });
});

describe('共享层的来源计数（给 Router 算 source）', () => {
  it('湖整段覆盖 → 只记 lake', async () => {
    const { calls, inner } = fakeInner();
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => [{ eventTime: 60_000, open: 1, high: 1, low: 1, close: 1 }],
      coverage: async () => undefined,
      record: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 200_000 });
    const result = await feed.bars({ ...QUERY, from: 60_000, to: 120_000, limit: 10 });
    expect(calls).toHaveLength(0);
    expect(result.sources).toEqual({ lake: 1, cache: 0, upstream: 0 });
  });

  it('湖只覆盖一部分 → 补取的那几根按内层归属记 upstream（混合）', async () => {
    const lakeRows = [{ eventTime: 60_000, open: 1, high: 1, low: 1, close: 1 }];
    const { inner } = fakeInner([{ time: 120_000, open: 1, high: 1, low: 1, close: 2 }]);
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => lakeRows,
      coverage: async () => undefined,
      record: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 200_000 });
    const result = await feed.bars({ ...QUERY, from: 60_000, to: 180_000, limit: 3 });
    expect(result.sources).toEqual({ lake: 1, cache: 0, upstream: 1 });
  });

  it('内存窗口命中 → 记 cache；完全走上游 → 记 upstream', async () => {
    let now = 10_000;
    const { inner } = fakeInner([{ time: 9_940, open: 1, high: 2, low: 1, close: 1.5 }]);
    const feed = createSharedFeed({ inner, lake: () => undefined, now: () => now });
    const first = await feed.bars({ ...QUERY, limit: 2 });
    expect(first.sources).toEqual({ lake: 0, cache: 0, upstream: 1 });
    now = 12_000;
    const second = await feed.bars({ ...QUERY, limit: 2 });
    expect(second.sources).toEqual({ lake: 0, cache: 1, upstream: 0 });
  });
});

describe('共享层的冷段覆盖（只读湖、不写盘）', () => {
  it('按湖里实际的 bar 回答 complete/bars/gaps，且不写盘', async () => {
    let recorded = 0;
    let innerCalls = 0;
    const inner = {
      bars: async () => { innerCalls += 1; return { bars: [], asOf: 1 }; },
      symbols: async () => ({ symbols: [], asOf: 0 }),
      venues: [VENUE],
    } as unknown as HostFeed;
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => [{ eventTime: 60_000, open: 1, high: 1, low: 1, close: 1 }],
      coverage: async () => undefined,
      record: async () => { recorded += 1; },
      touch: async () => { recorded += 1; },
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => 200_000 });
    const result = await feed.coverage!({
      venue: 'binance', ticker: 'BTCUSDT', timeframe: '1', from: 0, to: 180_000,
    });
    expect(result).toEqual({
      complete: false,
      bars: 1,
      gaps: [{ from: 60_000, to: 180_000 }],
    });
    expect(innerCalls).toBe(0);
    expect(recorded).toBe(0);
  });

  it('有交易所日历时按交易日算覆盖：跨周末不算缺口', async () => {
    const FRIDAY = Date.UTC(2025, 2, 28);
    const MONDAY = Date.UTC(2025, 2, 31);
    const hours = (day: number, from: number, to: number) => [day + from * 3_600_000, day + to * 3_600_000] as const;
    const inner = {
      bars: async () => ({ bars: [], asOf: 1 }),
      symbols: async () => ({ symbols: [], asOf: 0 }),
      venues: [VENUE],
      calendar: async (_venue: string, _ticker: string, range: { from: number; to: number }) => ({
        windows: [
          hours(FRIDAY, 1.5, 3.5), hours(FRIDAY, 5, 7),
          hours(MONDAY, 1.5, 3.5), hours(MONDAY, 5, 7),
        ].filter(([from, to]) => to > range.from && from < range.to),
      }),
    } as unknown as HostFeed;
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async () => [
        { eventTime: FRIDAY, open: 1, high: 1, low: 1, close: 1 },
        { eventTime: MONDAY, open: 1, high: 1, low: 1, close: 1 },
      ],
      coverage: async () => undefined,
      record: async () => undefined,
      touch: async () => undefined,
    };
    const feed = createSharedFeed({ inner, lake: () => lake as never, now: () => Date.UTC(2025, 3, 3) });
    const result = await feed.coverage!({
      venue: 'binance', ticker: 'BTCUSDT', timeframe: 'D', from: FRIDAY, to: MONDAY + 86_400_000,
    });
    expect(result.complete).toBe(true);
    expect(result.gaps).toEqual([]);
  });

  it('没有湖（或 venue 没有湖映射）时报零覆盖，而不是抛出', async () => {
    const { inner } = fakeInner();
    const noLake = createSharedFeed({ inner, lake: () => undefined });
    await expect(noLake.coverage!({
      venue: 'binance', ticker: 'BTCUSDT', timeframe: '1', from: 0, to: 100,
    })).resolves.toEqual({ complete: false, bars: 0, gaps: [{ from: 0, to: 100 }] });
  });
});

describe('周/月：湖里只有日线时本地聚合', () => {
  const VENUE_MONTHLY: Venue = {
    id: 'tencent',
    provider: 'tencent',
    timeframes: ['M', 'W'],
    maxLimit: 320,
    notCoveredStatus: [400, 404],
    lake: {
      venue: 'tencent',
      marketType: 'stock',
      ticker: (ticker) => ticker,
      timeframe: (tf) => (tf === 'D' ? '1d' : undefined),
    },
  };

  const QUERY_MONTHLY: FeedQuery = {
    venue: 'tencent', ticker: '000002', timeframe: 'M',
    from: Date.UTC(2026, 0, 1), to: Date.UTC(2026, 1, 28), limit: 5,
  };

  const DAILY = [
    { eventTime: Date.UTC(2026, 0, 5), open: 10, high: 12, low: 9, close: 11, volume: 100, amount: 1_000 },
    { eventTime: Date.UTC(2026, 0, 6), open: 11, high: 14, low: 10, close: 13, volume: 200, amount: 2_000 },
    { eventTime: Date.UTC(2026, 0, 20), open: 13, high: 15, low: 8, close: 12, volume: 300, amount: 3_000 },
    { eventTime: Date.UTC(2026, 1, 2), open: 12, high: 13, low: 7, close: 9, volume: 400, amount: 4_000 },
    { eventTime: Date.UTC(2026, 1, 3), open: 9, high: 11, low: 6, close: 10, volume: 500, amount: 5_000 },
  ];

  const monthlyOf = (bars: readonly { time: number; open: number; high: number; low: number; close: number; volume?: number; quoteVolume?: number }[]) => bars.map((bar) => ({
    time: bar.time,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    quoteVolume: bar.quoteVolume,
  }));

  it('从日线序列聚合出月线，一根上游都不打', async () => {
    const seen: Array<{ tf: string }> = [];
    const { calls, inner } = fakeInner([{ time: 1, open: 1, high: 1, low: 1, close: 1 }]);
    const lake = {
      ensure: async () => ({ complete: true, missing: [] }),
      readSeries: async (key: { tf: string }) => {
        seen.push(key);
        return DAILY;
      },
      coverage: async () => undefined,
      record: async () => undefined,
      touch: async () => undefined,
    };
    const feed = createSharedFeed({
      inner: { ...inner, venues: [VENUE_MONTHLY] } as HostFeed,
      lake: () => lake as never,
      now: () => Date.UTC(2026, 2, 1),
    });
    const result = await feed.bars(QUERY_MONTHLY);
    // 读的是湖里的日线序列，聚合在本地做。
    expect(seen.map((key) => key.tf)).toEqual(['1d']);
    expect(calls).toHaveLength(0);
    expect(monthlyOf(result.bars)).toEqual([
      { time: Date.UTC(2026, 0, 1), open: 10, high: 15, low: 8, close: 12, volume: 600, quoteVolume: 6_000 },
      { time: Date.UTC(2026, 1, 1), open: 12, high: 13, low: 6, close: 10, volume: 900, quoteVolume: 9_000 },
    ]);
    expect(result.sources).toEqual({ lake: 2, cache: 0, upstream: 0 });
  });

  it('先画后补的第一帧同样能用日线聚合（partial 不碰上游）', async () => {
    const { calls, inner } = fakeInner([{ time: 1, open: 1, high: 1, low: 1, close: 1 }]);
    const lake = {
      readSeries: async () => DAILY,
      coverage: async () => undefined,
      record: async () => undefined,
      touch: async () => undefined,
    };
    const feed = createSharedFeed({
      inner: { ...inner, venues: [VENUE_MONTHLY] } as HostFeed,
      lake: () => lake as never,
      now: () => Date.UTC(2026, 2, 1),
    });
    const result = await feed.bars({ ...QUERY_MONTHLY, partial: true });
    expect(result.bars).toHaveLength(2);
    expect(calls).toHaveLength(0);
  });

  it('补形成中的那根失败时，本地聚合的历史照常返回并标成旧数据', async () => {
    const inner = {
      bars: async () => { throw new FeedError('upstream-error', 'ETIMEDOUT'); },
      symbols: async () => ({ symbols: [], asOf: 0 }),
      venues: [VENUE_MONTHLY],
    } as unknown as HostFeed;
    const lake = {
      readSeries: async () => DAILY,
      coverage: async () => undefined,
      record: async () => undefined,
      touch: async () => undefined,
    };
    const feed = createSharedFeed({
      inner,
      lake: () => lake as never,
      // 月中：最后一个完整月之后的那根还没闭上，补取会去打上游。
      now: () => Date.UTC(2026, 2, 15),
    });
    const result = await feed.bars({ ...QUERY_MONTHLY, to: Date.UTC(2026, 2, 15) });
    expect(result.bars).toHaveLength(2);
    expect(result.stale).toBe(true);
    expect(result.sources?.lake).toBe(2);
  });
});

describe('周期派生是通用的：任何比盘上粗的周期都能由细序列聚合', () => {
  const HOURLY = [0, 1, 2, 3, 4].map((hour) => ({
    eventTime: Date.UTC(2026, 0, 5, hour),
    open: hour + 1, high: hour + 2, low: hour, close: hour + 1,
  }));

  /** 湖里只有 1h；历史面能读 4h，但盘上没有 4h 序列。 */
  const HOURLY_VENUE: Venue = {
    id: 'crypto',
    provider: 'crypto',
    timeframes: ['240', '60'],
    maxLimit: 500,
    notCoveredStatus: [400, 404],
    lake: {
      venue: 'crypto',
      marketType: 'spot',
      ticker: (ticker) => ticker,
      timeframe: (tf) => (tf === '60' ? '1h' : tf === 'D' ? '1d' : undefined),
    },
  };

  const FOUR_HOURS: FeedQuery = {
    venue: 'crypto', ticker: 'BTCUSDT', timeframe: '240',
    from: Date.UTC(2026, 0, 5, 0), to: Date.UTC(2026, 0, 5, 8), limit: 5,
  };

  const lakeOf = (rows: readonly unknown[], seen: string[] = []) => ({
    readSeries: async (key: { tf: string }) => { seen.push(key.tf); return rows; },
    coverage: async () => undefined,
    record: async () => undefined,
    touch: async () => undefined,
  });

  it('4h 请求由 1h 序列聚合，不打上游', async () => {
    const seen: string[] = [];
    const { calls, inner } = fakeInner([{ time: 1, open: 1, high: 1, low: 1, close: 1 }]);
    const feed = createSharedFeed({
      inner: { ...inner, venues: [HOURLY_VENUE] } as HostFeed,
      lake: () => lakeOf(HOURLY, seen) as never,
      now: () => Date.UTC(2026, 0, 5, 8),
    });
    const result = await feed.bars(FOUR_HOURS);
    expect(seen).toEqual(['1h']);
    expect(calls).toHaveLength(0);
    expect(result.bars.map((bar) => bar.time)).toEqual([
      Date.UTC(2026, 0, 5, 0),
      Date.UTC(2026, 0, 5, 4),
    ]);
    expect(result.bars[0]).toMatchObject({ open: 1, high: 5, low: 0, close: 4 });
  });

  it('盘上有同周期序列时直接读，不聚合', async () => {
    const seen: string[] = [];
    const { calls, inner } = fakeInner([{ time: 1, open: 1, high: 1, low: 1, close: 1 }]);
    const feed = createSharedFeed({
      inner: { ...inner, venues: [HOURLY_VENUE] } as HostFeed,
      lake: () => lakeOf(HOURLY, seen) as never,
      now: () => Date.UTC(2026, 0, 5, 8),
    });
    // 盘上 1h 序列直接读（没有聚合）；窗口末端正好是最后一根，不会触发补尾巴。
    const result = await feed.bars({ ...FOUR_HOURS, timeframe: '60', to: Date.UTC(2026, 0, 5, 5) });
    expect(seen).toEqual(['1h']);
    expect(calls).toHaveLength(0);
    expect(result.bars.map((bar) => bar.time)).toEqual(HOURLY.map((bar) => bar.eventTime));
  });

  it('有交易时段的市场不做日内聚合：60 分线从 09:30 起算，按整点切会切错', async () => {
    const { calls, inner } = fakeInner([{ time: Date.UTC(2026, 0, 5, 0), open: 1, high: 1, low: 1, close: 1 }]);
    const venue: Venue = {
      ...HOURLY_VENUE,
      clock: {
        timezone: 'America/New_York',
        sessions: [{ open: '09:30', close: '16:00' }],
      },
    };
    const feed = createSharedFeed({
      inner: { ...inner, venues: [venue] } as HostFeed,
      lake: () => lakeOf(HOURLY) as never,
      now: () => Date.UTC(2026, 0, 5, 8),
    });
    const result = await feed.bars(FOUR_HOURS);
    expect(calls).toHaveLength(1);
    expect(result.bars).toHaveLength(1);
  });
});
