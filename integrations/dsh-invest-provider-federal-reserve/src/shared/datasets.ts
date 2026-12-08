/**
 * `fed:h15` 与 `fed:sofr` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 两个 dataset 共用一个载荷形状：一次 read 只回一条 reading（一条日频序列），
 * 单元一律是百分数数值（3.31 就是 3.31%），日期 YYYY-MM-DD、升序。
 * 上游一边是 11 列的宽表、一边是倒序数组，折平的工作留在 host 侧。
 *
 * @module dsh-invest-provider-federal-reserve/shared/datasets
 */

/** 美国国债收益率曲线（H.15）的 dataset id。 */
export const H15_DATASET = 'fed:h15';

/** SOFR / EFFR 日频利率的 dataset id。 */
export const SOFR_DATASET = 'fed:sofr';

/** 美联储的数据下载站点。 */
export const H15_BASE = 'https://www.federalreserve.gov';

/** H.15 的 release 名（`rel` 参数）。 */
export const H15_REL = 'H15';

/**
 * 单份 CSV 的 series 段。
 *
 * 这一个 `series` 就同时装着 11 个期限的常数到期收益率，期限与列的对应只能从
 * 描述行解析（见 host 侧 `parseH15`）。
 */
export const H15_SERIES_ID = 'bf17364827e38702b42a58cf8eaa3f78';

/** 支持的期限。 */
export const H15_MATURITIES = ['1m', '3m', '6m', '1y', '2y', '3y', '5y', '7y', '10y', '20y', '30y'] as const;

/** 期限。 */
export type H15Maturity = (typeof H15_MATURITIES)[number];

/**
 * 每个期限的上游系列 key（CSV 第 6 行表头的原文）。
 *
 * reading 的 `id` 就取 `H15/<这一份>`：它是上游文件里逐字存在的标识，比
 * 「fed:h15 + 参数」更容易回溯到原始序列。
 */
export const H15_SERIES: Readonly<Record<H15Maturity, string>> = {
  '1m': 'RIFLGFCM01_N.B',
  '3m': 'RIFLGFCM03_N.B',
  '6m': 'RIFLGFCM06_N.B',
  '1y': 'RIFLGFCY01_N.B',
  '2y': 'RIFLGFCY02_N.B',
  '3y': 'RIFLGFCY03_N.B',
  '5y': 'RIFLGFCY05_N.B',
  '7y': 'RIFLGFCY07_N.B',
  '10y': 'RIFLGFCY10_N.B',
  '20y': 'RIFLGFCY20_N.B',
  '30y': 'RIFLGFCY30_N.B',
};

/** 缺省期限。 */
export const H15_MATURITY_DEFAULT: H15Maturity = '10y';

/** 最少一个点。 */
export const H15_LIMIT_MIN = 1;

/** 最多 2000 个点：一年 252 个交易日，2000 个点已经是八年的窗口。 */
export const H15_LIMIT_MAX = 2000;

/** 缺省返回多少个点（末尾）。 */
export const H15_LIMIT_DEFAULT = 250;

/** 纽约联储的市场利率站点。 */
export const NYFED_BASE = 'https://markets.newyorkfed.org';

/** 支持的利率。 */
export const NYFED_RATES = ['sofr', 'effr'] as const;

/** 利率种类。 */
export type NyfedRate = (typeof NYFED_RATES)[number];

/** 缺省利率。 */
export const NYFED_RATE_DEFAULT: NyfedRate = 'sofr';

/**
 * 利率 → 上游路径里的抵押分组。
 *
 * 这两个词是 URL 的一部分，不是注释：`sofr` 在 `secured` 下、`effr` 在
 * `unsecured` 下，写反了会 404 而不是回空。
 */
export const NYFED_GROUP: Readonly<Record<NyfedRate, 'secured' | 'unsecured'>> = {
  sofr: 'secured',
  effr: 'unsecured',
};

/** 利率的读法（载荷里的 label）。 */
export const NYFED_LABEL: Readonly<Record<NyfedRate, string>> = {
  sofr: 'SOFR overnight rate (secured)',
  effr: 'EFFR overnight rate (unsecured)',
};

/** 最少一个点。 */
export const SOFR_LIMIT_MIN = 1;

/** 最多 1000 个点。 */
export const SOFR_LIMIT_MAX = 1000;

/** 缺省返回多少个点（末尾）。 */
export const SOFR_LIMIT_DEFAULT = 250;

/**
 * 不给 `from` 时的窗口：一年。
 *
 * 给足一年才看得出走势，又不至于把 H.15 整表（1 MB 级）或 SOFR 的十年历史拉回来。
 */
export const DEFAULT_WINDOW_DAYS = 365;

/**
 * 日频序列，一小时一读足够。
 *
 * 核心会把它抬到 `DATASET_FLOOR_MS` 以上；写出来是为了让 `/datasets` 的投影可读。
 */
export const MACRO_MIN_INTERVAL_MS = 60 * 60 * 1000;

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-federal-reserve/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 序列上的一个点。 */
export interface SeriesPoint {
  /** 观测日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 百分数数值：3.31 表示 3.31%。 */
  readonly value: number;
}

/** 一条序列。 */
export interface Reading {
  /** 上游系列 key，可追溯。 */
  readonly id: string;
  /** 人可读（英文原文或固定短语）。 */
  readonly label: string;
  /** 利率/收益率的单位是百分数。 */
  readonly unit: 'percent' | 'index';
  /** 升序（旧 → 新）。 */
  readonly points: readonly SeriesPoint[];
}

/** 一次 read 的载荷。 */
export interface MacroPayload {
  readonly readings: readonly Reading[];
}
