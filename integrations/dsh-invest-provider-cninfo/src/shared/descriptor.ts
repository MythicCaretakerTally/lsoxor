// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 巨潮资讯源的身份与出厂参数。
 *
 * 这些字符串同时出现在三处:注册表 id、诊断日志前缀、README 里的示例。
 * 只留一份字面量。
 *
 * @module dsh-invest-provider-cninfo/shared/descriptor
 */

/**
 * venue / manifest id。
 *
 * 公告源没有自己的市场轴(它服务所有 A 股 venue),所以是一份 `markets: []` 的
 * detail-only manifest。id 不能带冒号 —— 冒号留给 `<manifest.id>:detail` 的投影。
 */
export const VENUE_ID = 'cninfo';

/** manifest 的一句话说明(设置页的插件数据源列表读它)。 */
export const VENUE_DESCRIPTION = {
  zh: '沪深京上市公司公告(巨潮资讯),按代码查历史披露',
  en: 'Listed-company filings from CNINFO (Shanghai/Shenzhen/Beijing), by ticker',
} as const;

/** 插件的 loader 名(诊断/日志前缀都用它)。 */
export const PLUGIN_NAME = 'dsh-invest-provider-cninfo';

/** 诊断前缀。 */
export const LOG_PREFIX = `[${PLUGIN_NAME}]`;

/** 详情面板「来源」处显示的名字。 */
export const DETAIL_LABEL = { zh: '巨潮资讯', en: 'CNINFO' } as const;

/** 条目上的媒体名。 */
export const NEWS_SOURCE = '巨潮资讯';

/**
 * 出站 UA。
 *
 * 上游对没有 UA 的请求更容易风控;这里不是伪装浏览器,只是给运维一个能认出来的标识。
 */
export const USER_AGENT = 'dsh-invest-provider-cninfo/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 股票 → 巨潮 orgId 的映射表(约 6200 条,进程内缓存一次)。 */
export const ORG_MAP_URL = 'https://www.cninfo.com.cn/new/data/szse_stock.json';

/** 公告检索端点(表单 POST)。 */
export const QUERY_URL = 'https://www.cninfo.com.cn/new/hisAnnouncement/query';

/** 公告详情页(没有 PDF 直链时的退路)。 */
export const DETAIL_PAGE = 'https://www.cninfo.com.cn/new/disclosure/detail';

/** PDF 附件站。 */
export const STATIC_BASE = 'https://static.cninfo.com.cn';

/** 互动易：按代码查公司 `secid`。 */
export const IRM_LOOKUP_URL = 'https://irm.cninfo.com.cn/newircs/index/queryKeyboardInfo';

/** 互动易：问答列表。 */
export const IRM_QUERY_URL = 'https://irm.cninfo.com.cn/newircs/company/question';

/** 简况里最多显示几条问答（一屏文档，不是列表页）。 */
export const IRM_ROWS = 6;

/**
 * 同一 section 多个 provider 时的排序。
 *
 * **排在东财(100)之后**：`profile` 是合并语义，主来源取优先级最高的那个 ——
 * 如果本包排到 100 之前，个股的「简况」标题会变成「投资者互动」、F10 反而跟在
 * 后面。公告 section 只有本包一家，不受这个数字影响。
 */
export const PRIORITY = 120;

/** 面板每页 20 条。 */
export const DEFAULT_LIMIT = 20;

/** 核心详情路由的 limit 上限。 */
export const MAX_LIMIT = 50;

/**
 * 认哪些标的:沪深京个股。
 *
 * 基金/ETF(5/15/16/18)不在 orgId 映射里,收进来只会换来一次查不到的往返;
 * 指数没有公告。北交所 920 号段与老号段(4/8)都在表内(巨潮覆盖沪深京)。
 */
export const STOCK_CODE = /^(?:0|3|6|4|8|92)\d{4,5}$/;
