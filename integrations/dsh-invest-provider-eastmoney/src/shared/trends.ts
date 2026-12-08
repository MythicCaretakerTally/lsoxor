// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 单标的分时（`eastmoney:symbol-trends`）的双半共享模型。
 *
 * 这里只做**离线**能判断的事：从详情页的 `venue:ticker` 折出上游认的代码、
 * 判断一个代码像不像 A 股 / 港股 / 美股。实际的 `secid`（A 股要按代码段定市场、
 * 美股要试三个市场号）在 host 侧解析 —— 浏览器半不做请求。
 *
 * @module dsh-invest-provider-eastmoney/shared/trends
 */

/** 一份单标的的分时。 */
export const SYMBOL_TRENDS_DATASET = 'eastmoney:symbol-trends';

/** 三个市场的代码写法不同，归一后的市场只用于展示与错误说明。 */
export type TrendMarket = 'cn' | 'hk' | 'us';

/** 分时的一个点。 */
export interface TrendPoint {
  /** 上游 `YYYY-MM-DD HH:MM`（北京时间；港美股同样给北京时间）。 */
  readonly time: string;
  readonly price: number;
  /** 均价（上游 `f58`；不是用成交额自己算的）。 */
  readonly averagePrice: number;
  /** 这一分钟的成交量；缺了就不画量柱，不补 0。 */
  readonly volume?: number;
}

/** `eastmoney:symbol-trends` 的载荷。 */
export interface SymbolTrendPayload {
  /** 归一后的代码（A 股 6 位 / 港股 5 位 / 美股大写）。 */
  readonly ticker: string;
  readonly market: TrendMarket;
  /**
   * 昨收；价格线与涨跌的基线。上游个别市场不回 `preClose` 时缺席 —— 图照画，
   * 只是没有基线与涨跌，不拿开盘价冒充昨收。
   */
  readonly previousClose?: number;
  /** 升序的分钟点；空数组是「今天还没有成交」，不是失败。 */
  readonly points: readonly TrendPoint[];
}

/** 归一后的 ticker 与它的市场。 */
export interface TrendTicker {
  readonly ticker: string;
  readonly market: TrendMarket;
}

/**
 * 详情 target → 源侧 ticker。
 *
 * 只读 `target.ticker`；provider 不拆任何身份串。
 * @param target - 详情的结构化身份。
 * @returns ticker；空串时为 undefined。
 */
export function tickerOfTarget(target: {
  readonly ticker: string;
}): string | undefined {
  const ticker = target.ticker.trim();
  return ticker === '' ? undefined : ticker;
}

/** 券商/行情源常见的代码后缀：`600519.SS`、`0700.HK`、`AAPL.US`。 */
const MARKET_SUFFIX = /\.(ss|sz|sh|hk|us)$/i;

/**
 * 折成上游认的代码。
 *
 * 接受 `600519` / `sh600519` / `510050` / `hk00700` / `0700.HK` / `AAPL` /
 * `AAPL.US`。裸 6 位不判沪深的**方向**（那是 host 的事），只标成 A 股。
 * @param raw - 详情页的 ticker 或上游代码。
 * @returns 归一代码与市场；不像任何一家时为 undefined。
 */
export function trendTickerOf(raw: string): TrendTicker | undefined {
  const text = raw.trim();
  // 东财没有新加坡市场：折掉 `.SG` 会把 `D05.SG` 读成美股代码，只能说没有。
  if (/\.sg$/i.test(text)) return undefined;
  const stripped = text.replace(MARKET_SUFFIX, '');
  if (stripped === '') return undefined;
  const lower = stripped.toLowerCase();
  if (/^hk\d{5}$/.test(lower)) return { ticker: lower.slice(2), market: 'hk' };
  if (/^(sh|sz)\d{6}$/.test(lower)) return { ticker: lower, market: 'cn' };
  if (/^\d{6}$/.test(stripped)) return { ticker: stripped, market: 'cn' };
  // 港股写作 `0700` 时补足 5 位：`116.700` 与 `116.00700` 不是同一只。
  if (/^\d{1,5}$/.test(stripped)) return { ticker: stripped.padStart(5, '0'), market: 'hk' };
  if (/^[a-z][a-z0-9.-]{0,9}$/i.test(stripped)) return { ticker: stripped.toUpperCase(), market: 'us' };
  return undefined;
}

/**
 * dataset 参数。键名两边只写一份：写错一个字就是订阅了另一份身份。
 * @param ticker - 归一后的 ticker。
 * @returns `{ ticker }`。
 */
export function symbolTrendParams(ticker: string): Record<string, string> {
  return { ticker };
}
