/**
 * 三个策展 venue（指数 / 板块 / 全球指数）的静态目录。
 *
 * 这些集合本身就是「选出来的若干个」，没有全市场可言；港股/美股已改走 clist 全量，
 * 不再放在这里。新增行必须仍能通过该 venue 的 `symbols.matches`。
 *
 * @module dsh-invest-provider-eastmoney/host/static-catalog
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';

interface StaticSymbol {
  readonly ticker: string;
  readonly description: string;
  readonly type: 'equity' | 'index' | 'etf';
}

/** 只有这五个 venue 有静态目录；其余 id 一律抛错。 */
export type EastmoneyStaticCatalogVenue =
  | 'eastmoney.index'
  | 'eastmoney.board'
  | 'eastmoney.index.world';

/** 沪深指数（`eastmoney.index`）。 */
const INDEX: readonly StaticSymbol[] = [
  { ticker: '000001', description: '上证指数', type: 'index' },
  { ticker: '399001', description: '深证成指', type: 'index' },
  { ticker: '399006', description: '创业板指', type: 'index' },
  { ticker: '000688', description: '科创50', type: 'index' },
  { ticker: '000680', description: '科创综指', type: 'index' },
  { ticker: '000300', description: '沪深300', type: 'index' },
  { ticker: '000016', description: '上证50', type: 'index' },
  { ticker: '000905', description: '中证500', type: 'index' },
  { ticker: '000852', description: '中证1000', type: 'index' },
  { ticker: '399330', description: '深证100', type: 'index' },
  { ticker: '399005', description: '中小100', type: 'index' },
  { ticker: '399673', description: '创业板50', type: 'index' },
  { ticker: '899050', description: '北证50', type: 'index' },
];

/** 板块（`eastmoney.board`）：只收录已核实的代码，不猜。 */
const BOARD: readonly StaticSymbol[] = [
  { ticker: 'BK0473', description: '证券', type: 'index' },
  { ticker: 'BK0474', description: '保险', type: 'index' },
  { ticker: 'BK0475', description: '银行', type: 'index' },
  { ticker: 'BK0476', description: '装修建材', type: 'index' },
  { ticker: 'BK0478', description: '酿酒行业', type: 'index' },
  { ticker: 'BK0816', description: '人工智能', type: 'index' },
  { ticker: 'BK0896', description: '白酒', type: 'index' },
];

/** 全球指数（`eastmoney.index.world`）。 */
const WORLD: readonly StaticSymbol[] = [
  { ticker: 'HSI', description: '恒生指数', type: 'index' },
  { ticker: 'HSCEI', description: '国企指数', type: 'index' },
  { ticker: 'N225', description: '日经225', type: 'index' },
  { ticker: 'FTSE', description: '英国富时100', type: 'index' },
  { ticker: 'GDAXI', description: '德国DAX', type: 'index' },
  { ticker: 'FCHI', description: '法国CAC40', type: 'index' },
  { ticker: 'DJIA', description: '道琼斯', type: 'index' },
  { ticker: 'IXIC', description: '纳斯达克综合', type: 'index' },
  { ticker: 'SPX', description: '标普500', type: 'index' },
];

const SEEDS: Readonly<Record<EastmoneyStaticCatalogVenue, readonly StaticSymbol[]>> = {
  'eastmoney.index': INDEX,
  'eastmoney.board': BOARD,
  'eastmoney.index.world': WORLD,
};

/**
 * 造一个纯静态目录切面。
 *
 * 未知 venue 抛错而不是回空表：静默少一份目录会让「搜索里为什么没有」变成一个
 * 更难查的问题。
 * @param venue - 三个策展 venue 之一。
 * @returns 不读 `port`、不发请求的目录切面。
 */
export function eastmoneyStaticCatalogFacet(venue: EastmoneyStaticCatalogVenue): CatalogFacet {
  const seed: readonly StaticSymbol[] | undefined =
    (SEEDS as Readonly<Record<string, readonly StaticSymbol[] | undefined>>)[venue];
  if (seed === undefined) throw new Error(`东方财富没有为 ${venue} 准备静态目录。`);
  const rows: readonly SymbolRow[] = seed.map(({ ticker, description, type }) => ({
    ticker,
    description,
    type,
  }));
  return {
    caps: { names: true, static: true },
    async list(_market: MarketKey, _port: EgressPort): Promise<readonly SymbolRow[]> {
      return rows;
    },
  };
}
