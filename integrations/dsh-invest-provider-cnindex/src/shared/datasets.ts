// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 中证/国证 dataset 的身份、参数与载荷（双半共享纯类型）。
 *
 * 这两家都是「一份官方文件 = 一份快照」，没有标的轴也没有周期；所以它们是
 * dataset 面，不是 venue 的 history 面。
 *
 * @module dsh-invest-provider-cnindex/shared/datasets
 */

/** 中证成分（`cons.xls` + `closeweight.xls`）。 */
export const CSI_CONSTITUENTS_DATASET = 'cnindex:csi-constituents';
/** 国证成分（`download-history?indexcode=`）。 */
export const CNI_CONSTITUENTS_DATASET = 'cnindex:cni-constituents';
/** 中证估值（`indicator.xls`）。 */
export const INDEX_VALUATION_DATASET = 'cnindex:index-valuation';

/** 成分快照的公共行。 */
export interface ConstituentRow {
  /** 6 位证券代码。 */
  readonly code: string;
  readonly name: string;
  /** 交易所原文（`深圳证券交易所` / `上海证券交易所`）。 */
  readonly exchange?: string;
  /** 权重百分数：`0.498` 表示 0.498%。 */
  readonly weightPercent?: number;
  /** 纳入日期 `YYYY-MM-DD`（官方 cons 文件不一定有）。 */
  readonly includedAt?: string;
}

/** 成分快照载荷。 */
export interface ConstituentsPayload {
  /** 6 位指数代码。 */
  readonly index: string;
  /** 文件日期 `YYYY-MM-DD`。 */
  readonly asOf: string;
  readonly source: 'csi' | 'cni';
  readonly rows: readonly ConstituentRow[];
}

/**
 * 中证估值载荷：行情页 `market:index-valuation` 的归一形状 + 官方专有字段。
 *
 * 官方文件只有当前值，没有 PB / 历史分位；`市盈率2` / `股息率2` 是官方计算口径，
 * 其他候选源不提供，缺就是没有。
 */
export interface IndexValuationPayload {
  readonly market: 'cn';
  readonly index: string;
  readonly asOf?: string;
  readonly peTotal?: number;
  readonly peCalculation?: number;
  readonly dividendYieldTotalPercent?: number;
  readonly dividendYieldCalculationPercent?: number;
}

/** 6 位指数代码。 */
export function isIndexCode(value: string): boolean {
  return /^\d{6}$/.test(value);
}

/** 官方日期（`20261119` / `2026-11-19`）→ `YYYY-MM-DD`；不认时 undefined。 */
export function officialDate(value: unknown): string | undefined {
  if (typeof value === 'number') return officialDate(String(value));
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (compact !== null) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  const dashed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return dashed === null ? undefined : text;
}

/** 权重/数值：去掉 `%` 与逗号；非有限数时 undefined。 */
export function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[%,]/g, '').trim();
  if (text === '' || text === '-') return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}
