// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 上交所 ETF 源的身份与出厂参数。
 *
 * 这些字符串同时出现在三处:注册表 id、`/data/:venue/bars` 的 venue、
 * 图表标的 `SSE` 的前半段。只留一份字面量。
 *
 * 两个端点都是 `http://`:上交所的公开行情接口在明文端口上应答,而宿主的出站代理
 * 只支持 `http://` 目标(见核心 `host/feed/proxy.ts` 的 CONNECT 隧道)—— 换成
 * https 会让「用户开了代理」这条路径失效。
 *
 * @module dsh-invest-provider-sse/shared/descriptor
 */

/** 注册表 / venue id。不能带连字符:Vela 的 provider 段只认 `[A-Za-z0-9_.]`。 */
export const SOURCE_ID = 'sse';

/** 设置页显示名(双语)。 */
export const SOURCE_LABEL = { zh: '上交所 ETF', en: 'SSE ETFs' } as const;

/** 一句话说明(设置页的插件数据源列表读它)。 */
export const SOURCE_DESCRIPTION = {
  zh: '上交所 ETF 目录 + 5 分钟(当日)/日线(周/月由日线聚合)',
  en: 'SSE ETF catalog + current-day 5m bars and daily bars (weekly/monthly aggregated from daily)',
} as const;

/**
 * 单次能返回的根数上限。
 *
 * 上游一次就回整段历史(实测 510050 回 5271 根),本包再按窗口裁;5000 与核心
 * 传输层的上限对齐(见 `host/feed/index.ts` 的 `MAX_LIMIT`),不是上游的限制。
 */
export const MAX_LIMIT = 5000;

/** K 线端点 origin(与目录不是同一台主机,别合并)。 */
export const KLINE_BASE = 'http://yunhq.sse.com.cn:32041';

/** 目录端点 origin。 */
export const CATALOG_BASE = 'http://query.sse.com.cn';

/** 目录的 SQL 语句 id:上交所「ETF 基金列表」。 */
export const CATALOG_SQL_ID = 'COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L';

/**
 * 两个端点都要 Referer。
 *
 * 实测(2026-11-02):目录端点**不带** Referer 时回 200 + `({"jsonCallBack":"null",
 * "success":"false",...})` —— 外面包了一层括号,不是 JSON,核心的 `fetchJson`
 * 只能拿到 `body: undefined`;带上 `http://www.sse.com.cn/` 才是纯 JSON。K 线端点
 * 不带 Referer 也能回,但它与目录是同一站点前端的两个接口,统一带上不增加成本。
 */
export const REFERER = 'http://www.sse.com.cn/';
