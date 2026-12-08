import { describe, expect, test, vi } from 'vitest';
import type { DetailFetchJson, DetailPorts } from 'dsh-invest';
import { NAME_CACHE_LIMIT, tencentQuoteReader } from '../src/host/detail.ts';

const ASOF = Date.parse('2026-11-05T14:32:05+08:00');

function quote(overrides: Record<number, string> = {}): string[] {
  const values = Array.from({ length: 88 }, () => '');
  values[1] = '贵州茅台';
  values[3] = '10.00';
  values[4] = '9.80';
  values[5] = '9.90';
  values[6] = '1000';
  values[30] = '20261105143205';
  values[31] = '0.20';
  values[32] = '2.04';
  values[33] = '10.20';
  values[34] = '9.70';
  values[37] = '120000';
  values[38] = '1.2';
  values[47] = '10.78';
  values[48] = '8.82';
  for (let index = 0; index < 5; index += 1) {
    values[9 + index * 2] = String(10 - index * 0.01);
    values[10 + index * 2] = String(100 + index);
    values[19 + index * 2] = String(10.01 + index * 0.01);
    values[20 + index * 2] = String(90 + index);
  }
  for (const [index, value] of Object.entries(overrides)) values[Number(index)] = value;
  return values;
}

function ports(fetchJson: DetailFetchJson, now = ASOF): DetailPorts {
  return { fetchJson, now: () => now, warn: () => {} };
}

function fqklineBody(symbol: string, values: string[]) {
  return { data: { [symbol]: { qt: { [symbol]: values } } } };
}

