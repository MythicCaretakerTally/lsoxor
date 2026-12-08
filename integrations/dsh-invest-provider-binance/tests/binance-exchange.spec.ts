// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 内置 Binance 适配器:四项能力 → 卡片,以及派生源的 venue。
 *
 * 出站面是替身,所以这里只回答「能力怎么折成卡片」,不重复 `binance-rest` 的签名/
 * 过滤器测试。
 *
 * @module tests/host/trading/binance-exchange
 */

import { describe, expect, it } from 'vitest';
import { createBinanceExchange, probeBinance, type BinanceBases } from '../src/host/binance-exchange.ts';
import type { EgressFetch } from 'dsh-invest';
import type { ExchangeSourceSettings } from 'dsh-invest';

const BASES: BinanceBases = {
  spot: 'https://spot.test',
  spotData: 'https://spot-data.test',
  futures: 'https://futures.test',
  futuresData: 'https://futures-data.test',
};

/** 可控的替身:每个端点是否可用。 */
function fakeEgress(flags: { spotData?: boolean; futuresData?: boolean; spotAccount?: boolean; futuresAccount?: boolean }): EgressFetch {
  return async (url) => {
    const target = new URL(url);
    const respond = (status: number, body: unknown) => ({
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(body),
      json: async () => body,
    });
    if (target.pathname === '/api/v3/ticker/price') {
      return flags.spotData === false ? respond(502, { code: -1001 }) : respond(200, { price: '64000' });
    }
    if (target.pathname === '/fapi/v1/ticker/price') {
      return flags.futuresData === false ? respond(502, { code: -1001 }) : respond(200, { price: '64100' });
    }
    if (target.pathname === '/api/v3/account') {
      return flags.spotAccount === false
        ? respond(401, { code: -2015, msg: 'Invalid API-key' })
        : respond(200, { canTrade: true, canWithdraw: false });
    }
    if (target.pathname === '/fapi/v2/account') {
      return flags.futuresAccount === false
        ? respond(401, { code: -2015, msg: 'Invalid API-key' })
        : respond(200, { canTrade: true, canWithdraw: false });
    }
    if (target.pathname === '/sapi/v1/account/apiRestrictions') {
      return respond(200, { ipRestrict: true, enableWithdrawals: false });
    }
    return respond(404, { code: -1 });
  };
}

const credentials = { apiKey: 'KEY', apiSecret: 'SECRET' };

describe('Binance exchange adapter', () => {
  it('四项能力可用 → 两张账户卡 + 两张数据源卡,数据源用各自的 origin', async () => {
    const probe = await probeBinance(
      { mode: 'live', credentials, fetch: fakeEgress({}), proxy: { enabled: false, url: '' }, now: () => 1000 },
      { bases: BASES },
    );
    expect(probe.capabilities.every((capability) => capability.available)).toBe(true);
    const cards = createBinanceExchange().cards({
      connectionId: 'binance-live-a1',
      label: 'Main',
      mode: 'live',
      capabilities: probe.capabilities,
      ...(probe.meta === undefined ? {} : { probeMeta: probe.meta }),
    });
    expect(cards.accounts.map((account) => account.executorId)).toEqual(['live:binance:spot', 'live:binance:linear-usdt']);
    expect(cards.sources).toEqual([
      { market: 'spot', label: 'Main · Spot', baseUrl: 'https://spot-data.test' },
      { market: 'perp', label: 'Main · Futures', baseUrl: 'https://futures-data.test' },
    ]);
  });

  it('只有行情可用 → 只有数据源卡,没有账户卡', async () => {
    const probe = await probeBinance(
      {
        mode: 'testnet',
        credentials,
        fetch: fakeEgress({ spotAccount: false, futuresAccount: false }),
        proxy: { enabled: false, url: '' },
        now: () => 1000,
      },
      { bases: BASES },
    );
    const cards = createBinanceExchange().cards({
      connectionId: 'binance-testnet-a1',
      label: 'Data only',
      mode: 'testnet',
      capabilities: probe.capabilities,
      ...(probe.meta === undefined ? {} : { probeMeta: probe.meta }),
    });
    expect(cards.accounts).toEqual([]);
    expect(cards.sources).toHaveLength(2);
  });

  it('把派生数据源折成带自己 id 的 venue', () => {
    const adapter = createBinanceExchange();
    const source: ExchangeSourceSettings = {
      id: 'binance_spot_x',
      label: 'spot',
      baseUrl: 'https://spot.mirror.test',
      enabled: true,
      proxy: { mode: 'global', url: '' },
      connectionId: 'binance-live-a1',
      exchangeId: 'binance',
      market: 'spot',
    };
    const venue = adapter.venue(source)!;
    expect(venue.id).toBe('binance_spot_x');
    const request = venue.request!({ ticker: 'BTCUSDT', timeframe: '60', from: 1, to: 2, limit: 10 });
    expect(request.url.startsWith('https://spot.mirror.test/api/v3/klines?')).toBe(true);
  });
});
