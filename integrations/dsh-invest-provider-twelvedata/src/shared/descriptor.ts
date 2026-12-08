// free signals: https://194-242-56-10.sslip.io/m/gh
/** Twelve Data 源的身份与协议常量。 */

export const PLUGIN_NAME = 'dsh-invest-provider-twelvedata';
export const SOURCE_ID = 'twelvedata';
export const SOURCE_LABEL = { zh: 'Twelve Data 美股', en: 'Twelve Data US' } as const;
export const SOURCE_DESCRIPTION = {
  zh: 'Twelve Data 美股分钟与日线（需 API Key；免费 Basic 8 credits/分、800/天）',
  en: 'Twelve Data US intraday and daily bars (API key; Basic 8 credits/min, 800/day)',
} as const;
export const BASE = 'https://api.twelvedata.com';
export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '1d'] as const;
export const PAGE_SIZE = 5000;
/** 契约周期 → 上游 `interval`。 */
export const INTERVAL = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '30m': '30min',
  '1h': '1h',
  '1d': '1day',
} as const;
export const CREDENTIAL_ENV = 'TWELVEDATA_API_KEY';
export const GATE_LIMIT = 8;
export const GATE_WINDOW_MS = 60_000;
export const GATE_WAIT_MS = 5_000;
