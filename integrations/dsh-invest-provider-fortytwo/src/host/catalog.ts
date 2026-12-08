// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 目录：活跃市场 → 每个结果代币一行。
 *
 * 42 的一个市场有多个结果；每个结果代币是一条独立可交易的标的，所以目录按
 * `address.tokenId` 展开。`description` 写成 `问题 · 结果名`，预测面板与同事件
 * 查询靠这个前缀把同一市场的全部 outcome 聚回来。
 *
 * 只读 `status=live`、按 volume 倒序的前几页；不在目录里的市场仍可按 ticker 画图
 * （历史只按自己的地址与 token id 回数）。
 *
 * @module dsh-invest-provider-fortytwo/host/catalog
 */

import type { CatalogFacet, EgressPort, SymbolRow } from 'dsh-invest';
import { BASE, CATALOG_PAGES, CATALOG_PAGE_SIZE, MARKET_KEY, USER_AGENT } from '../shared/descriptor.ts';
import { errorOfResponse, FortyTwoError } from './errors.ts';
import { parseMarketPage, type MarketRecord } from './parse.ts';
import { tickerOf } from './ticker.ts';
import { marketsUrl } from './urls.ts';

/** 目录的可注入面。 */
export interface CatalogOptions {
  readonly base?: string;
  readonly pages?: number;
  readonly warn?: (message: string) => void;
}

const HEADERS = { 'user-agent': USER_AGENT };

/** 一个市场 → 它的全部 outcome 行。 */
export function symbolRowsOfMarket(market: MarketRecord): SymbolRow[] {
  const rows: SymbolRow[] = [];
  for (const outcome of market.outcomes) {
    rows.push({
      ticker: tickerOf(market.address, outcome.tokenId),
      description: `${market.title} · ${outcome.name}`,
      type: 'prediction',
      ...(market.status === undefined ? {} : { status: market.status === 'live' ? 'trading' : market.status }),
      ...(outcome.price === undefined ? {} : { price: outcome.price }),
      ...(outcome.volume === undefined ? {} : { volume: outcome.volume }),
      ...(outcome.marketCap === undefined ? {} : { marketCap: outcome.marketCap }),
    });
  }
  return rows;
}

/** 读目录（活跃市场、按成交量倒序）。 */
export async function fetchCatalogRows(
  port: EgressPort,
  options: CatalogOptions = {},
): Promise<SymbolRow[]> {
  const base = options.base ?? BASE;
  const pages = Math.max(1, Math.floor(options.pages ?? CATALOG_PAGES));
  const rows: SymbolRow[] = [];
  const seen = new Set<string>();
  let read = 0;
  for (let page = 0; page < pages; page += 1) {
    const response = await port.fetchJson(marketsUrl(page * CATALOG_PAGE_SIZE, base), { headers: HEADERS });
    if (response.status !== 200) {
      throw errorOfResponse(response.status, '42 /api/v1/markets', response.body);
    }
    const parsed = parseMarketPage(response.body);
    if (parsed === undefined) {
      throw new FortyTwoError('upstream-error', '42 /api/v1/markets 的形状不认识（缺 data 数组）');
    }
    read += 1;
    for (const market of parsed.markets) {
      for (const row of symbolRowsOfMarket(market)) {
        if (seen.has(row.ticker)) continue;
        seen.add(row.ticker);
        rows.push(row);
      }
    }
    // 短页 = 已到底；hasMore 明确说没有下一页也停。
    if (parsed.markets.length < CATALOG_PAGE_SIZE || !parsed.hasMore) break;
  }
  if (rows.length === 0 && read > 0) {
    options.warn?.(`42 /api/v1/markets 读了 ${String(read)} 页，没有可用结果代币`);
  }
  return rows;
}

/** 造目录切面。 */
export function createFortytwoCatalog(options: CatalogOptions = {}): CatalogFacet {
  return {
    caps: { markets: [MARKET_KEY], names: true },
    async list(_market, port) {
      return fetchCatalogRows(port, options);
    },
  };
}
