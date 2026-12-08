// free signals: https://194-242-56-10.sslip.io/m/gh
import { ashareExchangeOf, cashPaperExecution } from 'dsh-invest-executor-paper';
import type { VenueManifest } from 'dsh-invest';
import type { Auth } from '../host/auth.ts';
import { tickDbCatalog } from '../host/catalog.ts';
import { A_SHARE_HOLIDAYS } from '../host/holidays.ts';
import { tickDbHistory } from '../host/history.ts';
import { tickDbQuote } from '../host/quote.ts';
import { tickDbStream } from '../host/stream.ts';
import { A_SHARE_SYMBOL } from '../host/symbol.ts';
import { SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL } from './descriptor.ts';

/** TickDB 的 A 股 manifest。 */
export function tickDbManifests(auth: Auth): readonly VenueManifest[] {
  return [{
    id: SOURCE_ID,
    display: SOURCE_LABEL,
    description: SOURCE_DESCRIPTION,
    assetClass: 'equity',
    marketType: 'stock',
    order: 11,
    requiresApiKey: true,
    markets: [{
      family: 'stock',
      display: { zh: '沪深京 A 股', en: 'China A-shares' },
      symbols: { matches: (ticker) => A_SHARE_SYMBOL.test(ticker) },
      clock: {
        timezone: 'Asia/Shanghai',
        sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
        auctions: [{ open: '09:15', close: '09:25' }, { open: '14:57', close: '15:00' }],
        holidays: A_SHARE_HOLIDAYS,
      },
    }],
    facets: {
      catalog: tickDbCatalog(auth),
      history: tickDbHistory(auth),
      execution: cashPaperExecution(SOURCE_ID, {
        market: 'stock', currency: 'CNY',
        tickerOf: (raw) => A_SHARE_SYMBOL.test(raw) && ashareExchangeOf(raw.slice(0, 6)) === raw.slice(7) ? raw : undefined,
      }),
      quote: tickDbQuote(auth),
      stream: tickDbStream(auth),
    },
  }];
}
