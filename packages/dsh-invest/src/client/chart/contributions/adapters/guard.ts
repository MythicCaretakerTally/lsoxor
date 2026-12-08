// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件回调的失败隔离。
 *
 * 一条准则：**插件的异常不许冒到图表里**。`when` 抛错按 `false`（不显示），
 * `run` / `mount` 抛错留一条 warn，能上屏就再给一条 toast。参照的是一次真实事故：
 * 一个第三方插件的异常沿 React 提交冒泡，把整个侧栏换成了一条错误条。
 *
 * @module dsh-invest/client/chart/contributions/adapters/guard
 */

import { describeError } from '../../../../shared/errors.ts';

/**
 * 执行一段插件代码，失败时返回兜底值并告警。
 * @param label - 诊断里的定位（`<kind> <id>`）。
 * @param fn - 插件代码。
 * @param fallback - 失败时的返回值。
 * @param warn - 诊断出口。
 * @returns `fn()` 的结果，或兜底值。
 */
export function guard<T>(
  label: string,
  fn: () => T,
  fallback: T,
  warn: (message: string) => void,
): T {
  try {
    return fn();
  } catch (error) {
    warn(`${label}: ${describeError(error)}`);
    return fallback;
  }
}
