// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 深交所 ETF 源的身份与出厂参数。
 *
 * 这些字符串同时出现在三处:注册表 id、`/data/:venue/bars` 的 venue、
 * 图表标的 `SZSE` 的前半段。只留一份字面量。
 *
 * 端点用 `http://`(明文):深交所的公开行情接口在这个协议上应答(实测 200),
 * 换成 https 没有收益,反而给用户的代理链路多一层 TLS 信任配置。
 *
 * @module dsh-invest-provider-szse/shared/descriptor
 */

/** 注册表 / venue id。不能带连字符:Vela 的 provider 段只认 `[A-Za-z0-9_.]`。 */
export const SOURCE_ID = 'szse';

/** 设置页显示名(双语)。 */
export const SOURCE_LABEL = { zh: '深交所 ETF', en: 'SZSE ETFs' } as const;

/** 一句话说明(设置页的插件数据源列表读它)。 */
export const SOURCE_DESCRIPTION = {
  zh: '深交所 ETF 目录 + 日线(周/月由日线聚合)',
  en: 'SZSE ETF catalog + daily bars (weekly/monthly aggregated from daily)',
} as const;

/**
 * 调用方一次能拿到的根数上限。
 *
 * 上游回的是一段固定深度的历史(实测 159915 回 201 根,2025-12-30 起),本包按
 * 它裁剪;上限与「实际能交付多少」对齐,避免调用方以为还能取更多。
 */
export const MAX_LIMIT = 500;

/** 深交所站点 origin(目录与 K 线同一台主机)。 */
export const SITE_BASE = 'http://www.szse.cn';

/**
 * 目录报表 id:深交所「ETF列表」(实测 `metadata.name === 'ETF列表'`)。
 *
 * 同一个 CATALOGID 的响应里还有第二个页签(`tab2` =「ETFs最新净值列表」,
 * 列为 `fund_code` / `nav_per_share`),所以解析必须按 `metadata.tabkey` 选 `tab1`,
 * 不能假定「数组里的每一段都是 ETF 列表」。
 */
export const CATALOG_ID = '1945';

/**
 * 目录一页的条数(上游 `metadata.pagesize`)。
 *
 * 实测 770 条 / 77 页;页宽由服务端给,请求里只带 `PAGENO`。解析时优先用响应里
 * 的 `pagesize`,这个常量只是它缺席时的兜底。
 */
export const CATALOG_PAGE_SIZE = 10;

/**
 * 分页上限。
 *
 * 按实测 770 条 / 每页 10 条需要 77 页,这里留出增长余量;它只防「上游的
 * recordcount 恒缺席 + 永远回满页」时的死循环,不是正常停止条件。
 */
export const CATALOG_MAX_PAGES = 200;

/**
 * 目录请求带的 Referer。
 *
 * 实测不带它也能得到 200,所以它不是门槛;带上只是因为报表接口本来就从
 * `www.szse.cn/` 的页面里发出。抓 77 页时它也不能治 502 —— 那个头与限流
 * 没有因果关系(带 Referer 时同样连续多页 502)。
 */
export const REFERER = 'http://www.szse.cn/';

/** K 线端点:深市(`marketId=2` 对同一只 ETF 实测回 `code:-1`,只有 1 可用)。 */
export const KLINE_MARKET_ID = 1;

/** K 线周期号:32 = 日线(实测 33/34 是周/月、31 回空数组,本包不用它们)。 */
export const KLINE_CYCLE_DAILY = 32;
