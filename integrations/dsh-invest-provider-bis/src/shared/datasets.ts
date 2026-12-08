/**
 * 四个 BIS dataset 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 上游是 BIS 的 SDMX CSV：列随 flow 变，只有 `TIME_PERIOD` / `OBS_VALUE` 稳定；
 * 一个请求 key 常对应多条序列（信贷/GDP 的比率、趋势、缺口…），载荷按序列分组。
 *
 * @module dsh-invest-provider-bis/shared/datasets
 */

/** 政策利率（日频）。 */
export const POLICY_RATE_DATASET = 'bis:policy-rate';

/** 信贷/GDP 缺口（季频）。 */
export const CREDIT_GAP_DATASET = 'bis:credit-gap';

/** 住宅价格指数（季频）。 */
export const HOUSE_PRICE_DATASET = 'bis:house-price';

/** 实际有效汇率（月频）。 */
export const REER_DATASET = 'bis:reer';

/** BIS 统计 API 的数据端点；后面接 `<flow>/<key>/all`。 */
export const BIS_BASE = 'https://stats.bis.org/api/v1/data/';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-bis/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/**
 * 区域代码白名单。
 *
 * 不是纯 ISO 3166：`XM` 是欧元区（BIS 自己的聚合码），所以只按形状校验，
 * 实际取值由上游回答（不认识就 404）。
 */
export const AREA_PATTERN = /^[A-Z]{2,3}$/;

/** 缺省区域：美国。 */
export const AREA_DEFAULT = 'US';

/** 一条序列至少一个观测。 */
export const LIMIT_MIN = 1;

/** 上限：再往上一次读就要几百 KB 的 CSV 了。 */
export const LIMIT_MAX = 500;

/** 缺省每个序列多少个观测。 */
export const LIMIT_DEFAULT = 60;

/** 日频（政策利率）一小时一读足够。 */
export const DAILY_INTERVAL_MS = 60 * 60 * 1000;

/** 月/季频六小时。 */
export const SLOW_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 载荷单位。 */
export type MacroUnit = 'percent' | 'index';

/** 一个观测。日期格式随频率：`YYYY-MM-DD` / `YYYY-MM` / `YYYY-Qn`，上游原样。 */
export interface SeriesPoint {
  readonly date: string;
  readonly value: number;
}

/** 一条序列。 */
export interface Reading {
  /** 上游 series key，可直接拿去 BIS API 核对。 */
  readonly id: string;
  readonly label: string;
  readonly unit: MacroUnit;
  /** 升序（旧 → 新）。 */
  readonly points: readonly SeriesPoint[];
}

/** 一次读取的载荷。 */
export interface MacroPayload {
  readonly readings: readonly Reading[];
}
