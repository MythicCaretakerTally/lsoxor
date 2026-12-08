// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** TickDB 的身份、上游地址与凭据环境变量名。 */
export const SOURCE_ID = 'tickdb';
export const PLUGIN_NAME = 'dsh-invest-provider-tickdb';
export const SOURCE_LABEL = { zh: 'TickDB', en: 'TickDB' } as const;
export const SOURCE_DESCRIPTION = {
  zh: 'A 股实时行情、K 线与A 股 Tick 推送；需要 API Key',
  en: 'A-share real-time quotes, bars and full-market tick push; API key required',
} as const;
export const DEFAULT_API_KEY_ENV = 'TICKDB_API_KEY';
export const BASE_URL = 'https://api.tickdb.ai';
