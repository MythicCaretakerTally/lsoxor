// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `sec:xbrl` 的 dataset 身份、参数与载荷类型。
 *
 * XBRL 的一个 concept（`NetIncomeLoss` / `Revenues` …）是一张**时间点表**，
 * 既没有 venue/周期轴，也不是横截面；所以走 `provideDatasets` 而不是 venue。
 *
 * @module dsh-invest-provider-sec/shared/xbrl
 */

import type { LocalizedText } from 'dsh-invest';

/** dataset id；两段都小写。 */
export const XBRL_DATASET = 'sec:xbrl';

/** 展示名。 */
export const XBRL_TITLE: LocalizedText = {
  zh: 'SEC XBRL 财务指标',
  en: 'SEC XBRL concept',
};

/** 一句话说明。 */
export const XBRL_DESCRIPTION: LocalizedText = {
  zh: '按公司 + 概念读 XBRL 原始数值（USD / 股数等），不做重采样',
  en: 'Raw XBRL values for one company and one concept (USD, shares, …), not resampled',
};

/** 缺省 taxonomy。 */
export const XBRL_DEFAULT_TAXONOMY = 'us-gaap';

/** 参数下限 / 上限 / 缺省（取**尾部**最新 N 个点）。 */
export const XBRL_LIMIT_MIN = 1;
export const XBRL_LIMIT_MAX = 2000;
export const XBRL_LIMIT_DEFAULT = 40;

/**
 * 轮询与读缓存：XBRL 只在申报后变，1 小时足够。
 *
 * 两个值都取 1 小时：轮询面不必比缓存更勤，否则每 5 秒读同一份文件。
 */
export const XBRL_MIN_INTERVAL_MS = 3_600_000;
export const XBRL_CACHE_TTL_MS = 3_600_000;

/** 一个数据点。`date` 是期间**结束日**（`end`），不是申报日。 */
export interface XbrlPoint {
  readonly date: string;
  readonly value: number;
}

/** `sec:xbrl` 的载荷。 */
export interface XbrlPayload {
  readonly symbol: string;
  /** 10 位补零 CIK（与 `CIK{cik10}` 端点同形）。 */
  readonly cik: string;
  readonly tag: string;
  readonly label: string;
  readonly unit: string;
  readonly points: readonly XbrlPoint[];
}
