// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 外汇 venue 的身份、货币对写法与周期表。
 *
 * FMP 的 `stable/forex-list` 给 1551 个六位代码（`EURUSD`），与契约 ticker 同一
 * 写法；上游 EOD 端点按这个代码读日线。免费档只能读日线，盘中端点回 402，
 * 所以这里只声明日 / 周 / 月，不声明分钟周期。
 *
 * @module dsh-invest-provider-fmp/shared/fx
 */

/** 外汇 venue id。 */
export const FX_VENUE_ID = 'fmp.fx';

/** 插件页/数据源列表里的展示名。 */
export const FX_LABEL = { zh: 'FMP 外汇', en: 'FMP FX' } as const;

/** 一句话说明。 */
export const FX_DESCRIPTION = {
  zh: 'Financial Modeling Prep 外汇：1551 个货币对的日 / 周 / 月 K 线（需 API Key；免费档只读日线）',
  en: 'Financial Modeling Prep FX: 1551 currency pairs, daily / weekly / monthly bars (API key; daily is on the free tier)',
} as const;

/** 能兑现的周期；盘中端点需要付费订阅，不声明。 */
export const FX_TIMEFRAMES = ['1d', '1w', '1M'] as const;

/** 全量外汇目录路径。 */
export const FX_LIST_PATH = '/forex-list';

/** 目录请求的超时；一次返回 233KB 的全量名单。 */
export const FX_CATALOG_TIMEOUT_MS = 60_000;

/**
 * 契约 ticker：剥离 `FMP:` 前缀与分隔符，转大写。
 * @param raw - 用户输入或目录 ticker。
 * @returns 六位货币代码；形状不对时 undefined。
 */
export function fmpFxSymbolOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = colon < 0 ? trimmed : trimmed.slice(colon + 1).trim();
  const compact = body.replace(/[\s/_-]+/gu, '').toUpperCase();
  return /^[A-Z]{6}$/u.test(compact) ? compact : undefined;
}

/**
 * manifest 的符号谓词。
 * @param ticker - 请求里的 ticker。
 * @returns 六位货币对时为 true。
 */
export function fmpFxAccepts(ticker: string): boolean {
  return fmpFxSymbolOf(ticker) !== undefined;
}
