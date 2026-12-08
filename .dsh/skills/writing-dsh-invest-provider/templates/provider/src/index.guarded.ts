// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 带 logger 与失败降级的变体 —— 需要「注册失败只让这个源缺席」时用它替换 index.ts。
 *
 * 与极小版的区别只有三处：① 结构化取 `ctx.logger`（核心不保证它存在，所以本地留
 * console 后备）；② 注册包 try/catch，形状错误响亮地记一条，而不是炸宿主启动链；
 * ③ 用 `warn` 报告「注册了什么」。
 *
 * 用法：删掉 index.ts，把这个文件改名为 index.ts（构建入口是 `src/index.ts`）。
 */
import type { InvestHostCtx } from 'dsh-invest';
import type { InvestLogger } from 'dsh-invest';
import { slugManifests } from './shared/manifest.ts';

export const name = 'dsh-invest-provider-__slug__';
export const inject = ['invest'];

/** 宿主 logger 的结构探测；没有就退回 console（子插件不 value-import 核心的 logger）。 */
function loggerOf(ctx: InvestHostCtx): (message: string) => void {
  const holder = ctx as unknown as {
    logger?: (ns: string) => Partial<InvestLogger> & { warn?: (m: string) => void };
  };
  const logger = holder.logger?.('dsh-invest-provider-__slug__');
  const warn = logger?.warn;
  return (message) => {
    if (typeof warn === 'function') warn.call(logger, message);
    else (globalThis as { console?: { warn(line: string): void } }).console?.warn(message);
  };
}

export function apply(ctx: InvestHostCtx): void {
  const warn = loggerOf(ctx);
  ctx.effect(() => {
    try {
      return ctx.invest.provideVenues(slugManifests());
    } catch (error) {
      /*
       * manifest 形状错误是作者错误，要响亮；但它不该炸掉整个宿主启动链。
       * 这里记一条可检索的日志并让这个源缺席。
       */
      warn(`dsh-invest-provider-__slug__: 注册失败，源将缺席：${String(error)}`);
      return undefined;
    }
  }, '__slug__:venues');
}
