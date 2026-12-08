/**
 * ccxt paper 公开数据面：markets 过滤器、mark price 与 funding history。
 * @module tests/host/trading/ccxt-paper-public
 */

import { describe, expect, it, vi } from 'vitest';
import type { EgressFetch, EgressResponse } from 'dsh-invest';
import { createCcxtPaperPublic } from '../src/host/paper-public.ts';
import type { CcxtExchangeLike } from '../src/host/venue.ts';

const EXCHANGE: CcxtExchangeLike = {
  precisionMode: 4,
  markets: {
    'BTC/USDT': {
      symbol: 'BTC/USDT',
      precision: { price: 0.01, amount: 0.0001 },
      limits: { amount: { min: 0.001 }, cost: { min: 5 } },
      contractSize: 1,
    },
  },
  has: { fetchMarkPrice: true, fetchFundingRateHistory: true },
  fetchOHLCV: async () => [],
  fetchMarkPrice: async () => ({ markPrice: '61234.5' }),
  fetchTicker: async () => ({ last: '60000' }),
  fetchFundingRateHistory: async () => [
    { timestamp: 1_700_000_000_000, fundingRate: 0.0001, markPrice: '60000' },
    { timestamp: 1_700_000_000_001, fundingRate: 'bad' },
  ],
} as CcxtExchangeLike;

function egressOf(body: unknown = {}): { egress: () => Promise<EgressFetch>; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    egress: async () => async (url) => {
      urls.push(url);
      const response: EgressResponse = {
        ok: true, status: 200,
        text: async () => JSON.stringify(body),
        json: async () => body,
      };
      return response;
    },
  };
}

function publicOf(exchange: CcxtExchangeLike = EXCHANGE) {
  const calls = egressOf();
  return {
    calls,
    data: createCcxtPaperPublic({
      egress: calls.egress,
      exchange: 'coinbase',
      market: 'linear-usdt',
      load: async () => exchange,
    }),
  };
}

describe('ccxt paper public data', () => {
  it('market：spot/linear/inverse 与 contractSize', async () => {
    const linear = publicOf();
    await expect(linear.data.market('BTC/USDT')).resolves.toEqual({ kind: 'linear', contractSize: 1 });

    const inverse = publicOf({
      precisionMode: 4,
      markets: {
        'BTC/USD:BTC': { symbol: 'BTC/USD:BTC', inverse: true, type: 'swap', contractSize: 100, settle: 'BTC' },
      },
      fetchTicker: async () => ({ last: '50000' }),
      fetchOHLCV: async () => [],
    } as CcxtExchangeLike);
    await expect(inverse.data.market('BTC/USD:BTC')).resolves.toEqual({ kind: 'inverse', contractSize: 100, settle: 'BTC' });
  });

  it('markets 的 precision/limits/contractSize → PaperInstrument', async () => {
    const { data } = publicOf();
    await expect(data.instrument('BTC/USDT')).resolves.toEqual({
      tickSize: 0.01,
      stepSize: 0.0001,
      minQty: 0.001,
      minNotional: 5,
      contractSize: 1,
    });
  });

  it('mark price 优先 fetchMarkPrice，没有再回落到 ticker.last', async () => {
    const { data } = publicOf();
    await expect(data.markPrice('BTC/USDT')).resolves.toBe(61_234.5);

    const tickerOnly = publicOf({
      precisionMode: 4,
      markets: EXCHANGE.markets,
      fetchTicker: async () => ({ last: '60000' }),
      fetchOHLCV: async () => [],
    } as CcxtExchangeLike);
    await expect(tickerOnly.data.markPrice('BTC/USDT')).resolves.toBe(60_000);
  });

  it('funding history 解析、过滤坏行与区间', async () => {
    const { data } = publicOf();
    await expect(data.funding('BTC/USDT', 1_699_999_999_000, 1_700_000_001_000)).resolves.toEqual([
      { at: 1_700_000_000_000, rate: 0.0001, markPrice: 60_000 },
    ]);
  });

  it('没有 fetchFundingRateHistory 时返回 undefined（执行器保留游标）', async () => {
    const { data } = publicOf({
      precisionMode: 4,
      markets: EXCHANGE.markets,
      fetchTicker: async () => ({ last: '60000' }),
      fetchOHLCV: async () => [],
    } as CcxtExchangeLike);
    await expect(data.funding('BTC/USDT', 1, 2)).resolves.toBeUndefined();
  });

  it('失败时返回 undefined 且每类只告警一次', async () => {
    const warn = vi.fn();
    const data = createCcxtPaperPublic({
      egress: async () => { throw new Error('network down'); },
      exchange: 'coinbase',
      market: 'linear-usdt',
      load: async () => ({
        precisionMode: 4,
        markets: undefined,
        loadMarkets: async () => { throw new Error('markets down'); },
        fetchTicker: async () => { throw new Error('ticker down'); },
        fetchFundingRateHistory: async () => { throw new Error('funding down'); },
        fetchOHLCV: async () => [],
      } as CcxtExchangeLike),
      warn,
    });
    await expect(data.instrument('BTC/USDT')).resolves.toBeUndefined();
    await expect(data.markPrice('BTC/USDT')).resolves.toBeUndefined();
    await expect(data.funding('BTC/USDT', 1, 2)).resolves.toBeUndefined();
    // instrument/mark/funding 各一条。
    expect(warn).toHaveBeenCalledTimes(3);
  });
});
