// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 国家统计局「数据发布」栏目的通用常量。
 *
 * 三个 dataset（PMI / CPI / PPI）都走同一条链路：列表页 → 文章页。把主机、列表地址、
 * UA 与刷新节奏放这里，避免每个 topic 各抄一份 —— 抄第二遍时总会漏改一处。
 *
 * @module dsh-invest-provider-nbs/shared/nbs
 */

/** 上游主机。 */
export const NBS_BASE = 'https://www.stats.gov.cn';

/** 「数据发布」列表页。第一页只留最近 8 条。 */
export const NBS_RELEASES_URL = `${NBS_BASE}/sj/zxfb/`;

/**
 * 列表第二页（15 条，覆盖约三周）。
 *
 * 第一页只有 8 条：CPI 与 PPI 通常同一天发布，先发的那个会把另一个挤到第二页；
 * 两页足以跨过一个月。
 */
export const NBS_RELEASES_PAGE2_URL = `${NBS_BASE}/sj/zxfb/index_1.html`;

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-nbs/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 月度数据一天至多更新一次；6 小时下限。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 列表页与文章页一个月才变一次；缓存一天，避免反复拉几十 KB 的 HTML。 */
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
