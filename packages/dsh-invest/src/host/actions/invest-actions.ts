// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把宿主动作注册表作为 `investActions` 服务提供出去。
 *
 * 与 `src/index.ts` 的 `provideExecutors` / `provideLakeVenues` 同一条纪律:
 * 没有 `ctx.provide`(替身宿主、更老的宿主)与已被提供(cordis 会抛)都只是告警
 * 并跳过。这条接缝缺席的后果是「插件少一个能力」,绝不能是「整个宿主起不来」。
 *
 * 注册表本身留在调用方手里:这里只负责提供,不负责造,也不负责清理 ——
 * 动作的 disposer 由注册它的插件持有。
 *
 * @module dsh-invest/host/actions/invest-actions
 */

import type { ActionRegistry } from '../../shared/actions/registry.ts';
import { describeError } from '../../shared/errors.ts';
import { createLogger, type InvestLogger } from '../../shared/log.ts';

/**
 * 宿主上下文里这一条接缝需要的唯一东西。
 *
 * 刻意不 import `src/index.ts` 私有的 `HostCtx`:那会把插件入口的整张类型图
 * 拖进一个只关心 `provide` 的模块,而 `provide` 的缺席(而不是别的字段)才是
 * 这里要处理的分支。
 */
interface CtxLike {
  provide?: (name: string, value: unknown) => void;
}

/**
 * 把宿主动作注册表提供出去;失败只告警。
 * @param ctx - 宿主上下文(只需 `provide`)。
 * @param registry - 刚建好的动作注册表。
 */
export function provideInvestActions(ctx: CtxLike, registry: ActionRegistry, log?: InvestLogger): void {
  const out = log ?? createLogger(undefined, 'dsh-invest');
  if (typeof ctx.provide !== 'function') {
    out.warn('ctx.provide 不可用,investActions 未提供(插件无法注册宿主动作)。');
    return;
  }
  try {
    ctx.provide('investActions', registry);
  } catch (error) {
    out.warn(`investActions 未提供(可能已被提供):${describeError(error)}`);
  }
}
