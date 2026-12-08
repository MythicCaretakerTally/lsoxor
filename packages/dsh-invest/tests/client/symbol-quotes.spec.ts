// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSymbolQuotes, type SymbolQuoteTarget } from '../../src/client/symbol-catalog.ts';
import { instrumentRefKey } from '../../src/shared/invest/identity.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 一次请求的记录:URL、方法与请求体。 */
interface Call {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
}

/** 按请求体回答的 fetch 替身:回包里带上服务端会算好的 `spark` / `sparkAverage`。 */
function stubFetch(handler?: (targets: readonly SymbolQuoteTarget[]) => unknown): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
    calls.push({
      url: input,
      method: init?.method ?? 'GET',
      body: init?.body === undefined ? undefined : JSON.parse(init.body),
    });
    const targets = ((init?.body === undefined ? {} : JSON.parse(init.body)) as {
      readonly targets?: readonly SymbolQuoteTarget[];
    }).targets ?? [];
    const payload = handler === undefined
      ? {
        quotes: targets.map((target) => ({
          key: instrumentRefKey(target),
          venue: target.venue,
          ticker: target.ticker,
          ...(target.market === undefined ? {} : { market: target.market }),
          price: 110,
          prevClose: 100,
          pct: 10,
          chg: 10,
          spark: [100, 105, 110],
          sparkAverage: [100, 104, 108],
          providerId: target.venue,
          asOf: 1,
          fetchedAt: 1,
          stale: false,
        })),
      }
      : handler(targets);
    return { ok: true, status: 200, json: async () => payload };
  }));
  return calls;
}

/** 一条目标(带市场轴)。 */
function targetOf(venue: string, ticker: string, market = 'spot'): SymbolQuoteTarget {
  return { venue, ticker, market };
}

describe('loadSymbolQuotes', () => {
  it('走自选报价那条路:一次 POST 带回价格、分时与均价线', async () => {
    const calls = stubFetch();
    const quotes = await loadSymbolQuotes([targetOf('binance', 'BTCUSDT'), targetOf('tencent', '600519', 'stock')]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/dsh-invest/watchlist/quotes');
    expect(calls[0]!.method).toBe('POST');
    expect((calls[0]!.body as { targets: readonly SymbolQuoteTarget[] }).targets).toMatchObject([
      { venue: 'binance', ticker: 'BTCUSDT', market: 'spot' },
      { venue: 'tencent', ticker: '600519', market: 'stock' },
    ]);
    expect(quotes.get(instrumentRefKey({ venue: 'binance', ticker: 'BTCUSDT', market: 'spot' }))).toMatchObject({
      price: 110, pct: 10, spark: [100, 105, 110], sparkAverage: [100, 104, 108],
    });
  });

  it('同一 venue/ticker/market 只送一次;市场轴不同是两条', async () => {
    const calls = stubFetch();
    await loadSymbolQuotes([
      targetOf('binance', 'BTCUSDT'),
      targetOf('binance', 'BTCUSDT'),
      targetOf('binance', 'BTCUSDT', 'linear-usdt'),
    ]);
    const sent = (calls[0]!.body as { targets: readonly SymbolQuoteTarget[] }).targets;
    expect(sent).toHaveLength(2);
    expect(sent.map((one) => one.market)).toEqual(['spot', 'linear-usdt']);
  });

  it('没有目标的字段进不了请求体', async () => {
    const calls = stubFetch();
    await loadSymbolQuotes([
      { venue: '', ticker: 'BTCUSDT' },
      { venue: 'binance', ticker: '' },
      targetOf('binance', 'ETHUSDT'),
    ]);
    const sent = (calls[0]!.body as { targets: readonly SymbolQuoteTarget[] }).targets;
    expect(sent.map((one) => `${one.venue}:${one.ticker}`)).toEqual(['binance:ETHUSDT']);
  });

  it('上游失败 / 形状不对时返回空表,不抛', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 502, json: async () => ({}) })));
    expect((await loadSymbolQuotes([targetOf('binance', 'BTCUSDT')])).size).toBe(0);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ nope: true }) })));
    expect((await loadSymbolQuotes([targetOf('binance', 'BTCUSDT')])).size).toBe(0);
  });

  it('把调用方的中止信号交给请求', async () => {
    const controller = new AbortController();
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_input: string, init?: { signal?: AbortSignal }) => {
      signal = init?.signal;
      return { ok: true, status: 200, json: async () => ({ quotes: [] }) };
    }));
    await loadSymbolQuotes([targetOf('binance', 'BTCUSDT')], { signal: controller.signal });
    expect(signal).toBe(controller.signal);
    controller.abort();
    expect(signal?.aborted).toBe(true);
  });

  it('超过上限时截断', async () => {
    const calls = stubFetch();
    const targets = Array.from({ length: 260 }, (_, index) => targetOf('binance', `T${String(index)}`));
    await loadSymbolQuotes(targets);
    expect((calls[0]!.body as { targets: readonly SymbolQuoteTarget[] }).targets).toHaveLength(200);
  });
});