describe('tencent depth provider', () => {
  test('首次 K 线首跳：名称、五档、统计、量单位、时间', async () => {
    const fetchJson = vi.fn(async () => ({ status: 200, body: fqklineBody('sh600519', quote()) })) as unknown as DetailFetchJson;
    const result = await tencentQuoteReader().depth!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(fetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.name).toBe('贵州茅台');
    expect(result.data.last).toBe(10);
    expect(result.data.prevClose).toBe(9.8);
    expect(result.data.bids).toHaveLength(5);
    expect(result.data.asks).toHaveLength(5);
    expect(result.data.volume).toBe(100_000);
    expect(result.data.bids[0]).toEqual({ price: 10, volume: 10_000 });
    expect(result.data.timezone).toBe('Asia/Shanghai');
    expect(result.asOf).toBe(ASOF);
  });

  test('688 的总量单位是股；五档仍是手，乘 100', async () => {
    const values = quote({ 3: '20.00', 4: '19.00', 6: '1000', 9: '20.00', 10: '1000' });
    const fetchJson = vi.fn(async () => ({ status: 200, body: fqklineBody('sh688017', values) })) as unknown as DetailFetchJson;
    const result = await tencentQuoteReader().depth!(
      { venue: 'tencent', ticker: '688017', locale: 'zh' },
      ports(fetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.volume).toBe(1_000);
    expect(result.data.bids[0]).toEqual({ price: 20, volume: 100_000 });
  });

  test('K 线首跳 429 也回退 qt，不拿 K 线限速挡住盘口', async () => {
    const fetchJson = vi.fn(async (url: string) => url.includes('fqkline')
      ? { status: 429, body: {} }
      : { status: 200, body: { sh600519: quote() } }) as unknown as DetailFetchJson;
    const result = await tencentQuoteReader().depth!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(fetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.last).toBe(10);
  });

  test('K 线首跳失败回退 qt，名称缺席但盘口可用', async () => {
    const fetchJson = vi.fn(async (url: string) => url.includes('fqkline')
      ? { status: 500, body: {} }
      : { status: 200, body: { sh600519: quote() } }) as unknown as DetailFetchJson;
    const result = await tencentQuoteReader().depth!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(fetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.name).toBeUndefined();
    expect(result.data.last).toBe(10);
  });

  test('404 → not-covered；429 → rate-limited', async () => {
    const missing = vi.fn(async () => ({ status: 404, body: {} })) as unknown as DetailFetchJson;
    const missingResult = await tencentQuoteReader().depth!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(missing),
    );
    expect(missingResult).toMatchObject({ ok: false, code: 'not-covered' });

    const limited = vi.fn(async () => ({ status: 429, body: {} })) as unknown as DetailFetchJson;
    const limitedResult = await tencentQuoteReader().depth!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(limited),
    );
    expect(limitedResult).toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
  });

  test('名称缓存超过上限后最早条目被淘汰，最近写入的仍命中', async () => {
    const fqklineSymbols: string[] = [];
    const fetchJson = vi.fn(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/newfqkline/get')) {
        const symbol = parsed.searchParams.get('param')!.split(',')[0]!;
        fqklineSymbols.push(symbol);
        return { status: 200, body: fqklineBody(symbol, quote({ 1: `名称${symbol}` })) };
      }
      // qt 的 symbol 在路径里（`/q=sh600519&fmt=json`，没有 `?`）。
      const symbol = parsed.pathname.replace(/^\/q=/, '').replace(/&.*$/, '');
      return { status: 200, body: { [symbol]: quote({ 1: `名称${symbol}` }) } };
    }) as unknown as DetailFetchJson;
    const provider = tencentQuoteReader();
    const symbolAt = (index: number): string => `sh${String(600_000 + index)}`;
    const tickerOf = (index: number): string => symbolAt(index).slice(2);
    const total = NAME_CACHE_LIMIT + 1;
    const ask = async (index: number) => provider.depth!(
      { venue: 'tencent', ticker: tickerOf(index), locale: 'zh' },
      ports(fetchJson),
    );

    for (let index = 0; index < total; index += 1) {
      expect((await ask(index)).ok).toBe(true);
    }
    expect(fqklineSymbols).toHaveLength(total);

    // 上限 +1 个之后第一个已被淘汰：重问它必须重新走 fqkline。
    await ask(0);
    expect(fqklineSymbols.filter((symbol) => symbol === symbolAt(0))).toHaveLength(2);

    // 最近写入的还在缓存里：只走 qt，名称照样命中。
    const recent = await ask(total - 1);
    expect(fqklineSymbols.filter((symbol) => symbol === symbolAt(total - 1))).toHaveLength(1);
    expect(recent.ok).toBe(true);
    if (recent.ok) expect(recent.data.name).toBe(`名称${symbolAt(total - 1)}`);
  });

  test('stale 由「无成交」或「时间超过 5 分钟」标出', async () => {
    const fetchJson = vi.fn(async () => ({ status: 200, body: fqklineBody('sh600519', quote()) })) as unknown as DetailFetchJson;
    const result = await tencentQuoteReader().depth!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(fetchJson, ASOF + 6 * 60_000),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stale).toBe(true);
    expect(result.data.stale).toBe(true);
  });

  test('收盘后标 marketClosed，不标 stale', async () => {
    const fetchJson = vi.fn(async () => ({ status: 200, body: fqklineBody('sh600519', quote()) })) as unknown as DetailFetchJson;
    const afterClose = Date.parse('2026-11-05T16:00:00+08:00');
    const result = await tencentQuoteReader().depth!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(fetchJson, afterClose),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.marketClosed).toBe(true);
    expect(result.data.stale).toBeUndefined();
    expect(result.stale).toBeUndefined();
  });

  test('accepts 认沪深 A 股与场内基金', () => {
    const provider = tencentQuoteReader();
    expect(provider.accepts({ venue: 'tencent', ticker: '600519' })).toBe(true);
    expect(provider.accepts({ venue: 'eastmoney', ticker: '600519' })).toBe(true);
    expect(provider.accepts({ venue: 'tencent', ticker: '510300' })).toBe(true);
    expect(provider.accepts({ venue: 'tencent', ticker: '159915' })).toBe(true);
    expect(provider.accepts({ venue: 'tencent', ticker: '700.HK' })).toBe(false);
  });
});

