// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * CoinDesk 资讯源的身份与出厂参数。
 *
 * 这些字符串同时出现在三处:注册表 id、README 的安装说明、e2e 的断言。只留一份
 * 字面量 —— 改包名时漏改另一处,表现是「注册成功但没有数据」。
 *
 * @module dsh-invest-provider-coindesk/shared/descriptor
 */

/** 插件的 loader 名(诊断/日志前缀都用它)。 */
export const PLUGIN_NAME = 'dsh-invest-provider-coindesk';

/** 诊断前缀。 */
export const LOG_PREFIX = `[${PLUGIN_NAME}]`;

/**
 * venue / manifest id。
 *
 * 资讯源没有市场轴(同一份 RSS 服务所有加密 venue),所以它是一份 `markets: []`
 * 的 detail-only manifest。manifest id 不能带冒号 —— 冒号留给
 * `<manifest.id>:detail` 的 provider 投影。
 */
export const VENUE_ID = 'coindesk';

/** 面板「来源」处显示的名字;manifest 的 display 也用它。 */
export const DETAIL_LABEL = { zh: 'CoinDesk', en: 'CoinDesk' } as const;

/** manifest 的一句话说明(设置页的插件数据源列表读它)。 */
export const VENUE_DESCRIPTION = {
  zh: 'CoinDesk 通用加密资讯(RSS),按标题里的币种过滤',
  en: 'CoinDesk general crypto news (RSS), filtered by the coin named in the headline',
} as const;

/**
 * 同 section 多 provider 时的排序。40 比 Binance(100)先,但晚于核心/其它
 * 更专的源;CoinDesk 是通用加密新闻,先用它,没有提到这只币时服务会继续回退
 * 到 Binance 公告 / The Block。
 */
export const DETAIL_PRIORITY = 40;

/**
 * CoinDesk 的 RSS 端点。
 *
 * 不带结尾斜杠是上游现在的规范形(带斜杠会 301 到它);宿主出站面会跟随重定向,
 * 所以这里直接用规范形,省一次往返。
 */
export const FEED_URL = 'https://www.coindesk.com/arc/outboundfeeds/rss';

/** `NewsItem.source` 的取值(面板按它显示媒体名)。 */
export const NEWS_SOURCE = 'CoinDesk';

/** 面板每页的缺省条数(与核心里其它 provider 一致)。 */
export const DEFAULT_NEWS_LIMIT = 20;

/** 详情契约的 `limit` 上限(与核心路由的 1–50 一致)。 */
export const MAX_NEWS_LIMIT = 50;

/** 摘要截断长度(契约要求「summary 200」)。 */
export const SUMMARY_MAX = 200;

/**
 * 出站请求的 UA。
 *
 * 上游对没有 UA 的请求更可能回 403;这里不是伪装浏览器,只是给运维一个能认出来
 * 的标识。
 */
export const USER_AGENT = 'dsh-invest-provider-coindesk/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';
