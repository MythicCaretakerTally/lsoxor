// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** Finnhub 源的身份与协议常量。 */

export const PLUGIN_NAME = 'dsh-invest-provider-finnhub';
export const SOURCE_ID = 'finnhub';
export const SOURCE_LABEL = { zh: 'Finnhub 美股', en: 'Finnhub US equities' } as const;
export const SOURCE_DESCRIPTION = {
  zh: 'Finnhub 的美股目录、实时报价、简况与资讯（需 API Key；免费档 60 次/分，K 线需要付费档）',
  en: 'Finnhub US directory, real-time quotes, profiles and news (API key; free tier 60 req/min, candles need a paid plan)',
} as const;

/** 认证走 `X-Finnhub-Token` 头：Key 不进 URL、不进 query。 */
export const CREDENTIAL_ENV = 'FINNHUB_API_KEY';
export const BASE = 'https://finnhub.io/api/v1';

/** 契约周期。周/月由日线按 UTC 周一起点聚合。 */
export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M'] as const;

/** 契约周期 → 上游 `resolution`；缺省的两档由日线聚合。 */
export const NATIVE_RESOLUTIONS = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '1d': 'D',
} as const;

/** 上游单页上限（核心路由的上限也是 5000）。 */
export const PAGE_SIZE = 5000;

/** 一次报价读取最多扇出多少只：`/quote` 一次只收一个 symbol。 */
export const QUOTE_BATCH = 50;

/** 三个套餐档位的每分钟请求预算（Finnhub 免费 60 / Basic 150 / Premium 300）。 */
export const PLAN_BUDGET = { free: 60, basic: 150, premium: 300 } as const;

/** 免费档 60 次/分钟；包内闸最多等 5 秒。 */
export const GATE_LIMIT = 60;
export const GATE_WINDOW_MS = 60_000;
export const GATE_WAIT_MS = 5_000;

/** 个股新闻的默认条数与上限（免费档只给最近一年）。 */
export const NEWS_DEFAULT_LIMIT = 20;
export const NEWS_MAX_LIMIT = 100;
export const NEWS_WINDOW_DAYS = 90;

export const FOREX_LABEL = { zh: 'Finnhub 外汇', en: 'Finnhub FX' } as const;
export const FOREX_DESCRIPTION = {
  zh: 'Finnhub 的外汇货币对目录与 K 线（目录免 Key；K 线需要付费档）',
  en: 'Finnhub FX pairs directory and candles (directory is free; candles need a paid plan)',
} as const;
export const CRYPTO_LABEL = { zh: 'Finnhub 加密', en: 'Finnhub crypto' } as const;
export const CRYPTO_DESCRIPTION = {
  zh: 'Finnhub 的加密交易所目录、K 线与币种简况（目录免 Key；其余需要付费档）',
  en: 'Finnhub crypto exchanges directory, candles and asset profiles (directory is free; the rest need a paid plan)',
} as const;
