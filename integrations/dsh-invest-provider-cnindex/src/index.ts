// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半入口：注册中证/国证官方指数 dataset。
 *
 * 没有 venue、没有路由、没有凭据；只把两份官方文件翻译成 dataset。注册失败只
 * 让这个源缺席，不阻断宿主启动（结构错误记一条可检索日志）。
 *
 * @module dsh-invest-provider-cnindex
 */

import type { InvestHostCtx, InvestLogger } from 'dsh-invest';
import { cnindexDatasetProviders } from './host/datasets.ts';
import { INDEX_VALUATION_DATASET } from './shared/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-cnindex';

/** 静态 inject：`invest` 是唯一必需的注册面。 */
export const inject = ['invest'];

/** 取宿主 logger；没有就退回 console（子插件不 value-import 核心 logger）。 */
function warnOf(ctx: InvestHostCtx): (message: string) => void {
  const holder = ctx as unknown as {
    logger?: (ns: string) => Partial<InvestLogger> & { warn?: (m: string) => void };
  };
  const logger = holder.logger?.(name);
  const warn = logger?.warn;
  return (message) => {
    if (typeof warn === 'function') warn.call(logger, message);
    else console.warn(`[${name}] ${message}`);
  };
}

/**
 * 插件入口。
 * @param ctx - 宿主上下文。
 */
export function apply(ctx: InvestHostCtx): void {
  const warn = warnOf(ctx);
  ctx.effect(() => {
    try {
      // 带 `plugin`：`/provider-status` 与插件页按它把这个包归到那几份官方文件上。
      return ctx.invest.provideDatasets(
        cnindexDatasetProviders().map((provider) => ({ ...provider, plugin: name })),
      );
    } catch (error) {
      warn(`注册官方指数 dataset 失败，源将缺席：${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }, 'dsh-invest-provider-cnindex:datasets');
  /*
   * 场景自荐：`market:index-valuation` 的官方兜底。官方文件不需要凭据，所以没有
   * `available`；只覆盖 A 股 6 位指数（`supports`），港/美股仍由理杏仁单独供。
   */
  if (typeof ctx.invest.provideSceneBinding === 'function') {
    ctx.effect(() => {
      try {
        return ctx.invest.provideSceneBinding!({
          scene: 'market:index-valuation',
          sceneVersion: 1,
          source: INDEX_VALUATION_DATASET,
          plugin: name,
          supports: ({ params }) => {
            if (typeof params !== 'object' || params === null) return false;
            const record = params as { readonly market?: unknown; readonly index?: unknown };
            return record.market === 'cn'
              && typeof record.index === 'string'
              && /^\d{6}$/u.test(record.index);
          },
        });
      } catch (error) {
        warn(`注册指数估值场景绑定失败：${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    }, 'dsh-invest-provider-cnindex:scene');

    // 详情页成分股：官方文件只覆盖自己的号段，找不到时上游 404 折 not-covered，核心换下一家。
    ctx.effect(() => {
      const disposers: Array<() => void> = [];
      for (const source of ['cnindex:csi-constituents', 'cnindex:cni-constituents']) {
        try {
          const dispose = ctx.invest.provideSceneBinding!({
            scene: 'instrument:index-constituents',
            sceneVersion: 1,
            source,
            plugin: name,
            supports: ({ params }) => {
              if (typeof params !== 'object' || params === null) return false;
              const index = (params as { readonly index?: unknown }).index;
              return typeof index === 'string' && /^\d{6}$/u.test(index);
            },
          });
          if (typeof dispose === 'function') disposers.push(dispose);
        } catch (error) {
          warn(`注册成分股场景绑定失败（${source}）：${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return () => {
        for (const dispose of disposers.reverse()) dispose();
      };
    }, 'dsh-invest-provider-cnindex:scene-constituents');
  }
}
