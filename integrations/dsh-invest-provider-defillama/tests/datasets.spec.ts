// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DatasetError,
  chainTvlParamsOf,
  chainTvlUrl,
  chainsParamsOf,
  chainsUrl,
  defillamaDatasets,
  parseChains,
  parseChainTvl,
  parseStablecoins,
  stablecoinsParamsOf,
  stablecoinsUrl,
} from '../src/host/datasets.ts';
import { USER_AGENT, type ChainTvlPayload, type ChainsPayload, type StablecoinsPayload } from '../src/shared/datasets.ts';

/**
 * `/v2/chains` 的真实响应片段（2026-11-28），保持上游的乱序与 null 值：
 * Base 没有原生代币（`tokenSymbol: null`），Solana 没有 EVM `chainId`。
 */
const CHAINS = [
  { gecko_id: 'moonbeam', gasTokenGeckoId: 'moonbeam', tvl: 0, tokenSymbol: 'GLMR', cmcId: '6836', name: 'Moonbeam', chainId: 1284 },
  { gecko_id: 'ethereum', gasTokenGeckoId: 'ethereum', tvl: 36536878181.64847, tokenSymbol: 'ETH', cmcId: '1027', name: 'Ethereum', chainId: 1 },
  { gecko_id: null, gasTokenGeckoId: 'ethereum', tvl: 4647779095.668531, tokenSymbol: null, cmcId: null, name: 'Base', chainId: 8453 },
  { gecko_id: 'solana', gasTokenGeckoId: 'solana', tvl: 4640904791.901122, tokenSymbol: 'SOL', cmcId: '5426', name: 'Solana', chainId: null },
  { gecko_id: 'mantle', gasTokenGeckoId: 'mantle', tvl: 77893448.67925967, tokenSymbol: 'MNT', cmcId: '27075', name: 'Mantle', chainId: 5000 },
  // 坏行：缺 tvl，必须跳过而不是当 0。
  { name: 'Broken' },
];

/** `/v2/historicalChainTvl/Ethereum` 的尾部（真实值，倒序放，验证我们自己排序）。 */
const ETH_TVL = [
  { date: 1795824000, tvl: 36445059283 },
  { date: 1795737600, tvl: 36579788508 },
  { date: 1795651200, tvl: 36457468160 },
  { date: 1795564800, tvl: 35954857962 },
  { date: 1795478400, tvl: 36270286116 },
];

/**
 * `stablecoins?includePrices=true` 的真实片段（2026-11-28）。
 * 保留 EURC（peggedEUR，必须跳过）与 Lift Dollar（`circulatingPrevDay` 是空对象）。
 */
