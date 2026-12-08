// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { VenueManifest } from '../../../src/shared/invest/manifest.ts';

/** 一份最小但完整的 manifest（单市场，catalog + history）。 */
export function sampleManifest(over: Partial<VenueManifest> = {}): VenueManifest {
  return {
    id: 'sse',
    display: { zh: '上交所 ETF', en: 'SSE ETFs' },
    assetClass: 'etf',
    marketType: 'stock',
    markets: [{
      family: 'etf',
      display: { zh: '沪市 ETF', en: 'SSE ETF' },
      symbols: { matches: (s) => s.startsWith('5') },
      clock: { timezone: 'Asia/Shanghai', sessions: [{ open: '09:30', close: '15:00' }] },
    }],
    facets: {
      catalog: { caps: {}, list: async () => [] },
      history: {
        caps: { timeframes: ['1d', '1w', '1M'], pageSize: 5000, adjust: ['none'] },
        fetch: async () => ({ bars: [] }),
      },
    },
    ...over,
  };
}
