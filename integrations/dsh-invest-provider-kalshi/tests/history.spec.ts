import { describe, expect, it } from 'vitest';
import type { HistoryFacet } from 'dsh-invest';
import { createKalshiHistory, planSlices } from '../src/host/history.ts';
import { KalshiError } from '../src/host/errors.ts';
import { UPSTREAM_MAX_CANDLES } from '../src/shared/descriptor.ts';
import { BTC_DETAIL, CANDLES, fakePort, NOT_FOUND_BODY, queryOf } from './helpers.ts';

/** 2026-11-27T21:00:00Z —— 夹具里第一根 1h 的开盘时刻。 */
const D27_21 = Date.UTC(2026, 10, 27, 21);
/** 2026-11-28T00:00:00Z —— UTC 日的分界。 */
const D28_00 = Date.UTC(2026, 10, 28, 0);
/** 2026-11-28T04:00:00Z —— 夹具里最后一根 1h 的开盘时刻。 */
const D28_04 = Date.UTC(2026, 10, 28, 4);

/** 默认应答：详情给真实市场，K 线给真实片段。 */
function respond(url: string) {
  if (url.includes('/candlesticks')) return { status: 200, body: CANDLES };
  return { status: 200, body: BTC_DETAIL };
}

/**
 * 读一次。
 * @param extra - 覆盖窗口 / 周期。
 * @param respondWith - 覆盖应答。
 * @param facet - 复用同一个切面（测缓存用）。
 */
async function read(
  extra: Parameters<typeof queryOf>[1] = {},
  respondWith: (url: string) => { readonly status: number; readonly body: unknown } = respond,
  facet: HistoryFacet = createKalshiHistory(),
) {
  const port = fakePort(respondWith);
  const page = await facet.fetch(queryOf('KXBTCD-26NOV2817-T58999.99', extra), port);
  return { page, port, facet };
}

describe('kalshi history caps 与请求形状', () => {
  it('先读市场详情拿 event_ticker，再打 series 下的 candlesticks', async () => {
    const { port } = await read({ from: D27_21, to: D28_04, limit: 8 });
    expect(port.calls).toHaveLength(2);
    expect(port.calls[0]!.url).toBe('https://api.elections.kalshi.com/trade-api/v2/markets/KXBTCD-26NOV2817-T58999.99');
    const url = new URL(port.calls[1]!.url);
    expect(url.pathname).toBe('/trade-api/v2/series/KXBTCD/markets/KXBTCD-26NOV2817-T58999.99/candlesticks');
    expect(url.searchParams.get('period_interval')).toBe('60');
    expect(url.searchParams.get('start_ts')).toBe(String(Math.floor(D27_21 / 1000)));
    // 向上取整：覆盖 `to` 那一刻所属的那根（它的 end_period_ts 就是上界）。
    expect(url.searchParams.get('end_ts')).toBe(String(Math.ceil(D28_04 / 1000)));
    for (const call of port.calls) {
      expect(call.headers?.['user-agent']).toBe('dsh-invest-provider-kalshi/0.1 (support@dsh-invest.com)');
    }
  });

  it('series 在切面内缓存：第二次读只再打 candlesticks', async () => {
    const facet = createKalshiHistory();
    const first = await read({ from: D27_21, to: D28_04 }, respond, facet);
    const second = await read({ from: D27_21, to: D28_04 }, respond, facet);
    expect(first.port.calls).toHaveLength(2);
    expect(second.port.calls).toHaveLength(1);
    expect(second.port.calls[0]!.url).toContain('/candlesticks');
  });

  it('坏 ticker / 未声明周期都是 not-covered，且不打网络', async () => {
    for (const [symbol, timeframe] of [
      ['not a ticker', '1h'],
      ['KXBTCD-26NOV2817-T58999.99', '1m'],
    ] as const) {
      const port = fakePort(respond);
      const error = await createKalshiHistory()
        .fetch({ ...queryOf(symbol), series: { ...queryOf(symbol).series, timeframe } }, port)
        .catch((one: unknown) => one);
      expect((error as KalshiError).code).toBe('not-covered');
      expect(port.calls).toEqual([]);
    }
  });
});

