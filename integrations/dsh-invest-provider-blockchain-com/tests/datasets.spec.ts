// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import {
  DatasetError,
  chainDatasets,
  chartParamsOf,
  chartUrl,
  mempoolUrl,
  parseChart,
  parseStats,
  statsUrl,
} from '../src/host/datasets.ts';
import { CHART_IDS, CHART_TIMESPANS } from '../src/shared/datasets.ts';
import type { ChartPayload, StatsPayload } from '../src/shared/datasets.ts';

/**
 * 真实响应原文：2026-11-28 04:21 UTC 抓的 `/stats`（578 B，一字未改）。
 *
 * 几个数值是科学计数法（`1.795839706E12`）—— JSON 认这种写法，`JSON.parse` 直接得到
 * number，所以解析侧不需要额外处理；测试里保留原文才钉得住这一点。
 */
const STATS = JSON.parse(`{
  "timestamp": 1.795839706E12,
  "market_price_usd": 59853.56,
  "hash_rate": 9.953126174535925E11,
  "total_fees_btc": -43125000000,
  "n_btc_mined": 43125000000,
  "n_tx": 561418,
  "n_blocks_mined": 138,
  "minutes_between_blocks": 9.7299,
  "totalbc": 2011840625000000,
  "n_blocks_total": 977890,
  "estimated_transaction_volume_usd": 1.0018705341662819E10,
  "blocks_size": 229248915,
  "miners_revenue_usd": 0.0,
  "nextretarget": 979775,
  "difficulty": 145088938867954,
  "estimated_btc_sent": 16738695813019,
  "miners_revenue_btc": 0,
  "total_btc_sent": 97227984909408,
  "trade_volume_btc": 6276.58,
  "trade_volume_usd": 3.7567565762479997E8
}`) as unknown;

/**
 * 真实响应片段：`charts/market-price?timespan=1week` 的最后六个点（2026-11-22→11-27），
 * 元信息一字未改。`x` 是 epoch **秒**，全部落在 00:00 UTC。
 */
const MARKET_PRICE = {
  status: 'ok',
  name: 'Market Price (USD)',
  unit: 'USD',
  period: 'day',
  description: 'Average USD market price across major bitcoin exchanges.',
  values: [
    { x: 1795305600, y: 60088.31 },
    { x: 1795392000, y: 61081.74 },
    { x: 1795478400, y: 61214.41 },
    { x: 1795564800, y: 59742.21 },
    { x: 1795651200, y: 60383.43 },
    { x: 1795737600, y: 60500.92 },
  ],
};

/** 真实片段：`charts/hash-rate` 的最后三个点，`y` 同样带科学计数法的尾巴。 */
const HASH_RATE = {
  status: 'ok',
  name: 'Hash Rate',
  unit: 'Hash Rate TH/s',
  period: 'day',
  description: 'The estimated number of tera hashes per second the Bitcoin network is performing.',
  values: [
    { x: 1795478400, y: 951702361.4294533 },
    { x: 1795564800, y: 1072340688.9345958 },
    { x: 1795651200, y: 904787456.2885652 },
  ],
};

/**
 * 真实片段：`charts/mempool-size?timespan=3days` 的最后六个点。
 *
 * 这条序列的 `period` 是 `minute`（每 15 分钟一个点），所以 `date` 会连着重复 ——
 * 载荷不做按日聚合，那是读数的人自己的选择。
 */
const MEMPOOL = {
  status: 'ok',
  name: 'Mempool Size',
  unit: 'Bytes',
  period: 'minute',
  description: 'The aggregate size of transactions waiting to be confirmed.',
  values: [
    { x: 1795736700, y: 30392998 },
    { x: 1795737600, y: 30249360.5 },
    { x: 1795738500, y: 29728704.5 },
    { x: 1795739400, y: 29715748 },
    { x: 1795740300, y: 29834938.5 },
    { x: 1795741200, y: 29014593.5 },
  ],
};

/** 真实响应：`timespan=1month` 时上游回的 404 载荷。 */
const NOT_FOUND = { status: 'not-found', error: null };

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

/** 按 id 取 dataset（顺序不该被测试依赖）。 */
const datasetOf = (id: string) => chainDatasets().find((one) => one.id === id)!;
const statsDataset = () => datasetOf('blockchain-com:stats');
const chartDataset = () => datasetOf('blockchain-com:chart');

