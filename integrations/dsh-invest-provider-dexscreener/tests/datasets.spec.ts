// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import {
  DatasetError,
  dexscreenerDatasets,
  paramsOf,
  parsePairs,
  searchUrl,
} from '../src/host/datasets.ts';
import type { PairsPayload } from '../src/shared/datasets.ts';

/**
 * 真实响应的一角（2026-11-28 抓 `q=pepe`，字段与大小写按上游原文）。
 *
 * 只留载荷用到的键；三对的顺序被刻意打乱 —— 载荷按流动性重排，不跟上游顺序。
 */
const SEARCH = {
  schemaVersion: '1.0.0',
  pairs: [
    {
      chainId: 'solana',
      dexId: 'raydium',
      url: 'https://dexscreener.com/solana/bhauhghmnjnzxmx1dffsq82hf1cqvywfjkfxj2dotunf',
      pairAddress: 'BHaUhGhMnjnZXMx1DFfsq82hf1CqvywFJkFxj2doTuNf',
      baseToken: { address: 'A1DBHWmtuYZMpLNXE9xr4B7crD8FAxwHSDnqnk8NwAKS', name: 'PEPE', symbol: 'PEPE' },
      quoteToken: { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', name: 'USD Coin', symbol: 'USDC' },
      priceNative: '0.000003959',
      priceUsd: '0.000003959',
      fdv: 3959955,
      marketCap: 3959955,
      liquidity: { base: 985001878405, quote: 9.4889, usd: 3900572.14 },
      volume: { h24: 0.94, h6: 0.31 },
      // 这一对没有 24h 涨跌：上游的 priceChange 是空对象，载荷里就不该出现该键。
      priceChange: {},
    },
    {
      // 上游的 liquidity 整个缺失（pumpfun 新盘常见），排序时排最后。
      chainId: 'solana',
      dexId: 'pumpfun',
      url: 'https://dexscreener.com/solana/46y1pdadghyckqa155stdpxhlbxkpnicenlbmxoxchdr',
      pairAddress: '46y1PDADghyCKqA155StDpXhLBXKPNiCeNLBmXoXchDR',
      baseToken: { address: 'AivxApTSfGTe65updyaeiPwvN5ZGFSxkZVhYcr1Gpump', name: 'pepe', symbol: 'pepe' },
      quoteToken: { address: 'So11111111111111111111111111111111111111112', name: 'Wrapped SOL', symbol: 'SOL' },
      priceNative: '0.00000003645',
      priceUsd: '0.000002623',
      fdv: 2623.56,
      marketCap: 2623.56,
      volume: { h24: 74823.56, h6: 6.25 },
      priceChange: { h6: -0.48, h24: 24.91 },
    },
    {
      chainId: 'ethereum',
      dexId: 'uniswap',
      url: 'https://dexscreener.com/ethereum/0xa43fe16908251ee70ef74718545e4fe6c5ccec9f',
      pairAddress: '0xA43fe16908251ee70EF74718545e4FE6C5cCEc9f',
      baseToken: { address: '0x6982508145454Ce325dDbE47a25d4ec3d2311933', name: 'Pepe', symbol: 'PEPE' },
      quoteToken: { address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', name: 'Wrapped Ether', symbol: 'WETH' },
      priceNative: '0.000000002120',
      priceUsd: '0.000003533',
      fdv: 1461861682,
      marketCap: 1461861682,
      liquidity: { base: 3261445669886, quote: 6915.1818, usd: 23045438.05 },
      volume: { h24: 965085.99, h6: 211170.9, h1: 42075.82 },
      priceChange: { h1: 0.52, h6: 0.3, h24: -1.39 },
    },
  ],
};

function port(handler: (url: string) => { status?: number; body: unknown }): {
  port: EgressPort;
  calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }>;
} {
  const calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: { headers?: Readonly<Record<string, string>> }) {
        calls.push({ url, ...(init?.headers === undefined ? {} : { headers: init.headers }) });
        const { status = 200, body } = handler(url);
        return { status, body };
      },
    },
  };
}

const signal = new AbortController().signal;

