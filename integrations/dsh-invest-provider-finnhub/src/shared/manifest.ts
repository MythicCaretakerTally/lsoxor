// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** Finnhub 的 venue：美股目录 / K 线 / 报价 / 详情。 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type { VenueManifest } from 'dsh-invest';
import type { FinnhubAuthOptions } from '../host/auth.ts';
import { cryptoManifest } from '../host/crypto.ts';
import { forexManifest } from '../host/forex.ts';
import { finnhubTradesFacet } from '../host/stream.ts';

export { cryptoManifest } from '../host/crypto.ts';
export { forexManifest } from '../host/forex.ts';
import { finnhubCatalogFacet } from '../host/catalog.ts';
import { finnhubDetailFacet } from '../host/detail.ts';
import type { TokenGate } from '../host/gate.ts';
import { finnhubHistoryFacet } from '../host/history.ts';
import { finnhubQuoteFacet } from '../host/quote.ts';
import { finnhubAccepts, finnhubSymbolOf } from '../host/symbol.ts';
import { US_MARKET_HOLIDAYS } from './calendar.ts';
import { SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL } from './descriptor.ts';

/** 造 manifest 的入参。 */
export interface FinnhubManifestOptions {
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  /** 测试 origin。 */
  readonly base?: string;
  readonly now?: () => number;
}

/**
 * 一份美股 manifest。
 * @param options - 认证面、令牌闸、origin 与时钟。
 * @returns 美股 venue。
 */
export function stockManifest(options: FinnhubManifestOptions): VenueManifest {
  return {
    id: SOURCE_ID,
    display: SOURCE_LABEL,
    description: SOURCE_DESCRIPTION,
    assetClass: 'equity',
    marketType: 'stock',
    requiresApiKey: true,
    markets: [{
      family: 'stock',
      display: { zh: '美股', en: 'US equities' },
      symbols: { matches: finnhubAccepts },
      clock: {
        timezone: 'America/New_York',
        sessions: [{ open: '09:30', close: '16:00' }],
        holidays: US_MARKET_HOLIDAYS,
      },
    }],
    facets: {
      catalog: finnhubCatalogFacet(options),
      history: finnhubHistoryFacet(options),
      execution: cashPaperExecution(SOURCE_ID, { market: 'stock', currency: 'USD', tickerOf: finnhubSymbolOf }),
      quote: finnhubQuoteFacet(options),
      detail: finnhubDetailFacet(options),
      stream: finnhubTradesFacet({ auth: options.auth, markets: ['stock'] }),
    },
  };
}

/**
 * 三个 venue 的 manifest。
 * @param options - 认证面、令牌闸、origin 与时钟。
 * @returns 美股、外汇、加密。
 */
export function finnhubManifests(options: FinnhubManifestOptions): VenueManifest[] {
  return [stockManifest(options), forexManifest(options), cryptoManifest(options)];
}
