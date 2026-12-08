// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `chinabond:yield-curve` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 收益率曲线是**横截面**：一个区间的每个交易日、每条曲线一行。它没有标的与周期轴，
 * 塞进 venue 会把「一张表」写成「一条序列」，所以只走 `ctx.invest.provideDatasets`。
 *
 * 上游是中央结算公司官网「国债及其他债券收益率曲线 → 历史数据」页的公开查询结果
 * （HTML 表格，UTF-8，无鉴权）：不是文档化 API，但数据的主人是发布方本身。
 *
 * @module dsh-invest-provider-chinabond/shared/datasets
 */

/** 唯一的 dataset。 */
export const YIELD_CURVE_DATASET = 'chinabond:yield-curve';

/** 上游主机。 */
export const CHINABOND_BASE = 'https://yield.chinabond.com.cn';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-chinabond/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 曲线参数：`all` 是三条的集合，其余各取一条。 */
export const CURVES = ['all', 'treasury', 'bank_aaa', 'mtn_aaa'] as const;

/** 曲线取值。 */
export type Curve = (typeof CURVES)[number];

/** 实际存在的一条曲线。 */
export type CurveId = Exclude<Curve, 'all'>;

/**
 * 上游曲线名 → 我们的 id。
 *
 * 名字是页面表格第一列的原样（含半角括号）；实测 2026-12-04。
 */
export const CURVE_NAMES: Readonly<Record<string, CurveId>> = {
  中债国债收益率曲线: 'treasury',
  '中债商业银行普通债收益率曲线(AAA)': 'bank_aaa',
  '中债中短期票据收益率曲线(AAA)': 'mtn_aaa',
};

/**
 * `qxId`：`ycqx` 一次返回三条，其余各返回一条。
 *
 * 实测 2026-12-04 逐个确认过；页面 select 里的值就是这几个。
 */
export const CURVE_QXID: Readonly<Record<Curve, string>> = {
  all: 'ycqx',
  treasury: 'hzsylqx',
  bank_aaa: 'syyhsylqx',
  mtn_aaa: 'zdqpjsylqx',
};

/** 表头：曲线名称 + 日期 + 八个期限。换一列就整表不可信。 */
export const TABLE_HEADER = ['曲线名称', '日期', '3月', '6月', '1年', '3年', '5年', '7年', '10年', '30年'] as const;

/** 载荷里的一条曲线的一个日期。数值单位 %，缺失格是 `null`。 */
export interface YieldCurveRow {
  /** 日期 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 哪条曲线。 */
  readonly curve: CurveId;
  /** 3 个月。 */
  readonly m3: number | null;
  /** 6 个月。 */
  readonly m6: number | null;
  /** 1 年。 */
  readonly y1: number | null;
  /** 3 年。 */
  readonly y3: number | null;
  /** 5 年。 */
  readonly y5: number | null;
  /** 7 年。 */
  readonly y7: number | null;
  /** 10 年。 */
  readonly y10: number | null;
  /** 30 年。中短期票据没有这一格，恒为 `null`。 */
  readonly y30: number | null;
}

/** 载荷。`rows` 保持上游顺序（按日期降序）。 */
export interface YieldCurvePayload {
  /** 请求的曲线。 */
  readonly curve: Curve;
  readonly rows: readonly YieldCurveRow[];
}

/** 日频数据一天只更新一次；6 小时足够，也避免反复拉整张页面。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 不传 `from` / `to` 时的默认窗口（自然日，含首尾）。 */
export const DEFAULT_WINDOW_DAYS = 30;

/**
 * 上游单次查询窗口上限：**日期差** ≤ 365 天（含首尾 366 天）。
 * 超出时页面只回一个空表加 `flg=2`，所以必须在请求前拦掉。
 */
export const MAX_SPAN_DAYS = 365;

/** 行数下限 / 上限 / 缺省。一行约 100 B，1000 行远在 512 KiB 载荷预算内。 */
export const LIMIT_MIN = 1;
export const LIMIT_MAX = 4000;
export const LIMIT_DEFAULT = 1000;
