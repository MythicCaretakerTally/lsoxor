// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `sge:spot` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 只有一份 dataset：上金所现货日线是「一行一个交易日」的表，`instrument` 是**参数**
 * 而不是 venue 的 symbol，也没有周期轴，所以不走 `provideVenue`。
 *
 * @module dsh-invest-provider-sge/shared/spot
 */

/** 现货日线。 */
export const SPOT_DATASET = 'sge:spot';

/** 上游主机。 */
export const SGE_BASE = 'https://www.sge.com.cn';

/** 现货日线端点（POST 表单 `instid=<合约>`）。 */
export const DAILYHQ_PATH = '/graph/Dailyhq';

/** 上游只认带站点 Referer 的请求；缺了它拿不到数据。 */
export const REFERER = 'https://www.sge.com.cn/';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-sge/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 日频数据一天只更新一次；6 小时足够，也避免反复拉全量历史。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 缺省合约：黄金现货主力。 */
export const DEFAULT_INSTRUMENT = 'Au99.99';

/** 行数下限 / 上限 / 缺省。 */
export const LIMIT_MIN = 1;
export const LIMIT_MAX = 2000;
export const LIMIT_DEFAULT = 250;

/** 计价单位：黄金元/克，白银元/千克。 */
export type SpotUnit = '元/克' | '元/千克';

/**
 * 按合约族取计价单位。
 *
 * 上金所现货的报价惯例：白银（`Ag…`）元/千克，金与铂（`Au…` / `mAu…` / `iAu…` /
 * `Pt…`）元/克。这是单位声明，不是价格换算。
 * @param instrument - 上游 `instid`。
 * @returns 载荷里的 `unit`。
 */
export function unitOf(instrument: string): SpotUnit {
  return /^Ag/i.test(instrument) ? '元/千克' : '元/克';
}

/** 一行现货日线。 */
export interface SpotBar {
  /** 交易日 `YYYY-MM-DD`（北京时间，上游原样）。 */
  readonly date: string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/** 现货日线载荷。 */
export interface SpotPayload {
  /** 请求的合约代码（上游 `instid`）。 */
  readonly instrument: string;
  readonly unit: SpotUnit;
  /** 按日期升序；上游无成交的日子不进载荷。 */
  readonly rows: readonly SpotBar[];
}