/** 只回统计、内存池取不到的最小出站面（stats 的常规路径）。 */
const statsOnlyPort = (body: unknown) => port((url) => (
  url.endsWith('/stats') ? { body } : { status: 500, body: undefined }
));

describe('chartParamsOf', () => {
  it('缺省 market-price / 1year / 500', () => {
    expect(chartParamsOf({})).toEqual({ chart: 'market-price', timespan: '1year', limit: 500 });
  });

  it('五个图表与四个窗口全收', () => {
    for (const chart of CHART_IDS) {
      expect(chartParamsOf({ chart })).toMatchObject({ chart });
    }
    for (const timespan of CHART_TIMESPANS) {
      expect(chartParamsOf({ timespan })).toMatchObject({ timespan });
    }
  });

  it('非法 chart / timespan / limit → bad-args', () => {
    for (const params of [
      { chart: 'total-bitcoins' },
      { chart: 'Market-Price' },
      { chart: '' },
      { timespan: '2years' },
      { timespan: '1week ' },
      { limit: 0 },
      { limit: 2001 },
      { limit: 1.5 },
      { limit: '500' },
      { limit: Number.NaN },
    ]) {
      expect(() => chartParamsOf(params)).toThrow(DatasetError);
    }
  });
});

describe('URL', () => {
  it('统计端点没有查询串', () => {
    expect(statsUrl()).toBe('https://api.blockchain.info/stats');
  });

  it('图表端点带 format=json；缺省一年', () => {
    expect(chartUrl('market-price', '1year')).toBe(
      'https://api.blockchain.info/charts/market-price?timespan=1year&format=json',
    );
    expect(chartUrl('mempool-size', '5years')).toBe(
      'https://api.blockchain.info/charts/mempool-size?timespan=5years&format=json',
    );
  });

  it('1month 换成上游认的 1months（1month 回 404）', () => {
    expect(chartUrl('market-price', '1month')).toContain('timespan=1months');
    expect(chartUrl('market-price', '1month')).not.toContain('timespan=1month&');
  });

  it('内存池探针固定 3 天窗口', () => {
    expect(mempoolUrl()).toBe(
      'https://api.blockchain.info/charts/mempool-size?timespan=3days&format=json',
    );
  });
});

describe('parseStats', () => {
  it('timestamp 折成 UTC 日，五个字段按上游原文取值', () => {
    expect(parseStats(STATS)).toEqual({
      asOf: '2026-11-28',
      marketPriceUsd: 59853.56,
      hashRate: 9.953126174535925e11,
      nTx: 561418,
      totalBtc: 2011840625000000,
      difficulty: 145088938867954,
    });
  });

  it('缺 timestamp 是形状变化（asOf 没有别的来源）', () => {
    expect(parseStats({ market_price_usd: 1 })).toBeUndefined();
    expect(parseStats({ timestamp: 0, market_price_usd: 1 })).toBeUndefined();
    expect(parseStats({ timestamp: 'yesterday' })).toBeUndefined();
    expect(parseStats(null)).toBeUndefined();
    expect(parseStats([STATS])).toBeUndefined();
  });

  it('单个字段坏掉只少一个键，不拖垮整份快照', () => {
    expect(parseStats({
      timestamp: 1795839706000,
      market_price_usd: 'nope',
      hash_rate: null,
      n_tx: 561418,
    })).toEqual({ asOf: '2026-11-28', nTx: 561418 });
  });
});

