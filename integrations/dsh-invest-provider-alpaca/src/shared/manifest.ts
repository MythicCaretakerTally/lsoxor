/** Alpaca 的 venue：美股 history。 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type { ExecutionFacet, VenueManifest } from 'dsh-invest';
import type { AlpacaAuth } from '../host/auth.ts';
import { alpacaCatalogFacet } from '../host/catalog.ts';
import { alpacaAccepts, alpacaSymbolOf } from '../host/symbol.ts';
import { alpacaHistoryFacet } from '../host/venue.ts';
import { SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL } from './descriptor.ts';

const US_HOLIDAYS = [
  '2024-01-01', '2024-01-15', '2024-02-19', '2024-03-29', '2024-05-27',
  '2024-06-19', '2024-07-04', '2024-09-02', '2024-11-28', '2024-12-25',
  '2025-01-01', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26',
  '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
  '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
];

export function alpacaManifests(options: {
  readonly auth: AlpacaAuth;
  /** 传入合并后的 paper/testnet/live 执行切面；不传时与历史行为一样只注册本地 paper。 */
  readonly execution?: ExecutionFacet;
}): VenueManifest[] {
  return [{
    id: SOURCE_ID,
    display: SOURCE_LABEL,
    description: SOURCE_DESCRIPTION,
    assetClass: 'equity',
    marketType: 'stock',
    requiresApiKey: true,
    markets: [{
      family: 'stock',
      display: { zh: '美股', en: 'US equities' },
      symbols: { matches: alpacaAccepts },
      clock: {
        timezone: 'America/New_York',
        sessions: [{ open: '09:30', close: '16:00' }],
        holidays: US_HOLIDAYS,
      },
    }],
    facets: {
      catalog: alpacaCatalogFacet({ auth: options.auth }),
      history: alpacaHistoryFacet(options),
      execution: options.execution
        ?? cashPaperExecution(SOURCE_ID, { market: 'stock', currency: 'USD', tickerOf: alpacaSymbolOf }),
    },
  }];
}