describe('kalshi history 1h 解析', () => {
  it('eventTime = end_period_ts − 1 小时；美元字符串转 number；volume / openInterest 保留', async () => {
    const { page } = await read({ from: D27_21, to: D28_04, limit: 8 });
    expect(page.bars).toHaveLength(8);
    expect(page.bars[0]!.eventTime).toBe(D27_21);
    expect(page.bars[7]!.eventTime).toBe(D28_04);
    // 2026-11-28 01:00–02:00 那一根（真实值）。
    expect(page.bars[4]).toEqual({
      eventTime: Date.UTC(2026, 10, 28, 1),
      open: 0.89,
      high: 0.94,
      low: 0.88,
      close: 0.93,
      volume: 3521.16,
      openInterest: 21410.4,
    });
  });

  it('返回的是紧邻 to 的尾部 limit 根，不是头部', async () => {
    const { page } = await read({ from: D27_21, to: D28_04, limit: 2 });
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 10, 28, 3), D28_04]);
    expect(page.bars.map((bar) => bar.close)).toEqual([0.88, 0.9]);
  });

  it('裁到 [from, to] 闭区间', async () => {
    const { page } = await read({ from: D28_00, to: D28_04, limit: 100 });
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([
      Date.UTC(2026, 10, 28, 0),
      Date.UTC(2026, 10, 28, 1),
      Date.UTC(2026, 10, 28, 2),
      Date.UTC(2026, 10, 28, 3),
      D28_04,
    ]);
  });

  it('窗口内没有 K 线是合法空页，不抛错', async () => {
    const { page } = await read(
      { from: Date.UTC(2020, 0, 1), to: Date.UTC(2020, 0, 31) },
      (url) => (url.includes('/candlesticks')
        ? { status: 200, body: { candlesticks: [], ticker: 'KXBTCD-26NOV2817-T58999.99' } }
        : { status: 200, body: BTC_DETAIL }),
    );
    expect(page.bars).toEqual([]);
  });

  it('没有 OHLC 的小时（上游只给 previous_dollars）被跳过：不造零振幅假 K 线', async () => {
    const { page } = await read({ from: D27_21, to: D28_04, limit: 100 }, (url) => (
      url.includes('/candlesticks')
        ? {
          status: 200,
          body: {
            candlesticks: [
              ...CANDLES.candlesticks,
              // 2026-11-28 05:00 桶：真实形状的「这一小时没有成交」。
              { end_period_ts: 1795845600, open_interest_fp: '28274.34', price: { previous_dollars: '0.9000' }, volume_fp: '0.00' },
            ],
          },
        }
        : { status: 200, body: BTC_DETAIL }
    ));
    expect(page.bars).toHaveLength(8);
  });
});

/** 一份 1d 查询（series.timeframe 必须是契约写法 `1d`）。 */
function query1d(extra: Parameters<typeof queryOf>[1] = {}) {
  const base = queryOf('KXBTCD-26NOV2817-T58999.99', extra);
  return { ...base, series: { ...base.series, timeframe: '1d' as const } };
}

describe('kalshi history 1d 聚合', () => {
  it('按 UTC 日聚：first open / max high / min low / last close / volume 求和', async () => {
    const page = await createKalshiHistory()
      .fetch(query1d({ from: Date.UTC(2026, 10, 27), to: D28_04 + 3_600_000 - 1, limit: 10 }), fakePort(respond));
    expect(page.bars).toHaveLength(2);
    expect(page.bars[0]).toEqual({
      eventTime: Date.UTC(2026, 10, 27),
      open: 0.82,
      high: 0.86,
      low: 0.77,
      close: 0.86,
      volume: 33613.61,
      openInterest: 30096.61,
    });
    expect(page.bars[1]).toEqual({
      eventTime: D28_00,
      open: 0.87,
      high: 0.94,
      low: 0.87,
      close: 0.9,
      volume: 26839.89,
      openInterest: 28274.34,
    });
  });

  it('1d 的请求仍然只打 period_interval=60', async () => {
    const port = fakePort(respond);
    await createKalshiHistory()
      .fetch(query1d({ from: Date.UTC(2026, 10, 27), to: D28_04 + 3_600_000 - 1, limit: 10 }), port);
    const candleCall = port.calls.find((call) => call.url.includes('/candlesticks'))!;
    expect(new URL(candleCall.url).searchParams.get('period_interval')).toBe('60');
  });

  it('日线窗口超过 5000 根 1h 时切成多段，并从 to 往过去走', async () => {
    const slices = planSlices(0, 24_000 * 3_600_000);
    expect(slices.length).toBeGreaterThan(1);
    for (const slice of slices) {
      expect(slice.endSeconds - slice.startSeconds).toBeLessThanOrEqual(UPSTREAM_MAX_CANDLES * 3_600);
    }
    // 相邻段无缝且不重叠。
    for (let index = 1; index < slices.length; index += 1) {
      expect(slices[index]!.endSeconds).toBe(slices[index - 1]!.startSeconds);
    }
    expect(slices[0]!.endSeconds).toBe(24_000 * 3600);
    expect(slices.at(-1)!.startSeconds).toBe(0);
  });

  it('maxSlices 截断时留下紧邻 to 的段', async () => {
    const slices = planSlices(0, 24_000 * 3_600_000, 2);
    expect(slices).toHaveLength(2);
    expect(slices[0]!.endSeconds).toBe(24_000 * 3600);
  });
});

