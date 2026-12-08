/**
 * 宿主半入口:把 CoinGecko 的币种资料与市值榜注册进核心。
 *
 * 两个面,彼此独立:
 *  · `detail 切面` —— detail-only manifest `coingecko`(投影成
 *    `coingecko:detail`),给加密标的的「简况」tab 提供币种概况 / 简介 /
 *    市场行情 / 相关链接。它没有市场轴,所以 `markets` 为空。
 *  · `dataset coingecko:top-coins` —— 行情页「加密货币」分类的市值榜(前 N 个币)。
 *    这是横截面数据,不是 venue,所以走 `provideDatasets`。
 *
 * 本模块**不** value-import 核心,也不被核心 import —— 两侧只共享类型契约。
 * 核心不认识 CoinGecko;缺了这个包,加密标的的简况 tab 只会显示 `not-covered`,
 * 行情页的加密货币榜也不会有数据。
 *
 * 与其它 provider 的差别是 **Key 可选**:不配就走公共端点(受免费额度限制),
 * 配了则作为 `x-cg-demo-api-key` 请求头发送。解析发生在每次请求,所以在线改
 * 引用名不需要重启;Key 本身不进 URL、不进日志。
 *
 * @module dsh-invest-provider-coingecko
 */

import { readConfig, type ConfigInput } from './config.ts';
import { createCoingeckoAuth } from './host/auth.ts';
import { coingeckoDatasets } from './host/datasets.ts';
import { registerProviderConfig } from './host/provider-config.ts';
import { credentialSourceLabel, LOG_PREFIX, PLUGIN_NAME, VENUE_ID } from './shared/descriptor.ts';
import { coingeckoManifest } from './shared/manifest.ts';
import { TOP_COINS_DATASET } from './shared/top-coins.ts';
import type { InvestHostCtx } from 'dsh-invest';

/** 本次 apply 的 logger;宿主没提供时退回 console 后备。 */
function logOf(ctx: unknown, name: string): { warn(message: string): void; info(message: string): void } {
  const source = (ctx as { logger?: unknown } | undefined)?.logger;
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof source === 'function') {
    try {
      named = (source as (n?: string) => { warn?(message: string): void; info?(message: string): void })(name);
    } catch {
      named = undefined;
    }
  }
  return {
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`[${name}] ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`[${name}] ${message}`); },
  };
}

export { Config, readConfig } from './config.ts';
export type { CoingeckoConfig, ConfigInput } from './config.ts';

/**
 * 在 `ctx.effect` 里注册一个面（venue / dataset）；effect 在回调之后抛错时显式
 * 撤销，避免注册活过插件生命周期。
 * @param ctx - 宿主 context（只需要 effect）。
 * @param label - effect 的诊断名。
 * @param register - 实际注册；返回值就是它的 disposer。
 */
function registerVenueEffect(
  ctx: { effect(callback: () => (() => void) | void, label: string): unknown },
  label: string,
  register: () => (() => void) | undefined,
): void {
  let dispose: (() => void) | undefined;
  try {
    ctx.effect(() => {
      dispose = register();
      return dispose;
    }, label);
  } catch (error) {
    if (typeof dispose === 'function') dispose();
    throw error;
  }
}

/** 插件名(宿主 loader 诊断用)。 */
export const name = PLUGIN_NAME;

/**
 * 从宿主 context 里取凭据缝。
 *
 * 每次解析现取(`ctx.get`),服务晚到也不会把「已经配好的 Key」变成永远读不到;
 * 缝不存在时解析器退到启动环境。
 * @param ctx - 宿主 context。
 * @returns `ctx.credentials`(没有就是 undefined)。
 */
function credentialsOf(ctx: { get?(name: string): unknown }): unknown {
  return typeof ctx.get === 'function' ? ctx.get('credentials') : undefined;
}

/**
 * 插件入口。
 *
 * 注册 `detail 切面` 与 `coingecko:top-coins` 两个面;服务缺席/形状不符只告警,
 * 不拖住宿主启动链。
 * @param ctx - 宿主插件 context。
 * @param config - loader 行 `config:`(两个字段都是 volatile)。
 */
export const inject = ['invest'];

export function apply(ctx: InvestHostCtx & { get?(name: string): unknown }, config?: ConfigInput): void {
  const log = logOf(ctx, 'dsh-invest-provider-coingecko');
  /** 每次请求重新读:`apiKey` / `apiKeyEnv` 都是可以在线改的。 */
  const options = (): ReturnType<typeof readConfig> => readConfig(config);

  const auth = createCoingeckoAuth({
    options,
    credentials: () => credentialsOf(ctx),
    environment: () => process.env,
  });

  const initial = options();
  log.info(
    `详情切面 ${VENUE_ID}:detail 已注册(仅简况;Key 来源:${credentialSourceLabel(initial)};`
    + '无 Key 时使用公共端点,受免费额度限制)',
  );

  const manifest = coingeckoManifest({ auth });
  try {
    registerVenueEffect(ctx, 'coingecko:detail', () => ctx.invest.provideVenue({ ...manifest, plugin: PLUGIN_NAME }));
  } catch (error) {
    log.warn(`详情切面注册失败:${error instanceof Error ? error.message : String(error)}`);
  }

  /*
   * 市值榜与详情面分开注册:一块坏了另一块还在。老宿主没有 `provideDatasets`
   * 时只少这张榜,简况 tab 不受影响。
   */
  try {
    if (typeof ctx.invest.provideDatasets !== 'function') {
      log.warn(`invest 没有 provideDatasets,${TOP_COINS_DATASET} 未注册(详情不受影响)。`);
    } else {
      registerVenueEffect(ctx, 'coingecko:dataset', () => ctx.invest.provideDatasets(
        coingeckoDatasets({ auth }).map((dataset) => ({ ...dataset, plugin: PLUGIN_NAME })),
      ));
    }
  } catch (error) {
    log.warn(`市值榜 dataset 注册失败:${error instanceof Error ? error.message : String(error)}`);
  }

  // 自荐行情页的加密市值榜场景；旧核心没有这个面时只少一个候选。
  try {
    if (typeof ctx.invest.provideSceneBinding === 'function') {
      registerVenueEffect(ctx, 'coingecko:scene', () => ctx.invest.provideSceneBinding({
        scene: 'market:crypto-top',
        sceneVersion: 1,
        source: TOP_COINS_DATASET,
        plugin: PLUGIN_NAME,
      }));
      registerVenueEffect(ctx, 'coingecko:scene-global', () => ctx.invest.provideSceneBinding({
        scene: 'market:crypto-global',
        sceneVersion: 1,
        source: 'coingecko:global-stats',
        plugin: PLUGIN_NAME,
      }));
    }
  } catch (error) {
    log.warn(`场景绑定注册失败:${error instanceof Error ? error.message : String(error)}`);
  }

  /*
   * 可选的 Key:没有它也能用(公共端点)。把它摆到界面上,用户才不用为了一个
   * 「可选的加速项」去改 cordis.yml;明文 `apiKey` 在时后端拒绝写入。
   */
  registerProviderConfig(ctx, options, (message) => log.warn(message));
}
