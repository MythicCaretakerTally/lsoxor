/**
 * Tiingo 外汇 venue 的身份、货币对写法与周期表。
 *
 * 上游 `/tiingo/fx/{ticker}/prices` 用小写 `eurusd`，契约层统一成 `EURUSD`：
 * 与 `ecb.fx` 的写法一致。`/tiingo/fx` 还会返回 `us100usd`、`usoilusd` 这类
 * 指数/商品，它们不是 ISO 货币，目录里按 base/quote 都是三位字母过滤掉。
 *
 * @module dsh-invest-provider-tiingo/shared/fx
 */

/** 外汇 venue id。 */
export const FX_VENUE_ID = 'tiingo.fx';

/** 插件页/数据源列表里的展示名。 */
export const FX_LABEL = { zh: 'Tiingo 外汇', en: 'Tiingo FX' } as const;

/** 一句话说明。 */
export const FX_DESCRIPTION = {
  zh: 'Tiingo 外汇：290 个货币对，5 分钟 / 1 小时 / 日线（需 API Key；免费档 50 次/时）',
  en: 'Tiingo FX: 290 currency pairs, 5-minute / hourly / daily bars (API key; free tier 50 requests/hour)',
} as const;

/** 能兑现的周期。 */
export const FX_TIMEFRAMES = ['5m', '1h', '1d'] as const;

/** 契约周期 → 上游 `resampleFreq`。 */
export const FX_RESAMPLE = {
  '5m': '5min',
  '1h': '1hour',
  '1d': '1day',
} as const;

/** 上游单页上限。 */
export const FX_PAGE_SIZE = 5_000;

/** 目录请求的超时；一次返回全部货币对。 */
export const FX_CATALOG_TIMEOUT_MS = 30_000;

/**
 * 契约 ticker：剥离 `TIINGO:` 前缀与分隔符，转大写。
 * @param raw - 用户输入或目录 ticker。
 * @returns 六位货币代码；形状不对时 undefined。
 */
export function tiingoFxTickerOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = colon < 0 ? trimmed : trimmed.slice(colon + 1).trim();
  const compact = body.replace(/[\s/_:-]+/gu, '').toUpperCase();
  return /^[A-Z]{6}$/u.test(compact) ? compact : undefined;
}

/**
 * 契约 ticker → 上游 ticker（`EURUSD` → `eurusd`）。
 * @param raw - 目录 ticker 或用户输入。
 * @returns 上游 ticker；形状不对时 undefined。
 */
export function tiingoFxSymbolOf(raw: string): string | undefined {
  return tiingoFxTickerOf(raw)?.toLowerCase();
}

/**
 * manifest 的符号谓词。
 * @param ticker - 请求里的 ticker。
 * @returns 六位货币对时为 true。
 */
export function tiingoFxAccepts(ticker: string): boolean {
  return tiingoFxTickerOf(ticker) !== undefined;
}
