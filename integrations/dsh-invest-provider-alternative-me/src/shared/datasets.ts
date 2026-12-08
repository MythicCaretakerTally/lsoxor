/**
 * `alternative-me:fear-greed` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 上游把「情绪指数」报成一张按时间**倒序**的日表，载荷把它折成「最新一条 + 升序序列」：
 * 卡片要最新值，图表要时间轴，两边不该各自再排一次序。
 *
 * @module dsh-invest-provider-alternative-me/shared/datasets
 */

/** dataset id。 */
export const FEAR_GREED_DATASET = 'alternative-me:fear-greed';

/** 上游站点。 */
export const FNG_BASE = 'https://api.alternative.me';

/** 端点路径。 */
export const FNG_PATH = '/fng/';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-alternative-me/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/**
 * 最少一个点。
 *
 * 上游 `limit=0` 表示**全量历史**（数千条，能越过 dataset 的 512 KiB 上限），
 * 所以下限必须钉在 1。
 */
export const FNG_LIMIT_MIN = 1;

/** 最多 1000 个点：约 60 KB，留在 512 KiB 载荷上限内。 */
export const FNG_LIMIT_MAX = 1000;

/** 缺省回多少个点。 */
export const FNG_LIMIT_DEFAULT = 30;

/**
 * 日频，一小时一读足够。
 *
 * 核心会把它抬到 `DATASET_FLOOR_MS` 以上；写出来是为了让 `/datasets` 的投影可读。
 */
export const FNG_MIN_INTERVAL_MS = 60 * 60 * 1000;

/** 一个日点。 */
export interface FearGreedPoint {
  /** 上游 `timestamp`（秒）按 **UTC** 取到的 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 0–100 的情绪指数。 */
  readonly value: number;
  /** 上游 `value_classification` 原文（如 `Extreme Fear`）。 */
  readonly classification: string;
}

/** 一次读取的载荷。 */
export interface FearGreedPayload {
  /** 最新一条；`data: []` 时省略。 */
  readonly latest?: FearGreedPoint;
  /** 按日期**升序**（旧 → 新）。 */
  readonly points: readonly FearGreedPoint[];
}
