/** Futu 的四个 venue：港股、美股、沪股、深股。 */

import { ashareExchangeOf, cashPaperExecution } from 'dsh-invest-executor-paper';
import type { ExecutionFacet, SocketLike, VenueClock, VenueManifest } from 'dsh-invest';
import { futuStream } from '../host/stream.ts';
import { futuHistoryFacet } from '../host/venue.ts';
import { futuCatalogFacet } from '../host/catalog.ts';
import { futuAllCatalogFacet, futuAllHistoryFacet, futuAllStreamFacet } from '../host/trading-venue.ts';
import { futuAccepts, futuSymbolOf, type FutuMarket } from '../host/symbol.ts';
import { SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL } from './descriptor.ts';

const CN_HOLIDAYS = [
  '2024-01-01', '2024-02-09', '2024-02-12', '2024-02-13', '2024-02-14', '2024-02-15', '2024-02-16',
  '2024-04-04', '2024-04-05', '2024-05-01', '2024-05-02', '2024-05-03', '2024-06-10',
  '2024-09-16', '2024-09-17', '2024-10-01', '2024-10-02', '2024-10-03', '2024-10-04', '2024-10-07',
  '2025-01-01', '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-03', '2025-02-04',
  '2025-04-04', '2025-05-01', '2025-05-02', '2025-05-05', '2025-06-02',
  '2025-10-01', '2025-10-02', '2025-10-03', '2025-10-06', '2025-10-07', '2025-10-08',
  '2026-01-01', '2026-01-02', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20',
  '2026-02-23', '2026-04-06', '2026-05-01', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-09-25', '2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06', '2026-10-07',
];

const US_HOLIDAYS = [
  '2024-01-01', '2024-01-15', '2024-02-19', '2024-03-29', '2024-05-27',
  '2024-06-19', '2024-07-04', '2024-09-02', '2024-11-28', '2024-12-25',
  '2025-01-01', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26',
  '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
  '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
];

interface FutuVenueDecl {
  readonly id: string;
  readonly label: { readonly zh: string; readonly en: string };
  readonly suffix: FutuMarket;
  readonly clock: {
    readonly timezone: string;
    readonly sessions: readonly { readonly open: string; readonly close: string }[];
    readonly holidays?: readonly string[];
  };
}

const VENUES: readonly FutuVenueDecl[] = [
  {
    id: 'futu.hk', label: { zh: 'Futu 港股', en: 'Futu HK' }, suffix: 'HK',
    clock: { timezone: 'Asia/Hong_Kong', sessions: [{ open: '09:30', close: '12:00' }, { open: '13:00', close: '16:00' }] },
  },
  {
    id: 'futu.us', label: { zh: 'Futu 美股', en: 'Futu US' }, suffix: 'US',
    clock: { timezone: 'America/New_York', sessions: [{ open: '09:30', close: '16:00' }], holidays: US_HOLIDAYS },
  },
  {
    id: 'futu.sh', label: { zh: 'Futu 沪股', en: 'Futu Shanghai' }, suffix: 'SH',
    clock: { timezone: 'Asia/Shanghai', sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }], holidays: CN_HOLIDAYS },
  },
  {
    id: 'futu.sz', label: { zh: 'Futu 深股', en: 'Futu Shenzhen' }, suffix: 'SZ',
    clock: { timezone: 'Asia/Shanghai', sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }], holidays: CN_HOLIDAYS },
  },
];

export interface FutuManifestOptions {
  /**
   * 原生交易切面（paper / testnet / live）。只挂在第一个行情 venue（futu.hk）上：
   * 一个 adapter id 只能注册一次、执行器 id 也不能在四个 manifest 上重复投影。
   * 原生执行器自身的 `venue` 是聚合的 `futu`（见 {@link futuTradingVenue}）。
   */
  readonly execution?: ExecutionFacet;
  readonly openWebSocket?: (url: string) => Promise<SocketLike>;
  readonly url?: string;
  readonly now?: () => number;
}

export function futuPaperExecution(venueId: string, suffix: FutuMarket): ExecutionFacet {
  return cashPaperExecution(venueId, {
    market: 'stock',
    currency: suffix === 'HK' ? 'HKD' : suffix === 'US' ? 'USD' : 'CNY',
    tickerOf(raw) {
      const symbol = futuSymbolOf(raw);
      if (symbol?.market !== suffix) return undefined;
      if ((symbol.market === 'SH' || symbol.market === 'SZ') && ashareExchangeOf(symbol.code) !== symbol.market) return undefined;
      return `${symbol.code}.${symbol.market}`;
    },
  });
}

export function futuManifests(options: FutuManifestOptions = {}): VenueManifest[] {
  return VENUES.map((venue, index) => ({
    id: venue.id,
    display: venue.label,
    description: SOURCE_DESCRIPTION,
    assetClass: 'equity',
    marketType: 'stock',
    markets: [{
      family: 'stock' as const,
      display: { zh: venue.label.zh.replace('Futu ', ''), en: venue.label.en.replace('Futu ', '') },
      symbols: { matches: (ticker: string) => futuAccepts(ticker) && ticker.trim().toUpperCase().endsWith(`.${venue.suffix}`) },
      clock: { timezone: venue.clock.timezone, sessions: [...venue.clock.sessions], ...(venue.clock.holidays === undefined ? {} : { holidays: [...venue.clock.holidays] }) },
    }],
    facets: {
      stream: futuStream(venue.suffix, venue.clock.timezone),
      catalog: futuCatalogFacet(venue.suffix),
      execution: index === 0 && options.execution !== undefined ? options.execution : futuPaperExecution(venue.id, venue.suffix),
      history: futuHistoryFacet({
        planes: {
          stock: venue.suffix === 'HK' ? 'stock:hk'
            : venue.suffix === 'US' ? 'stock:us'
              : 'stock:cn',
        },
        ...(options.openWebSocket === undefined ? {} : { openWebSocket: options.openWebSocket }),
        ...(options.url === undefined ? {} : { url: options.url }),
        ...(options.now === undefined ? {} : { now: options.now }),
      }),
    },
  }));
}

/**
 * 原生交易账户的聚合行情 venue（`futu`）：四家目录 / K 线 / 推送按 ticker 后缀
 * 委派。执行器的 `venue` 指向它，图表票据的 `venue` 匹配才能命中。
 */
export function futuTradingVenue(options: Omit<FutuManifestOptions, 'execution'> = {}): VenueManifest {
  const clocks: Record<string, VenueClock> = {};
  for (const venue of VENUES) {
    clocks[`.${venue.suffix}`] = {
      timezone: venue.clock.timezone,
      sessions: [...venue.clock.sessions],
      ...(venue.clock.holidays === undefined ? {} : { holidays: [...venue.clock.holidays] }),
    };
  }
  return {
    id: SOURCE_ID,
    display: { zh: 'Futu 交易', en: 'Futu trading' },
    description: {
      zh: 'Futu OpenD 原生交易账户的行情与标的面（港股 / 美股 / A 股）',
      en: 'Market and symbol surface for native Futu OpenD trading accounts (HK/US/CN)',
    },
    assetClass: 'equity',
    marketType: 'stock',
    markets: [{
      family: 'stock',
      display: { zh: '港美股 / A 股', en: 'HK/US/CN stocks' },
      symbols: { matches: (ticker: string) => futuAccepts(ticker) },
      clocks,
    }],
    facets: {
      catalog: futuAllCatalogFacet(),
      history: futuAllHistoryFacet(options),
      stream: futuAllStreamFacet(),
    },
  };
}

export { SOURCE_ID, SOURCE_LABEL };
