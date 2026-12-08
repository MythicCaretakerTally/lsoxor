// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * A 股标的目录：新浪 `Market_Center.getHQNodeDataSimple` 的 `hs_a` 全量。
 *
 * 端点一次给一页；`num=6000` 足够覆盖沪深 A 股（实测约 1.6 MB）。只收
 * `sh`/`sz` 前缀 —— 北交所（`bj`）不在这个 history 的 symbol 判据里，混进来会
 * 变成「搜到但画不出」。
 *
 * @module dsh-invest-provider-sina/host/stock-catalog
 */

import type { CatalogFacet, SymbolRow } from 'dsh-invest';
import { SINA_REFERER, USER_AGENT } from '../shared/datasets.ts';
import { sinaEtfAccepts, sinaStockAccepts } from '../shared/stock.ts';

/** 端点；测试/镜像可换。 */
const CATALOG_BASE = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeDataSimple';

/** 一页条数；`num` 给大了上游也一次回全。 */
const PAGE_SIZE = 6000;

/** 静态指数种子：新浪没有稳定的全量指数节点，先给常见宽基。 */
const INDEX_SEED: readonly { readonly ticker: string; readonly description: string }[] = [
  { ticker: 'sh000001', description: '上证指数' },
  { ticker: 'sz399001', description: '深证成指' },
  { ticker: 'sz399006', description: '创业板指' },
  { ticker: 'sh000688', description: '科创50' },
  { ticker: 'sh000680', description: '科创综指' },
  { ticker: 'sh000300', description: '沪深300' },
  { ticker: 'sh000016', description: '上证50' },
  { ticker: 'sh000905', description: '中证500' },
  { ticker: 'sh000852', description: '中证1000' },
  { ticker: 'sz399330', description: '深证100' },
  { ticker: 'sz399005', description: '中小100' },
  { ticker: 'sz399673', description: '创业板50' },
];

/**
 * 拉一份 Market_Center 目录并按谓词折成 SymbolRow。
 * @param base - 端点。
 * @param node - 上游板块名。
 * @param accepts - 代码谓词。
 * @param type - 行类型。
 * @param mintick - 最小变动；ETF 给 0.001，股票 0.01。
 * @param port - 出站面。
 * @returns 目录行。
 */
async function fetchCatalogRows(
  base: string,
  node: string,
  accepts: (ticker: string) => boolean,
  type: string,
  mintick: number,
  port: Parameters<CatalogFacet['list']>[1],
): Promise<SymbolRow[]> {
  const params = new URLSearchParams({
    page: '1',
    num: String(PAGE_SIZE),
    sort: 'symbol',
    asc: '1',
    node,
    _s_r_a: 'setlen',
  });
  const response = await port.fetchJson(`${base}?${params.toString()}`, {
    headers: { 'user-agent': USER_AGENT, referer: SINA_REFERER },
  });
  if (response.status < 200 || response.status >= 300 || !Array.isArray(response.body)) {
    throw new Error(`新浪目录返回 HTTP ${response.status}。`);
  }
  const rows: SymbolRow[] = [];
  const seen = new Set<string>();
  for (const raw of response.body) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const symbol = typeof row['symbol'] === 'string' ? row['symbol'].trim().toLowerCase() : '';
    if (!accepts(symbol) || seen.has(symbol)) continue;
    seen.add(symbol);
    const name = typeof row['name'] === 'string' ? row['name'].trim() : '';
    rows.push({
      ticker: symbol,
      description: name === '' ? symbol : name,
      type,
      mintick,
    });
  }
  return rows;
}

/**
 * A 股目录切面。
 * @param base - 端点（测试注入）。
 * @returns 目录切面。
 */
export function sinaStockCatalogFacet(base: string = CATALOG_BASE): CatalogFacet {
  return {
    caps: { names: true, timeoutMs: 120_000, group: 'sina' },
    list: (_market, port) => fetchCatalogRows(base, 'hs_a', sinaStockAccepts, 'equity', 0.01, port),
  };
}

/**
 * ETF 目录切面：新浪 `etf_hq_fund` 节点。
 * @param base - 端点（测试注入）。
 * @returns 目录切面。
 */
export function sinaEtfCatalogFacet(base: string = CATALOG_BASE): CatalogFacet {
  return {
    caps: { names: true, timeoutMs: 120_000, group: 'sina' },
    list: (_market, port) => fetchCatalogRows(base, 'etf_hq_fund', sinaEtfAccepts, 'etf', 0.001, port),
  };
}

/**
 * 指数目录切面：静态种子。
 * @returns 目录切面。
 */
export function sinaIndexCatalogFacet(): CatalogFacet {
  const rows: readonly SymbolRow[] = INDEX_SEED.map(({ ticker, description }) => ({
    ticker,
    description,
    type: 'index',
  }));
  return {
    caps: { names: true, static: true },
    list: async () => rows,
  };
}
