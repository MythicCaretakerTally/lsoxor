// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 宿主/浏览器 context 的最小结构切面；只用于不 value-import 核心的类型。 */

/** 注入回调里的 context（只用 `get`/`effect`）。 */
export interface InjectedCtxLike {
  get(name: string): unknown;
  effect?(fn: () => (() => void) | void, label?: string): unknown;
}

/** context 的三项能力都可能缺失。 */
export interface CtxLike {
  get?(name: string): unknown;
  inject?(deps: readonly string[], fn: (injected: InjectedCtxLike) => void): unknown;
  effect?(fn: () => (() => void) | void, label?: string): unknown;
}
