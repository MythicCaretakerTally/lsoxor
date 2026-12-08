// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * paper 撮合的线上行情面：周期选择、ticker 解码、stale 拒绝与 instrument 补位。
 *
 * @module tests/host/trading/paper-online
 */

import { describe, expect, it } from 'vitest';
import {
  mergePaperInstrument,
  onlinePaperBarOf,
  onlinePaperInstrumentOf,
  onlinePaperSessionOf,
  onlinePaperTickerOf,
  paperBarFromQuote,
  paperOnlineTimeframeOf,
  type PaperOnlineFeed,
} from '../../../src/host/trading/paper-online.ts';
import type { FeedQuery, HostFeed, Venue } from '../../../src/host/feed/index.ts';
import { createRouterQueryFacade } from '../../../src/host/invest/feed-facade.ts';
import type { InvestRouter } from '../../../src/host/invest/router.ts';

const VENUE = {
  id: 'binance',
  provider: 'binance',
  timeframes: ['1', '5', '60', 'D'],
  maxLimit: 1000,
  notCoveredStatus: [],
} as unknown as Venue;

/** 只实现 paper 线上面用得到的成员。 */
function feedOf(options: {
  readonly venues?: readonly Venue[];
  readonly bars?: (query: FeedQuery) => Promise<Awaited<ReturnType<HostFeed['bars']>>>;
  readonly symbolInfo?: PaperOnlineFeed['symbolInfo'];
}): PaperOnlineFeed {
  return {
    venues: options.venues ?? [VENUE],
    bars: options.bars ?? (async () => ({ bars: [], asOf: 0 })),
    ...(options.symbolInfo === undefined ? {} : { symbolInfo: options.symbolInfo }),
  } as PaperOnlineFeed;
}

const BASE = {
  venue: 'binance',
  marketType: 'spot',
  exchange: 'binance',
  ticker: 'BTCUSDT',
};

