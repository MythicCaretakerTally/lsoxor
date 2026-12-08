/**
 * CoinGecko provider 的身份与出厂参数。
 *
 * 这些字符串同时出现在注册表 id、请求 URL、诊断前缀与产物自检里;只留一份字面量。
 *
 * @module dsh-invest-provider-coingecko/shared/descriptor
 */

/**
 * venue / manifest id。
 *
 * 币种资料服务的是「任意加密 venue 上的这个币」,没有自己的市场轴,所以它是一份
 * `markets: []` 的 detail-only manifest。manifest id 不能带冒号(冒号留给
 * `<manifest.id>:detail` 的 provider 投影)。
 */
export const VENUE_ID = 'coingecko';

/** 详情 provider 的展示名(双语);manifest 的 display 也用它。 */
export const DETAIL_LABEL = { zh: 'CoinGecko', en: 'CoinGecko' } as const;

/** manifest 的一句话说明(设置页的插件数据源列表读它)。 */
export const VENUE_DESCRIPTION = {
  zh: '加密币种资料(CoinGecko):概况、简介、市场行情与相关链接',
  en: 'Crypto coin profiles from CoinGecko: overview, description, market data and links',
} as const;

/**
 * 同一 section 多 provider 时的排序(小的先)。
 *
 * 40 是契约固定值。加密币种资料与公司 F10 不会同时命中同一标的,所以这个数字
 * 不承担「谁覆盖谁」的语义;它只保证同一 section 的候选顺序稳定。
 */
export const DETAIL_PRIORITY = 40;

/** 插件的 loader 名(诊断/日志前缀都用它)。 */
export const PLUGIN_NAME = 'dsh-invest-provider-coingecko';

/** 诊断前缀。 */
export const LOG_PREFIX = `[${PLUGIN_NAME}]`;

/** CoinGecko 公共 API 的 origin。 */
export const API_BASE = 'https://api.coingecko.com';

/** 币种搜索路径。 */
export const SEARCH_PATH = '/api/v3/search';

/** 币种资料路径(后面拼 `<id>`)。 */
export const COINS_PATH = '/api/v3/coins';

/** 全球市场总览路径。 */
export const GLOBAL_PATH = '/api/v3/global';

/** 市值榜路径(行情页「加密货币」分类的前 N 个币)。 */
export const MARKETS_PATH = '/api/v3/coins/markets';

/**
 * 币种资料的查询串。
 *
 * 全部显式关掉不需要的面:localization / tickers / community / developer /
 * sparkline 都会让响应变大、变慢,而面板只用 overview / description / market /
 * links。`market_data=true` 是市场行情段的唯一来源。
 */
export const COIN_QUERY = 'localization=false&tickers=false&market_data=true'
  + '&community_data=false&developer_data=false&sparkline=false';

/** 配置里 `apiKeyEnv` 的默认值 —— 是**引用名**,不是值。 */
export const DEFAULT_API_KEY_ENV = 'COINGECKO_API_KEY';

/** Key 在请求头里的名字:CoinGecko 的 demo 端点认这一个。 */
export const API_KEY_HEADER = 'x-cg-demo-api-key';

/**
 * 公共端点要求带一个像样的 UA。
 *
 * 不带时会拿到 Cloudflare 的 **403**（不是 429）：本机实测 Node 默认 UA 能过，但
 * 宿主出站口（走本机代理）不带 UA 就被挡。所以显式声明，两个面共用。
 */
export const REQUEST_HEADERS = {
  'user-agent': 'dsh-invest-provider-coingecko/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)',
  accept: 'application/json',
} as const;

/**
 * 搜索/资料缓存的有效期。
 *
 * 公共端点按 IP 限速(免费档约 10–30 次/分钟,且会 429),而详情面板切 tab、
 * 重开面板都会重复读同一只币。10 分钟足够覆盖一次浏览,又不会让新币/改名
 * 在界面里长期缺席。
 */

/**
 * 日志里的凭据来源:只报「从哪来」,永不回显值 —— 日志会被用户贴进 issue。
 */
export function credentialSourceLabel(
  config: { readonly literalApiKey?: string; readonly credentialRef: string },
): string {
  return config.literalApiKey === undefined
    ? `凭据/环境 ${config.credentialRef === '' ? '(未配置)' : config.credentialRef}`
    : '配置明文 apiKey';
}