describe('kalshi history 错误', () => {
  it('市场详情 404 → not-covered；429 → rate-limited；5xx → upstream-error', async () => {
    const cases = [
      [404, 'not-covered'],
      [429, 'rate-limited'],
      [500, 'upstream-error'],
      [400, 'upstream-error'],
    ] as const;
    for (const [status, code] of cases) {
      const facet = createKalshiHistory();
      const error = await facet.fetch(queryOf('KXBTCD-26NOV2817-T58999.99'), fakePort(() => ({ status, body: NOT_FOUND_BODY })))
        .catch((one: unknown) => one);
      expect((error as KalshiError).code).toBe(code);
      expect(facet.classifyError!(error)).toBe(code);
    }
  });

  it('K 线 404 → not-covered；429 → rate-limited；5xx → upstream-error', async () => {
    for (const [status, code] of [[404, 'not-covered'], [429, 'rate-limited'], [503, 'upstream-error']] as const) {
      const facet = createKalshiHistory();
      const port = fakePort((url) => (url.includes('/candlesticks')
        ? { status, body: NOT_FOUND_BODY }
        : { status: 200, body: BTC_DETAIL }));
      const error = await facet.fetch(queryOf('KXBTCD-26NOV2817-T58999.99'), port).catch((one: unknown) => one);
      expect((error as KalshiError).code).toBe(code);
    }
  });

  it('形状不认识 → upstream-error', async () => {
    const bad = [
      { ok: true }, // 详情没有 market
      { market: { title: 'no ticker' } },
    ];
    for (const body of bad) {
      const error = await createKalshiHistory()
        .fetch(queryOf('KXBTCD-26NOV2817-T58999.99'), fakePort(() => ({ status: 200, body })))
        .catch((one: unknown) => one);
      expect((error as KalshiError).code).toBe('upstream-error');
    }

    const badCandles = [
      { candlesticks: 'nope' },
      { candlesticks: [{ price: {} }] }, // 缺 end_period_ts
      { candlesticks: [{ end_period_ts: 1795831200, price: { open_dollars: 'abc', high_dollars: '1', low_dollars: '1', close_dollars: '1' } }] },
    ];
    for (const body of badCandles) {
      const facet = createKalshiHistory();
      const port = fakePort((url) => (url.includes('/candlesticks')
        ? { status: 200, body }
        : { status: 200, body: BTC_DETAIL }));
      const error = await facet.fetch(queryOf('KXBTCD-26NOV2817-T58999.99'), port).catch((one: unknown) => one);
      expect((error as KalshiError).code).toBe('upstream-error');
    }
  });

  it('from > to 是 bad-args（折成 not-covered，不重试）', async () => {
    const facet = createKalshiHistory();
    const error = await facet.fetch(queryOf('KXBTCD-26NOV2817-T58999.99', { from: 2_000, to: 1_000 }), fakePort(respond))
      .catch((one: unknown) => one);
    expect((error as KalshiError).code).toBe('bad-args');
    expect(facet.classifyError!(error)).toBe('not-covered');
  });

  it('没有 from / to 时按 limit × 周期回推窗口', async () => {
    const facet = createKalshiHistory({ now: () => D28_04 + 1_800_000 });
    const port = fakePort(respond);
    await facet.fetch(queryOf('KXBTCD-26NOV2817-T58999.99', { limit: 3 }), port);
    const url = new URL(port.calls.find((call) => call.url.includes('/candlesticks'))!.url);
    const start = Number(url.searchParams.get('start_ts'));
    const end = Number(url.searchParams.get('end_ts'));
    expect(end - start).toBe(3 * 3_600);
  });
});