describe('paramsOf', () => {
  it('缺省 limit=10；q 去掉首尾空白', () => {
    expect(paramsOf({ q: '  pepe  ' })).toEqual({ q: 'pepe', limit: 10 });
    expect(paramsOf({ q: 'pepe', limit: 30 })).toEqual({ q: 'pepe', limit: 30 });
  });

  it('放行字母数字与空格 . - _', () => {
    for (const q of ['0x6982', 'pepe.v2', 'a-b_c d', 'PEPE']) {
      expect(paramsOf({ q }).q).toBe(q);
    }
  });

  it('q 缺失 / 空 / 超长 / 含非法字符、limit 越界或非整数 → bad-args', () => {
    const cases: Array<Record<string, unknown>> = [
      {},
      { q: '' },
      { q: '   ' },
      { q: 'a'.repeat(65) },
      { q: 'pepe&limit=1' },
      { q: 'pepe/eth' },
      { q: "o'brien" },
      { q: 'pepe', limit: 0 },
      { q: 'pepe', limit: 31 },
      { q: 'pepe', limit: 2.5 },
      { q: 'pepe', limit: '10' },
    ];
    for (const params of cases) {
      expect(() => paramsOf(params), JSON.stringify(params)).toThrow(DatasetError);
    }
  });
});

describe('searchUrl', () => {
  it('拼到搜索端点，q 走 URLSearchParams', () => {
    const url = new URL(searchUrl({ q: 'pepe', limit: 10 }));
    expect(url.origin + url.pathname).toBe('https://api.dexscreener.com/latest/dex/search');
    expect(url.searchParams.get('q')).toBe('pepe');
    // 上游不认 limit：它只影响本地截断，不能出现在查询串里。
    expect(url.searchParams.has('limit')).toBe(false);
  });

  it('空格被转义（不留裸空格），. - _ 原样', () => {
    const spaced = searchUrl({ q: 'pepe eth', limit: 10 });
    expect(spaced).not.toContain(' ');
    expect(spaced).toMatch(/q=pepe(?:\+|%20)eth/);
    expect(new URL(spaced).searchParams.get('q')).toBe('pepe eth');

    expect(searchUrl({ q: 'pepe.v2_1-x', limit: 10 })).toContain('q=pepe.v2_1-x');
  });
});

describe('parsePairs', () => {
  it('字符串价转 number、折叠 base/quote 符号、按流动性降序（缺流动性排最后）', () => {
    const payload = parsePairs(SEARCH, 'pepe', 10)!;
    expect(payload.query).toBe('pepe');
    expect(payload.pairs.map((one) => one.chainId)).toEqual(['ethereum', 'solana', 'solana']);
    expect(payload.pairs.map((one) => one.dexId)).toEqual(['uniswap', 'raydium', 'pumpfun']);
    expect(payload.pairs[0]).toEqual({
      chainId: 'ethereum',
      dexId: 'uniswap',
      pairAddress: '0xA43fe16908251ee70EF74718545e4FE6C5cCEc9f',
      baseSymbol: 'PEPE',
      quoteSymbol: 'WETH',
      priceUsd: 0.000003533,
      priceChangeH24: -1.39,
      volumeH24: 965085.99,
      liquidityUsd: 23045438.05,
      fdv: 1461861682,
      url: 'https://dexscreener.com/ethereum/0xa43fe16908251ee70ef74718545e4fe6c5ccec9f',
    });
    // 上游的 priceChange 是空对象时，载荷里就没有 priceChangeH24 这个键。
    expect(payload.pairs[1]!.priceChangeH24).toBeUndefined();
    expect(payload.pairs[1]!.liquidityUsd).toBe(3900572.14);
    // 没有 liquidity 的对排在最后，且不补 0。
    expect(payload.pairs[2]!.liquidityUsd).toBeUndefined();
  });

  it('limit 在排序之后截断', () => {
    expect(parsePairs(SEARCH, 'pepe', 1)!.pairs.map((one) => one.chainId)).toEqual(['ethereum']);
    expect(parsePairs(SEARCH, 'pepe', 2)!.pairs).toHaveLength(2);
  });

  it('缺必填字段 / 价格不是数的对跳过，其余照收', () => {
    // 合成行（不是真实片段）：只用来钉「跳过」的边界。
    const body = {
      pairs: [
        { chainId: 'ethereum', dexId: 'uniswap', pairAddress: '0x1', baseToken: { symbol: 'PEPE' }, quoteToken: { symbol: 'WETH' }, priceUsd: 'n/a' },
        { chainId: 'ethereum', dexId: 'uniswap', pairAddress: '0x2', baseToken: { name: 'Pepe' }, quoteToken: { symbol: 'WETH' }, priceUsd: '0.000003' },
        { dexId: 'uniswap', pairAddress: '0x3', baseToken: { symbol: 'PEPE' }, quoteToken: { symbol: 'WETH' }, priceUsd: '0.000003' },
        { chainId: 'ethereum', dexId: 'uniswap', pairAddress: '0x4', baseToken: { symbol: 'PEPE' }, quoteToken: { symbol: 'WETH' }, priceUsd: '0.000003' },
      ],
    };
    const payload = parsePairs(body, 'pepe', 10)!;
    expect(payload.pairs).toHaveLength(1);
    expect(payload.pairs[0]!.pairAddress).toBe('0x4');
    expect(payload.pairs[0]!.priceUsd).toBe(0.000003);
  });

  it('空 pairs 是合法空结果', () => {
    expect(parsePairs({ schemaVersion: '1.0.0', pairs: [] }, 'zzz', 10))
      .toEqual({ query: 'zzz', pairs: [] });
  });

  it('非空但一对都认不出 / 根形状不对 → undefined（上游改版，不是查无此币）', () => {
    for (const body of [null, [], {}, { pairs: 'nope' }, { pairs: [null, { foo: 1 }] }]) {
      expect(parsePairs(body, 'pepe', 10), JSON.stringify(body)).toBeUndefined();
    }
  });
});