const STABLES = {
  peggedAssets: [
    {
      id: '1',
      name: 'Tether',
      symbol: 'USDT',
      gecko_id: 'tether',
      pegType: 'peggedUSD',
      priceSource: 'defillama',
      pegMechanism: 'fiat-backed',
      circulating: { peggedUSD: 173495084333.6472 },
      circulatingPrevDay: { peggedUSD: 173601822661.7746 },
      circulatingPrevWeek: { peggedUSD: 174600158691.9746 },
      circulatingPrevMonth: { peggedUSD: 180826928388.55545 },
      chainCirculating: {
        Manta: { current: { peggedUSD: 1999563.9933987677 }, circulatingPrevDay: { peggedUSD: 1999563.9933987677 } },
        ThunderCore: { current: { peggedUSD: 0 }, circulatingPrevDay: { peggedUSD: 0 } },
      },
      chains: ['Tron', 'Ethereum'],
      price: 0.99901,
    },
    {
      id: '2',
      name: 'USD Coin',
      symbol: 'USDC',
      gecko_id: 'usd-coin',
      pegType: 'peggedUSD',
      priceSource: 'defillama',
      pegMechanism: 'fiat-backed',
      circulating: { peggedUSD: 69381534383.55743 },
      circulatingPrevDay: { peggedUSD: 69209537152.97131 },
      chainCirculating: {
        Manta: { current: { peggedUSD: 1215396.1357710115 }, circulatingPrevDay: { peggedUSD: 1215396.1357710115 } },
        ADI: { current: { peggedUSD: 5185598.043216161 }, circulatingPrevDay: { peggedUSD: 5195506.440211835 } },
      },
      chains: ['Ethereum', 'Solana'],
      price: 0.9999440057499999,
    },
    {
      id: '50',
      name: 'EURC',
      symbol: 'EURC',
      gecko_id: 'euro-coin',
      pegType: 'peggedEUR',
      priceSource: 'defillama',
      pegMechanism: 'fiat-backed',
      circulating: { peggedEUR: 501298239.9508463 },
      circulatingPrevDay: { peggedEUR: 500067791.4127015 },
      chains: ['Ethereum', 'Solana'],
      price: 1.0931497517147575,
    },
    {
      id: '244',
      name: 'Lift Dollar',
      symbol: 'USDL',
      gecko_id: 'lift-dollar',
      pegType: 'peggedUSD',
      priceSource: 'defillama',
      pegMechanism: 'fiat-backed',
      circulating: { peggedUSD: 9003252.317569753 },
      circulatingPrevDay: {},
      chainCirculating: {
        Ethereum: { current: { peggedUSD: 0 } },
        Arbitrum: { current: { peggedUSD: 9003252.317569753 } },
      },
      chains: ['Arbitrum', 'Ethereum'],
      price: null,
    },
  ],
  chains: ['Tron', 'Ethereum'],
};

/** 真实 Tether 那一行再挂上逐链拆分（上游 587 KB 的主体），用来验证裁剪。 */
function bloatedStablecoins(): unknown {
  const base = STABLES.peggedAssets[0]!;
  const chainCirculating = Object.fromEntries(Array.from({ length: 6000 }, (_, index) => [
    `Chain ${index}`,
    {
      current: { peggedUSD: index },
      circulatingPrevDay: { peggedUSD: index },
      circulatingPrevWeek: { peggedUSD: index },
      circulatingPrevMonth: { peggedUSD: index },
    },
  ]));
  return { peggedAssets: [{ ...base, chainCirculating }], chains: ['Ethereum'] };
}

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

