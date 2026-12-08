// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `ecb.fx` 的身份、货币对与周期表。
 *
 * 上游是 ECB 的每日欧元参考汇率：`EXR/D.{CURRENCY}.EUR.SP00.A`，一行一个交易日，
 * 单位是「1 欧元 = N 个该货币」。它没有 OHLC，也没有成交量 —— 这是**参考价**，不是
 * 交易所盘口。所以图表上的日线开高低收都取同一个值，周/月由日线聚合。
 *
 * 货币对白名单而不是自由拼接：ticker 会直接进上游 series key。
 *
 * @module dsh-invest-provider-ecb/shared/fx
 */

/** 外汇 venue id。 */
export const ECB_FX_VENUE = 'ecb.fx';

/** 打开图表时的默认标的。 */
export const ECB_FX_DEFAULT_INSTRUMENT = { ticker: 'EURUSD' } as const;

/** 能由日线聚合出来的周期。 */
export const ECB_FX_TIMEFRAMES = ['1d', '1w', '1M'] as const;

/** 上游单页上限；2000 个交易日约八年。 */
export const ECB_FX_PAGE_SIZE = 2_000;

/** 一次读取缺省的点数。 */
export const ECB_FX_LIMIT_DEFAULT = 250;

/** ECB 参考汇率的工作日频率。 */
export const ECB_FX_FREQ = 'D';

/** 除货币外的固定维：欧元计价、即期参考价。 */
export const ECB_FX_KEY_SUFFIX = 'EUR.SP00.A';

/** 一个货币对。 */
export interface EcbFxPair {
  /** 提交形态里的 ticker（`EURUSD`）。 */
  readonly ticker: string;
  /** 基础货币（`EUR`）。 */
  readonly base: string;
  /** 计价货币（`USD`）。 */
  readonly quote: string;
}

/**
 * 目录里的货币对。
 *
 * 以欧元直盘为主，另加几组最常见的交叉盘。所有货币都在 ECB 的参考汇率名单里；
 * 交叉盘由两条欧元序列相除得到（见 host 侧），不是另一条上游序列。
 */
export const ECB_FX_PAIRS: readonly EcbFxPair[] = [
  { ticker: 'EURUSD', base: 'EUR', quote: 'USD' },
  { ticker: 'EURJPY', base: 'EUR', quote: 'JPY' },
  { ticker: 'EURGBP', base: 'EUR', quote: 'GBP' },
  { ticker: 'EURCHF', base: 'EUR', quote: 'CHF' },
  { ticker: 'EURAUD', base: 'EUR', quote: 'AUD' },
  { ticker: 'EURCAD', base: 'EUR', quote: 'CAD' },
  { ticker: 'EURCNY', base: 'EUR', quote: 'CNY' },
  { ticker: 'EURHKD', base: 'EUR', quote: 'HKD' },
  { ticker: 'EURSGD', base: 'EUR', quote: 'SGD' },
  { ticker: 'EURNZD', base: 'EUR', quote: 'NZD' },
  { ticker: 'EURSEK', base: 'EUR', quote: 'SEK' },
  { ticker: 'EURNOK', base: 'EUR', quote: 'NOK' },
  { ticker: 'EURDKK', base: 'EUR', quote: 'DKK' },
  { ticker: 'EURPLN', base: 'EUR', quote: 'PLN' },
  { ticker: 'EURCZK', base: 'EUR', quote: 'CZK' },
  { ticker: 'EURHUF', base: 'EUR', quote: 'HUF' },
  { ticker: 'EURRON', base: 'EUR', quote: 'RON' },
  { ticker: 'EURTRY', base: 'EUR', quote: 'TRY' },
  { ticker: 'EURZAR', base: 'EUR', quote: 'ZAR' },
  { ticker: 'EURMXN', base: 'EUR', quote: 'MXN' },
  { ticker: 'EURBRL', base: 'EUR', quote: 'BRL' },
  { ticker: 'EURINR', base: 'EUR', quote: 'INR' },
  { ticker: 'EURKRW', base: 'EUR', quote: 'KRW' },
  { ticker: 'EURILS', base: 'EUR', quote: 'ILS' },
  { ticker: 'USDJPY', base: 'USD', quote: 'JPY' },
  { ticker: 'GBPUSD', base: 'GBP', quote: 'USD' },
  { ticker: 'AUDUSD', base: 'AUD', quote: 'USD' },
  { ticker: 'NZDUSD', base: 'NZD', quote: 'USD' },
  { ticker: 'USDCHF', base: 'USD', quote: 'CHF' },
  { ticker: 'USDCAD', base: 'USD', quote: 'CAD' },
  { ticker: 'USDCNY', base: 'USD', quote: 'CNY' },
  { ticker: 'USDHKD', base: 'USD', quote: 'HKD' },
  { ticker: 'USDSGD', base: 'USD', quote: 'SGD' },
  { ticker: 'USDMXN', base: 'USD', quote: 'MXN' },
  { ticker: 'USDZAR', base: 'USD', quote: 'ZAR' },
  { ticker: 'USDKRW', base: 'USD', quote: 'KRW' },
  { ticker: 'USDINR', base: 'USD', quote: 'INR' },
  { ticker: 'GBPJPY', base: 'GBP', quote: 'JPY' },
  { ticker: 'AUDJPY', base: 'AUD', quote: 'JPY' },
  { ticker: 'CADJPY', base: 'CAD', quote: 'JPY' },
  { ticker: 'CHFJPY', base: 'CHF', quote: 'JPY' },
];

/** 按 ticker 查货币对（大小写不敏感）。 */
export function ecbFxPairOf(ticker: string): EcbFxPair | undefined {
  const wanted = ticker.trim().toUpperCase();
  return ECB_FX_PAIRS.find((pair) => pair.ticker === wanted);
}

/** 这个 ticker 是否归 `ecb.fx` 管；manifest 的符号语法用它。 */
export function ecbFxAccepts(ticker: string): boolean {
  return ecbFxPairOf(ticker) !== undefined;
}
