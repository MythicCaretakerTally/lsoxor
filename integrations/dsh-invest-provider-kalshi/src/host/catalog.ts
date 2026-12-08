// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的目录：活跃市场 → `SymbolRow`。
 *
 * 目录是**按上游顺序的前 3 页**（每页 100），不是全量。理由写在
 * `descriptor.ts` 的 `CATALOG_PAGES`：Kalshi 没有按成交额排序的参数，页数就是
 * 唯一的成本闸；不在目录里的市场仍可按 ticker 画图 —— 历史只按标的自己回数。
 *
 * 过滤两道：
 *  · upstream 的 `mve_filter=exclude`（不带它时 open 市场前 1000 个全是组合）；
 *  · 本地 `KXMVE` 前缀 + `status !== 'active'`（契约兜底，见 `MVE_TICKER_PREFIX`）。
 *
 * 失败语义：任何一页失败都让整次枚举失败。返回「半份目录」看起来像「上游真的
 * 没有这些市场」，而搜索框里少一半标的比一条可重试的失败更难发现。
 *
 * @module dsh-invest-provider-kalshi/host/catalog
 */

import type { CatalogFacet, EgressPort, SymbolRow } from 'dsh-invest';
import {
  BASE,
  CATALOG_PAGE_SIZE,
  CATALOG_PAGES,
  MARKET_KEY,
  MVE_TICKER_PREFIX,
  USER_AGENT,
} from '../shared/descriptor.ts';
import { errorOfResponse, KalshiError } from './errors.ts';
import { parseMarketPage, type MarketPage, type MarketRecord } from './parse.ts';
import { marketsUrl } from './urls.ts';

/** 读目录的可注入面。 */
export interface CatalogOptions {
  /** 上游 origin（测试/镜像可换）。 */
  readonly base?: string;
  /** 读几页（缺省 {@link CATALOG_PAGES}）。 */
  readonly pages?: number;
  /** 诊断出口；短页/缺游标是正常停止条件，不告警。 */
  readonly warn?: (message: string) => void;
}

/**
 * 出站头：所有请求都带同一个 UA（上游按它做来源识别）。
 */
const HEADERS = { 'user-agent': USER_AGENT };

/**
 * 读一页 `/markets`。
 * @param port - 宿主唯一出站面。
 * @param url - 已拼好的 URL。
 * @returns 解析后的一页。
 * @throws {@link KalshiError}：429 / 4xx / 5xx / 形状不符。
 */
async function readPage(port: EgressPort, url: string): Promise<MarketPage> {
  const response = await port.fetchJson(url, { headers: HEADERS });
  if (response.status !== 200) {
    throw errorOfResponse(response.status, 'kalshi /markets', response.body);
  }
  const page = parseMarketPage(response.body);
  if (page === undefined) {
    throw new KalshiError('upstream-error', 'kalshi /markets 的形状不认识（缺 markets 数组），接口可能已变');
  }
  return page;
}

/**
 * 一行市场记录 → 宿主的标的一行。
 *
 * `description` 是「问题 · 合约」：BTC 日线的 40 个行权价标题完全相同
 * （`Bitcoin price on Nov 28, 2026?`），只写 title 的目录满屏都是同一行。
 * @param market - 上游市场记录。
 * @returns `SymbolRow`。
 */
export function symbolRowOf(market: MarketRecord): SymbolRow {
  const title = market.title;
  const sub = market.yesSubTitle;
  const description = title === undefined
    ? sub
    : sub === undefined || sub === title ? title : `${title} · ${sub}`;
  return {
    ticker: market.ticker,
    ...(description === undefined ? {} : { description }),
    type: 'prediction',
    ...(market.mintick === undefined ? {} : { mintick: market.mintick }),
  };
}

/**
 * 读目录（活跃、非组合市场）。
 *
 * 推进用**原始行数**：短页 = 到底。游标缺席同样停。`seen` 去重跨页重复。
 * @param port - 宿主唯一出站面。
 * @param options - origin 与页数。
 * @returns 目录行（上游顺序，ticker 去重）。
 */
export async function fetchCatalogRows(
  port: EgressPort,
  options: CatalogOptions = {},
): Promise<SymbolRow[]> {
  const base = options.base ?? BASE;
  const pages = Math.max(1, Math.floor(options.pages ?? CATALOG_PAGES));
  const rows: SymbolRow[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  let read = 0;

  for (let page = 0; page < pages; page += 1) {
    const parsed = await readPage(port, marketsUrl(cursor, base));
    read += 1;
    for (const market of parsed.markets) {
      if (market.ticker.startsWith(MVE_TICKER_PREFIX)) continue;
      if (market.status !== undefined && market.status !== 'active') continue;
      if (seen.has(market.ticker)) continue;
      seen.add(market.ticker);
      rows.push(symbolRowOf(market));
    }
    // 短页 = 已到底；继续请求只会拿到空数组（空页是合法停止条件，不是错误）。
    if (parsed.rawCount < CATALOG_PAGE_SIZE) break;
    if (parsed.cursor === undefined) break;
    cursor = parsed.cursor;
  }
  // 一页都没剩下可用市场 = 上游很可能忽略了 mve_filter：目录会「看起来没有市场」，
  // 而真因在请求参数上。这条诊断只说明了可能原因，不改行为。
  if (rows.length === 0 && read > 0) {
    options.warn?.(`kalshi /markets 读了 ${String(read)} 页，没有任何非组合的活跃市场（上游可能忽略了 mve_filter）`);
  }
  return rows;
}

/**
 * 目录切面。
 * @param options - origin 与页数。
 * @returns `catalog` 切面。
 */
export function createKalshiCatalog(options: CatalogOptions = {}): CatalogFacet {
  return {
    // 目录行带展示名：图表的图例与自选的名称都读 `description`。
    caps: { markets: [MARKET_KEY], names: true },
    async list(_market, port) {
      return fetchCatalogRows(port, options);
    },
  };
}
