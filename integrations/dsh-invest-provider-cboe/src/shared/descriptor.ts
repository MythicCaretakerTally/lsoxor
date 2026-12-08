// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Cboe 指数日线的外部契约常量。
 *
 * Cboe 只提供「按指数名分的静态 CSV」，没有目录接口，所以白名单必须逐个探活；
 * 猜名字只会换来 404。六个文件都在 2026-11-28 实测为 200。
 *
 * @module dsh-invest-provider-cboe/shared/descriptor
 */

/** 提供它的 npm 包名；宿主按它把 venue / dataset 归到这个包。 */
export const PLUGIN_NAME = 'dsh-invest-provider-cboe';

/** venue id；图表里的写法是 `cboe:VIX`。 */
export const VENUE_ID = 'cboe';

/** dataset id。 */
export const DATASET_ID = 'cboe:vix';

/**
 * 上游主机。
 *
 * 用 `cdn-api.cboe.com` 而不是 `cdn.cboe.com`：后者同一路径先回 307，多一跳重定向，
 * 而且这一跳本身成了新的可用性前提。
 */
export const HISTORY_BASE = 'https://cdn-api.cboe.com/api/global/us_indices/daily_prices';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-cboe/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 已探活、允许接收的指数。 */
export const SYMBOLS = ['VIX', 'VIX9D', 'VIX1D', 'VIX3M', 'VVIX', 'SKEW'] as const;

/** 一个 Cboe 指数代码。 */
export type CboeIndex = (typeof SYMBOLS)[number];

/**
 * 每个指数的上游文件名。
 *
 * 逐字写出而不是 `${symbol}_History.csv`：构建自检按 `VIX_History` 找「这个面真的
 * 被打包了」的证据，模板字符串在产物里不会留下这个字面量。
 */
export const HISTORY_FILE: Readonly<Record<CboeIndex, string>> = {
  VIX: 'VIX_History.csv',
  VIX9D: 'VIX9D_History.csv',
  VIX1D: 'VIX1D_History.csv',
  VIX3M: 'VIX3M_History.csv',
  VVIX: 'VVIX_History.csv',
  SKEW: 'SKEW_History.csv',
};

/**
 * 每个文件是 5 列 OHLC 还是 2 列收盘价。
 *
 * 上游口径不统一（2026-11-28 实测）：VIX / VIX9D / VIX1D / VIX3M 是
 * `DATE,OPEN,HIGH,LOW,CLOSE`，VVIX / SKEW 只有 `DATE,<SYMBOL>`。解析器按表头自己认，
 * 这张表只用于测试与文档。
 */
export const OHLC_SYMBOLS: readonly CboeIndex[] = ['VIX', 'VIX9D', 'VIX1D', 'VIX3M'];

/** dataset 只读这三个：够画一张波动率横截面，又不用把六份文件都拉一遍。 */
export const DATASET_SYMBOLS = ['VIX', 'VVIX', 'SKEW'] as const;

/** dataset 里的一个指数代码。 */
export type DatasetIndex = (typeof DATASET_SYMBOLS)[number];

/** 展示名；dataset 的 `label` 用英文原名（载荷是语言中立的）。 */
export const INDEX_LABEL: Readonly<Record<CboeIndex, { readonly zh: string; readonly en: string }>> = {
  VIX: { zh: 'Cboe 波动率指数', en: 'Cboe Volatility Index' },
  VIX9D: { zh: 'Cboe 9 日波动率指数', en: 'Cboe 9-Day Volatility Index' },
  VIX1D: { zh: 'Cboe 1 日波动率指数', en: 'Cboe 1-Day Volatility Index' },
  VIX3M: { zh: 'Cboe 3 个月波动率指数', en: 'Cboe 3-Month Volatility Index' },
  VVIX: { zh: 'Cboe VVIX 指数', en: 'Cboe VVIX Index' },
  SKEW: { zh: 'Cboe 偏度指数', en: 'Cboe SKEW Index' },
};

/** 只接日线：上游只有日终收盘价，没有分钟序列。 */
export const TIMEFRAMES = ['1d'] as const;

/** 上游单页的真实上限。CSV 是全量历史，分页在本地做。 */
export const PAGE_SIZE = 5000;

/** 一份 CSV 是日终数据，一小时一读足够。 */
export const HOUR_MS = 60 * 60 * 1000;

/**
 * 把任意写法折成白名单里的代码。
 * @param raw - 标的代码（大小写不敏感）。
 * @returns 白名单成员，或 undefined。
 */
export function indexOf(raw: string): CboeIndex | undefined {
  const symbol = raw.trim().toUpperCase();
  return (SYMBOLS as readonly string[]).includes(symbol) ? symbol as CboeIndex : undefined;
}

/**
 * 造一份 CSV 的 URL。
 * @param symbol - 白名单里的指数。
 * @param base - 源站（测试注入）。
 * @returns 绝对 URL。
 */
export function historyUrl(symbol: CboeIndex, base: string = HISTORY_BASE): string {
  return `${base}/${HISTORY_FILE[symbol]}`;
}
