// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 市值榜 dataset:`coingecko:top-coins`。
 *
 * 全部用固定 JSON 样本与出站替身，不碰网络。断言的是请求形状（URL / 头部）与
 * 失败分类，而不是日志文本：
 *
 *  · limit 只在 1–50；非法值是 `bad-args`，连上游都不打；
 *  · 坏行丢弃，rank 缺失用本次响应里的序号；
 *  · Key 只在 `x-cg-demo-api-key` 请求头，URL 里没有；
 *  · 429 → `rate-limited`，非数组 → `upstream-error`，空数组 → 空 rows。
 *
 * @module tests/top-coins
 */

import { describe, expect, it } from 'vitest';
import type { DatasetReadContext, EgressPort } from 'dsh-invest';
import {
  coingeckoDatasets,
  DatasetError,
  paramsOf,
  parseGlobalStats,
  parseTopCoins,
} from '../src/host/datasets.ts';
import { API_KEY_HEADER } from '../src/shared/descriptor.ts';
import {
  GLOBAL_STATS_DATASET,
  TOP_COINS_DATASET,
  type GlobalStatsPayload,
  type TopCoinsPayload,
} from '../src/shared/top-coins.ts';
import { fixedAuth } from './helpers.ts';

const KEY = 'cg-demo-key-should-never-leak';

/** 真实响应的一角：含 rank 缺失、坏 id、null 价格与数字字符串，用来钉住行过滤。 */
const SAMPLE = [
  {
    id: 'bitcoin',
    symbol: 'btc',
    name: 'Bitcoin',
    market_cap_rank: 1,
    current_price: 95000.12,
    price_change_percentage_24h: 2.34,
    market_cap: 1880000000000,
    total_volume: 42000000000,
  },
  {
    id: 'ethereum',
    symbol: 'eth',
    name: 'Ethereum',
    market_cap_rank: null,
    current_price: 3200.5,
    price_change_percentage_24h: -1.2,
    market_cap: 385000000000,
    total_volume: 15000000000,
  },
  {
    id: '',
    symbol: 'bad',
    name: 'Bad',
    market_cap_rank: 3,
    current_price: 1,
    price_change_percentage_24h: 0,
  },
  {
    id: 'broken',
    symbol: 'brk',
    name: 'Broken',
    market_cap_rank: 4,
    current_price: null,
    price_change_percentage_24h: 1,
  },
  {
    id: 'stringy',
    symbol: 'str',
    name: 'Stringy',
    market_cap_rank: 5,
    current_price: '1.5',
    price_change_percentage_24h: 1,
  },
  {
    id: 'solana',
    symbol: 'SOL',
    name: 'Solana',
    current_price: 180,
    price_change_percentage_24h: 0.5,
  },
];

/** 一次被记录的请求。 */
interface RecordedRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** 造一个记录 URL/头部的出站替身。 */
function fakePort(
  handler: (url: string) => { readonly status?: number; readonly body: unknown },
): { readonly port: EgressPort; readonly calls: RecordedRequest[] } {
  const calls: RecordedRequest[] = [];
  return {
    calls,
    port: {
      async fetchJson(url, init) {
        calls.push({ url, headers: init?.headers ?? {} });
        const { status = 200, body } = handler(url);
        return { status, body };
      },
    },
  };
}

/** 读取上下文；时钟与 signal 都不是这条 dataset 的断言对象。 */
function readOf(
  port: EgressPort,
  params: Readonly<Record<string, unknown>> = {},
): DatasetReadContext {
  return { params, port, signal: new AbortController().signal };
}

describe('dataset 声明', () => {
  it('id / 双语标题 / 轮询与缓存地板 / 载荷上限', () => {
    const [dataset] = coingeckoDatasets();
    expect(dataset!.id).toBe(TOP_COINS_DATASET);
    expect(dataset!.id).toBe('coingecko:top-coins');
    expect(dataset!.title.zh).toContain('市值');
    expect(dataset!.title.en.toLowerCase()).toContain('market cap');
    expect(dataset!.minIntervalMs).toBe(30_000);
    expect(dataset!.cacheTtlMs).toBe(30_000);
    expect(dataset!.maxBytes).toBe(512 * 1024);
    expect(dataset!.params?.['limit']).toBeTruthy();
    expect(dataset!.subscribe).toBeUndefined();
  });

  it('classifyError:结构化错误折成数据面码，bad-args 不交给核心', () => {
    const [dataset] = coingeckoDatasets();
    expect(dataset!.classifyError!(new DatasetError('rate-limited', 'x'))).toBe('rate-limited');
    expect(dataset!.classifyError!(new DatasetError('upstream-error', 'x'))).toBe('upstream-error');
    expect(dataset!.classifyError!(new DatasetError('not-covered', 'x'))).toBe('not-covered');
    expect(dataset!.classifyError!(new DatasetError('bad-args', 'x'))).toBeUndefined();
    expect(dataset!.classifyError!(new Error('plain'))).toBeUndefined();
  });
});

