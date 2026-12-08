// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * paper 公开数据面：exchangeInfo 过滤器与 mark price。
 * @module tests/host/trading/binance-paper-public
 */

import { describe, expect, it, vi } from 'vitest';
import type { EgressFetch, EgressResponse } from 'dsh-invest';
import { createBinancePaperPublic } from '../src/host/binance-paper-public.ts';

function response(body: unknown, status = 200): EgressResponse {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body), json: async () => body };
}

function egressOf(body: unknown, status = 200): { egress: () => Promise<EgressFetch>; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    egress: async () => async (url) => {
      urls.push(url);
      return response(body, status);
    },
  };
}

const EXCHANGE_INFO = {
  symbols: [{
    symbol: 'BTCUSDT',
    contractSize: '100',
    filters: [
      { filterType: 'PRICE_FILTER', tickSize: '0.10' },
      { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
      { filterType: 'MIN_NOTIONAL', notional: '5' },
    ],
  }],
};

describe('binance paper public data', () => {
  it('USDⓈ-M filters 走 exchangeInfo，并解析 tick/step/minNotional', async () => {
    const calls = egressOf(EXCHANGE_INFO);
    const data = createBinancePaperPublic({ egress: calls.egress, kind: 'usdm' });
    await expect(data.filters('BTCUSDT')).resolves.toEqual({
      tickSize: '0.10', stepSize: '0.001', minQty: 0.001, minNotional: 5, contractSize: 100,
    });
    expect(calls.urls[0]).toContain('https://fapi.binance.com/fapi/v1/exchangeInfo');
    // 第二次命中本地缓存，不再打上游。
    await data.filters('BTCUSDT');
    expect(calls.urls).toHaveLength(1);
  });

  it('mark price：永续 premiumIndex.markPrice，现货 ticker/price.price', async () => {
    const usdm = egressOf({ symbol: 'BTCUSDT', markPrice: '61234.5' });
    const usdmData = createBinancePaperPublic({ egress: usdm.egress, kind: 'usdm' });
    await expect(usdmData.markPrice('BTCUSDT')).resolves.toBe(61_234.5);
    expect(usdm.urls[0]).toContain('/fapi/v1/premiumIndex');

    const coinm = egressOf({ symbol: 'BTCUSD_PERP', markPrice: '50000' });
    const coinmData = createBinancePaperPublic({ egress: coinm.egress, kind: 'coinm' });
    await expect(coinmData.markPrice('BTCUSD_PERP')).resolves.toBe(50_000);
    expect(coinm.urls[0]).toContain('/dapi/v1/premiumIndex');

    const spot = egressOf({ symbol: 'BTCUSDT', price: '60000' });
    const spotData = createBinancePaperPublic({ egress: spot.egress, kind: 'spot' });
    await expect(spotData.markPrice('BTCUSDT')).resolves.toBe(60_000);
    expect(spot.urls[0]).toContain('/api/v3/ticker/price');
  });

  it('失败时返回空过滤器/undefined，每类只告警一次', async () => {
    const warn = vi.fn();
    const calls = egressOf({ msg: 'down' }, 502);
    const data = createBinancePaperPublic({ egress: calls.egress, kind: 'usdm', warn });
    await expect(data.filters('BTCUSDT')).resolves.toEqual({});
    await expect(data.filters('BTCUSDT')).resolves.toEqual({});
    await expect(data.markPrice('BTCUSDT')).resolves.toBeUndefined();
    await expect(data.markPrice('BTCUSDT')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
