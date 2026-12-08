// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Yahoo Finance 源的身份与协议常量。
 *
 * 上游是 Yahoo 的**非官方**图表端点：没有鉴权、没有文档承诺，按 IP 限流，
 * 且必须带浏览器 UA（无 UA 实测直接 429）。这些事实写进 README，不藏。
 *
 * @module dsh-invest-provider-yahoo/shared/descriptor
 */

/** 插件名（宿主 loader 诊断用，必须与包名一致）。 */
export const PLUGIN_NAME = 'dsh-invest-provider-yahoo';

/** 数据源 id；股票与指数 venue 共用。 */
export const SOURCE_ID = 'yahoo';

/** 图表端点。 */
export const CHART_BASE = 'https://query1.finance.yahoo.com';

/** 图表端点路径前缀（符号直接拼在后面）。 */
export const CHART_PATH = '/v8/finance/chart/';

/**
 * 请求 UA。
 *
 * 不带的后果是确定的（实测 429），不是「可能被限流」。
 */
export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** 能兑现的周期。`2m`/`90m`/`1h` 上游有，但 Vela 与自选不用，不声明。 */
export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '1d'] as const;

/** 单页上限。上游一次给的点数随区间与周期变化，5000 是核心的传输上限。 */
export const PAGE_SIZE = 5000;

/** 展示名与说明（双语，两条都必填）。 */
export const SOURCE_LABEL = { zh: 'Yahoo Finance', en: 'Yahoo Finance' } as const;

export const SOURCE_DESCRIPTION = {
  zh: 'Yahoo 图表接口（免 Key）：美股 / 港股 / A 股 / 日股 / 韩股 / 台股 / 印度股的分钟与日线',
  en: 'Yahoo chart endpoint (no key): US / HK / China / Japan / Korea / Taiwan / India intraday and daily candles',
} as const;

/** venue id。 */
export const VENUE_IDS = [
  'yahoo.us', 'yahoo.hk', 'yahoo.cn', 'yahoo.jp', 'yahoo.kr', 'yahoo.tw', 'yahoo.in',
  'yahoo.index', 'yahoo.index.world',
] as const;

/** 一个股票市场。 */
export type YahooMarket = 'us' | 'hk' | 'cn' | 'jp' | 'kr' | 'tw' | 'in';