describe('paper online market', () => {
  it('没钉周期时取 venue 声明里最细的一档，并显式要求线上价', async () => {
    const seen: FeedQuery[] = [];
    const feed = feedOf({
      bars: async (query) => {
        seen.push(query);
        return {
          bars: [
            { time: 60_000, open: 1, high: 2, low: 1, close: 1.5 },
            { time: 120_000, open: 1.5, high: 3, low: 1.4, close: 2.5 },
          ],
          asOf: 120_000,
        };
      },
    });
    const bar = await onlinePaperBarOf(feed, BASE);
    expect(seen).toEqual([{
      venue: 'binance', ticker: 'BTCUSDT', market: 'spot',
      timeframe: '1', limit: 2, online: true,
    }]);
    expect(bar).toEqual({
      at: 120_000, open: 1.5, high: 3, low: 1.4, close: 2.5, prevClose: 1.5,
    });
  });

  it('钉住的契约周期翻成 Vela 写法（日线变体是 1d → D）', async () => {
    const seen: FeedQuery[] = [];
    const feed = feedOf({
      bars: async (query) => {
        seen.push(query);
        return { bars: [{ time: 0, open: 1, high: 1, low: 1, close: 1 }], asOf: 1 };
      },
    });
    await onlinePaperBarOf(feed, { ...BASE, timeframe: '1d' });
    expect(seen[0]?.timeframe).toBe('D');
  });

  it('分钟撮合的昨收取上一交易日收盘，不取上一分钟收盘', async () => {
    const clock = {
      timezone: 'Asia/Shanghai',
      sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
      auctions: [{ open: '09:15', close: '09:25' }, { open: '14:57', close: '15:00' }],
      holidays: [],
    };
    const venue = { ...VENUE, id: 'tencent', timeframes: ['1', 'D'], clock } as unknown as Venue;
    const feed = feedOf({
      venues: [venue],
      bars: async (query) => {
        if (query.timeframe === 'D') {
          return {
            bars: [
              { time: Date.parse('2026-12-08T07:00:00Z'), open: 9.4, high: 9.6, low: 9.3, close: 9.5 },
              { time: Date.parse('2026-12-09T01:30:00Z'), open: 10, high: 10.3, low: 9.9, close: 10.2 },
            ],
            asOf: Date.parse('2026-12-09T02:00:00Z'),
          };
        }
        return {
          bars: [
            { time: Date.parse('2026-12-09T01:59:00Z'), open: 10.1, high: 10.2, low: 10.1, close: 10.1 },
            { time: Date.parse('2026-12-09T02:00:00Z'), open: 10.1, high: 10.3, low: 10.1, close: 10.2 },
          ],
          asOf: Date.parse('2026-12-09T02:00:00Z'),
        };
      },
    });
    const bar = await onlinePaperBarOf(feed, { venue: 'tencent', marketType: 'stock', exchange: 'sh', ticker: '600519' });
    expect(bar?.prevClose).toBe(9.5);
  });

  it('日线读不到时去掉分钟前值，不拿它冒充昨收', async () => {
    const clock = {
      timezone: 'Asia/Shanghai',
      sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
      holidays: [],
    };
    const venue = { ...VENUE, id: 'tencent', timeframes: ['1', 'D'], clock } as unknown as Venue;
    const feed = feedOf({
      venues: [venue],
      bars: async (query) => {
        if (query.timeframe === 'D') throw new Error('daily unavailable');
        return {
          bars: [
            { time: Date.parse('2026-12-09T01:59:00Z'), open: 10.1, high: 10.2, low: 10.1, close: 10.1 },
            { time: Date.parse('2026-12-09T02:00:00Z'), open: 10.1, high: 10.3, low: 10.1, close: 10.2 },
          ],
          asOf: Date.parse('2026-12-09T02:00:00Z'),
        };
      },
    });
    const bar = await onlinePaperBarOf(feed, { venue: 'tencent', marketType: 'stock', exchange: 'sh', ticker: '600519' });
    expect(bar?.prevClose).toBeUndefined();
  });

  it('stale 的落盘回退不是线上价，按没有数据处理', async () => {
    const feed = feedOf({
      bars: async () => ({
        bars: [{ time: 0, open: 1, high: 1, low: 1, close: 1 }],
        asOf: 0,
        stale: true,
      }),
    });
    await expect(onlinePaperBarOf(feed, BASE)).resolves.toBeUndefined();
  });

  it('venue 不在行情面里时返回 undefined（不猜周期）', async () => {
    const feed = feedOf({ venues: [] });
    await expect(onlinePaperBarOf(feed, BASE)).resolves.toBeUndefined();
  });

  it('ccxt 的湖编码 ticker 只在线上读时解码', async () => {
    expect(onlinePaperTickerOf('BTC%2FUSDT')).toBe('BTC/USDT');
    expect(onlinePaperTickerOf('BTCUSDT')).toBe('BTCUSDT');
    expect(onlinePaperTickerOf('100%')).toBe('100%');
    expect(paperOnlineTimeframeOf({ venues: [VENUE] }, { venue: 'binance' })).toBe('1');
  });

  it('router 门面透传 venues，周期选择不靠「摊开 feed 顺手带出来」', () => {
    const feed = feedOf({});
    const facade = createRouterQueryFacade({} as InvestRouter, feed as unknown as HostFeed);
    // 门面用 `{...feed}` 摊开 inner；哪天改成白名单，这条会失败而不是静默退回
    // 「没有周期 → 没有 bar → 参考价成交」。
    expect(facade.venues).toEqual([VENUE]);
    expect(paperOnlineTimeframeOf(facade, { venue: 'binance' })).toBe('1');
  });

  it('各 provider 的 paper ticker 写法都映射到同一份线上查询', async () => {
    const cases: ReadonlyArray<{ readonly ref: typeof BASE; readonly ticker: string; readonly market: string }> = [
      { ref: { ...BASE, ticker: 'BTCUSDT' }, ticker: 'BTCUSDT', market: 'spot' },
      { ref: { ...BASE, venue: 'ccxt.binance', marketType: 'spot', ticker: 'BTC%2FUSDT' }, ticker: 'BTC/USDT', market: 'spot' },
      { ref: { ...BASE, venue: 'tencent', marketType: 'stock', exchange: 'sh', ticker: '600519' }, ticker: '600519', market: 'stock' },
      { ref: { ...BASE, venue: 'sse', marketType: 'etf', exchange: 'sh', ticker: '510300' }, ticker: '510300', market: 'etf' },
      { ref: { ...BASE, venue: 'fmp', marketType: 'stock', exchange: 'us', ticker: 'AAPL' }, ticker: 'AAPL', market: 'stock' },
      { ref: { ...BASE, venue: 'polymarket', marketType: 'prediction', exchange: 'polymarket', ticker: '0xabc.0' }, ticker: '0xabc.0', market: 'prediction' },
    ];
    for (const entry of cases) {
      const seen: FeedQuery[] = [];
      const feed = feedOf({
        venues: [{ ...VENUE, id: entry.ref.venue }],
        bars: async (query) => {
          seen.push(query);
          return { bars: [{ time: 0, open: 1, high: 1, low: 1, close: 1 }], asOf: 1 };
        },
      });
      await onlinePaperBarOf(feed, entry.ref);
      expect(seen[0]).toMatchObject({ venue: entry.ref.venue, ticker: entry.ticker, market: entry.market, online: true });
    }
  });

  it('线上只覆盖 tickSize/name，湖的 step/min/contractSize 保留', () => {
    expect(mergePaperInstrument(
      { stepSize: 0.001, minQty: 0.001, minNotional: 5, contractSize: 100, tickSize: 0.1 },
      { tickSize: 0.01, name: 'BTC / USDT' },
    )).toEqual({ stepSize: 0.001, minQty: 0.001, minNotional: 5, contractSize: 100, tickSize: 0.01, name: 'BTC / USDT' });
    expect(mergePaperInstrument(undefined, { tickSize: 0.01 })).toEqual({ tickSize: 0.01 });
    expect(mergePaperInstrument({ stepSize: 1 }, undefined)).toEqual({ stepSize: 1 });
  });

  it('instrument 从线上目录补 mintick 与名字；没有目录时 undefined', async () => {
    const feed = feedOf({
      symbolInfo: async (venue, ticker, market) => {
        expect([venue, ticker, market]).toEqual(['binance', 'BTCUSDT', 'spot']);
        return { ticker: 'BTCUSDT', mintick: 0.01, description: 'BTC / USDT' };
      },
    });
    await expect(onlinePaperInstrumentOf(feed, BASE)).resolves.toEqual({
      tickSize: 0.01,
      name: 'BTC / USDT',
    });
    await expect(onlinePaperInstrumentOf(feedOf({}), BASE)).resolves.toBeUndefined();
  });
});


