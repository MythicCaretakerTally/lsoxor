// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半入口(最小):本插件没有 host 能力 —— 页签数据来自执行会话的 API 视图,
 * 浏览器半只注册一个页签。这里保留一个空 `apply`,让 loader 有一行可挂。
 *
 * @module dsh-invest-executor-context
 */

/** 插件名(宿主 loader 诊断用)。 */
export const name = 'dsh-invest-executor-context';

/**
 * 插件入口。
 * @param ctx - 宿主上下文(当前不需要)。
 */
export function apply(ctx: { effect?: (fn: () => void, label?: string) => void }): void {
  if (typeof ctx.effect === 'function') ctx.effect(() => undefined, 'dsh-invest-executor-context: lifecycle');
}
