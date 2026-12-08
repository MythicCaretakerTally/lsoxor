// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * The Block 源的身份与出厂参数。
 *
 * 这些字符串同时出现在三处:注册表 id、诊断日志前缀、README 里的示例。
 * 只留一份字面量。
 *
 * @module dsh-invest-provider-theblock/shared/descriptor
 */

/**
 * venue / manifest id。
 *
 * 资讯源没有市场轴(同一份 RSS 服务所有加密 venue),所以它是一份 `markets: []`
 * 的 detail-only manifest。manifest id 不能带冒号 —— 冒号留给
 * `<manifest.id>:detail` 的 provider 投影。
 */
export const VENUE_ID = 'theblock';

/** manifest 的一句话说明(设置页的插件数据源列表读它)。 */
export const VENUE_DESCRIPTION = {
  zh: 'The Block 全站加密资讯(RSS),按标题里的币种过滤',
  en: 'The Block site-wide crypto news (RSS), filtered by the coin named in the headline',
} as const;

/** 插件的 loader 名(诊断/日志前缀都用它)。 */
export const PLUGIN_NAME = 'dsh-invest-provider-theblock';

/** 诊断前缀。 */
export const LOG_PREFIX = `[${PLUGIN_NAME}]`;

/** 详情面板「来源」处显示的名字。 */
export const DETAIL_LABEL = { zh: 'The Block', en: 'The Block' } as const;

/** 新闻条目上的媒体名。 */
export const NEWS_SOURCE = 'The Block';

/**
 * 出站请求的 UA。
 *
 * 上游对没有 UA 的请求更可能回 403;这里不是伪装浏览器,只是给运维一个能认出来
 * 的标识。
 */
export const USER_AGENT = 'dsh-invest-provider-theblock/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** RSS 请求的 Accept:优先 XML,退到任意。 */
export const RSS_ACCEPT = 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5';

/**
 * 全站 RSS。
 *
 * 这是**一份公共加密新闻流**,不是按币种/按交易对的接口。本包只做标题过滤,
 * 所以面板上的「资讯」永远是这份流的一个子集,不是某只币的完整新闻库。
 */
export const RSS_URL = 'https://www.theblock.co/rss.xml';

/**
 * 同一 section 多个 provider 时的排序。
 *
 * 45 排在 FMP(100)与长桥(100)之前、交易所公告类源之后(CoinDesk 一类的
 * 综合媒体通常落在 40–60):综合新闻先给,交易所公告作为回退。
 */
export const PRIORITY = 45;

/** 面板每页 20 条。 */
export const DEFAULT_LIMIT = 20;

/** 核心详情路由的 limit 上限。 */
export const MAX_LIMIT = 50;

/**
 * 已知的加密 venue。
 *
 * 这份清单只用于「明确知道是加密」的快速判据;长尾 CCXT 交易所是运行时发现的
 * 开放集合(100+ 个 id,会随 ccxt 版本变),不可能在这里穷举。未知 id 由
 * {@link isCryptoVenue} 的「不是已知传统市场就按候选处理」分支兜住。
 */
export const CRYPTO_VENUES: readonly string[] = [
  'binance', 'binance-testnet', 'coinbase', 'hyperliquid',
  'okx', 'bybit', 'kraken', 'gate', 'bitfinex', 'bitstamp', 'kucoin', 'mexc',
  'bitget', 'htx', 'huobi', 'upbit', 'bithumb', 'gemini', 'poloniex', 'deribit',
  'bitmex', 'phemex', 'coinex', 'bingx', 'bitmart', 'lbank', 'whitebit',
  'cryptocom', 'crypto.com', 'ascendex', 'bitso', 'bitvavo', 'btcmarkets',
  'independentreserve', 'luno', 'valr', 'yellow', 'zb', 'probit', 'tidex',
  'latoken', 'digifinex', 'bigone', 'hitbtc', 'exmo', 'kuna', 'cex', 'bitflyer',
  'coincheck', 'zaif', 'btcturk', 'paribu', 'btse', 'bitrue', 'bitopro', 'max',
  'liquid', 'wavesexchange', 'dsx', 'coinfalcon', 'timex', 'tokocrypto', 'wazirx',
];

/**
 * 明确**不是**加密的 venue(本仓库里会出现的股票/ETF/期货/外汇源)。
 *
 * 未知 id 按「可能是长尾加密交易所」处理;只有这份清单里的 id 会被排除。
 * 加一个新的股票/期货源时把它补进来,否则 `BTCUSDT` 这种 ticker 会在它下面
 * 被认领。
 */
export const NON_CRYPTO_VENUES: readonly string[] = [
  'tencent', 'eastmoney', 'sse', 'szse', 'fmp', 'longbridge',
  'ibkr', 'futu', 'tiger', 'alpaca', 'polygon', 'yahoo', 'stooq', 'nasdaq',
  'nyse', 'amex', 'hkex', 'cme', 'cboe', 'ice', 'shfe', 'dce', 'czce', 'cffex',
  'ine', 'gfex', 'lme', 'forex', 'fx',
];

/**
 * 计价资产的候选后缀。
 *
 * 顺序**必须**按长度降序:否则 `BTCUSDC` 会先命中 `USD`,被切成 `BTCU`。
 * 这里只放加密交易对里真正会出现在 ticker 尾部的资产。
 */
export const QUOTE_ASSETS: readonly string[] = [
  'FDUSD', 'PYUSD', 'USDD', 'USDE', 'USDP', 'USDT', 'USDC', 'BUSD', 'TUSD',
  'IDRT', 'BIDR', 'EURC',
  'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'CNY', 'HKD', 'SGD',
  'KRW', 'INR', 'RUB', 'BRL', 'TRY', 'ZAR', 'NGN', 'UAH', 'PLN', 'RON',
  'MXN', 'CZK', 'ARS', 'MYR', 'THB', 'VND', 'AED', 'SAR',
  'BTC', 'ETH', 'BNB', 'SOL', 'XRP', 'DOGE', 'ADA', 'TRX', 'AVAX', 'DOT',
  'MATIC', 'LTC', 'BCH', 'LINK', 'DAI',
];
