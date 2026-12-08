// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 偏好的运行时单一真源(双半共享)。
 *
 * host 的 schemastery 字段名只能逐个写出来,所以「与客户端字段一致」不靠眼睛,
 * 靠 `tests/host/config.spec.ts` 逐项比对。
 *
 * 组合结构由 `portfolios` 订阅按成交/写入推送；现价由 `quotes` 订阅推送。
 * 这里没有刷新节奏：页面不可见时两条订阅都会退订。
 *
 * @module dsh-invest-asset/shared/prefs
 */

/** 资产页的两个切片维度。 */
export type AssetSlice = 'account' | 'strategy';

/** 排版密度。 */
export type AssetDensity = 'compact' | 'comfortable';

/** 偏好。 */
export interface AssetPrefs {
  readonly density: AssetDensity;
  readonly defaultSlice: AssetSlice;
  readonly showReconciliation: boolean;
}

/** 字段名与顺序。 */
export const PREF_FIELDS = ['density', 'defaultSlice', 'showReconciliation'] as const;

/** 默认值。 */
export const DEFAULT_PREFS: AssetPrefs = {
  density: 'comfortable',
  defaultSlice: 'account',
  showReconciliation: true,
};
