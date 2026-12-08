// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** Tiingo 源的身份与协议常量。 */

export const PLUGIN_NAME = 'dsh-invest-provider-tiingo';
export const SOURCE_ID = 'tiingo';
export const SOURCE_LABEL = { zh: 'Tiingo 美股', en: 'Tiingo US equities' } as const;
export const SOURCE_DESCRIPTION = {
  zh: 'Tiingo 美股分钟与日线（需 API Key；免费档 50 次/时、1000/天、500 标的/月）',
  en: 'Tiingo US intraday and daily bars (API key; free tier 50 req/hour, 1000/day, 500 symbols/month)',
} as const;
export const BASE = 'https://api.tiingo.com';
export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '1d'] as const;
export const PAGE_SIZE = 5000;
/** 契约周期 → IEX 的 `resampleFreq`。 */
export const RESAMPLE = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '30m': '30min',
  '1h': '1hour',
} as const;
export const CREDENTIAL_ENV = 'TIINGO_API_KEY';
export const GATE_LIMIT = 50;
export const GATE_WINDOW_MS = 3_600_000;
export const GATE_WAIT_MS = 5_000;
