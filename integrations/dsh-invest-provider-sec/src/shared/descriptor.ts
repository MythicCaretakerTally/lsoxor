// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * SEC EDGAR 源的身份与出厂参数。
 *
 * 这些字符串同时出现在注册表 id、请求 URL、诊断前缀与产物自检里；只留一份字面量。
 *
 * @module dsh-invest-provider-sec/shared/descriptor
 */

/**
 * venue / manifest id。
 *
 * 公告与公司概况服务的是「美股 venue 上的这只票」，自己没有市场轴，所以是一份
 * `markets: []` 的 detail-only manifest。manifest id 不能带冒号 —— 冒号留给
 * `<manifest.id>:detail` 的 provider 投影。
 */
export const VENUE_ID = 'sec';

/** 详情 provider 的展示名（双语）；manifest 的 display 也用它。 */
export const DETAIL_LABEL = { zh: 'SEC EDGAR', en: 'SEC EDGAR' } as const;

/** manifest 的一句话说明（设置页的插件数据源列表读它）。 */
export const VENUE_DESCRIPTION = {
  zh: '美股上市公司公告（SEC EDGAR）与公司概况；XBRL 财务指标走 dataset',
  en: 'US listed-company filings (SEC EDGAR) and company overview; XBRL concepts via dataset',
} as const;

/** 插件的 loader 名（诊断/日志前缀都用它）。 */
export const PLUGIN_NAME = 'dsh-invest-provider-sec';

/** 诊断前缀。 */
export const LOG_PREFIX = `[${PLUGIN_NAME}]`;

/** 条目上的媒体名。 */
export const NEWS_SOURCE = 'SEC EDGAR';

/**
 * 出站 UA。
 *
 * SEC 的公平访问策略要求 UA 里带**联系方式**。本机实测：UA 带 URL（`+https://…`）
 * 会被回 403，带邮箱才 200。所以这里固定成邮箱，别加链接。
 */
export const USER_AGENT = 'dsh-invest-provider-sec/0.1 (support@dsh-invest.com)';

/** 三个端点共用的请求头。 */
export const REQUEST_HEADERS = {
  'user-agent': USER_AGENT,
  accept: 'application/json',
} as const;

/** 公司申报索引（`CIK{cik10}.json`，实测 165 KB / 1008 条 recent）。 */
export const SUBMISSIONS_BASE = 'https://data.sec.gov/submissions';

/** ticker → CIK 映射表（实测 796 KB）。 */
export const CIK_MAP_URL = 'https://www.sec.gov/files/company_tickers.json';

/** 映射表的进程内有效期：它是静态清单，一天一次足够。 */
export const CIK_MAP_TTL_MS = 24 * 3_600_000;

/** 单指标 XBRL（实测 `NetIncomeLoss` 51 KB / `Revenues` 2.2 KB）。 */
export const XBRL_BASE = 'https://data.sec.gov/api/xbrl/companyconcept';

/** 申报原文归档。 */
export const ARCHIVES_BASE = 'https://www.sec.gov/Archives/edgar/data';

/**
 * 认哪些 venue：美股行情源白名单。
 *
 * 详情 provider 没有自己的市场轴，`accepts` 比对的是**目标标的的 venue**。
 * 白名单放在包里而不是读核心的 venue 注册表：后置会引入一次跨包读取，而详情
 * 认领本来就该由 provider 自己声明。
 */
export const US_VENUES: ReadonlySet<string> = new Set([
  'fmp',
  'fmp-1d',
  'yahoo.us',
  'polygon',
  'twelvedata',
  'alpaca',
  'tiingo',
]);

/**
 * ticker 形状：大写字母 / 数字 / `.` / `-`，1–10 位。
 *
 * 含 `.`/`-` 是为了 `BRK.B`、`BF-B` 这类共享类代码。查询时先 trim + 转大写，
 * 所以小写输入也能命中。
 */
export const TICKER_PATTERN = /^[A-Z0-9][A-Z0-9.-]{0,9}$/;

/**
 * 同一 section 多个 provider 时的排序。
 *
 * 排在东财 F10（100）之后：`profile` 是**合并**语义，主来源仍是 F10，本源的
 * 「公司概况」追加在后面。公告 section 只有本包一家，不受这个数字影响。
 */
export const PRIORITY = 120;

/** 公告每页缺省条数。 */
export const DEFAULT_LIMIT = 20;

/** 公告每页上限。 */
export const MAX_LIMIT = 100;