function providerOf(id: string): DatasetProvider {
  const found = defillamaDatasets().find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 dataset ${id}`);
  return found;
}

async function readOf(
  id: string,
  params: Readonly<Record<string, unknown>>,
  handler: (url: string) => { status?: number; body: unknown },
): Promise<{ payload: unknown; calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }> }> {
  const { port: egress, calls } = port(handler);
  const payload = await providerOf(id).read({ params, port: egress, signal });
  return { payload, calls };
}

describe('参数校验', () => {
  it('chains：limit 缺省 50，范围 1–200，非整数拒绝', () => {
    expect(chainsParamsOf({})).toEqual({ limit: 50 });
    expect(chainsParamsOf({ limit: 1 })).toEqual({ limit: 1 });
    expect(chainsParamsOf({ limit: 200 })).toEqual({ limit: 200 });
    for (const limit of [0, 201, 1.5, '50', null, 200.1]) {
      expect(() => chainsParamsOf({ limit })).toThrow(DatasetError);
    }
  });

  it('chain-tvl：chain 缺省 Ethereum 并去空白，limit 缺省 365（1–2000）', () => {
    expect(chainTvlParamsOf({})).toEqual({ chain: 'Ethereum', limit: 365 });
    expect(chainTvlParamsOf({ chain: '  OP Mainnet  ' })).toEqual({ chain: 'OP Mainnet', limit: 365 });
    expect(chainTvlParamsOf({ chain: '0G', limit: 2000 })).toEqual({ chain: '0G', limit: 2000 });
    expect(chainTvlParamsOf({ chain: 'ethereum' })).toEqual({ chain: 'ethereum', limit: 365 });
    for (const chain of ['', '   ', 'Ethereum/../x', "O'Brien", 'Ethereum?x=1', 'a'.repeat(41), null, 42]) {
      expect(() => chainTvlParamsOf({ chain })).toThrow(DatasetError);
    }
    for (const limit of [0, 2001, 1.5, '365']) {
      expect(() => chainTvlParamsOf({ limit })).toThrow(DatasetError);
    }
  });

  it('stablecoins：limit 缺省 30，范围 1–100', () => {
    expect(stablecoinsParamsOf({})).toEqual({ limit: 30 });
    expect(stablecoinsParamsOf({ limit: 1 })).toEqual({ limit: 1 });
    expect(stablecoinsParamsOf({ limit: 100 })).toEqual({ limit: 100 });
    for (const limit of [0, 101, 1.5, '30', null]) {
      expect(() => stablecoinsParamsOf({ limit })).toThrow(DatasetError);
    }
  });
});

describe('URL', () => {
  it('三个端点各自落到正确的主机与路径', () => {
    expect(chainsUrl()).toBe('https://api.llama.fi/v2/chains');
    expect(chainTvlUrl('Ethereum')).toBe('https://api.llama.fi/v2/historicalChainTvl/Ethereum');
    expect(chainTvlUrl('OP Mainnet')).toBe('https://api.llama.fi/v2/historicalChainTvl/OP%20Mainnet');
    expect(stablecoinsUrl()).toBe('https://stablecoins.llama.fi/stablecoins?includePrices=true');
  });
});

describe('parseChains', () => {
  it('按 TVL 降序取前 N 条、跳过坏行、null 的可选字段省略，totalTvl 是全部合计', () => {
    const payload = parseChains(CHAINS, 3)!;
    expect(payload.chains.map((one) => one.name)).toEqual(['Ethereum', 'Base', 'Solana']);
    expect(payload.chains[0]).toEqual({
      name: 'Ethereum',
      tvl: 36536878181.64847,
      tokenSymbol: 'ETH',
      chainId: 1,
    });
    // Base 的 tokenSymbol 是 null，Solana 的 chainId 是 null：都不该以 null 出现在载荷里。
    expect(payload.chains[1]).toEqual({ name: 'Base', tvl: 4647779095.668531, chainId: 8453 });
    expect(payload.chains[2]).toEqual({ name: 'Solana', tvl: 4640904791.901122, tokenSymbol: 'SOL' });
    expect(payload.totalTvl).toBeCloseTo(45903455517.897385, 2);
  });

  it('limit 只截切片，不动 totalTvl', () => {
    const one = parseChains(CHAINS, 1)!;
    const all = parseChains(CHAINS, 10)!;
    expect(one.chains).toHaveLength(1);
    expect(all.chains).toHaveLength(5);
    expect(one.totalTvl).toBe(all.totalTvl);
  });

  it('空数组是合法空；非数组 / 非空但一行都认不出 → undefined', () => {
    expect(parseChains([], 50)).toEqual({ chains: [], totalTvl: 0 });
    expect(parseChains({ data: [] }, 50)).toBeUndefined();
    expect(parseChains([{ foo: 1 }], 50)).toBeUndefined();
    expect(parseChains(null, 50)).toBeUndefined();
  });
});

describe('parseChainTvl', () => {
  it('epoch 秒折 UTC 日期、升序、limit 取尾部最近 N 天', () => {
    const payload = parseChainTvl(ETH_TVL, 'Ethereum', 2)!;
    expect(payload.chain).toBe('Ethereum');
    expect(payload.points).toEqual([
      { date: '2026-11-27', tvl: 36579788508 },
      { date: '2026-11-28', tvl: 36445059283 },
    ]);
    const all = parseChainTvl(ETH_TVL, 'Ethereum', 365)!;
    expect(all.points.map((one) => one.date)).toEqual([
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
    ]);
    // 首日 36270286116 证明尾部截取没有把最早的点当成最新。
    expect(all.points[0]).toEqual({ date: '2026-11-24', tvl: 36270286116 });
  });

  it('空数组是合法空；非数组 / 时间戳坏掉 → undefined', () => {
    expect(parseChainTvl([], 'Ethereum', 365)).toEqual({ chain: 'Ethereum', points: [] });
    const payload = parseChainTvl([{ date: '2026-11-28', tvl: 1 }], 'Ethereum', 365);
    expect(payload).toBeUndefined();
    expect(parseChainTvl({ points: [] }, 'Ethereum', 365)).toBeUndefined();
    expect(parseChainTvl([{ date: 1795824000 }], 'Ethereum', 365)).toBeUndefined();
  });
});

describe('parseStablecoins', () => {
  it('按 circulating 降序、只收 peggedUSD、缺 prevDay 时省略，totalCirculating 是全部 USD 合计', () => {
    const payload = parseStablecoins(STABLES, 2)!;
    expect(payload.stablecoins.map((one) => one.symbol)).toEqual(['USDT', 'USDC']);
    expect(payload.stablecoins[0]).toEqual({
      name: 'Tether',
      symbol: 'USDT',
      pegType: 'peggedUSD',
      circulating: 173495084333.6472,
      circulatingPrevDay: 173601822661.7746,
    });
    // 载荷只有五个字段：上游的 chainCirculating / chains / price 都不出现。
    expect(Object.keys(payload.stablecoins[0]!).sort()).toEqual([
      'circulating',
      'circulatingPrevDay',
      'name',
      'pegType',
      'symbol',
    ]);
    expect(payload.totalCirculating).toBeCloseTo(242885621969.5222, 2);
  });

  it('EURC（peggedEUR）不进载荷也不算进合计；Lift Dollar 的空 prevDay 省略', () => {
    const payload = parseStablecoins(STABLES, 10)!;
    expect(payload.stablecoins.map((one) => one.symbol)).toEqual(['USDT', 'USDC', 'USDL']);
    expect(payload.stablecoins[2]).toEqual({
      name: 'Lift Dollar',
      symbol: 'USDL',
      pegType: 'peggedUSD',
      circulating: 9003252.317569753,
    });
  });

  it('limit 只截切片，不动 totalCirculating', () => {
    const one = parseStablecoins(STABLES, 1)!;
    const all = parseStablecoins(STABLES, 10)!;
    expect(one.stablecoins).toHaveLength(1);
    expect(all.stablecoins).toHaveLength(3);
    expect(one.totalCirculating).toBe(all.totalCirculating);
  });

  it('空 peggedAssets 是合法空；缺 peggedAssets / 有 USD 资产却没有 peggedUSD → undefined', () => {
    expect(parseStablecoins({ peggedAssets: [] }, 30)).toEqual({ stablecoins: [], totalCirculating: 0 });
    expect(parseStablecoins({ data: [] }, 30)).toBeUndefined();
    expect(parseStablecoins(null, 30)).toBeUndefined();
    // ID/名字都在，但 circulating 的键从 peggedUSD 改了 —— 是形状变化，不是空数据。
    expect(parseStablecoins({
      peggedAssets: [{ name: 'Tether', symbol: 'USDT', pegType: 'peggedUSD', circulating: { usd: 1 } }],
    }, 30)).toBeUndefined();
  });

  it('587 KB 的逐链拆分被裁掉：载荷远低于 512 KiB 上限', () => {
    const body = bloatedStablecoins();
    const upstreamBytes = Buffer.byteLength(JSON.stringify(body));
    expect(upstreamBytes).toBeGreaterThan(512 * 1024);
    const payload = parseStablecoins(body, 30) as StablecoinsPayload;
    const payloadBytes = Buffer.byteLength(JSON.stringify(payload));
    expect(payloadBytes).toBeLessThan(4 * 1024);
    expect(payload.stablecoins).toHaveLength(1);
    expect(JSON.stringify(payload)).not.toContain('chainCirculating');
  });
});

describe('read', () => {
  it('chains：200 → 载荷，带 UA，打的是 /v2/chains', async () => {
    const { payload, calls } = await readOf('defillama:chains', { limit: 3 }, () => ({ body: CHAINS }));
    expect((payload as ChainsPayload).chains).toHaveLength(3);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.llama.fi/v2/chains');
    expect(calls[0]!.headers?.['user-agent']).toBe(USER_AGENT);
  });

  it('chain-tvl：200 → 载荷，链名编码进路径并原样回显', async () => {
    const { payload, calls } = await readOf('defillama:chain-tvl', { chain: 'OP Mainnet', limit: 2 }, () => ({ body: ETH_TVL }));
    expect(calls[0]!.url).toBe('https://api.llama.fi/v2/historicalChainTvl/OP%20Mainnet');
    expect((payload as ChainTvlPayload).chain).toBe('OP Mainnet');
    expect((payload as ChainTvlPayload).points).toHaveLength(2);
  });

  it('stablecoins：200 → 载荷，带 includePrices=true', async () => {
    const { payload, calls } = await readOf('defillama:stablecoins', { limit: 5 }, () => ({ body: STABLES }));
    expect(calls[0]!.url).toBe('https://stablecoins.llama.fi/stablecoins?includePrices=true');
    expect((payload as StablecoinsPayload).stablecoins).toHaveLength(3);
  });

  it('空数据是合法空，不是错误', async () => {
    const cases: Array<[string, Readonly<Record<string, unknown>>, unknown, unknown]> = [
      ['defillama:chains', {}, [], { chains: [], totalTvl: 0 }],
      ['defillama:chain-tvl', { chain: 'Base' }, [], { chain: 'Base', points: [] }],
      ['defillama:stablecoins', {}, { peggedAssets: [] }, { stablecoins: [], totalCirculating: 0 }],
    ];
    for (const [id, params, body, expected] of cases) {
      const { payload } = await readOf(id, params, () => ({ body }));
      expect(payload).toEqual(expected);
    }
  });

  it('404 → not-covered，消息里点出链名', async () => {
    await expect(readOf('defillama:chain-tvl', { chain: 'NoSuchChain' }, () => ({
      status: 404,
      body: null,
    }))).rejects.toMatchObject({
      code: 'not-covered',
      message: expect.stringContaining('NoSuchChain'),
    });
  });

  it('429 → rate-limited；5xx / 坏形状 → upstream-error', async () => {
    const cases: Array<{
      id: string;
      params: Readonly<Record<string, unknown>>;
      badShape: unknown;
    }> = [
      { id: 'defillama:chains', params: {}, badShape: { data: [] } },
      { id: 'defillama:chain-tvl', params: {}, badShape: { data: [] } },
      { id: 'defillama:stablecoins', params: {}, badShape: { peggedAssets: {} } },
    ];
    for (const one of cases) {
      const failures: Array<{ handler: () => { status?: number; body: unknown }; code: string }> = [
        { handler: () => ({ status: 429, body: null }), code: 'rate-limited' },
        { handler: () => ({ status: 500, body: null }), code: 'upstream-error' },
        { handler: () => ({ body: one.badShape }), code: 'upstream-error' },
      ];
      for (const failure of failures) {
        await expect(readOf(one.id, one.params, failure.handler))
          .rejects.toMatchObject({ code: failure.code });
      }
    }
  });

  it('出站抛错折成 upstream-error，三个 dataset 一致', async () => {
    for (const id of ['defillama:chains', 'defillama:chain-tvl', 'defillama:stablecoins']) {
      const provider = defillamaDatasets({
        fetch: async () => { throw new Error('ECONNRESET'); },
      }).find((one) => one.id === id)!;
      await expect(provider.read({ params: {}, port: port(() => ({ body: [] })).port, signal }))
        .rejects.toMatchObject({ code: 'upstream-error' });
    }
  });
});
