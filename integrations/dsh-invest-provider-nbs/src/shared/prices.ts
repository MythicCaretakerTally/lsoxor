// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `nbs:cpi` / `nbs:ppi` 的身份与载荷契约。
 *
 * 两个都是月频横截面，上游只有「数据发布」栏目里的 HTML 文章（没有 API），所以走
 * dataset。CPI 与 PPI 通常同一天发布，先发的那个会把另一个挤到列表第二页 ——
 * 取数因此必须扫两页（见 `nbs.ts`）。
 *
 * @module dsh-invest-provider-nbs/shared/prices
 */

/** 居民消费价格指数（CPI）。 */
export const CPI_DATASET = 'nbs:cpi';

/** 工业生产者出厂价格指数（PPI）。 */
export const PPI_DATASET = 'nbs:ppi';

/** 列表条目的判据：标题里有「居民消费价格」。 */
export const CPI_TITLE_KEYWORD = '居民消费价格';

/** 列表条目的判据：标题里有「工业生产者出厂价格」。 */
export const PPI_TITLE_KEYWORD = '工业生产者出厂价格';

/** 最新一期 CPI。 */
export interface CpiPayload {
  /** 统计月份 `YYYY-MM`（发布月通常是次月）。 */
  readonly period: string;
  /** 全国居民消费价格同比（%）；下降为负。 */
  readonly yoy: number;
  /** 全国居民消费价格环比（%）。 */
  readonly mom: number;
  /** 城市同比（%）；解析不到时 null，不编。 */
  readonly urbanYoy: number | null;
  /** 农村同比（%）。 */
  readonly ruralYoy: number | null;
  /** 食品同比（%）。 */
  readonly foodYoy: number | null;
  /** 非食品同比（%）。 */
  readonly nonFoodYoy: number | null;
  /** 消费品同比（%）。 */
  readonly consumerYoy: number | null;
  /** 服务同比（%）。 */
  readonly serviceYoy: number | null;
  /** 年初至今平均同比（%）。 */
  readonly averageYoy: number | null;
  /** 文章地址，界面标注来源用。 */
  readonly sourceUrl: string;
}

/** 最新一期 PPI。 */
export interface PpiPayload {
  /** 统计月份 `YYYY-MM`。 */
  readonly period: string;
  /** 出厂价格同比（%）。 */
  readonly exFactoryYoy: number;
  /** 出厂价格环比（%）。 */
  readonly exFactoryMom: number;
  /** 购进价格同比（%）。 */
  readonly purchaseYoy: number | null;
  /** 购进价格环比（%）。 */
  readonly purchaseMom: number | null;
  /** 年初至今平均的出厂价格同比（%）。 */
  readonly averageExFactoryYoy: number | null;
  /** 年初至今平均的购进价格同比（%）。 */
  readonly averagePurchaseYoy: number | null;
  /** 文章地址，界面标注来源用。 */
  readonly sourceUrl: string;
}