describe('paper online 交易时段', () => {
  const ASHARE = {
    ...VENUE,
    id: 'tencent',
    clock: {
      timezone: 'Asia/Shanghai',
      sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
      auctions: [{ open: '09:15', close: '09:25' }, { open: '14:57', close: '15:00' }],
      holidays: [],
    },
  } as unknown as Venue;
  const query = { venue: 'tencent', marketType: 'stock', exchange: 'sh', ticker: '600519' };
  const feed = feedOf({ venues: [ASHARE] });

  it('盘中返回 open，连续市场/没有时钟返回 undefined', () => {
    const at = Date.parse('2026-12-09T10:00:00+08:00');
    expect(onlinePaperSessionOf(feed, query, at)).toMatchObject({
      open: true, start: Date.parse('2026-12-09T09:30:00+08:00'),
    });
    expect(onlinePaperSessionOf(feed, { ...query, venue: 'binance' }, at)).toBeUndefined();
  });

  it('盘前、午休与周末都算闭市，并给下一次开盘', () => {
    const morning = onlinePaperSessionOf(feed, query, Date.parse('2026-12-09T02:00:00+08:00'));
    expect(morning?.open).toBe(false);
    expect(morning?.nextOpenAt).toBe(Date.parse('2026-12-09T09:30:00+08:00'));

    const lunch = onlinePaperSessionOf(feed, query, Date.parse('2026-12-09T12:00:00+08:00'));
    expect(lunch?.open).toBe(false);
    expect(lunch?.nextOpenAt).toBe(Date.parse('2026-12-09T13:00:00+08:00'));

    const weekend = onlinePaperSessionOf(feed, query, Date.parse('2026-12-12T10:00:00+08:00'));
    expect(weekend?.open).toBe(false);
    expect(weekend?.nextOpenAt).toBe(Date.parse('2026-12-14T09:30:00+08:00'));
  });

  it('集合竞价按闭市处理：市价单不参与，下一次开盘是连续竞价', () => {
    const opening = onlinePaperSessionOf(feed, query, Date.parse('2026-12-09T09:20:00+08:00'));
    expect(opening?.open).toBe(false);
    expect(opening?.nextOpenAt).toBe(Date.parse('2026-12-09T09:30:00+08:00'));

    const closing = onlinePaperSessionOf(feed, query, Date.parse('2026-12-09T14:58:00+08:00'));
    expect(closing?.open).toBe(false);
    expect(closing?.nextOpenAt).toBe(Date.parse('2026-12-10T09:30:00+08:00'));
  });

  it('节假日按 venue 声明的假期跳过', () => {
    const holiday = {
      ...ASHARE,
      clock: { ...ASHARE.clock, holidays: ['2026-12-09'] },
    } as unknown as Venue;
    const session = onlinePaperSessionOf(feedOf({ venues: [holiday] }), query, Date.parse('2026-12-09T10:00:00+08:00'));
    expect(session?.open).toBe(false);
    expect(session?.nextOpenAt).toBe(Date.parse('2026-12-10T09:30:00+08:00'));
  });
});


describe('实时报价补 paper bar', () => {
  it('没有 bar 时用报价合成一根现价 bar', () => {
    const bar = paperBarFromQuote(undefined, {
      price: 4.069, at: 1_000, prevClose: 4.06, open: 4.071, high: 4.078, low: 4.06,
    });
    expect(bar).toEqual({ at: 1_000, open: 4.071, high: 4.078, low: 4.06, close: 4.069, prevClose: 4.06 });
  });

  it('日线 bar 比报价旧时保留日线振幅，收盘换成现价', () => {
    const daily = { at: 0, open: 4.071, high: 4.078, low: 4.06, close: 4.05 };
    const bar = paperBarFromQuote(daily, { price: 4.069, at: 120_000, prevClose: 4.04 });
    expect(bar).toEqual({ at: 120_000, open: 4.071, high: 4.078, low: 4.06, close: 4.069, prevClose: 4.04 });
  });

  it('不足一分钟的 1m bar 保留原样，只补昨收', () => {
    const minute = { at: 100_000, open: 4.06, high: 4.07, low: 4.05, close: 4.065 };
    const bar = paperBarFromQuote(minute, { price: 4.069, at: 130_000, prevClose: 4.04 });
    expect(bar).toEqual({ ...minute, prevClose: 4.04 });
  });
});
