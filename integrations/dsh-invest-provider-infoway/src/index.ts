// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口:把 Infoway 的全球多市场行情注册进核心的微内核。
 *
 * 三件事,各自独立注册(一块坏了不该拖垮另外两块):
 *
 *  · `ctx.invest` —— 九个 venue(`infoway.us` / `.hk` / `.cn` / `.jp` / `.in` /
 *    `.kr` / `.tw` / `.crypto` / `.fx`),每个都是 catalog + history + detail(盘口);
 *  · `ctx.invest.provideProviderConfig` —— 一行 secret 字段的配置卡片,写进官方凭据域;
 *  · 诊断日志 —— 只报「注册了几个市场、Key 从哪来」,永不回显 Key。
 *
 * 本模块**不** value-import 核心,也不被核心 import —— 两侧只共享类型契约。
 * 缺了这个包,图表里就没有 `infoway.*`,也没有那九个市场的目录与盘口。
 *
 * Key 的解析顺序(越具体越优先):`q.credentials`(宿主按工作区注入,只有
 * `history.fetch` 与 `depth` 收得到)→ 官方凭据域(含 `.env`)→ 启动环境。
 *
 * @module dsh-invest-provider-infoway
 */

import type { InvestHostCtx } from 'dsh-invest';
import { readConfig, type ConfigInput } from './config.ts';
import { registerProviderConfig } from './host/provider-config.ts';
import { LOG_PREFIX, PLUGIN_NAME } from './shared/descriptor.ts';
import { infowayManifests } from './shared/manifest.ts';
import { VENUES } from './shared/markets.ts';
import { createMetalsDataset, INFOWAY_METALS_DATASET } from './host/metals.ts';
import { resolveKey } from './host/auth.ts';

export { Config, readConfig } from './config.ts';
export type { ConfigInput, InfowaySettings } from './config.ts';
export { infowayManifests } from './shared/manifest.ts';
export type { InfowayManifestOptions } from './shared/manifest.ts';
export { VENUES, venueSpecOf } from './shared/markets.ts';
export type { MarketSpec, VenueSpec } from './shared/markets.ts';
export { createInfowayCatalog } from './host/catalog.ts';
export type { CatalogOptions } from './host/catalog.ts';
export { createInfowayHistory } from './host/history.ts';
export type { HistoryOptions } from './host/history.ts';
export { createInfowayDetail } from './host/detail.ts';
export type { DetailOptions } from './host/detail.ts';
export { infowayExecutionFacet } from './host/execution.ts';
export { createInfowayPaperExecutor } from './host/paper.ts';
export type { InfowayPaperExecutor, InfowayPaperOptions, InfowayPaperSnapshot } from './host/paper.ts';
export { ExecutionError, executionError, paperExecutionError } from './host/execution-error.ts';
export type { ExecutionErrorCode } from './host/execution-error.ts';
export { createInfowayClient } from './host/http.ts';
export type { InfowayCall, InfowayClient, InfowayClientOptions } from './host/http.ts';
export { resolveKey, resolveKeyForQuery } from './host/auth.ts';
export type { CredentialSeamLike, KeySourceOptions } from './host/auth.ts';
export { InfowayError, classifyInfowayError, errorOfRet } from './host/errors.ts';
export { createProviderConfig } from './host/provider-config.ts';
export { eventTimeOf, localDateOf, startOfUtcMonth, startOfUtcWeek } from './host/parse.ts';
export { accepts, marketOf } from './host/symbol.ts';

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
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`${LOG_PREFIX} ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`${LOG_PREFIX} ${message}`); },
  };
}

/** 插件名(宿主 loader 诊断用)。 */
export const name = PLUGIN_NAME;

/** 静态注入注册面;核心不在时保持 pending,而不是降级成一个空插件。 */
export const inject = ['invest'];

/**
 * 在 `ctx.effect` 里注册;effect 在回调之后抛错时显式撤销,避免注册活过插件生命周期。
 * @param ctx - 宿主 context(只需要 effect)。
 * @param label - effect 的诊断名。
 * @param register - 实际注册;返回值就是它的 disposer。
 */
function registerEffect(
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

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx, config?: ConfigInput): void {
  const log = logOf(ctx, PLUGIN_NAME);
  /** 每次请求重新读:请求间隔 / 目录缓存 / 凭据引用名都可以在线改。 */
  const settings = () => readConfig(config);

  registerEffect(ctx, 'infoway:venues', () => ctx.invest.provideVenues(
    infowayManifests({
      credentials: () => ctx.invest.credentials,
      environment: () => process.env,
      settings,
      warn: (message) => log.warn(message),
    }),
  ));

  // 首页黄金白银：原源是新浪；Infoway 只覆盖现货金银两格。
  ctx.effect(() => {
    if (typeof ctx.invest.provideDatasets !== 'function') return undefined;
    return ctx.invest.provideDatasets([{
      ...createMetalsDataset({
        credentials: () => ctx.invest.credentials,
        environment: () => process.env,
        credentialRef: () => settings().credentialRef,
      }),
      plugin: PLUGIN_NAME,
    }]);
  }, 'infoway:datasets');

  if (typeof ctx.invest.provideSceneBinding === 'function') {
    ctx.effect(() => ctx.invest.provideSceneBinding!({
      scene: 'home:ranking:sina.metals',
      sceneVersion: 1,
      source: INFOWAY_METALS_DATASET,
      plugin: PLUGIN_NAME,
      available: async () => (await resolveKey({
        credentials: () => ctx.invest.credentials,
        environment: () => process.env,
        credentialRef: () => settings().credentialRef,
      })) !== undefined,
    }), 'infoway:scene');
  }

  registerProviderConfig(ctx, (message) => log.warn(message), settings);

  const current = settings();
  log.info(
    `数据源 infoway 已注册(${String(VENUES.length)} 个市场:${VENUES.map((spec) => spec.id).join(' / ')};` +
    '每个市场带一个按日线撮合的本地模拟盘;' +
    `请求基线 ${String(current.requestIntervalMs)}ms、目录缓存 ${String(current.catalogTtlMinutes)} 分钟、` +
    `凭据引用 ${current.credentialRef};免费档每秒 1 次请求,遇到 429 会自动退避)`,
  );
}
