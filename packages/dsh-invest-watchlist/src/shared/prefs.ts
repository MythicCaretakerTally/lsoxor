// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 偏好的运行时单一真源(双半共享)。
 *
 * host 的 schemastery 字段名只能逐个写出来,所以「与客户端字段一致」不靠眼睛,
 * 靠 `tests/host/config.spec.ts` 逐项比对。这里没有刷新档位:只有一个
 * `refreshSec`(默认 5),不是 demo 的 1/4/10/暂停。
 *
 * 0.5.0 起它的语义是**节流下限**而不是轮询间隔:有 `ctx.invest.quotes` 时由宿主
 * 按这个下限推送(宿主不会更快);只有旧核心/没有 socket 载体时才退回本页轮询。
 * 值域与存储不变。
 *
 * @module dsh-invest-watchlist/shared/prefs
 */

/** 偏好。 */
export interface WatchlistPrefs {
  readonly refreshSec: number;
  readonly density: 'compact' | 'comfortable';
  readonly colorScheme: 'cn' | 'intl';
  readonly defaultGroup: string;
}

/** 字段名与顺序。 */
export const PREF_FIELDS = ['refreshSec', 'density', 'colorScheme', 'defaultGroup'] as const;

/** 默认值。 */
export const DEFAULT_PREFS: WatchlistPrefs = {
  refreshSec: 5,
  density: 'comfortable',
  colorScheme: 'cn',
  defaultGroup: '',
};

/** 刷新间隔的上下限。 */
export const REFRESH_SEC_MIN = 1;
export const REFRESH_SEC_MAX = 300;