describe('paramsOf', () => {
  it('缺省 12；1 与 50 是边界', () => {
    expect(paramsOf({})).toEqual({ limit: 12, sort: 'market_cap' });
    expect(paramsOf({ limit: 1 })).toEqual({ limit: 1, sort: 'market_cap' });
    expect(paramsOf({ limit: 50 })).toEqual({ limit: 50, sort: 'market_cap' });
  });

  it('越界 / 非整数 / 字符串 / null → bad-args', () => {
    for (const limit of [0, 51, 1.5, '12', null, Number.NaN]) {
      expect(() => paramsOf({ limit })).toThrow(DatasetError);
      try {
        paramsOf({ limit });
      } catch (error) {
        expect((error as DatasetError).code).toBe('bad-args');
      }
    }
  });
});

describe('parseTopCoins', () => {
  it('映射行；rank 缺失用本次序号；symbol 归一成小写', () => {
    expect(parseTopCoins(SAMPLE)).toEqual([
      {
        id: 'bitcoin',
        symbol: 'btc',
        name: 'Bitcoin',
        rank: 1,
        price: 95000.12,
        changePct24h: 2.34,
        marketCap: 1880000000000,
        volume24h: 42000000000,
      },
      {
        id: 'ethereum',
        symbol: 'eth',
        name: 'Ethereum',
        rank: 2,
        price: 3200.5,
        changePct24h: -1.2,
        marketCap: 385000000000,
        volume24h: 15000000000,
      },
      {
        // 第 3–5 项坏掉，但 solana 在响应里的序号是 6；可选字段缺席不补 0。
        id: 'solana',
        symbol: 'sol',
        name: 'Solana',
        rank: 6,
        price: 180,
        changePct24h: 0.5,
      },
    ]);
  });

  it('坏行丢弃：空 id、null 价格、数字字符串价格', () => {
    const rows = parseTopCoins(SAMPLE)!;
    expect(rows.map((row) => row.id)).toEqual(['bitcoin', 'ethereum', 'solana']);
  });

  it('不是数组 → undefined；空数组 → 空表', () => {
    expect(parseTopCoins({ error: 'nope' })).toBeUndefined();
    expect(parseTopCoins('<html>')).toBeUndefined();
    expect(parseTopCoins(null)).toBeUndefined();
    expect(parseTopCoins([])).toEqual([]);
  });
});

describe('读取', () => {
  it('缺省 limit=12；URL 带市值降序、24h 涨幅与 page=1', async () => {
    const { port, calls } = fakePort(() => ({ body: SAMPLE }));
    const [dataset] = coingeckoDatasets();

    const payload = await dataset!.read(readOf(port)) as TopCoinsPayload;
    expect(payload.rows.map((row) => row.id)).toEqual(['bitcoin', 'ethereum', 'solana']);
    expect(calls).toHaveLength(1);

    const url = calls[0]!.url;
    expect(url).toContain('/api/v3/coins/markets?');
    expect(url).toContain('vs_currency=usd');
    expect(url).toContain('order=market_cap_desc');
    expect(url).toContain('per_page=12');
    expect(url).toContain('page=1');
    expect(url).toContain('price_change_percentage=24h');
    // 公共端点也带 UA/accept（不带会被 Cloudflare 403），但没有 Key。
    expect(calls[0]!.headers).toEqual(expect.objectContaining({ accept: 'application/json' }));
    expect(calls[0]!.headers).not.toHaveProperty(API_KEY_HEADER);
  });

  it('limit=5 写进 per_page', async () => {
    const { port, calls } = fakePort(() => ({ body: [] }));
    const [dataset] = coingeckoDatasets();

    expect(await dataset!.read(readOf(port, { limit: 5 }))).toEqual({ rows: [] });
    expect(calls[0]!.url).toContain('per_page=5');
  });

  it('参数非法 → bad-args，不打上游', async () => {
    const { port, calls } = fakePort(() => ({ body: [] }));
    const [dataset] = coingeckoDatasets();

    await expect(dataset!.read(readOf(port, { limit: 0 })))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(calls).toHaveLength(0);
  });

  it('有 Key 时带 x-cg-demo-api-key，URL 里没有 Key', async () => {
    const { port, calls } = fakePort(() => ({ body: [] }));
    const [dataset] = coingeckoDatasets({ auth: fixedAuth(KEY) });

    await dataset!.read(readOf(port));
    expect(API_KEY_HEADER).toBe('x-cg-demo-api-key');
    expect(calls[0]!.headers).toEqual(expect.objectContaining({ [API_KEY_HEADER]: KEY }));
    expect(calls[0]!.url).not.toContain(KEY);
  });

  it('没有 Key 时不带请求头', async () => {
    const { port, calls } = fakePort(() => ({ body: [] }));
    const [dataset] = coingeckoDatasets({ auth: fixedAuth(undefined) });

    await dataset!.read(readOf(port));
    // 公共端点也带 UA/accept（不带会被 Cloudflare 403），但没有 Key。
    expect(calls[0]!.headers).toEqual(expect.objectContaining({ accept: 'application/json' }));
    expect(calls[0]!.headers).not.toHaveProperty(API_KEY_HEADER);
  });

  it('每次读取都重新解析 Key（在线换 Key 不需要重挂）', async () => {
    let key: string | undefined = 'first-key';
    const auth = { resolve: async () => key, refName: () => 'COINGECKO_API_KEY' };
    const { port, calls } = fakePort(() => ({ body: [] }));
    const [dataset] = coingeckoDatasets({ auth });

    await dataset!.read(readOf(port));
    key = 'second-key';
    await dataset!.read(readOf(port));

    expect(calls[0]!.headers).toEqual(expect.objectContaining({ [API_KEY_HEADER]: 'first-key' }));
    expect(calls[1]!.headers).toEqual(expect.objectContaining({ [API_KEY_HEADER]: 'second-key' }));
  });
});

