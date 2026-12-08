/** KlineShare 的身份、上游地址与凭据环境变量名。 */
export const SOURCE_ID = 'klineshare';
export const PLUGIN_NAME = 'dsh-invest-provider-klineshare';
export const SOURCE_LABEL = { zh: 'KlineShare', en: 'KlineShare' } as const;
export const SOURCE_DESCRIPTION = {
  zh: 'A 股 / ETF 实时行情、分时与多周期 K 线；需要 API Key',
  en: 'A-share and ETF real-time quotes, intraday and multi-timeframe bars; API key required',
} as const;
export const DEFAULT_API_KEY_ENV = 'KLINESHARE_API_KEY';
export const BASE_URL = 'https://klineshare.cn';
