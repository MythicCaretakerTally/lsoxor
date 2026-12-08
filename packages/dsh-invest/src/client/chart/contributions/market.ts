// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主行情面的只读端口：`MarketApi` 的实现。
 *
 * 数据一律经核心已经建好的宿主适配器（`host-provider` 的 `HostProvider`），
 * 所以插件拿到的是**普通数组**，不是 `DataProvider` 实例，也不持有 `fetch`。
 * 适配器是注入的（测试用假 provider；生产由 `install.ts` 给 `hostProviderFor`）。
 *
 * @module dsh-invest/client/chart/contributions/market
 */

import type {
  ContributionBar,
  ContributionCapabilities,
  ContributionSymbol,
  ContributionSymbolInfo,
  MarketApi,
} from '../../../shared/chart-contributions/types.ts';

/** 宿主适配器里 `MarketApi` 用到的那些方法（结构类型，不 import Vela）。 */
export interface HostProviderLike {
  getBars(
    ticker: string,
    timeframe: string,
    range: { limit?: number; from?: number; to?: number; session?: 'regular' | 'extended' },
  ): Promise<readonly ContributionBar[]>;
  readSymbols(): Promise<readonly ContributionSymbol[]>;
  getSymbolInfo(ticker: string): Promise<ContributionSymbolInfo | undefined>;
  capabilitiesFor(ticker: string): ContributionCapabilities;
  subscribe(
    ticker: string,
    timeframe: string,
    onBar: (bar: ContributionBar) => void,
    options: { session?: 'regular' | 'extended' },
  ): () => void;
}

/**
 * 造一个 `MarketApi`。
 * @param providerOf - venue id → 宿主适配器（缺席的 venue 会抛，由调用方处理）。
 * @param warn - 诊断出口（当前只在带 `session` 的推送回退时用得上）。
 * @returns 只读行情端口。
 */
export function createMarketApi(
  providerOf: (venue: string) => HostProviderLike,
  warn: (message: string) => void,
): MarketApi {
  void warn;
  return {
    async bars(query) {
      const range: { limit?: number; from?: number; to?: number; session?: 'regular' | 'extended' } = {};
      if (query.limit !== undefined) range.limit = query.limit;
      if (query.from !== undefined) range.from = query.from;
      if (query.to !== undefined) range.to = query.to;
      if (query.session !== undefined) range.session = query.session;
      return providerOf(query.venue).getBars(query.ticker, query.timeframe, range);
    },
    symbols(venue) {
      return providerOf(venue).readSymbols();
    },
    symbolInfo(venue, ticker) {
      return providerOf(venue).getSymbolInfo(ticker);
    },
    async capabilities(venue, ticker) {
      return providerOf(venue).capabilitiesFor(ticker ?? '');
    },
    subscribe(query, onBar) {
      const options: { session?: 'regular' | 'extended' } = {};
      if (query.session !== undefined) options.session = query.session;
      return providerOf(query.venue).subscribe(query.ticker, query.timeframe, onBar, options);
    },
  };
}
