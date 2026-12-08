/** Alpaca 源的身份与协议常量。 */

export const PLUGIN_NAME = 'dsh-invest-provider-alpaca';
export const SOURCE_ID = 'alpaca';
export const SOURCE_LABEL = { zh: 'Alpaca 美股', en: 'Alpaca US equities' } as const;
export const SOURCE_DESCRIPTION = {
  zh: 'Alpaca 美股分钟与日线（需 API Key；免费档 IEX、200 次/分、最近 15 分钟受限）',
  en: 'Alpaca US intraday and daily bars (API key; free IEX feed, 200 req/min, 15-minute delay)',
} as const;
export const BASE = 'https://data.alpaca.markets';
export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '1d'] as const;
export const PAGE_SIZE = 5000;
export const TIMEFRAME = {
  '1m': '1Min',
  '5m': '5Min',
  '15m': '15Min',
  '30m': '30Min',
  '1h': '1Hour',
  '1d': '1Day',
} as const;
export const KEY_ENV = 'APCA_API_KEY_ID';
export const SECRET_ENV = 'APCA_API_SECRET_KEY';
/** 免费档只给 IEX；SIP 要付费。 */
export const FEED = 'iex';
