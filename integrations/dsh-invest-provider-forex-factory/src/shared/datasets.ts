// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `forex-factory:calendar` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 上游只有**本周**这一份导出：一个 JSON 数组，每个事件带标题、国家、带时区的
 * ISO 时间、影响级别与（可能为空的）预期/前值。它没有市场与周期轴，所以落成
 * dataset，而不是 venue。
 *
 * @module dsh-invest-provider-forex-factory/shared/datasets
 */

/** dataset id。 */
export const CALENDAR_DATASET = 'forex-factory:calendar';

/**
 * 本周日历导出。
 *
 * 上游没有按周/按国查询的参数：文件名里的 `thisweek` 就是全部语义，约每小时刷新。
 */
export const CALENDAR_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-forex-factory/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** `impact` 的可选值；`all` 表示不过滤。 */
export const CALENDAR_IMPACTS = ['all', 'low', 'medium', 'high'] as const;

/** `impact` 的取值。 */
export type CalendarImpact = (typeof CALENDAR_IMPACTS)[number];

/** `country` 的「不过滤」写法。 */
export const CALENDAR_COUNTRY_ALL = 'all';

/** 最少一条事件；更小的 `limit` 是参数错，不夹取。 */
export const CALENDAR_LIMIT_MIN = 1;

/** 最多 200 条：一周的导出也只有几十条，再大没有意义。 */
export const CALENDAR_LIMIT_MAX = 200;

/** 缺省返回多少条事件。 */
export const CALENDAR_LIMIT_DEFAULT = 100;

/**
 * 轮询下限与读缓存都取 15 分钟。
 *
 * 上游对重复下载回 **HTTP 429**（2026-11-28 实测），而这份文件本身约每小时才刷新；
 * 15 分钟既够快又不会把配额打光。
 */
export const CALENDAR_MIN_INTERVAL_MS = 15 * 60 * 1000;

/** 包内对上游响应的缓存时长；与 {@link CALENDAR_MIN_INTERVAL_MS} 同一个理由。 */
export const CALENDAR_CACHE_MS = CALENDAR_MIN_INTERVAL_MS;

/** 一个经济事件。 */
export interface CalendarEvent {
  /** 上游 `title` 原文（如 `CPI m/m`）。 */
  readonly title: string;
  /** 上游 `country` 原文：三位国家/货币代码（如 `USD` / `CNY`）。 */
  readonly country: string;
  /** 上游 `date` 原样：ISO-8601 带时区（如 `2026-11-24T19:30:00-05:00`），不换算时区。 */
  readonly date: string;
  /** 上游 `impact` 原文：通常是 `Low` / `Medium` / `High`，也有 `Holiday`。 */
  readonly impact: string;
  /** 预期值；上游给空串时不出现（值可能是 `0.8%`、`201K`、`-27` 这类文本）。 */
  readonly forecast?: string;
  /** 前值；上游给空串时不出现。 */
  readonly previous?: string;
}

/** 一次读取的载荷。 */
export interface CalendarPayload {
  /**
   * 本页覆盖的第一天 `YYYY-MM-DD`。
   *
   * 上游导出没有周标识，取所有事件日期前缀的最小值；空导出时不出现。
   */
  readonly weekOf?: string;
  /** 按 `date` 升序、已按参数过滤并截断的事件；空数组是合法的空页。 */
  readonly events: readonly CalendarEvent[];
}
