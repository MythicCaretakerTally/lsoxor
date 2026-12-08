// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选列在设置面板里的分类。
 *
 * 只认贡献自己声明的 `category` 与 `data`：按 id 后缀猜会让第三方列继承内建列的
 * 语义（`x:price` 被当成价格列），而 `columns.ts` 明写这种继承是不该发生的。
 *
 * @module dsh-invest-watchlist/client/column-category
 */

import type { WatchlistColumnContribution } from 'dsh-invest/client/service';

/** 设置面板的分组。 */
export type ColumnCategory = 'symbol' | 'price' | 'volume' | 'trend' | 'status' | 'ai' | 'other';

/** 行情字段 → 分类；没有列出的字段落 `other`。 */
const CATEGORY_BY_FIELD: Readonly<Record<string, ColumnCategory>> = {
  price: 'price',
  pct: 'price',
  chg: 'price',
  open: 'price',
  high: 'price',
  low: 'price',
  close: 'price',
  prevClose: 'price',
  range: 'price',
  vwap: 'price',
  volume: 'volume',
  amount: 'volume',
  notional: 'volume',
  turnover: 'volume',
  vr: 'volume',
  funding: 'volume',
  spark: 'trend',
  status: 'status',
};

/** 没有声明时的分类：取 `data` 里第一个认得的字段。 */
function categoryOfData(data: readonly string[] | undefined): ColumnCategory | undefined {
  for (const field of data ?? []) {
    const category = CATEGORY_BY_FIELD[field];
    if (category !== undefined) return category;
  }
  return undefined;
}

/**
 * 一列归到哪个设置分组。
 * @param column - 解析后的列（只需 `contribution`）。
 * @returns 分类；没有可用信息时 `other`。
 */
export function categoryOfColumn(
  column: { readonly contribution: Pick<WatchlistColumnContribution, 'category' | 'data'> },
): ColumnCategory {
  return column.contribution.category ?? categoryOfData(column.contribution.data) ?? 'other';
}
