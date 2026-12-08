// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 单标的分时（`eastmoney:symbol-trends`）的代码归一与载荷契约。
 *
 * 这一层不碰网络：`EgressPort.fetchJson` 是替身。最贵的三个错误是
 * **把「今天没成交」当故障**（空页要能画「今日暂无分时」）、**把不认识的代码
 * 当上游故障**（会每 5s 重打一次），以及**美股只试一个市场号**（NASDAQ 的票
 * 在 105，NYSE 的在 106，试错就永远空白）。
 *
 * @module tests/symbol-trends
 */

import { beforeEach, describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { eastmoneyDatasetProviders } from '../src/host/datasets.ts';
import { resetOverseasMarketCache } from '../src/host/stock-history.ts';
import { parseSymbolTrend, trendSecidsOf } from '../src/host/trends.ts';
import { SYMBOL_TRENDS_DATASET, tickerOfTarget, trendTickerOf } from '../src/shared/trends.ts';

/** 一条 `trends2` 的分钟行：时间, 开, 收, 高, 低, 量, 额, 均价。 */
function row(time: string, price: number, average: number): string {
  return `${time},${price},${price},${price},${price},1000,${price * 1000},${average}`;
}

/** A 股响应：昨收 100，两根分钟线。 */
const CN_FIXTURE = {
  rc: 0,
  data: {
    preClose: 100,
    trends: [row('2026-11-27 09:31', 101, 100.8), row('2026-11-27 09:32', 102, 101.4)],
  },
};

/** 替身出站端口；按 URL 决定回什么。 */
function fakePort(
  handler: (url: string) => { status?: number; body?: unknown; error?: Error } = () => ({}),
): { port: EgressPort; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        const { status = 200, body, error } = handler(url);
        if (error !== undefined) throw error;
        return { status, body };
      },
    },
  };
}

/** 读一次 dataset。 */
function read(
  provider: DatasetProvider,
  params: Record<string, unknown>,
  port: EgressPort,
): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return provider.read(ctx);
}

/** 按 id 取 provider。 */
function provider(): DatasetProvider {
  const found = eastmoneyDatasetProviders().find((one) => one.id === SYMBOL_TRENDS_DATASET);
  if (found === undefined) throw new Error(`没有 dataset ${SYMBOL_TRENDS_DATASET}`);
  return found;
}

beforeEach(() => {
  resetOverseasMarketCache();
});

describe('trendTickerOf', () => {
  it('认 A 股 / 港股 / 美股的常见写法', () => {
    expect(trendTickerOf('600519')).toEqual({ ticker: '600519', market: 'cn' });
    expect(trendTickerOf('sh600519')).toEqual({ ticker: 'sh600519', market: 'cn' });
    expect(trendTickerOf('600519.SS')).toEqual({ ticker: '600519', market: 'cn' });
    expect(trendTickerOf('hk00700')).toEqual({ ticker: '00700', market: 'hk' });
    expect(trendTickerOf('0700.HK')).toEqual({ ticker: '00700', market: 'hk' });
    expect(trendTickerOf('AAPL')).toEqual({ ticker: 'AAPL', market: 'us' });
    expect(trendTickerOf('brk.b')).toEqual({ ticker: 'BRK.B', market: 'us' });
  });

  it('不像任何一家时给 undefined', () => {
    expect(trendTickerOf('')).toBeUndefined();
    expect(trendTickerOf('  ')).toBeUndefined();
    expect(trendTickerOf('600519.SS.SS.SS')).toBeUndefined();
    expect(trendTickerOf('D05.SG')).toBeUndefined();
  });
});

describe('tickerOfTarget', () => {
  it('只读核心补齐的结构化 ticker，不再拆 instrumentId', () => {
    expect(tickerOfTarget({ ticker: '510050' })).toBe('510050');
    expect(tickerOfTarget({ ticker: '510050' })).toBe('510050');
    expect(tickerOfTarget({ ticker: '' })).toBeUndefined();
  });
});

describe('trendSecidsOf', () => {
  it('A 股按代码段定沪深', () => {
    expect(trendSecidsOf('600519')?.secids).toEqual(['1.600519']);
    expect(trendSecidsOf('000001')?.secids).toEqual(['0.000001']);
    expect(trendSecidsOf('510050')?.secids).toEqual(['1.510050']);
    expect(trendSecidsOf('159915')?.secids).toEqual(['0.159915']);
  });

  it('港股固定 116，美股三个市场号都试', () => {
    expect(trendSecidsOf('hk00700')).toMatchObject({ market: 'hk', secids: ['116.00700'] });
    expect(trendSecidsOf('AAPL')).toMatchObject({
      market: 'us',
      secids: ['105.AAPL', '106.AAPL', '107.AAPL'],
    });
  });
});

