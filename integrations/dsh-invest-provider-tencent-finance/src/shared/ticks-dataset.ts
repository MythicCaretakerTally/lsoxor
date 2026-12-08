// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `tencent:ticks` —— 最近一个交易日的**全部分笔**（与 `trades` 通道互补）。
 *
 * 通道给「现在在成交什么」（增量、最新一屏 60 笔），dataset 给「今天成交了什么」
 * （从最新往前翻到当日第一笔、拼成一份完整磁带）。同一份上游、两个消费面。
 *
 * 上游事实（详见 `/host/ticks.ts`）：约 3 秒一笔的分笔、只有最近一个交易日、
 * 一次最多 100 笔、只能往前翻；后台有几份明细，页与页之间会重发/缺笔。
 * 所以拼接按**内容对齐**而不是序号，并且在载荷里如实写 `complete`。
 *
 * @module dsh-invest-provider-tencent-finance/shared/ticks-dataset
 */

/** dataset id。 */
export const TICKS_DATASET = 'tencent:ticks';

/** 缺省返回笔数（当天常见 1000–5000 笔）。 */
export const TICKS_DEFAULT_LIMIT = 2000;
export const TICKS_LIMIT_MIN = 1;
export const TICKS_LIMIT_MAX = 8000;

/** 最多往回翻几批（每批 100 笔）；够 8000 笔再留余量。 */
export const TICKS_MAX_PAGES = 90;

/** 相邻两批的重叠：上游几份明细的序号差 3–8 笔，留 20 笔余量。 */
export const TICKS_OVERLAP = 20;

/** 逐笔一天只追加不修改；60s 缓存足够。 */
export const TICKS_MIN_INTERVAL_MS = 30_000;
export const TICKS_CACHE_TTL_MS = 60_000;

/** 载荷单份上限（默认 512KB 的十分之一量级，8000 笔约 1MB 会超限，按字节裁）。 */
export const TICKS_PAYLOAD_MAX_BYTES = 500_000;

/** 一笔。 */
export interface TickRow {
  /** `HH:MM:SS`（北京时间）。 */
  readonly time: string;
  /** 本次从 0 起重新编的序号（上游那份明细的原始序号只在同批内可信）。 */
  readonly seq: number;
  readonly price: number;
  /** 较上一笔的涨跌。 */
  readonly change: number;
  /** 手（科创板在这里也是手）。 */
  readonly volume: number;
  /** 元。 */
  readonly amount: number;
  readonly side?: 'buy' | 'sell';
}

/** `tencent:ticks` 的载荷。 */
export interface TicksPayload {
  /** 交易日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 腾讯 symbol（`sh600519`）。 */
  readonly symbol: string;
  /** 升序。 */
  readonly rows: readonly TickRow[];
  /** 是否翻到了当日第一笔（false = 盘中调用或翻批到上限，前面还缺）。 */
  readonly complete: boolean;
  /** 实际请求的批数。 */
  readonly pages: number;
}
