// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `nbs:pmi` 的身份、上游地址与载荷契约（纯常量与类型）。
 *
 * 采购经理指数是**月频横截面**：一个月一组指数，没有标的与周期轴，所以走 dataset
 * 而不是 venue。上游只有「数据发布」栏目里的 HTML 文章，没有 API。
 *
 * @module dsh-invest-provider-nbs/shared/pmi
 */

/** 最新一期中国采购经理指数。 */
export const PMI_DATASET = 'nbs:pmi';

/** 主机、列表地址与刷新节奏和 CPI / PPI 共用，定义在 `nbs.ts`；这里再导出一次保持旧入口。 */
export {
  NBS_BASE,
  NBS_RELEASES_URL,
  NBS_RELEASES_PAGE2_URL,
  USER_AGENT,
  MIN_INTERVAL_MS,
  CACHE_TTL_MS,
} from './nbs.ts';

/** 列表条目的判据：标题里有「采购经理指数」。 */
export const PMI_TITLE_KEYWORD = '采购经理指数';

/** 最新一期 PMI 载荷。 */
export interface PmiPayload {
  /** 统计的是哪个月 `YYYY-MM`（发布月通常是次月或当月底）。 */
  readonly period: string;
  /** 制造业采购经理指数（%）。 */
  readonly manufacturing: number;
  /** 非制造业商务活动指数（%）。 */
  readonly nonManufacturing: number;
  /** 综合 PMI 产出指数（%）。 */
  readonly composite: number;
  /** 大型企业 PMI（%）；分档措辞解析不到时是 null，不编。 */
  readonly large: number | null;
  /** 中型企业 PMI（%）。 */
  readonly medium: number | null;
  /** 小型企业 PMI（%）。 */
  readonly small: number | null;
  /** 文章地址，界面标注来源用。 */
  readonly sourceUrl: string;
}
