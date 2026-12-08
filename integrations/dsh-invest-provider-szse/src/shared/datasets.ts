// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `szse:etf-shares` 与 `szse:trading-calendar` 的身份、端点与载荷契约（纯常量与类型）。
 *
 * @module dsh-invest-provider-szse/shared/datasets
 */

/** 深交所 ETF 份额（万份）。 */
export const ETF_SHARES_DATASET = 'szse:etf-shares';

/** 深交所官方交易日历（整月，逐日 `isOpen`）。 */
export const TRADING_CALENDAR_DATASET = 'szse:trading-calendar';

/** 报表端点。 */
export const SHARES_BASE = 'https://fund.szse.cn';

/** 报表端点要的 Referer。 */
export const SHARES_REFERER = 'https://fund.szse.cn/';

/** 基金列表报表 id。 */
export const SHARES_CATALOG_ID = '1000_lf';

/** ETF 页签。 */
export const SHARES_TABKEY = 'tab1';

/** 份额一天只更新一次；6 小时足够，也避免同日反复翻 40 页。 */
export const SHARES_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 份额的一行；`shares10k` 的单位是万份。 */
export interface SzseShareRow {
  /** 裸 6 位代码。 */
  readonly code: string;
  readonly name: string;
  /** 基金类别（上游 `jjlb`，ETF 页签下就是 `ETF`）。 */
  readonly fundCategory: string;
  /** 份额，万份。 */
  readonly shares10k: number;
}

/** 最新快照的全部深市 ETF 份额。 */
export interface SzseSharesPayload {
  readonly date: string;
  readonly total: number;
  readonly rows: readonly SzseShareRow[];
}

/** 月历端点；与 ETF 份额是两个主机，UA / Referer 也不同。 */
export const CALENDAR_BASE = 'https://www.szse.cn';

/** 月历端点要的 Referer。 */
export const CALENDAR_REFERER = 'https://www.szse.cn/';

/**
 * 月历一年只公布一次（次年安排通常当年 12 月才出），一天至多更新一次；6 小时足够。
 */
export const CALENDAR_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 一天的开市标志。 */
export interface SzseCalendarDay {
  /** `YYYY-MM-DD`。 */
  readonly date: string;
  /** 上游 `jybz === '1'`：开市。 */
  readonly isOpen: boolean;
}

/** 一个自然月的日历。 */
export interface SzseCalendarPayload {
  /** 请求的月份 `YYYY-MM`。 */
  readonly month: string;
  /**
   * 是否拿到了整月：`days.length` 等于该月天数。
   *
   * 深交所对未来月份可能只公布一部分，所以「缺几天」不是错误，但消费方要能分辨
   * 「这个月就是只开 3 天」与「这个月还没公布完」。
   */
  readonly complete: boolean;
  /** 升序，逐日一行。 */
  readonly days: readonly SzseCalendarDay[];
  /** 该月开市天数。 */
  readonly openDays: number;
}
