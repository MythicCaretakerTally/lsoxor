// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 线上资金费：端点、解析、区间夹取与失败降级。
 * @module tests/host/trading/binance-online-funding
 */

import { describe, expect, it, vi } from 'vitest';
import type { EgressFetch, EgressResponse } from 'dsh-invest';
import { createBinanceOnlineFunding, onlineFundingUrl } from '../src/host/binance-online-funding.ts';

const FROM = Date.parse('2026-11-01T00:00:00Z');
const TO = FROM + 8 * 3_600_000;

function response(body: unknown, status = 200): EgressResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  };
}

function egressOf(handler: (url: string) => EgressResponse): { egress: () => Promise<EgressFetch>; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    egress: async () => async (url) => {
      urls.push(url);
      return handler(url);
    },
  };
}

describe('Binance online funding', () => {
  it('USDⓈ-M 与 COIN-M 走各自端点，解析 fundingTime/fundingRate/markPrice', async () => {
    const body = [
      { symbol: 'BTCUSDT', fundingTime: TO, fundingRate: '0.0001', markPrice: '60000' },
      { symbol: 'BTCUSDT', fundingTime: TO + 1, fundingRate: 'bad' },
      { symbol: 'BTCUSDT', fundingTime: TO + 2, fundingRate: '0.0002' },
    ];
    const usdm = egressOf(() => response(body));
    const readUsdm = createBinanceOnlineFunding({ egress: usdm.egress, kind: 'usdm' });
    await expect(readUsdm('BTCUSDT', FROM, TO)).resolves.toEqual([
      { at: TO, rate: 0.0001, markPrice: 60_000 },
    ]);
    expect(usdm.urls[0]).toContain('https://fapi.binance.com/fapi/v1/fundingRate');
    expect(usdm.urls[0]).toContain('symbol=BTCUSDT');

    const coinm = egressOf(() => response([{ symbol: 'BTCUSD_PERP', fundingTime: TO, fundingRate: '0.0003' }]));
    const readCoinm = createBinanceOnlineFunding({ egress: coinm.egress, kind: 'coinm' });
    await expect(readCoinm('BTCUSD_PERP', FROM, TO)).resolves.toEqual([{ at: TO, rate: 0.0003 }]);
    expect(coinm.urls[0]).toContain('https://dapi.binance.com/dapi/v1/fundingRate');
  });

  it('HTTP 失败返回 undefined 且只告警一次（由执行器保留游标重试）', async () => {
    const warn = vi.fn();
    const calls = egressOf(() => response({ msg: 'down' }, 502));
    const read = createBinanceOnlineFunding({ egress: calls.egress, kind: 'usdm', warn });
    await expect(read('BTCUSDT', FROM, TO)).resolves.toBeUndefined();
    await expect(read('BTCUSDT', FROM, TO)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(calls.urls).toHaveLength(2);
  });

  it('响应不是数组时返回 undefined，不把空数组当成「没有结算」', async () => {
    const read = createBinanceOnlineFunding({
      egress: egressOf(() => response({ not: 'an array' })).egress,
      kind: 'usdm',
    });
    await expect(read('BTCUSDT', FROM, TO)).resolves.toBeUndefined();
  });

  it('区间外的记录不混进来；空区间直接返回 []', async () => {
    const read = createBinanceOnlineFunding({
      egress: egressOf(() => response([
        { fundingTime: FROM - 1, fundingRate: '0.1' },
        { fundingTime: TO + 1, fundingRate: '0.2' },
      ])).egress,
      kind: 'usdm',
    });
    await expect(read('BTCUSDT', FROM, TO)).resolves.toEqual([]);
    await expect(read('BTCUSDT', TO, FROM)).resolves.toEqual([]);
  });

  it('URL 带上闭区间与 limit', () => {
    const url = onlineFundingUrl('usdm', 'BTCUSDT', FROM, TO, 5);
    expect(url).toContain(`startTime=${FROM}`);
    expect(url).toContain(`endTime=${TO}`);
    expect(url).toContain('limit=5');
  });
});
