// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { marketKey } from 'dsh-invest/identity';
import { cryptoManifest } from '../src/shared/manifest.ts';
import { cryptoSymbolOf } from '../src/host/symbol.ts';
import { NOW, envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const manifest = cryptoManifest({ auth: envAuth('k'), gate: openGate(), base: BASE });

describe('crypto', () => {
  it('裸对补 BINANCE，带交易所原样', () => {
    expect(cryptoSymbolOf('btcusdt')).toBe('BINANCE:BTCUSDT');
    expect(cryptoSymbolOf('KRAKEN:BTCUSD')).toBe('KRAKEN:BTCUSD');
    expect(cryptoSymbolOf('BTC/USDT')).toBeUndefined();
  });

  it('目录最多聚合 40 家交易所', async () => {
    const exchanges = Array.from({ length: 45 }, (_, index) => `EX${index}`);
    const fake = portOf((call) => {
      if (call.url.endsWith('/crypto/exchange')) return { status: 200, body: exchanges };
      const exchange = new URL(call.url).searchParams.get('exchange');
      return { status: 200, body: [{ symbol: 'BTCUSDT', description: exchange }] };
    });
    const rows = await manifest.facets.catalog!.list(marketKey('spot'), fake.port);
    expect(fake.calls).toHaveLength(41);
    expect(rows).toHaveLength(40);
  });

  it('K 线走 crypto/candle', async () => {
    const fake = portOf(() => ({ status: 200, body: { s: 'ok', t: [NOW / 1000], o: [1], h: [1], l: [1], c: [1] } }));
    const page = await manifest.facets.history!.fetch({
      series: { venue: 'finnhub.crypto', family: 'spot', symbol: 'BINANCE:BTCUSDT', timeframe: '1m' },
      from: NOW - 60_000,
      to: NOW,
      limit: 1,
    }, fake.port);
    expect(fake.calls[0]!.url).toContain('/crypto/candle?');
    expect(page.bars).toHaveLength(1);
  });

  it('详情只有简况，只认自己的 venue', async () => {
    const fake = portOf(() => ({ status: 200, body: { name: 'Bitcoin', longName: 'Bitcoin', marketCap: 1, launchDate: '2009-01-03' } }));
    const detail = manifest.facets.detail!;
    expect(detail.caps.sections).toEqual(['profile']);
    expect(detail.accepts({ venue: 'finnhub.crypto', symbol: 'BINANCE:BTCUSDT' })).toBe(true);
    expect(detail.accepts({ venue: 'finnhub', symbol: 'AAPL' })).toBe(false);
    const result = await detail.profile!({ venue: 'finnhub.crypto', ticker: 'BINANCE:BTCUSDT', locale: 'zh' }, {
      fetchJson: fake.port.fetchJson,
      now: () => NOW,
      warn: () => undefined,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.title).toBe('Bitcoin');
  });
});
