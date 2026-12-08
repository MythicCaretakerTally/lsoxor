import { describe, expect, it } from 'vitest';
import type { HistoryQuery } from 'dsh-invest';
import { createPolymarketHistory, planWindows } from '../src/host/history.ts';
import { FIDELITY_MINUTES } from '../src/shared/descriptor.ts';
import { classifyPolymarketError, PolymarketError } from '../src/host/errors.ts';
import { createTokenResolver } from '../src/host/tokens.ts';
import { gammaMarket, portOf, pricePoints, queryOf } from './helpers.ts';

/** 固定的「现在」:2026-10-20 12:00 UTC。 */
const T = Date.parse('2026-10-20T12:00:00Z');

/** 一条历史查询。 */
function query(overrides: {
  readonly symbol?: string;
  readonly timeframe?: string;
  readonly from?: number;
  readonly to?: number;
  readonly limit?: number;
} = {}): HistoryQuery {
  return {
    series: {
      venue: 'polymarket',
      family: 'prediction',
      symbol: overrides.symbol ?? '559652',
      timeframe: (overrides.timeframe ?? '1h') as HistoryQuery['series']['timeframe'],
    },
    ...(overrides.from === undefined ? {} : { from: overrides.from }),
    ...(overrides.to === undefined ? {} : { to: overrides.to }),
    ...(overrides.limit === undefined ? {} : { limit: overrides.limit }),
  };
}

/**
 * 造一个能同时回答 Gamma 市场详情与 CLOB 概率序列的假出站面。
 * @param points - 概率点(秒)。
 * @param options - `pricesStatus` 可模拟非 200。
 */
function fakePort(
  points: readonly { t: number; p: number }[],
  options: { readonly pricesStatus?: number } = {},
) {
  return portOf((url) => {
    if (url.includes('/prices-history')) {
      if (options.pricesStatus !== undefined) {
        return { status: options.pricesStatus, body: { error: 'nope' } };
      }
      const start = Number(queryOf(url, 'startTs') ?? 0);
      const end = Number(queryOf(url, 'endTs') ?? 0);
      return {
        status: 200,
        body: { history: points.filter((one) => one.t >= start && one.t <= end) },
      };
    }
    if (url.includes('/markets/')) return { status: 200, body: gammaMarket() };
    return { status: 404, body: null };
  });
}

describe('窗口切片', () => {
  it('每片不超过 15 天,并从 to 往过去走', () => {
    const windows = planWindows(T - 40 * 86_400_000, T, 24);
    expect(windows).toHaveLength(3);
    expect(windows[0]!.endSeconds).toBeGreaterThanOrEqual(Math.floor(T / 1000));
    for (const window of windows) {
      expect(window.endSeconds - window.startSeconds).toBeLessThanOrEqual(15 * 86_400);
      expect(window.startSeconds).toBeLessThan(window.endSeconds);
    }
    // 从新到旧:下一片的终点 = 上一片的起点。
    for (let index = 1; index < windows.length; index += 1) {
      expect(windows[index]!.endSeconds).toBe(windows[index - 1]!.startSeconds);
    }
  });

  it('被 maxWindows 截断时保留紧邻 to 的那几片', () => {
    const windows = planWindows(T - 400 * 86_400_000, T, 2);
    expect(windows).toHaveLength(2);
    const oldestSeconds = windows[1]!.startSeconds;
    expect(oldestSeconds).toBeGreaterThan(Math.floor((T - 31 * 86_400_000) / 1000));
  });
});

