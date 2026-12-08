/**
 * 宿主契约的结构重述(纯类型)。
 *
 * 本包不 value-import 核心:页签注册面在 `dsh-invest-executor-ui`(跨 bundle
 * 共享同一张 globalThis 表),语言面则从 `ctx.inject(['locale'])` 里动态取。
 * @module dsh-invest-executor-context/client/types
 */

/** 语言面:只声明本包读到的三件事。 */
export interface LocaleFace {
  register(namespace: string, dicts: Record<string, Record<string, string>>): () => void;
  bind(namespace: string): (key: string, params?: Record<string, string | number>) => string;
  getSnapshot(): unknown;
  subscribe(listener: () => void): () => void;
}

/** 浏览器插件 context 的最小切面。 */
export interface ClientCtx {
  effect?(fn: () => (() => void) | void, label?: string): void;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
}