describe('parseChart', () => {
  it('x 秒折成日期、升序、unit 取上游原文', () => {
    expect(parseChart(MARKET_PRICE, 'market-price', 500)).toEqual({
      chart: 'market-price',
      unit: 'USD',
      points: [
        { date: '2026-11-22', value: 60088.31 },
        { date: '2026-11-23', value: 61081.74 },
        { date: '2026-11-24', value: 61214.41 },
        { date: '2026-11-25', value: 59742.21 },
        { date: '2026-11-26', value: 60383.43 },
        { date: '2026-11-27', value: 60500.92 },
      ],
    });
  });

  it('limit 取末尾（最近的那几个点）', () => {
    const points = parseChart(MARKET_PRICE, 'market-price', 2)!.points;
    expect(points.map((one) => one.date)).toEqual(['2026-11-26', '2026-11-27']);
  });

  it('哈希率的单位是上游那句原文，数值不做换算', () => {
    const payload = parseChart(HASH_RATE, 'hash-rate', 500)!;
    expect(payload.unit).toBe('Hash Rate TH/s');
    expect(payload.points.at(-1)).toEqual({ date: '2026-11-26', value: 904787456.2885652 });
  });

  it('分钟级采样会有重复日期，原样保留', () => {
    const points = parseChart(MEMPOOL, 'mempool-size', 500)!.points;
    expect(points.map((one) => one.date)).toEqual([
      '2026-11-26', '2026-11-27', '2026-11-27', '2026-11-27', '2026-11-27', '2026-11-27',
    ]);
    expect(points.at(-1)!.value).toBe(29014593.5);
  });

  it('乱序的 values 会排好再取末尾', () => {
    const shuffled = { ...MARKET_PRICE, values: [...MARKET_PRICE.values].reverse() };
    expect(parseChart(shuffled, 'market-price', 2)!.points.map((one) => one.date))
      .toEqual(['2026-11-26', '2026-11-27']);
  });

  it('空 values 是合法空序列，unit 仍有值', () => {
    expect(parseChart({ status: 'ok', unit: 'USD', values: [] }, 'market-price', 500)).toEqual({
      chart: 'market-price',
      unit: 'USD',
      points: [],
    });
    // 空序列里上游连 unit 都可能不给：用实测常量兜底。
    expect(parseChart({ status: 'ok', values: [] }, 'hash-rate', 500)!.unit).toBe('Hash Rate TH/s');
  });

  it('status 不是 ok / 缺 values / 全是坏行 → 形状不认识', () => {
    expect(parseChart(NOT_FOUND, 'market-price', 500)).toBeUndefined();
    expect(parseChart({ unit: 'USD' }, 'market-price', 500)).toBeUndefined();
    expect(parseChart({ status: 'ok', values: [{ x: 'nope', y: 1 }, { x: 1795737600 }] }, 'market-price', 500))
      .toBeUndefined();
    expect(parseChart({ status: 'ok', values: 'nope' }, 'market-price', 500)).toBeUndefined();
    expect(parseChart(null, 'market-price', 500)).toBeUndefined();
  });

  it('坏行被跳过，好行照收', () => {
    const points = parseChart({
      status: 'ok',
      unit: 'USD',
      values: [{ x: 1795737600, y: 60500.92 }, { x: 1795651200, y: 'nope' }, 'x', { x: 0, y: 1 }],
    }, 'market-price', 500)!.points;
    expect(points).toEqual([{ date: '2026-11-27', value: 60500.92 }]);
  });
});

