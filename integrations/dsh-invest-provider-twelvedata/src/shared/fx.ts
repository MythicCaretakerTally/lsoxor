// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Twelve Data 外汇 venue 的身份、货币对写法与周期表。
 *
 * 上游 `/forex_pairs` 用 `EUR/USD` 这种带斜杠的写法，契约层统一成 `EURUSD`：
 * 与 `ecb.fx` 的 ticker 一致，搜索、自选和图表不必为每家源各记一套。
 *
 * @module dsh-invest-provider-twelvedata/shared/fx
 */

/** 外汇 venue id。 */
export const FX_VENUE_ID = 'twelvedata.fx';

/** 插件页/数据源列表里的展示名。 */
export const FX_LABEL = { zh: 'Twelve Data 外汇', en: 'Twelve Data FX' } as const;

/** 一句话说明。 */
export const FX_DESCRIPTION = {
  zh: 'Twelve Data 外汇：全量货币对目录与分钟至日线 K 线（需 API Key；免费档 8 credits/分、800/天）',
  en: 'Twelve Data FX: full currency-pair directory and intraday-to-daily bars (API key; Basic 8 credits/min, 800/day)',
} as const;

/** 能兑现的周期。上游 `1week`/`1month` 也有，但图表日常用的是这六档。 */
export const FX_TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '1d'] as const;

/** 上游单页上限。 */
export const FX_PAGE_SIZE = 5_000;

/** 目录请求的超时；一次返回全量货币对，比单标的 K 线慢一个量级。 */
export const FX_CATALOG_TIMEOUT_MS = 60_000;

/**
 * 契约 ticker：剥离 `TWELVEDATA:` 前缀与 `/`、`-`、`_`、空格，转大写。
 * @param raw - 用户输入或目录 ticker。
 * @returns 六位货币代码；形状不对时 undefined。
 */
export function twelveFxTickerOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = colon < 0 ? trimmed : trimmed.slice(colon + 1).trim();
  const compact = body.replace(/[\s/_-]+/gu, '').toUpperCase();
  return /^[A-Z]{6}$/u.test(compact) ? compact : undefined;
}

/**
 * 契约 ticker → 上游符号（`EURUSD` → `EUR/USD`）。
 * @param raw - 目录 ticker 或用户输入。
 * @returns 上游符号；形状不对时 undefined。
 */
export function twelveFxSymbolOf(raw: string): string | undefined {
  const ticker = twelveFxTickerOf(raw);
  return ticker === undefined ? undefined : `${ticker.slice(0, 3)}/${ticker.slice(3)}`;
}

/**
 * manifest 的符号谓词。
 * @param ticker - 请求里的 ticker。
 * @returns 六位货币对时为 true。
 */
export function twelveFxAccepts(ticker: string): boolean {
  return twelveFxTickerOf(ticker) !== undefined;
}