describe('名称缓存按工作区隔离', () => {
  test('两个 provider 不共享名称缓存（模块没有顶层缓存）', async () => {
    const fqklineSymbols: string[] = [];
    const fetchJson = vi.fn(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/newfqkline/get')) {
        const symbol = parsed.searchParams.get('param')!.split(',')[0]!;
        fqklineSymbols.push(symbol);
        return { status: 200, body: fqklineBody(symbol, quote()) };
      }
      const symbol = parsed.pathname.replace(/^\/q=/, '').replace(/&.*$/, '');
      return { status: 200, body: { [symbol]: quote() } };
    }) as unknown as DetailFetchJson;

    const first = tencentQuoteReader();
    const second = tencentQuoteReader();
    const query = { venue: 'tencent', ticker: '600519', locale: 'zh' } as const;

    await first.depth!(query, ports(fetchJson));
    expect(fqklineSymbols).toEqual(['sh600519']);
    // 第二个实例有自己的缓存：同一个标的必须重新走 fqkline。
    await second.depth!(query, ports(fetchJson));
    expect(fqklineSymbols).toEqual(['sh600519', 'sh600519']);
    // 第一个实例仍然命中自己的缓存，不再打 fqkline。
    await first.depth!(query, ports(fetchJson));
    expect(fqklineSymbols).toEqual(['sh600519', 'sh600519']);
  });

  test('同一个 provider 的两个工作区不共享名称缓存', async () => {
    const fqklineA: string[] = [];
    const fqklineB: string[] = [];
    const makeFetch = (sink: string[]): DetailFetchJson => (async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/newfqkline/get')) {
        const symbol = parsed.searchParams.get('param')!.split(',')[0]!;
        sink.push(symbol);
        return { status: 200, body: fqklineBody(symbol, quote()) };
      }
      const symbol = parsed.pathname.replace(/^\/q=/, '').replace(/&.*$/, '');
      return { status: 200, body: { [symbol]: quote() } };
    }) as unknown as DetailFetchJson;

    const provider = tencentQuoteReader();
    const query = { venue: 'tencent', ticker: '600519', locale: 'zh' } as const;
    const workspaceA = makeFetch(fqklineA);
    const workspaceB = makeFetch(fqklineB);

    await provider.depth!(query, ports(workspaceA));
    await provider.depth!(query, ports(workspaceB));
    expect(fqklineA).toEqual(['sh600519']);
    expect(fqklineB).toEqual(['sh600519']);
    // 切回 A：命中 A 自己的缓存，不再打 fqkline。
    await provider.depth!(query, ports(workspaceA));
    expect(fqklineA).toEqual(['sh600519']);
  });
});

describe('tencent ticker provider', () => {
  test('一条 qt 报价 → StreamTicker；价/昨收/开高低/涨跌/量额', async () => {
    const fetchJson = vi.fn(async (url: string) => {
      expect(url).toContain('qt.gtimg.cn');
      return { status: 200, body: { sh600519: quote() } };
    }) as unknown as DetailFetchJson;
    const result = await tencentQuoteReader().ticker(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(fetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({
      last: 10,
      bid: 10,
      ask: 10.01,
      open: 9.9,
      high: 10.2,
      low: 9.7,
      prevClose: 9.8,
      changePct: 2.04,
      baseVolume: 100_000,
      quoteVolume: 120_000 * 10_000,
      timestamp: ASOF,
    });
  });

  test('限速 / 空响应 / 不支持的标的', async () => {
    const limited = await tencentQuoteReader().ticker(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(vi.fn(async () => ({ status: 429, body: {} })) as unknown as DetailFetchJson),
    );
    expect(limited).toMatchObject({ ok: false, code: 'rate-limited', retryable: true });

    const empty = await tencentQuoteReader().ticker(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(vi.fn(async () => ({ status: 200, body: {} })) as unknown as DetailFetchJson),
    );
    expect(empty).toMatchObject({ ok: false, code: 'not-covered' });

    const fetchJson = vi.fn(async () => ({ status: 200, body: {} })) as unknown as DetailFetchJson;
    const etf = await tencentQuoteReader().ticker(
      { venue: 'tencent', ticker: '510300', locale: 'zh' },
      ports(fetchJson),
    );
    expect(etf).toMatchObject({ ok: false });
    expect(fetchJson).toHaveBeenCalled();
  });
});
