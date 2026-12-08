// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情 provider:搜索 → 资料两跳、Key 头、失败分类、缓存。
 *
 * 全部用固定 JSON 夹具,不碰网络。两条判据:
 *
 *  · **Key 只在请求头**:泄漏进 URL 就等于泄漏进代理日志/错误消息,所以每条成功
 *    用例都断言 URL 里没有 Key;
 *  · **失败是结果对象**:404/空结果折成 `not-covered`,429 折成可重试的
 *    `rate-limited`,5xx/网络折成 `upstream-error`,一个都不能抛到面板。
 *
 * @module tests/detail
 */

import { describe, expect, test, vi } from 'vitest';
import type { DetailFetchJson, DetailPorts, ProfileDocument } from 'dsh-invest';
import { coingeckoDetailProvider } from '../src/host/detail.ts';
import { VENUE_ID } from '../src/shared/descriptor.ts';
import coinBitcoin from './fixtures/coin-bitcoin.json';
import coinShib from './fixtures/coin-shib.json';
import searchBitcoin from './fixtures/search-bitcoin.json';
import searchShib from './fixtures/search-shib.json';
import { fakeHttp, fixedAuth, portsOf, type FakeResponse } from './helpers.ts';

const NOW = Date.parse('2026-11-05T12:00:00Z');
const KEY = 'cg-demo-key-should-never-leak';
const BASE = 'https://api.coingecko.test';

/** 一个按 URL 路由到固定响应的出站面。 */
function router(overrides: {
  readonly search?: (url: string) => FakeResponse;
  readonly coin?: (url: string) => FakeResponse;
} = {}) {
  return fakeHttp((url) => {
    if (url.includes('/api/v3/search')) {
      return overrides.search?.(url) ?? { status: 200, body: searchBitcoin };
    }
    if (url.includes('/api/v3/coins/bitcoin')) {
      return overrides.coin?.(url) ?? { status: 200, body: coinBitcoin };
    }
    if (url.includes('/api/v3/coins/shiba-inu')) {
      return overrides.coin?.(url) ?? { status: 200, body: coinShib };
    }
    return { status: 404, body: {} };
  });
}

/** 造 provider。 */
function provider(
  auth = fixedAuth(undefined),
  options: { readonly base?: string; readonly cacheTtlMs?: number } = {},
) {
  return coingeckoDetailProvider({ auth, base: options.base ?? BASE, ...options });
}

/** 端口组:时钟由调用方控制。 */
function portOf(http: DetailFetchJson, now: () => number = () => NOW): DetailPorts {
  return portsOf(http, now);
}

const QUERY = { venue: 'binance', ticker: 'BTCUSDT', locale: 'zh' } as const;

/** 按 id 取 section。 */
function sectionOf(document: ProfileDocument, id: string) {
  return document.sections.find((section) => section.id === id);
}

describe('provider 形状', () => {
  test('id / label / priority / 只有 profile', () => {
    const detail = provider();
    // 核心把 manifest 的 detail 切面按 section 投影成 `<venue>:<section>`；这里是直连 provider 的 id。
    expect(detail.id).toBe(`${VENUE_ID}:detail`);
    expect(detail.id).toBe('coingecko:detail');
    expect(detail.label).toEqual({ zh: 'CoinGecko', en: 'CoinGecko' });
    expect(detail.priority).toBe(40);
    expect(typeof detail.profile).toBe('function');
    expect(detail.news).toBeUndefined();
  });

  test('accepts:加密交易对 true,股票/港股/A 股 false', () => {
    const detail = provider();
    expect(detail.accepts({ venue: 'binance', ticker: 'BTCUSDT' })).toBe(true);
    expect(detail.accepts({ venue: 'binance', ticker: 'BTC/USDT' })).toBe(true);
    expect(detail.accepts({ venue: 'binance', ticker: 'BINANCE:BTCUSDT' })).toBe(true);
    expect(detail.accepts({ venue: 'fmp', ticker: 'AAPL' })).toBe(false);
    expect(detail.accepts({ venue: 'longbridge', ticker: '700.HK' })).toBe(false);
    expect(detail.accepts({ venue: 'tencent', ticker: '600519' })).toBe(false);
  });
});

