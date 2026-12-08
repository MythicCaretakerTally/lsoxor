// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 目录:全量名录优先、免费订阅降级到活跃榜、401 不被降级掩盖。
 * @module tests/catalog
 */

import { describe, expect, it } from 'vitest';
import { loadCatalog, parseCatalog, venueSymbolOf } from '../src/host/catalog.ts';
import { API_BASE } from '../src/shared/descriptor.ts';
import { activeRow, fakeHttp } from './helpers.ts';

describe('parseCatalog', () => {
  it('两种名字字段都认,排序保持上游顺序', () => {
    expect(parseCatalog([
      { symbol: 'aapl', companyName: 'Apple Inc.' },
      { symbol: 'SPY', name: 'SPDR S&P 500' },
    ], 'stock')).toEqual([
      { ticker: 'AAPL', type: 'stock', name: 'Apple Inc.' },
      { ticker: 'SPY', type: 'stock', name: 'SPDR S&P 500' },
    ]);
  });

  it('形状不对的行只丢那一行', () => {
    expect(parseCatalog([
      { symbol: 'AAPL', companyName: 'Apple' },
      { companyName: '没有代码' },
      { symbol: 'bad symbol' },
      null,
    ], 'etf')).toEqual([{ ticker: 'AAPL', type: 'etf', name: 'Apple' }]);
  });

  it('非数组响应抛错', () => {
    expect(() => parseCatalog({}, 'stock')).toThrow(/不是数组/);
  });
});

describe('loadCatalog', () => {
  it('两条全量名录都 200:合并、去重,股票在前', async () => {
    const fake = fakeHttp((url) => {
      if (url === `${API_BASE}/stock-list`) {
        return { status: 200, body: [{ symbol: 'AAPL', companyName: 'Apple Inc.' }, { symbol: 'SPY', companyName: 'SPDR' }] };
      }
      if (url === `${API_BASE}/etf-list`) {
        return { status: 200, body: [{ symbol: 'SPY', name: 'SPDR S&P 500 (ETF)' }, { symbol: 'VOO', name: 'Vanguard 500' }] };
      }
      return { status: 404, body: undefined };
    });
    const entries = await loadCatalog({ http: fake.http, apiKey: 'k' });
    expect(entries.map((one) => one.ticker)).toEqual(['AAPL', 'SPY', 'VOO']);
    // 先到先得:SPY 保留股票名录那份。
    expect(entries[1]).toMatchObject({ type: 'stock', name: 'SPDR' });
  });

  it('Key 放在头里,不进 URL', async () => {
    const fake = fakeHttp(() => ({ status: 200, body: [] }));
    await loadCatalog({ http: fake.http, apiKey: 'secret-key' });
    for (const call of fake.calls) {
      expect(call.headers['apikey']).toBe('secret-key');
      expect(call.url).not.toContain('secret-key');
    }
  });

  it('全量名录 402 → 降级到三个活跃榜', async () => {
    const fake = fakeHttp((url) => {
      if (url.endsWith('/stock-list') || url.endsWith('/etf-list')) {
        return { status: 402, body: 'Restricted Endpoint' };
      }
      if (url.endsWith('/most-actives')) return { status: 200, body: [activeRow('INTC')] };
      if (url.endsWith('/biggest-gainers')) return { status: 200, body: [activeRow('VCIG')] };
      if (url.endsWith('/biggest-losers')) return { status: 200, body: [activeRow('ABOS')] };
      return { status: 404, body: undefined };
    });
    const entries = await loadCatalog({ http: fake.http, apiKey: 'k' });
    expect(entries.map((one) => one.ticker)).toEqual(['INTC', 'VCIG', 'ABOS']);
    // 最后三条请求必须是活跃榜(证明真的降级了)。
    expect(fake.calls.slice(2).map((call) => call.url)).toEqual([
      `${API_BASE}/most-actives`,
      `${API_BASE}/biggest-gainers`,
      `${API_BASE}/biggest-losers`,
    ]);
  });

  it('全量名录 401 直接抛,不降级(Key 无效时降级只会把同一个错误演三遍)', async () => {
    const fake = fakeHttp((url) => (
      url.endsWith('/stock-list') ? { status: 401, body: 'Invalid API KEY' } : { status: 402, body: 'Restricted' }
    ));
    await expect(loadCatalog({ http: fake.http, apiKey: 'bad' })).rejects.toThrow(/API Key 无效/);
    expect(fake.calls.some((call) => call.url.endsWith('/most-actives'))).toBe(false);
  });

  it('全量名录两份都 5xx → 仍然降级(上游一半坏掉不该让目录整个消失)', async () => {
    const fake = fakeHttp((url) => {
      if (url.endsWith('/stock-list')) return { status: 500, body: undefined };
      if (url.endsWith('/etf-list')) return { status: 503, body: undefined };
      return { status: 200, body: [activeRow('MSFT')] };
    });
    const entries = await loadCatalog({ http: fake.http, apiKey: 'k' });
    expect(entries.map((one) => one.ticker)).toEqual(['MSFT']);
  });

  it('活跃榜部分失败也给出其余结果', async () => {
    const fake = fakeHttp((url) => {
      if (url.endsWith('/stock-list') || url.endsWith('/etf-list')) return { status: 402, body: 'Restricted' };
      if (url.endsWith('/most-actives')) return { status: 429, body: undefined };
      if (url.endsWith('/biggest-gainers')) return { status: 200, body: [activeRow('NVDA')] };
      return { status: 200, body: [activeRow('KO')] };
    });
    const entries = await loadCatalog({ http: fake.http, apiKey: 'k' });
    expect(entries.map((one) => one.ticker)).toEqual(['NVDA', 'KO']);
  });

  it('活跃榜全失败时抛出一条可分类的失败', async () => {
    const fake = fakeHttp(() => ({ status: 402, body: 'Restricted' }));
    await expect(loadCatalog({ http: fake.http, apiKey: 'k' })).rejects.toThrow(/免费订阅不覆盖/);
  });

  it('网络异常折成失败而不是裸异常(由上层分类)', async () => {
    const http = async () => { throw new Error('fetch failed'); };
    await expect(loadCatalog({ http, apiKey: 'k' })).rejects.toThrow(/fetch failed/);
  });
});

describe('venueSymbolOf', () => {
  it('带 name 时给 description,统一给 0.01 的 mintick', () => {
    expect(venueSymbolOf({ ticker: 'AAPL', name: 'Apple Inc.', type: 'stock' }))
      .toEqual({ ticker: 'AAPL', description: 'Apple Inc.', type: 'stock', mintick: 0.01 });
  });

  it('没有名字时不编 description', () => {
    expect(venueSymbolOf({ ticker: 'VOO', type: 'etf' }))
      .toEqual({ ticker: 'VOO', type: 'etf', mintick: 0.01 });
  });
});
