// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** Tiingo 的两个 venue：美股与外汇。 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type { CredentialSeam, VenueManifest } from 'dsh-invest';
import type { TiingoAuth } from '../host/auth.ts';
import type { TokenGate } from '../host/gate.ts';
import { tiingoCatalogFacet } from '../host/catalog.ts';
import { tiingoFxCatalogFacet } from '../host/fx-catalog.ts';
import { tiingoFxHistoryFacet } from '../host/fx-history.ts';
import { tiingoAccepts, tiingoSymbolOf } from '../host/symbol.ts';
import { tiingoHistoryFacet } from '../host/venue.ts';
import { SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL } from './descriptor.ts';
import { FX_DESCRIPTION, FX_LABEL, FX_VENUE_ID, tiingoFxTickerOf, tiingoFxAccepts } from './fx.ts';

const US_HOLIDAYS = [
  '2024-01-01', '2024-01-15', '2024-02-19', '2024-03-29', '2024-05-27',
  '2024-06-19', '2024-07-04', '2024-09-02', '2024-11-28', '2024-12-25',
  '2025-01-01', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26',
  '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
  '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
];

export function tiingoManifests(options: {
  readonly auth: TiingoAuth;
  readonly gate: TokenGate;
  readonly credentials?: () => CredentialSeam | undefined;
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
      symbols: { matches: tiingoAccepts },
      clock: {
        timezone: 'America/New_York',
        sessions: [{ open: '09:30', close: '16:00' }],
        holidays: US_HOLIDAYS,
      },
    }],
    facets: {
      catalog: tiingoCatalogFacet(),
      history: tiingoHistoryFacet(options),
      execution: cashPaperExecution(SOURCE_ID, { market: 'stock', currency: 'USD', tickerOf: tiingoSymbolOf }),
    },
  }, {
    id: FX_VENUE_ID,
    display: FX_LABEL,
    description: FX_DESCRIPTION,
    assetClass: 'fx',
    marketType: 'fx',
    requiresApiKey: true,
    order: 18,
    markets: [{
      family: 'fx',
      display: { zh: '外汇', en: 'Foreign exchange' },
      symbols: { matches: tiingoFxAccepts },
      clock: {
        timezone: 'UTC',
        sessions: [{ open: '00:00', close: '24:00' }],
      },
    }],
    facets: {
      execution: cashPaperExecution(FX_VENUE_ID, {
        market: 'fx', currency: 'USD',
        tickerOf(raw) {
          const pair = tiingoFxTickerOf(raw);
          return pair?.endsWith('USD') && pair !== 'USDUSD' ? pair : undefined;
        },
      }),
      catalog: tiingoFxCatalogFacet(options),
      history: tiingoFxHistoryFacet(options),
    },
  }];
}
