/**
 * host 半的入口配置:loader 行 `config:` 与 Plugins 页表单的同一份 schema。
 *
 * 字段全是偏好,所以全部 `.volatile()`(在线改不重挂)+ `.loose()`(过期值降级为
 * 默认,而不是让 entry 加载失败)。`.volatile()` 解析出来是 `Volatile` 引用,
 * 读当前值必须 `get()` —— 见 `currentValue`。
 *
 * **没有 1 Hz / 4 Hz / 10 Hz / 暂停**:刷新只有一个 `refreshSec`(默认 5)。
 *
 * @module dsh-invest-watchlist/config
 */

import z from '@deepseek-ai/schemastery';

import {
  DEFAULT_PREFS,
  REFRESH_SEC_MAX,
  REFRESH_SEC_MIN,
  type WatchlistPrefs,
} from './shared/prefs.ts';

export { DEFAULT_PREFS, PREF_FIELDS, REFRESH_SEC_MAX, REFRESH_SEC_MIN, type WatchlistPrefs } from './shared/prefs.ts';

/**
 * 在宿主真的提供 `.volatile()` 时标上它(老 schemastery 上退化为不可在线编辑)。
 * @param field - 字段 schema。
 * @returns 标好(或原样)的 schema。
 */
export function volatileField<S extends z>(field: S): S {
  const volatile = (field as unknown as { volatile?: () => S }).volatile;
  return typeof volatile === 'function' ? volatile.call(field) : field;
}

/**
 * 入口配置 schema。
 *
 * 字段逐个写出来(schemastery 要字面量字典);「与默认偏好一致」由
 * `tests/host/config.spec.ts` 逐项比对来守。
 */
export const Config = z.object({
  refreshSec: volatileField(
    z.number().min(REFRESH_SEC_MIN).max(REFRESH_SEC_MAX).default(DEFAULT_PREFS.refreshSec).loose(),
  ),
  density: volatileField(
    z.union(['compact', 'comfortable'] as const).default(DEFAULT_PREFS.density).loose(),
  ),
  colorScheme: volatileField(
    z.union(['cn', 'intl'] as const).default(DEFAULT_PREFS.colorScheme).loose(),
  ),
  defaultGroup: volatileField(
    z.string().default(DEFAULT_PREFS.defaultGroup).loose(),
  ),
});

/** loader 行 `config:` 的形状(volatile 字段不是普通值)。 */
export type ConfigInput = Partial<Record<keyof WatchlistPrefs, unknown>>;

/**
 * 从配置里读一项的**当前值**。
 * @param field - 配置字段(可能是 Volatile 引用)。
 * @returns 当前值。
 */
export function currentValue(field: unknown): unknown {
  if (typeof field !== 'object' || field === null) return field;
  const get = (field as { get?: unknown }).get;
  if (typeof get !== 'function') return field;
  try {
    return (get as () => unknown).call(field);
  } catch {
    return undefined;
  }
}

/**
 * 把入口配置收窄成一份可用偏好。
 * @param config - 入口配置(可空)。
 * @returns 偏好。
 */
export function resolvePrefs(config: ConfigInput | undefined): WatchlistPrefs {
  const refreshSec = currentValue(config?.refreshSec);
  const density = currentValue(config?.density);
  const colorScheme = currentValue(config?.colorScheme);
  const defaultGroup = currentValue(config?.defaultGroup);
  return {
    refreshSec: typeof refreshSec === 'number' && Number.isFinite(refreshSec)
      && refreshSec >= REFRESH_SEC_MIN && refreshSec <= REFRESH_SEC_MAX
      ? Math.round(refreshSec)
      : DEFAULT_PREFS.refreshSec,
    density: density === 'compact' ? 'compact' : DEFAULT_PREFS.density,
    colorScheme: colorScheme === 'intl' ? 'intl' : DEFAULT_PREFS.colorScheme,
    defaultGroup: typeof defaultGroup === 'string' ? defaultGroup : DEFAULT_PREFS.defaultGroup,
  };
}