describe('history.fetch', () => {
  it('空页是空页:{ bars: [] },不是错误', async () => {
    const port = fakePort([]);
    const history = createPolymarketHistory({ now: () => T });
    await expect(history.fetch(query({ limit: 100 }), port)).resolves.toEqual({ bars: [] });
  });

  it('两页 tiling:第二页严格更早、与第一页无重叠', async () => {
    const points = pricePoints(Math.floor((T - 6 * 3_600_000) / 1000), Math.floor(T / 1000), 60, (t) => 0.4 + (t % 5) / 100);
    const port = fakePort(points);
    const history = createPolymarketHistory({ now: () => T });

    const page1 = await history.fetch(query({ limit: 3 }), port);
    expect(page1.bars).toHaveLength(3);
    const oldest = page1.bars[0]!.eventTime;

    const page2 = await history.fetch(query({ limit: 3, to: oldest - 1 }), port);
    expect(page2.bars.length).toBeGreaterThan(0);
    expect(page2.bars.at(-1)!.eventTime).toBeLessThan(oldest);
    const seen = new Set(page1.bars.map((bar) => bar.eventTime));
    for (const bar of page2.bars) expect(seen.has(bar.eventTime)).toBe(false);
  });

  it('limit 很小时返回最近的几根,不是窗口里最旧的几根', async () => {
    const points = pricePoints(Math.floor((T - 6 * 3_600_000) / 1000), Math.floor(T / 1000), 60);
    const port = fakePort(points);
    const history = createPolymarketHistory({ now: () => T });
    const page = await history.fetch(query({ limit: 2 }), port);
    expect(page.bars).toHaveLength(2);
    expect(page.bars.at(-1)!.eventTime).toBe(Math.floor(T / 3_600_000) * 3_600_000);
  });

  it('长窗口按 15 天切片请求(日线 40 天 = 3 次)', async () => {
    const points = pricePoints(
      Math.floor((T - 45 * 86_400_000) / 1000),
      Math.floor(T / 1000),
      86_400,
    );
    const port = fakePort(points);
    const history = createPolymarketHistory({ now: () => T });
    const page = await history.fetch(query({ timeframe: '1d', limit: 40 }), port);
    expect(page.bars).toHaveLength(40);
    const priceCalls = port.calls.filter((url) => url.includes('/prices-history'));
    expect(priceCalls).toHaveLength(3);
    // 每片都带**比日线更细**的 fidelity(60 分钟点),否则每根 K 线都是 O=H=L=C 的十字星。
    for (const url of priceCalls) expect(queryOf(url, 'fidelity')).toBe('60');
  });

  it('token 回查命中缓存:第二次取数不再打 Gamma', async () => {
    const points = pricePoints(Math.floor((T - 4 * 3_600_000) / 1000), Math.floor(T / 1000), 60);
    const port = fakePort(points);
    const resolver = createTokenResolver();
    const history = createPolymarketHistory({ now: () => T, resolver });

    await history.fetch(query({ limit: 3 }), port);
    const gammaAfterFirst = port.calls.filter((url) => url.includes('/markets/')).length;
    expect(gammaAfterFirst).toBe(1);

    await history.fetch(query({ limit: 3 }), port);
    expect(port.calls.filter((url) => url.includes('/markets/')).length).toBe(1);
  });

  it('同一窗口第二次取数命中缓存，不再打 CLOB', async () => {
    const points = pricePoints(Math.floor((T - 40 * 86_400_000) / 1000), Math.floor(T / 1000), 86_400);
    const port = fakePort(points);
    const history = createPolymarketHistory({ now: () => T, openWindowTtlMs: 30_000 });

    await history.fetch(query({ timeframe: '1d', limit: 40 }), port);
    const first = port.calls.filter((url) => url.includes('/prices-history')).length;
    await history.fetch(query({ timeframe: '1d', limit: 40 }), port);
    expect(port.calls.filter((url) => url.includes('/prices-history')).length).toBe(first);
  });

  it('小窗口被已缓存的大窗口覆盖时也不再打 CLOB', async () => {
    const points = pricePoints(Math.floor((T - 40 * 86_400_000) / 1000), Math.floor(T / 1000), 86_400);
    const port = fakePort(points);
    const history = createPolymarketHistory({ now: () => T });

    await history.fetch(query({ timeframe: '1d', limit: 40 }), port);
    const first = port.calls.filter((url) => url.includes('/prices-history')).length;
    // 模拟图表 live 轮询：只要最近两根，窗口完全落进刚缓存的 15 天片。
    await history.fetch(query({ timeframe: '1d', limit: 3, from: T - 3 * 86_400_000, to: T }), port);
    expect(port.calls.filter((url) => url.includes('/prices-history')).length).toBe(first);
  });

  it('limit<=2 的实时尾巴不吃历史缓存', async () => {
    const points = pricePoints(Math.floor((T - 40 * 86_400_000) / 1000), Math.floor(T / 1000), 86_400);
    const port = fakePort(points);
    const history = createPolymarketHistory({ now: () => T });

    await history.fetch(query({ timeframe: '1d', limit: 40 }), port);
    const first = port.calls.filter((url) => url.includes('/prices-history')).length;
    await history.fetch(query({ timeframe: '1d', limit: 2 }), port);
    expect(port.calls.filter((url) => url.includes('/prices-history')).length).toBeGreaterThan(first);
  });

  it('窗口边界平移一秒仍命中缓存', async () => {
    const points = pricePoints(Math.floor((T - 40 * 86_400_000) / 1000), Math.floor(T / 1000), 86_400);
    const port = fakePort(points);
    const history = createPolymarketHistory({ now: () => T });
    const q1 = query({ timeframe: '1d', limit: 40, to: T });
    const q2 = query({ timeframe: '1d', limit: 40, to: T + 1000 });
    await history.fetch(q1, port);
    const first = port.calls.filter((url) => url.includes('/prices-history')).length;
    await history.fetch(q2, port);
    const second = port.calls.filter((url) => url.includes('/prices-history')).length;
    expect(second).toBe(first);
  });

  it('429 折成 rate-limited(不是一脸 502)', async () => {
    const port = fakePort([], { pricesStatus: 429 });
    const history = createPolymarketHistory({ now: () => T });
    const error = await history.fetch(query({ limit: 10 }), port).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(PolymarketError);
    expect((error as PolymarketError).code).toBe('rate-limited');
    expect(classifyPolymarketError(error)).toBe('rate-limited');
  });

  it('形状不符的 ticker 在发请求前就被拒(not-covered)', async () => {
    const port = fakePort([]);
    const history = createPolymarketHistory({ now: () => T });
    const error = await history.fetch(query({ symbol: 'BTCUSDT' }), port).catch((reason: unknown) => reason);
    expect((error as PolymarketError).code).toBe('not-covered');
    expect(classifyPolymarketError(error)).toBe('not-covered');
    expect(port.calls).toHaveLength(0);
  });

  it('市场不存在时 not-covered', async () => {
    const port = portOf(() => ({ status: 404, body: null }));
    const history = createPolymarketHistory({ now: () => T });
    const error = await history.fetch(query(), port).catch((reason: unknown) => reason);
    expect((error as PolymarketError).code).toBe('not-covered');
  });

  it('fidelity 一律比周期细:否则每根 K 线都是零振幅十字星', () => {
    const history = createPolymarketHistory();
    const barMs: Readonly<Record<string, number>> = {
      '1h': 3_600_000,
      '4h': 14_400_000,
      '1d': 86_400_000,
      '1w': 604_800_000,
      '1M': 2_592_000_000,
    };
    for (const timeframe of history.caps.timeframes) {
      const fidelity = FIDELITY_MINUTES[timeframe];
      expect(fidelity, timeframe).toBeDefined();
      expect(fidelity! * 60_000, `${timeframe} 的 fidelity 必须小于一根 K 线`).toBeLessThan(barMs[timeframe]!);
    }
  });

  it('caps 只声明真能兑现的周期与正确的页宽', () => {
    const history = createPolymarketHistory();
    expect(history.caps.timeframes).toEqual(['1h', '4h', '1d', '1w', '1M']);
    expect(history.caps.adjust).toEqual(['none']);
    expect(history.caps.pageSize).toBe(2000);
  });
});
