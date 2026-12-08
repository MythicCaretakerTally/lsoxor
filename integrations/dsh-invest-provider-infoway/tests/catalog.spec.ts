// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 目录切面:行映射、市场划分、缓存与失败降级。
 */

import { describe, expect, it } from 'vitest';
import { createInfowayCatalog } from '../src/host/catalog.ts';
import { InfowayError } from '../src/host/errors.ts';
import { venueSpecOf } from '../src/shared/markets.ts';
import { quietClient, keyOptions, portOf, symbolsEnvelope, retEnvelope } from './helpers.ts';

/** 造一个目录切面。 */
function facetOf(id: string, extra: { readonly now?: () => number; readonly ttlMs?: number; readonly warn?: (m: string) => void } = {}) {
  const spec = venueSpecOf(id);
  if (spec === undefined) throw new Error(`没有 ${id}`);
  return createInfowayCatalog(spec, {
    client: quietClient(),
    ...keyOptions(),
    ...extra,
  });
}

describe('catalog', () => {
  it('股票目录:映射名字与 index 类型,丢掉不认的代码', async () => {
    const port = portOf(() => symbolsEnvelope([
      { symbol: 'AAPL.US', name_cn: '苹果', name_en: 'Apple Inc.', index: false },
      { symbol: '.DJI.US', name_cn: '道琼斯指数', index: true },
      { symbol: 'BAD', name_cn: '不是美股' },
      { name_cn: '没有代码' },
    ]));
    const rows = await facetOf('infoway.us').list('stock', port);

    expect(rows).toEqual([
      { ticker: 'AAPL.US', description: '苹果', type: 'stock' },
      { ticker: '.DJI.US', description: '道琼斯指数', type: 'index' },
    ]);
    const call = port.calls[0]!;
    expect(call.url).toContain('/common/basic/symbols');
    expect(call.query.get('type')).toBe('STOCK_US');
    expect(call.hasKey).toBe(true);
    expect(call.keyInUrl).toBe(false);
  });

  it('名字缺失时退回英文/繁体/当地语言', async () => {
    const port = portOf(() => symbolsEnvelope([
      { symbol: '7203.JP', name_local: 'トヨタ自動車' },
      { symbol: '1301.JP', name_hk: '極洋', name_en: 'Kyokuyo Co., Ltd.' },
    ]));
    const rows = await facetOf('infoway.jp').list('stock', port);
    // 没有界面语言的输入:优先中文名,其次英文名。
    expect(rows.map((row) => row.description)).toEqual(['トヨタ自動車', 'Kyokuyo Co., Ltd.']);
  });

  it('加密:一份 CRYPTO 列表按市场切三份', async () => {
    const port = portOf(() => symbolsEnvelope([
      { symbol: 'BTCUSDT', name_cn: '比特币' },
      { symbol: 'ETHUSDT', name_cn: '以太坊' },
      { symbol: 'BTCUSDT.P', name_cn: '比特币永续' },
      { symbol: 'BTCUSDC.P', name_cn: '比特币永续 USDC' },
      { symbol: 'XRPUSDC.P', name_cn: '瑞波永续 USDC' },
      { symbol: 'JUNK.SYMBOL', name_cn: '不认识' },
    ]));
    const facet = facetOf('infoway.crypto');

    const spot = await facet.list('spot', port);
    expect(spot.map((row) => row.ticker)).toEqual(['BTCUSDT', 'ETHUSDT']);
    expect(spot.every((row) => row.type === 'crypto')).toBe(true);

    const usdt = await facet.list('linear-usdt', port);
    expect(usdt.map((row) => row.ticker)).toEqual(['BTCUSDT.P']);
    expect(usdt[0]!.type).toBe('perp');

    const usdc = await facet.list('linear-usdc', port);
    expect(usdc.map((row) => row.ticker)).toEqual(['BTCUSDC.P', 'XRPUSDC.P']);

    // 三次 list 共用一份列表:只发一次上游请求。
    expect(port.calls).toHaveLength(1);
  });

  it('外汇/贵金属:两份列表合并去重', async () => {
    const port = portOf((call) => (call.query.get('type') === 'FOREX'
      ? symbolsEnvelope([
          { symbol: 'EURUSD', name_cn: '欧元/美元' },
          { symbol: 'XAUUSD', name_cn: '黄金' },
        ])
      : symbolsEnvelope([
          { symbol: 'XAUUSD', name_cn: '黄金/美元' },
          { symbol: 'ZINCSPOT', name_cn: '锌' },
          { symbol: 'NGAS', name_cn: '天然气' },
        ])));
    const rows = await facetOf('infoway.fx').list('fx', port);
    expect(rows.map((row) => row.ticker)).toEqual(['EURUSD', 'XAUUSD', 'ZINCSPOT']);
    expect(port.calls.map((call) => call.query.get('type'))).toEqual(['FOREX', 'METAL']);
  });

  it('6 小时缓存:第二次 list 不再打上游', async () => {
    let now = 1_000_000;
    const port = portOf(() => symbolsEnvelope([{ symbol: 'AAPL.US', name_cn: '苹果' }]));
    const facet = facetOf('infoway.us', { now: () => now });
    await facet.list('stock', port);
    now += 6 * 3_600_000 - 1;
    await facet.list('stock', port);
    expect(port.calls).toHaveLength(1);
  });

  it('刷新失败时沿用旧缓存并告警', async () => {
    let now = 1_000_000;
    let fail = false;
    const warnings: string[] = [];
    const port = portOf(() => (fail
      ? retEnvelope(500, 'boom')
      : symbolsEnvelope([{ symbol: 'AAPL.US', name_cn: '苹果' }])));
    const facet = facetOf('infoway.us', { now: () => now, ttlMs: 1_000, warn: (message) => warnings.push(message) });

    await facet.list('stock', port);
    fail = true;
    now += 5_000;
    const rows = await facet.list('stock', port);
    expect(rows.map((row) => row.ticker)).toEqual(['AAPL.US']);
    expect(port.calls).toHaveLength(2);
    expect(warnings.join('\n')).toMatch(/沿用/);
  });

  it('没有旧缓存时目录失败要抛,不静默返回空目录', async () => {
    const port = portOf(() => retEnvelope(500, 'boom'));
    await expect(facetOf('infoway.us').list('stock', port))
      .rejects.toBeInstanceOf(InfowayError);
  });

  it('未知市场是 not-covered', async () => {
    const port = portOf(() => symbolsEnvelope([]));
    await expect(facetOf('infoway.us').list('spot', port))
      .rejects.toMatchObject({ code: 'not-covered' });
    expect(port.calls).toHaveLength(0);
  });

  it('缺 Key 时给可操作说明', async () => {
    const spec = venueSpecOf('infoway.us')!;
    const facet = createInfowayCatalog(spec, { client: quietClient(), ...keyOptions(null) });
    const port = portOf(() => symbolsEnvelope([]));
    await expect(facet.list('stock', port)).rejects.toThrow(/INFOWAY_API_KEY/);
    expect(port.calls).toHaveLength(0);
  });
});