describe('parseSymbolTrend', () => {
  it('第 3 列是价格、第 8 列是均价、preClose 是基线', () => {
    expect(parseSymbolTrend(CN_FIXTURE, '600519')).toEqual({
      previousClose: 100,
      points: [
        { time: '2026-11-27 09:31', price: 101, averagePrice: 100.8, volume: 1000 },
        { time: '2026-11-27 09:32', price: 102, averagePrice: 101.4, volume: 1000 },
      ],
    });
  });

  it('坏行只丢那个点，不让整条分时消失', () => {
    const parsed = parseSymbolTrend({
      rc: 0,
      data: { preClose: 100, trends: ['2026-11-27 09:31,,', row('2026-11-27 09:32', 102, 101.4)] },
    }, '600519');
    expect(parsed.points).toHaveLength(1);
  });

  it('缺昨收只少基线，不把一分钟序列也丢掉', () => {
    const parsed = parseSymbolTrend({
      rc: 0,
      data: { trends: [row('2026-11-27 09:31', 101, 100.8)] },
    }, '600519');
    expect(parsed.previousClose).toBeUndefined();
    expect(parsed.points).toHaveLength(1);
  });
});

describe(`${SYMBOL_TRENDS_DATASET}`, () => {
  it('声明 ticker 参数，30s 地板', () => {
    const one = provider();
    expect(one.params?.['ticker']).toMatchObject({ type: 'string' });
    expect(one.minIntervalMs).toBe(30_000);
  });

  it('A 股：一次请求，载荷带昨收与均价', async () => {
    const { port, urls } = fakePort(() => ({ body: CN_FIXTURE }));
    const payload = await read(provider(), { ticker: '600519' }, port);
    expect(payload).toEqual({
      ticker: '600519',
      market: 'cn',
      previousClose: 100,
      points: [
        { time: '2026-11-27 09:31', price: 101, averagePrice: 100.8, volume: 1000 },
        { time: '2026-11-27 09:32', price: 102, averagePrice: 101.4, volume: 1000 },
      ],
    });
    expect(urls[0]).toContain('/api/qt/stock/trends2/get');
    expect(urls[0]).toContain('secid=1.600519');
    expect(urls[0]).toContain('ndays=1');
  });

  it('trends 为空数组是合法空页', async () => {
    const { port } = fakePort(() => ({ body: { rc: 0, data: { preClose: 100, trends: [] } } }));
    await expect(read(provider(), { ticker: '600519' }, port))
      .resolves.toMatchObject({ points: [] });
  });

  it('上游 data 为空是 not-covered', async () => {
    const { port } = fakePort(() => ({ body: { rc: 0, data: null } }));
    await expect(read(provider(), { ticker: '600519' }, port))
      .rejects.toMatchObject({ name: 'FeedError', code: 'not-covered' });
  });

  it('不认识的代码在发请求之前就拒', async () => {
    const { port, urls } = fakePort(() => ({ body: CN_FIXTURE }));
    await expect(read(provider(), { ticker: '!!' }, port))
      .rejects.toMatchObject({ name: 'FeedError', code: 'not-covered' });
    expect(urls).toEqual([]);
  });

  it('缺 ticker 是 bad-args', async () => {
    const { port, urls } = fakePort(() => ({ body: CN_FIXTURE }));
    await expect(read(provider(), {}, port))
      .rejects.toMatchObject({ name: 'FeedError', code: 'bad-args' });
    expect(urls).toEqual([]);
  });

  it('429 折成 rate-limited', async () => {
    const { port } = fakePort(() => ({ status: 429 }));
    await expect(read(provider(), { ticker: '600519' }, port))
      .rejects.toMatchObject({ name: 'FeedError', code: 'rate-limited' });
  });

  it('美股：试到第二个市场号，之后同一只票从命中过的那个开始', async () => {
    const { port, urls } = fakePort((url) => url.includes('106.AAPL')
      ? { body: { rc: 0, data: { preClose: 200, trends: [row('2026-11-26 22:31', 201, 200.5)] } } }
      : { body: { rc: 0, data: null } });
    const first = await read(provider(), { ticker: 'AAPL' }, port);
    expect(first).toMatchObject({ ticker: 'AAPL', market: 'us', previousClose: 200 });
    expect(urls.map((url) => /10[567]\.AAPL/.exec(url)?.[0])).toEqual(['105.AAPL', '106.AAPL']);

    urls.length = 0;
    await read(provider(), { ticker: 'AAPL' }, port);
    expect(urls[0]).toContain('secid=106.AAPL');
  });
});
