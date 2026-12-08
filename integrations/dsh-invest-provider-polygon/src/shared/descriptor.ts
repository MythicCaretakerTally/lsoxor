// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** Polygon 源的身份与协议常量。 */

export const PLUGIN_NAME = 'dsh-invest-provider-polygon';
export const SOURCE_ID = 'polygon';
export const SOURCE_LABEL = { zh: 'Polygon 美股', en: 'Polygon US equities' } as const;
export const SOURCE_DESCRIPTION = {
  zh: 'Polygon 美股分钟与日线（需 API Key；免费档 5 次/分、2 年历史）',
  en: 'Polygon US intraday and daily bars (API key; free tier 5 req/min, 2 years of history)',
} as const;
export const BASE = 'https://api.polygon.io';
export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '1d'] as const;
export const PAGE_SIZE = 5000;
/** 周期 → 上游 `multiplier/timespan`。 */
export const AGG = {
  '1m': { multiplier: 1, timespan: 'minute' },
  '5m': { multiplier: 5, timespan: 'minute' },
  '15m': { multiplier: 15, timespan: 'minute' },
  '30m': { multiplier: 30, timespan: 'minute' },
  '1h': { multiplier: 1, timespan: 'hour' },
  '1d': { multiplier: 1, timespan: 'day' },
} as const;
export const CREDENTIAL_ENV = 'POLYGON_API_KEY';
/** 免费档 5 次/分钟；包内闸最多等 5 秒。 */
export const GATE_LIMIT = 5;
export const GATE_WINDOW_MS = 60_000;
export const GATE_WAIT_MS = 5_000;
