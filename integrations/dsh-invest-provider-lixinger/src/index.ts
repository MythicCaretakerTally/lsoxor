// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半入口：把理杏仁的指数跟踪基金注册成 dataset，并挂一张 Token 配置卡片。
 *
 * 没有 venue、没有路由、没有客户端半：核心不认识理杏仁，指数详情页的「相关 ETF」
 * tab 在 dsh-invest-market 里按 dataset id 订阅。注册失败只让这个源缺席，不阻断
 * 宿主启动（结构错误记一条可检索日志）。
 *
 * @module dsh-invest-provider-lixinger
 */

import type { InvestHostCtx, InvestLogger } from 'dsh-invest';
import { lixingerDatasetProviders } from './host/datasets.ts';
import { resolveToken } from './host/auth.ts';
import { registerProviderConfig } from './host/provider-config.ts';
import { lixingerManifest } from './shared/manifest.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-lixinger';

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
      return ctx.invest.provideDatasets(lixingerDatasetProviders({
        credentials: () => ctx.invest.credentials,
      }));
    } catch (error) {
      warn(`注册理杏仁 dataset 失败，源将缺席：${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }, 'dsh-invest-provider-lixinger:datasets');
  // 详情面：公告只服务 A 股，用 detail-only manifest 接入，不新增 venue 的市场轴。
  if (typeof ctx.invest.provideVenues === 'function') {
    ctx.effect(() => {
      try {
        return ctx.invest.provideVenues([lixingerManifest({
          credentials: () => ctx.invest.credentials,
        })]);
      } catch (error) {
        warn(`注册理杏仁详情切面失败，公告第二源将缺席：${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    }, 'dsh-invest-provider-lixinger:detail-venue');
  }
  /*
   * 场景自荐：指数估值卡片用 `market:index-valuation`。`available` 让核心在选源前
   * 就知道 Token 有没有配 —— 全部候选都缺时返回 unconfigured，卡片默认隐藏，
   * 而不是先打一次上游、把「没配置」记成 provider 失败。
   */
  if (typeof ctx.invest.provideSceneBinding === 'function') {
    ctx.effect(() => {
      try {
        return ctx.invest.provideSceneBinding!({
          scene: 'market:index-valuation',
          sceneVersion: 1,
          source: 'lixinger:index-fundamental',
          plugin: name,
          available: async () => (await resolveToken({
            credentials: () => ctx.invest.credentials,
          })) !== undefined,
        });
      } catch (error) {
        warn(`注册指数估值场景绑定失败：${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    }, 'dsh-invest-provider-lixinger:scene');

    // 详情页成分股：理杏仁是最后一家（需要 Token）。它的行只有代码与名称，没有交易所/权重，
    // 场景校验按宽松字段接受。
    ctx.effect(() => {
      try {
        return ctx.invest.provideSceneBinding!({
          scene: 'instrument:index-constituents',
          sceneVersion: 1,
          source: 'lixinger:index-constituents',
          plugin: name,
          available: async () => (await resolveToken({
            credentials: () => ctx.invest.credentials,
          })) !== undefined,
          supports: ({ params }) => {
            if (typeof params !== 'object' || params === null) return false;
            const index = (params as { readonly index?: unknown }).index;
            return typeof index === 'string' && /^\d{6}$/u.test(index);
          },
        });
      } catch (error) {
        warn(`注册成分股场景绑定失败：${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    }, 'dsh-invest-provider-lixinger:scene-constituents');

    // 详情页里原先直连理杏仁的五条：单源也走场景，缺 Token 时让核心记 unconfigured。
    const singleSourceScenes = [
      { scene: 'instrument:fund-profile', source: 'lixinger:fund-profile' },
      { scene: 'instrument:fund-net-value', source: 'lixinger:fund-net-value' },
      { scene: 'instrument:tracking-fund', source: 'lixinger:tracking-fund' },
      { scene: 'instrument:company-equity-change', source: 'lixinger:company-equity-change' },
      { scene: 'instrument:company-fundamental', source: 'lixinger:company-fundamental' },
    ] as const;
    for (const one of singleSourceScenes) {
      ctx.effect(() => {
        try {
          return ctx.invest.provideSceneBinding!({
            scene: one.scene,
            sceneVersion: 1,
            source: one.source,
            plugin: name,
            available: async () => (await resolveToken({
              credentials: () => ctx.invest.credentials,
            })) !== undefined,
          });
        } catch (error) {
          warn(`注册 ${one.scene} 场景绑定失败：${error instanceof Error ? error.message : String(error)}`);
          return undefined;
        }
      }, `lixinger:scene-${one.scene.split(':').at(-1)}`);
    }

    // 详情页「财务」「分红」：理杏仁是主源（字段最全），TuShare 只在失败时接。
    const detailScenes = [
      { scene: 'instrument:financials', source: 'lixinger:company-financials', label: 'lixinger:scene-financials' },
      { scene: 'instrument:dividend', source: 'lixinger:company-dividend', label: 'lixinger:scene-dividend' },
    ] as const;
    for (const one of detailScenes) {
      ctx.effect(() => {
        try {
          return ctx.invest.provideSceneBinding!({
            scene: one.scene,
            sceneVersion: 1,
            source: one.source,
            plugin: name,
            available: async () => (await resolveToken({
              credentials: () => ctx.invest.credentials,
            })) !== undefined,
          });
        } catch (error) {
          warn(`注册 ${one.scene} 场景绑定失败：${error instanceof Error ? error.message : String(error)}`);
          return undefined;
        }
      }, one.label);
    }
  }
  registerProviderConfig(ctx, warn);
}
