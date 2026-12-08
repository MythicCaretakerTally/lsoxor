// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** Polygon 的 venue：只做美股 history。 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type { VenueManifest } from 'dsh-invest';
import type { PolygonAuth } from '../host/auth.ts';
import type { TokenGate } from '../host/gate.ts';
import { polygonCatalogFacet } from '../host/catalog.ts';
import { polygonHistoryFacet } from '../host/venue.ts';
import { polygonAccepts, polygonSymbolOf } from '../host/symbol.ts';
import { SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL } from './descriptor.ts';

/** NYSE 假期（2024–2026，取自 fmp `shared/calendar.ts`）。 */
const US_HOLIDAYS = [
  '2024-01-01', '2024-01-15', '2024-02-19', '2024-03-29', '2024-05-27',
  '2024-06-19', '2024-07-04', '2024-09-02', '2024-11-28', '2024-12-25',
  '2025-01-01', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26',
  '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
  '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
];

export function polygonManifests(options: {
  readonly auth: PolygonAuth;
  readonly gate: TokenGate;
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
      symbols: { matches: polygonAccepts },
      clock: {
        timezone: 'America/New_York',
        sessions: [{ open: '09:30', close: '16:00' }],
        holidays: US_HOLIDAYS,
      },
    }],
    facets: {
      catalog: polygonCatalogFacet(options),
      history: polygonHistoryFacet(options),
      execution: cashPaperExecution(SOURCE_ID, { market: 'stock', currency: 'USD', tickerOf: polygonSymbolOf }),
    },
  }];
}
