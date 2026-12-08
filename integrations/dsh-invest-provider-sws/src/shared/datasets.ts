/**
 * `sws:*` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 申万宏源研究所的这份文件是「每只 A 股每次行业调整一行」的**变迁史**，不是某一天的
 * 横截面快照，也没有标的/周期轴；所以它走 dataset，不套 venue。
 *
 * 官方只发行业**代码**、不发中文名。载荷里不补名称：名称表是另一套会变的映射，
 * 编出来的名字会让「按行业过滤」在历史区间上悄悄错位。
 *
 * @module dsh-invest-provider-sws/shared/datasets
 */

/** 行业分类变迁史。 */
export const SWS_INDUSTRY_HISTORY_DATASET = 'sws:industry-history';

/** 上游主机。 */
export const SWS_BASE = 'https://www.swsresearch.com';

/**
 * 官方附件直链（BIFF .xls，约 1.1 MB）。
 *
 * 站点对无 UA 的请求会回 508，必须带 UA 与来源页；见 `fetchBytes`。
 */
export const SWS_XLS_URL = `${SWS_BASE}/swindex/pdf/SwClass2021/StockClassifyUse_stock.xls`;

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-sws/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 官方文件一天至多更新一次；6 小时下限，1 天缓存，避免反复拉 1.1 MB。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** 行数下限 / 上限 / 缺省。上限已覆盖官方全表（实测约 1.29 万行）。 */
export const LIMIT_MIN = 1;
export const LIMIT_MAX = 20000;
export const LIMIT_DEFAULT = 1000;

/** 申万行业代码是 6 位三级码（一级 2 位 + 二级 2 位 + 三级 2 位）。 */
export const INDUSTRY_CODE_LENGTH = 6;

/** 一行：某只股票从 `startDate` 起归入 `industryCode`。 */
export interface IndustryHistoryRow {
  /** 6 位 A 股代码。 */
  readonly code: string;
  /** 计入日期 `YYYY-MM-DD`（官方列名 `计入日期`）。 */
  readonly startDate: string;
  /** 申万三级行业代码，官方原文。 */
  readonly industryCode: string;
  /** 一级行业代码：前 2 位 + `0000`。 */
  readonly l1Code: string;
  /** 二级行业代码：前 4 位 + `00`。 */
  readonly l2Code: string;
}

/** 载荷：历史全表，或 `asOf` 生效时每只股票在那一日的归属。 */
export interface IndustryHistoryPayload {
  /** 截断前的行数；`rows` 比它短说明撞了 `limit`。 */
  readonly total: number;
  /** 请求的 `asOf`（只在传了该参数时出现）。 */
  readonly asOf?: string;
  /** 请求的 `code`（只在过滤单只时出现）。 */
  readonly code?: string;
  readonly rows: readonly IndustryHistoryRow[];
}

/**
 * 申万官方层级码：一级 = 前 2 位 + `0000`，二级 = 前 4 位 + `00`。
 * @param industryCode - 6 位三级行业代码。
 * @returns 一二级代码。
 */
export function levelCodes(industryCode: string): { l1Code: string; l2Code: string } {
  return {
    l1Code: `${industryCode.slice(0, 2)}0000`,
    l2Code: `${industryCode.slice(0, 4)}00`,
  };
}