describe('read', () => {
  const dataset = (handler: (url: string) => { status?: number; body: unknown }) => {
    const { port: egress, calls } = port(handler);
    const pairs = dexscreenerDatasets()[0]!;
    return { pairs, egress, calls };
  };

  it('200 → 载荷；请求带 UA、q 是调用方给的关键词', async () => {
    const { pairs, egress, calls } = dataset(() => ({ body: SEARCH }));
    const payload = await pairs.read({ params: { q: ' pepe ' }, port: egress, signal }) as PairsPayload;
    expect(payload.pairs).toHaveLength(3);
    expect(payload.query).toBe('pepe');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers?.['user-agent']).toContain('dsh-invest-provider-dexscreener');
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe('/latest/dex/search');
    expect(url.searchParams.get('q')).toBe('pepe');
  });

  it('空结果 → { query, pairs: [] }，不是错误', async () => {
    const { pairs, egress } = dataset(() => ({ body: { schemaVersion: '1.0.0', pairs: [] } }));
    const payload = await pairs.read({ params: { q: 'zzz' }, port: egress, signal });
    expect(payload).toEqual({ query: 'zzz', pairs: [] });
  });

  it('429 → rate-limited；5xx / 坏形状 → upstream-error', async () => {
    for (const [status, body, code] of [
      [429, null, 'rate-limited'],
      [500, null, 'upstream-error'],
      [503, null, 'upstream-error'],
      [200, { schemaVersion: '1.0.0' }, 'upstream-error'],
      [200, { pairs: [{ foo: 1 }] }, 'upstream-error'],
    ] as const) {
      const { pairs, egress } = dataset(() => ({ status, body }));
      await expect(pairs.read({ params: { q: 'pepe' }, port: egress, signal }))
        .rejects.toMatchObject({ code });
    }
  });

  it('出站抛错折成 upstream-error', async () => {
    const pairs = dexscreenerDatasets({
      fetch: async () => { throw new Error('ECONNRESET'); },
    })[0]!;
    await expect(pairs.read({ params: { q: 'pepe' }, port: port(() => ({ body: SEARCH })).port, signal }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('元数据：30 秒下限 + 同值 TTL，参数只列 q / limit', () => {
    const pairs = dexscreenerDatasets()[0]!;
    expect(pairs.id).toBe('dexscreener:pairs');
    expect(pairs.minIntervalMs).toBe(30_000);
    expect(pairs.cacheTtlMs).toBe(30_000);
    expect(Object.keys(pairs.params!)).toEqual(['q', 'limit']);
  });
});