describe('成功路径', () => {
  test('搜索 → 资料,Key 缺省时没有请求头', async () => {
    const { http, calls } = router();
    const result = await provider().profile!(QUERY, portOf(http));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.asOf).toBe(NOW);
    expect(result.data.title).toBe('Bitcoin');
    expect(result.data.subtitle).toBe('BTC · CoinGecko');
    expect(result.data.updatedAt).toBe(NOW);
    expect(result.data.sections.map((section) => section.id)).toEqual([
      'coin-overview', 'coin-description', 'coin-market', 'coin-links',
    ]);

    expect(calls).toHaveLength(2);
    const [search, coin] = calls;
    expect(search?.url).toContain('/api/v3/search?query=BTC');
    expect(coin?.url).toContain('/api/v3/coins/bitcoin?');
    // 资料请求的六个开关必须都在;少一个都会让响应变大或字段缺失。
    for (const parameter of [
      'localization=false',
      'tickers=false',
      'market_data=true',
      'community_data=false',
      'developer_data=false',
      'sparkline=false',
    ]) {
      expect(coin?.url).toContain(parameter);
    }
    // 公共端点也带 UA/accept（不带会被 Cloudflare 403），但没有 Key。
    expect(search?.headers).toEqual(expect.objectContaining({ accept: 'application/json' }));
    expect(coin?.headers).toEqual(expect.objectContaining({ accept: 'application/json' }));
    expect(JSON.stringify(coin?.headers)).not.toContain('x-cg-demo-api-key');
  });

  test('配了 Key:两跳都带 x-cg-demo-api-key,URL 里没有 Key', async () => {
    const { http, calls } = router();
    const result = await provider(fixedAuth(KEY)).profile!(QUERY, portOf(http));

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.headers).toEqual(expect.objectContaining({ 'x-cg-demo-api-key': KEY }));
      expect(call.url).not.toContain(KEY);
    }
  });

  test('显式注入的解析器优先于环境变量(provider 不再直接读 env)', async () => {
    vi.stubEnv('COINGECKO_API_KEY', 'env-key-should-lose');
    try {
      const { http, calls } = router();
      const result = await provider(fixedAuth(KEY)).profile!(QUERY, portOf(http));
      expect(result.ok).toBe(true);
      for (const call of calls) {
        expect(call.headers).toEqual(expect.objectContaining({ 'x-cg-demo-api-key': KEY }));
        expect(JSON.stringify(call.headers)).not.toContain('env-key-should-lose');
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test('env 只由入口的 auth 解析器兜底(构造器没有默认 env 读取)', async () => {
    // 构造器必填 auth;这里传一个「什么都没配」的解析器,请求必须不带 Key。
    vi.stubEnv('COINGECKO_API_KEY', 'env-key-should-not-be-read');
    try {
      const { http, calls } = router();
      const result = await provider(fixedAuth(undefined)).profile!(QUERY, portOf(http));
      expect(result.ok).toBe(true);
      expect(calls[0]?.headers).not.toHaveProperty('x-cg-demo-api-key');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test('宿主注入的目标交易所凭据不会被当成 CoinGecko Key', async () => {
    // 详情服务按**目标 venue** 注入连接凭据;Binance 连接的 `apiKey` 属于 Binance,
    // 不是 CoinGecko 的 Key。这里必须不带头,而不是把 BINANCE 发到 CoinGecko。
    const { http, calls } = router();
    const result = await provider().profile!(QUERY, {
      ...portOf(http),
      credentials: { apiKey: 'BINANCE' },
    });
    expect(result.ok).toBe(true);
    for (const call of calls) {
      expect(call.headers).not.toHaveProperty('x-cg-demo-api-key');
      expect(JSON.stringify(call.headers)).not.toContain('BINANCE');
    }
  });

  test('凭据里只认 COINGECKO_API_KEY', async () => {
    const { http, calls } = router();
    const result = await provider().profile!(QUERY, {
      ...portOf(http),
      credentials: { apiKey: 'BINANCE', COINGECKO_API_KEY: 'cg-from-credentials' },
    });
    expect(result.ok).toBe(true);
    for (const call of calls) {
      expect(call.headers).toEqual(expect.objectContaining({ 'x-cg-demo-api-key': 'cg-from-credentials' }));
    }
  });

  test('1000SHIBUSDT 归一成 SHIB,资料按返回的 id 取', async () => {
    const { http, calls } = router({
      search: () => ({ status: 200, body: searchShib }),
      coin: () => ({ status: 200, body: coinShib }),
    });
    const result = await provider().profile!(
      { venue: 'binance', ticker: '1000SHIBUSDT', locale: 'zh' },
      portOf(http),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.title).toBe('Shiba Inu');
    expect(result.data.subtitle).toBe('SHIB · CoinGecko');
    expect(result.data.sections.map((section) => section.id)).toEqual(['coin-overview']);

    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toContain('query=SHIB');
    expect(calls[1]?.url).toContain('/api/v3/coins/shiba-inu?');
  });

  test('BINANCE:BTCUSDT 与 BTC/USDT 也走同一条路径', async () => {
    for (const ticker of ['BINANCE:BTCUSDT', 'BTC/USDT', 'BTC-USDT']) {
      const { http, calls } = router();
      const result = await provider().profile!({ venue: 'binance', ticker, locale: 'zh' }, portOf(http));
      expect(result.ok).toBe(true);
      expect(calls[0]?.url).toContain('query=BTC');
    }
  });

  test('description 是纯文本;links 只留 http(s)', async () => {
    const { http } = router();
    const result = await provider().profile!(QUERY, portOf(http));
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const description = sectionOf(result.data, 'coin-description');
    expect(description?.kind).toBe('text');
    if (description?.kind === 'text') {
      expect(description.text).not.toContain('<');
      expect(description.text).toContain('&');
    }

    const links = sectionOf(result.data, 'coin-links');
    expect(links?.kind).toBe('facts');
    if (links?.kind === 'facts') {
      expect(links.facts).toEqual([
        { label: '官网', value: 'http://www.bitcoin.org' },
        { label: '区块链浏览器', value: 'https://blockchair.com/bitcoin' },
      ]);
    }
  });

  test('不是交易对的 ticker 在请求前折成 bad-args,不打上游', async () => {
    const { http, calls } = router();
    const result = await provider().profile!(
      { venue: 'binance', ticker: 'AAPL', locale: 'zh' },
      portOf(http),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('bad-args');
    expect(calls).toHaveLength(0);
  });
});

describe('失败分类', () => {
  test('搜索 404 → not-covered,不打资料', async () => {
    const { http, calls } = router({ search: () => ({ status: 404, body: {} }) });
    const result = await provider().profile!(QUERY, portOf(http));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('not-covered');
    expect(calls).toHaveLength(1);
  });

  test('搜索空结果 → not-covered,不打资料', async () => {
    const { http, calls } = router({ search: () => ({ status: 200, body: { coins: [] } }) });
    const result = await provider().profile!(QUERY, portOf(http));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('not-covered');
    expect(calls).toHaveLength(1);
  });

  test('搜索 429 → rate-limited(retryable)', async () => {
    const { http } = router({ search: () => ({ status: 429, body: {} }) });
    const result = await provider().profile!(QUERY, portOf(http));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('rate-limited');
    expect(result.retryable).toBe(true);
  });

  test('搜索 5xx → upstream-error(retryable)', async () => {
    for (const status of [500, 502, 503]) {
      const { http } = router({ search: () => ({ status, body: {} }) });
      const result = await provider().profile!(QUERY, portOf(http));
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.code).toBe('upstream-error');
      expect(result.retryable).toBe(true);
      expect(result.message).toContain(String(status));
    }
  });

  test('资料 404 → not-covered', async () => {
    const { http, calls } = router({ coin: () => ({ status: 404, body: {} }) });
    const result = await provider().profile!(QUERY, portOf(http));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('not-covered');
    expect(calls).toHaveLength(2);
  });

  test('资料 200 但空对象 → not-covered,不编空资料', async () => {
    const { http } = router({ coin: () => ({ status: 200, body: {} }) });
    const result = await provider().profile!(QUERY, portOf(http));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('not-covered');
  });

  test('资料 429 → rate-limited', async () => {
    const { http } = router({ coin: () => ({ status: 429, body: {} }) });
    const result = await provider().profile!(QUERY, portOf(http));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('rate-limited');
    expect(result.retryable).toBe(true);
  });

  test('资料 5xx → upstream-error', async () => {
    const { http } = router({ coin: () => ({ status: 503, body: {} }) });
    const result = await provider().profile!(QUERY, portOf(http));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('upstream-error');
    expect(result.retryable).toBe(true);
  });

  test('401 是可按 Key 修的 unavailable,不抛', async () => {
    const { http } = router({ search: () => ({ status: 401, body: {} }) });
    const result = await provider(fixedAuth('bad-key')).profile!(QUERY, portOf(http));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('unavailable');
    expect(result.retryable).toBe(true);
    expect(result.message).not.toContain('bad-key');
  });

  test('网络异常折成 upstream-error,不抛出', async () => {
    const http: DetailFetchJson = async () => { throw new Error('fetch failed: ECONNRESET'); };
    const result = await provider().profile!(QUERY, portOf(http));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('upstream-error');
    expect(result.retryable).toBe(true);
    expect(result.message).toContain('ECONNRESET');
  });
});

describe('不缓存（I-04）', () => {
  test('provider 不跨请求缓存：两次读取就两次上游', async () => {
    let now = NOW;
    const { http, calls } = router();
    const detail = provider(fixedAuth(undefined));
    const port = portOf(http, () => now);

    const first = await detail.profile!(QUERY, port);
    expect(first.ok).toBe(true);
    expect(calls).toHaveLength(2);

    now = NOW + 60_000;
    const second = await detail.profile!(QUERY, port);
    expect(second.ok).toBe(true);
    expect(calls).toHaveLength(4);
    if (!second.ok) return;
    // asOf/updatedAt 是本次取数时刻，不是「缓存写入时刻」。
    expect(second.asOf).toBe(now);
    expect(second.data.updatedAt).toBe(now);
  });

  test('失败后下一次会重试', async () => {
    let now = NOW;
    let callsToSearch = 0;
    const { http, calls } = fakeHttp((url) => {
      if (url.includes('/api/v3/search')) {
        callsToSearch += 1;
        return callsToSearch === 1
          ? { status: 429, body: {} }
          : { status: 200, body: searchBitcoin };
      }
      return { status: 200, body: coinBitcoin };
    });
    const detail = provider();
    const port = portOf(http, () => now);

    const first = await detail.profile!(QUERY, port);
    expect(first.ok).toBe(false);
    if (first.ok) return;
    expect(first.code).toBe('rate-limited');
    expect(calls).toHaveLength(1);

    now = NOW + 1_000;
    const second = await detail.profile!(QUERY, port);
    expect(second.ok).toBe(true);
    expect(calls).toHaveLength(3);
  });
});
