// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 原生交易账户的聚合行情面（venue `futu`）。
 *
 * 行情仍有 futu.hk / futu.us / futu.sh / futu.sz 四个 venue；但原生执行器的
 * `venue` 是 `futu`（一个账户可跨港/美/A 股），而核心的图表票据按
 * `executor.venue === chart.venue` 匹配。这个聚合面把四家的目录 / K 线 / 推送
 * 按 ticker 后缀委派回原有实现，让 `futu` 成为一个可画图、可选标的的 venue，
 * 原生交易账户在图表里才能被匹配到。
 *
 * @module dsh-invest-provider-futu/host/trading-venue
 */

import type { CatalogFacet, HistoryFacet, HistoryQuery, SocketLike, StreamFacet } from 'dsh-invest';
import { PAGE_SIZE, TIMEFRAMES } from '../shared/descriptor.ts';
import { futuCatalogFacet } from './catalog.ts';
import { FutuError } from './client.ts';
import { futuStream } from './stream.ts';
import { futuSymbolOf, type FutuMarket } from './symbol.ts';
import { futuHistoryFacet } from './venue.ts';

const SUFFIXES: readonly FutuMarket[] = ['HK', 'US', 'SH', 'SZ'];

const TIMEZONE: Readonly<Record<FutuMarket, string>> = {
  HK: 'Asia/Hong_Kong',
  US: 'America/New_York',
  SH: 'Asia/Shanghai',
  SZ: 'Asia/Shanghai',
};

const PLANE = 'stock:futu';

export interface FutuTradingVenueDataOptions {
  readonly openWebSocket?: (url: string) => Promise<SocketLike>;
  readonly url?: string;
  readonly now?: () => number;
}

/** 四个市场的目录合并成一个 `stock` 列表。 */
export function futuAllCatalogFacet(): CatalogFacet {
  return {
    caps: { names: true },
    async list(_market, port) {
      const out = [];
      const seen = new Set<string>();
      for (const suffix of SUFFIXES) {
        const rows = await futuCatalogFacet(suffix).list('stock', port);
        for (const row of rows) {
          if (seen.has(row.ticker)) continue;
          seen.add(row.ticker);
          out.push(row);
        }
      }
      return out;
    },
  };
}

/** 按 ticker 后缀委派到原四个 history facet；平面单列为 `stock:futu`。 */
export function futuAllHistoryFacet(options: FutuTradingVenueDataOptions = {}): HistoryFacet {
  const facets = new Map<FutuMarket, HistoryFacet>();
  for (const suffix of SUFFIXES) {
    facets.set(suffix, futuHistoryFacet({
      planes: { stock: PLANE },
      ...(options.openWebSocket === undefined ? {} : { openWebSocket: options.openWebSocket }),
      ...(options.url === undefined ? {} : { url: options.url }),
      ...(options.now === undefined ? {} : { now: options.now }),
    }));
  }
  return {
    caps: { timeframes: [...TIMEFRAMES], pageSize: PAGE_SIZE, adjust: ['none'], planes: { stock: PLANE } },
    async fetch(q: HistoryQuery, port) {
      const symbol = futuSymbolOf(q.series.symbol);
      const facet = symbol === undefined ? undefined : facets.get(symbol.market);
      if (facet === undefined) throw new Error(`${q.series.symbol} 不是 Futu 代码（用 700.HK / AAPL.US / 600519.SH）`);
      return await facet.fetch(q, port);
    },
    classifyError(error) {
      if (error instanceof FutuError) return error.notCovered ? 'not-covered' : undefined;
      return undefined;
    },
  };
}

/** 按 ticker 后缀委派到原四个 stream facet。 */
export function futuAllStreamFacet(): StreamFacet {
  const facets = new Map<FutuMarket, StreamFacet>();
  for (const suffix of SUFFIXES) facets.set(suffix, futuStream(suffix, TIMEZONE[suffix]));
  return {
    caps: {
      channels: ['orderbook', 'trades'],
      markets: ['stock'],
      unwatch: true,
      connKey: (spec) => [spec.series.symbol, spec.series.timeframe, spec.session, spec.channel, spec.depth, spec.limit].join('#'),
    },
    async connect(init) {
      const spec = init.specs[0];
      const symbol = spec === undefined ? undefined : futuSymbolOf(spec.series.symbol);
      const facet = symbol === undefined ? undefined : facets.get(symbol.market);
      if (facet === undefined) throw Object.assign(new Error('OpenD 行情不可用'), { code: 'not-covered' });
      return await facet.connect(init);
    },
  };
}