describe('read: blockchain-com:stats', () => {
  it('200 → 载荷（含内存池最后一点）；两条请求都带 UA', async () => {
    const { port: egress, calls } = port((url) => ({
      body: url.endsWith('/stats') ? STATS : MEMPOOL,
    }));
    const payload = await statsDataset().read({ params: {}, port: egress, signal }) as StatsPayload;

    expect(payload.asOf).toBe('2026-11-28');
    expect(payload.marketPriceUsd).toBe(59853.56);
    expect(payload.mempoolSize).toBe(29014593.5);
    expect(calls.map((one) => one.url)).toEqual([
      'https://api.blockchain.info/stats',
      'https://api.blockchain.info/charts/mempool-size?timespan=3days&format=json',
    ]);
    for (const call of calls) {
      expect(call.headers?.['user-agent']).toContain('dsh-invest-provider-blockchain-com');
    }
  });

  it('内存池取不到（429 / 5xx / 坏形状 / 抛错）只省略 mempoolSize', async () => {
    for (const mempool of [
      { status: 429, body: undefined },
      { status: 500, body: undefined },
      { status: 200, body: NOT_FOUND },
      { status: 200, body: { values: 'nope' } },
    ] as const) {
      const { port: egress } = port((url) => (url.endsWith('/stats') ? { body: STATS } : mempool));
      const payload = await statsDataset().read({ params: {}, port: egress, signal }) as StatsPayload;
      expect(payload).not.toHaveProperty('mempoolSize');
      expect(payload.marketPriceUsd).toBe(59853.56);
    }

    const failingMempool = chainDatasets({
      fetch: async (url) => {
        if (url.endsWith('/stats')) return { status: 200, body: STATS };
        throw new Error('ECONNRESET');
      },
    }).find((one) => one.id === 'blockchain-com:stats')!;
    const payload = await failingMempool.read({ params: {}, port: port(() => ({ body: STATS })).port, signal });
    expect(payload).not.toHaveProperty('mempoolSize');
  });

  it('429 → rate-limited；404 → not-covered；5xx / 坏形状 → upstream-error', async () => {
    for (const [status, body, code] of [
      [429, undefined, 'rate-limited'],
      [404, undefined, 'not-covered'],
      [500, undefined, 'upstream-error'],
      [503, { error: 'down' }, 'upstream-error'],
      [200, { market_price_usd: 1 }, 'upstream-error'],
      [200, 'not json', 'upstream-error'],
    ] as const) {
      const { port: egress } = port(() => ({ status, body }));
      await expect(statsDataset().read({ params: {}, port: egress, signal }))
        .rejects.toMatchObject({ code });
    }
  });

  it('内存池的坏结果不改变统计的失败分类', async () => {
    const { port: egress } = port((url) => (url.endsWith('/stats')
      ? { status: 429, body: undefined }
      : { body: MEMPOOL }));
    await expect(statsDataset().read({ params: {}, port: egress, signal }))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('出站抛错折成 upstream-error', async () => {
    const failing = chainDatasets({
      fetch: async () => { throw new Error('ECONNRESET'); },
    }).find((one) => one.id === 'blockchain-com:stats')!;
    await expect(failing.read({ params: {}, port: statsOnlyPort(STATS).port, signal }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('read: blockchain-com:chart', () => {
  it('200 → 载荷；请求带 UA 与映射后的 timespan', async () => {
    const { port: egress, calls } = port(() => ({ body: MARKET_PRICE }));
    const payload = await chartDataset().read({
      params: { chart: 'market-price', timespan: '1month', limit: 2 },
      port: egress,
      signal,
    }) as ChartPayload;

    expect(payload.points.map((one) => one.date)).toEqual(['2026-11-26', '2026-11-27']);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.blockchain.info/charts/market-price?timespan=1months&format=json');
    expect(calls[0]!.headers?.['user-agent']).toContain('dsh-invest-provider-blockchain-com');
  });

  it('空 values 是合法空序列，不是错误', async () => {
    const { port: egress } = port(() => ({ body: { status: 'ok', unit: 'Transactions', values: [] } }));
    const payload = await chartDataset().read({
      params: { chart: 'n-transactions' },
      port: egress,
      signal,
    }) as ChartPayload;
    expect(payload).toEqual({ chart: 'n-transactions', unit: 'Transactions', points: [] });
  });

  it('404 → not-covered；200 坏形状也折 not-covered', async () => {
    for (const [status, body] of [
      [404, NOT_FOUND],
      [200, NOT_FOUND],
      [200, { status: 'ok' }],
      [200, { status: 'ok', values: [{ x: 1, y: 'nope' }] }],
    ] as const) {
      const { port: egress } = port(() => ({ status, body }));
      await expect(chartDataset().read({ params: {}, port: egress, signal }))
        .rejects.toMatchObject({ code: 'not-covered' });
    }
  });

  it('429 → rate-limited；5xx → upstream-error', async () => {
    for (const [status, code] of [[429, 'rate-limited'], [500, 'upstream-error'], [502, 'upstream-error']] as const) {
      const { port: egress } = port(() => ({ status, body: undefined }));
      await expect(chartDataset().read({ params: {}, port: egress, signal }))
        .rejects.toMatchObject({ code });
    }
  });

  it('参数错先抛 bad-args，不打上游', async () => {
    const { port: egress, calls } = port(() => ({ body: MARKET_PRICE }));
    await expect(chartDataset().read({ params: { chart: 'nope' }, port: egress, signal }))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(chartDataset().read({ params: { limit: 5000 }, port: egress, signal }))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(calls).toEqual([]);
  });

  it('出站抛错折成 upstream-error', async () => {
    const failing = chainDatasets({
      fetch: async () => { throw new Error('ECONNRESET'); },
    }).find((one) => one.id === 'blockchain-com:chart')!;
    await expect(failing.read({ params: {}, port: port(() => ({ body: MARKET_PRICE })).port, signal }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});
