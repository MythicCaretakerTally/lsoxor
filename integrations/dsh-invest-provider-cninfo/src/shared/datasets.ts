// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 巨潮公告全文检索的 dataset 契约。
 *
 * 与 `announcements` section 的区别：section 是「一只票的披露流」（有时间序与游标），
 * 这个是「一个关键词命中的全市场公告」—— 跨标的、按相关度/时间给一页，没有下一页。
 *
 * @module dsh-invest-provider-cninfo/shared/datasets
 */

/** 全文检索 dataset id。 */
export const ANNOUNCEMENT_SEARCH_DATASET = 'cninfo:announcement-search';

/** 一条命中的公告。 */
export interface AnnouncementHit {
  readonly id: string;
  /** 6 位证券代码。 */
  readonly ticker: string;
  readonly name: string;
  /** 标题；上游用 `<em>` 高亮命中词，这里已剥掉。 */
  readonly title: string;
  /** 披露日 `YYYY-MM-DD`（北京时间）。 */
  readonly publishedAt: string;
  /** PDF 直链。 */
  readonly url?: string;
}

/** `cninfo:announcement-search` 的载荷。 */
export interface AnnouncementSearchPayload {
  readonly keyword: string;
  /** 上游自报的命中总数（可能远大于 `rows`）。 */
  readonly total?: number;
  readonly rows: readonly AnnouncementHit[];
}

/** 关键词长度上限；再长上游也只是当普通串处理，这里给个可读的界。 */
export const KEYWORD_MAX = 40;

/** 一页的条数。 */
export const SEARCH_LIMIT_MIN = 1;
export const SEARCH_LIMIT_MAX = 50;
export const SEARCH_LIMIT_DEFAULT = 20;
