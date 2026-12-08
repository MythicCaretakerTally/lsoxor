import { ashareExchangeOf, cashPaperExecution } from 'dsh-invest-executor-paper';
import type { MarketDecl, VenueManifest } from 'dsh-invest';
import type { Auth } from '../host/auth.ts';
import { klineShareCatalog } from '../host/catalog.ts';
import { A_SHARE_HOLIDAYS } from '../host/holidays.ts';
import { klineShareHistory } from '../host/history.ts';
import { klineShareQuote } from '../host/quote.ts';
import { klineShareStream } from '../host/stream.ts';
import { ETF_SYMBOL, STOCK_SYMBOL } from '../host/symbol.ts';
import { SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL } from './descriptor.ts';

function clock(): MarketDecl['clock'] {
  return {
    timezone: 'Asia/Shanghai',
    sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
    auctions: [{ open: '09:15', close: '09:25' }, { open: '14:57', close: '15:00' }],
    holidays: A_SHARE_HOLIDAYS,
  };
}

function markets(): readonly MarketDecl[] {
  return [
    {
      family: 'stock',
      display: { zh: '沪深京 A 股', en: 'China A-shares' },
      symbols: { matches: (ticker) => STOCK_SYMBOL.test(ticker) },
      clock: clock(),
    },
    {
      family: 'etf',
      display: { zh: '沪深 ETF', en: 'China ETFs' },
      symbols: { matches: (ticker) => ETF_SYMBOL.test(ticker) },
      clock: clock(),
    },
  ];
}

/** KlineShare 的一份 manifest：A 股 + ETF。 */
export function klineShareManifests(auth: Auth): readonly VenueManifest[] {
  return [{
    id: SOURCE_ID,
    display: SOURCE_LABEL,
    description: SOURCE_DESCRIPTION,
    assetClass: 'equity',
    marketType: 'stock',
    order: 12,
    requiresApiKey: true,
    markets: markets(),
    facets: {
      catalog: klineShareCatalog(auth),
      history: klineShareHistory(auth),
      execution: cashPaperExecution(SOURCE_ID,
        {
          market: 'stock', currency: 'CNY',
          tickerOf(raw) {
            const exchange = raw.endsWith('.SS') ? 'SH' : raw.slice(7);
            return STOCK_SYMBOL.test(raw) && ashareExchangeOf(raw.slice(0, 6)) === exchange ? raw : undefined;
          },
        },
        {
          market: 'etf', currency: 'CNY',
          tickerOf: (raw) => ETF_SYMBOL.test(raw) && raw.endsWith(raw.startsWith('5') ? '.SS' : '.SZ') ? raw : undefined,
        },
      ),
      quote: klineShareQuote(auth),
      stream: klineShareStream(auth),
    },
  }];
}