describe('失败分类', () => {
  it('429 → rate-limited', async () => {
    const { port } = fakePort(() => ({ status: 429, body: {} }));
    const [dataset] = coingeckoDatasets();

    await expect(dataset!.read(readOf(port)))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('其它非 2xx → upstream-error', async () => {
    for (const status of [401, 404, 500, 503]) {
      const { port } = fakePort(() => ({ status, body: {} }));
      const [dataset] = coingeckoDatasets();
      await expect(dataset!.read(readOf(port)))
        .rejects.toMatchObject({ code: 'upstream-error' });
    }
  });

  it('非 JSON / 不是数组 → upstream-error', async () => {
    for (const body of ['<html>not json</html>', { error: 'nope' }, null]) {
      const { port } = fakePort(() => ({ body }));
      const [dataset] = coingeckoDatasets();
      await expect(dataset!.read(readOf(port)))
        .rejects.toMatchObject({ code: 'upstream-error', message: expect.stringContaining('数组') });
    }
  });

  it('网络异常 → upstream-error，消息带原因但不抛原始对象', async () => {
    const port: EgressPort = {
      async fetchJson() { throw new Error('fetch failed: ECONNRESET'); },
    };
    const [dataset] = coingeckoDatasets();

    await expect(dataset!.read(readOf(port))).rejects.toMatchObject({
      code: 'upstream-error',
      message: expect.stringContaining('ECONNRESET'),
    });
  });
});


describe('全球总览', () => {
  it('声明：id / 双语标题 / 60s 轮询 / 64KB 上限', () => {
    const [, stats] = coingeckoDatasets();
    expect(stats!.id).toBe(GLOBAL_STATS_DATASET);
    expect(stats!.title.zh).toContain('总览');
    expect(stats!.minIntervalMs).toBe(60_000);
    expect(stats!.maxBytes).toBe(64 * 1024);
  });

  it('解析总市值 / 成交额 / BTC 占比 / 24h 变动 / 活跃币种', () => {
    const parsed = parseGlobalStats({
      data: {
        active_cryptocurrencies: 21368,
        total_market_cap: { usd: 3_000_000_000_000 },
        total_volume: { usd: 120_000_000_000 },
        market_cap_percentage: { btc: 56.2 },
        market_cap_change_percentage_24h_usd: -3.5,
      },
    });
    expect(parsed).toEqual(expect.objectContaining({
      totalMarketCapUsd: 3_000_000_000_000,
      totalVolumeUsd: 120_000_000_000,
      btcDominancePct: 56.2,
      marketCapChangePct24h: -3.5,
      activeCoins: 21368,
    }));
    // 缺字段 → undefined，不拿 0 顶替。
    expect(parseGlobalStats({ data: { total_market_cap: { usd: 1 } } })).toBeUndefined();
    expect(parseGlobalStats([])).toBeUndefined();
  });

  it('读取走 /api/v3/global，非 2xx 与结构错误都折成 upstream-error', async () => {
    const okPort = fakePort(() => ({
      body: {
        data: {
          active_cryptocurrencies: 10,
          total_market_cap: { usd: 1 },
          total_volume: { usd: 2 },
          market_cap_percentage: { btc: 3 },
          market_cap_change_percentage_24h_usd: 4,
        },
      },
    }));
    const [, stats] = coingeckoDatasets({ fetch: okPort.port.fetchJson });
    const payload = await stats!.read(readOf(okPort.port)) as GlobalStatsPayload;
    expect(payload.totalMarketCapUsd).toBe(1);
    expect(okPort.calls[0]!.url).toContain('/api/v3/global');

    const bad = fakePort(() => ({ status: 500, body: {} }));
    const [, badStats] = coingeckoDatasets({ fetch: bad.port.fetchJson });
    await expect(badStats!.read(readOf(bad.port))).rejects.toBeInstanceOf(DatasetError);
  });

  it('volume 口径按成交额降序，不做本地二次排序', async () => {
    const port = fakePort(() => ({ body: [{ id: 'a', symbol: 'a', name: 'A', current_price: 1, price_change_percentage_24h: 1 }] }));
    const [dataset] = coingeckoDatasets({ fetch: port.port.fetchJson });
    await dataset!.read(readOf(port.port, { limit: 5, sort: 'volume' }));
    const url = port.calls[0]!.url;
    expect(url).toContain('order=volume_desc');
    expect(url).toContain('per_page=5');
  });
});
