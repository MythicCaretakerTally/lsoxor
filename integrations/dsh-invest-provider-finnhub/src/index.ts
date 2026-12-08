// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把 Finnhub 的美股数据注册进核心的微内核。
 *
 * 三块各自注册，一块坏了不该拖垮另外两块：
 *  · `ctx.invest.provideVenues` —— 目录 / K 线 / 报价 / 详情；
 *  · `ctx.invest.provideDatasets` —— 财报惊喜 / 分析师评级 / 内部人交易 / 基础财务指标；
 *  · `ctx.invest.provideProviderConfig` —— 一行 secret 字段，写进官方凭据域。
 *
 * 本模块**不** value-import 核心，也不被核心 import —— 两侧只共享类型契约。
 *
 * @module dsh-invest-provider-finnhub
 */

import type { InvestHostCtx } from 'dsh-invest';
import { readPlan, type ConfigInput } from './config.ts';
import type { FinnhubAuthOptions } from './host/auth.ts';
import { resolveKey } from './host/auth.ts';
import { finnhubDatasets } from './host/datasets/index.ts';
import { finnhubEtfHoldingsOf } from './host/scene-adapt.ts';
import { finnhubDownloadAction } from './host/actions.ts';
import { createTokenGate } from './host/gate.ts';
import { registerProviderConfig } from './host/provider-config.ts';
import { GATE_WAIT_MS, GATE_WINDOW_MS, PLAN_BUDGET, PLUGIN_NAME } from './shared/descriptor.ts';
import { finnhubManifests } from './shared/manifest.ts';

/** 目录、翻页与报价扇出共用同一个闸；额度按注册期读取的套餐档决定。 */
function gateOf(plan: keyof typeof PLAN_BUDGET): ReturnType<typeof createTokenGate> {
  return createTokenGate({
    limit: PLAN_BUDGET[plan],
    windowMs: GATE_WINDOW_MS,
    waitMs: GATE_WAIT_MS,
    now: () => Date.now(),
  });
}

/** 本次 apply 的 logger；宿主没提供时退回 console 后备。 */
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

/** 插件名（宿主 loader 诊断用）。 */
export const name = PLUGIN_NAME;

export { Config, readPlan } from './config.ts';
export type { ConfigInput, FinnhubPlan } from './config.ts';

/** 行情、详情与 dataset 都挂在 `ctx.invest` 上。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx, config?: ConfigInput): void {
  const log = logOf(ctx, PLUGIN_NAME);
  const plan = readPlan(config);
  const gate = gateOf(plan);
  const auth: FinnhubAuthOptions = {
    credentials: () => ctx.invest.credentials,
    environment: () => process.env,
  };

  ctx.effect(
    () => ctx.invest.provideVenues(
      finnhubManifests({ auth, gate }).map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME })),
    ),
    'finnhub:venues',
  );

  ctx.effect(() => {
    if (typeof ctx.invest.provideDatasets !== 'function') {
      log.warn('invest 没有 provideDatasets：Finnhub 的四个 dataset 未注册（行情与详情不受影响）。');
      return undefined;
    }
    return ctx.invest.provideDatasets(
      finnhubDatasets({ auth, gate }).map((provider) => ({ ...provider, plugin: PLUGIN_NAME })),
    );
  }, 'finnhub:datasets');

  if (typeof ctx.invest.provideSceneBinding === 'function') {
    ctx.effect(
      () => ctx.invest.provideSceneBinding!({
        scene: 'instrument:etf-holdings',
        sceneVersion: 1,
        source: 'finnhub:etf-holdings',
        plugin: PLUGIN_NAME,
        available: async () => (await resolveKey(auth)) !== undefined,
        supports: ({ params }) => {
          if (typeof params !== 'object' || params === null) return false;
          const record = params as { readonly market?: unknown; readonly ticker?: unknown };
          return record.market === 'us'
            && typeof record.ticker === 'string'
            && /^[A-Z0-9.^-]{1,16}$/u.test(record.ticker);
        },
        adapt: finnhubEtfHoldingsOf,
      }),
      'finnhub:scene-etf-holdings',
    );
  }

  registerProviderConfig(ctx, (message) => log.warn(message));

  /** 老核心没有 `ctx.inject` 时少一条下载动作，行情与 dataset 不受影响。 */
  const dynamic = ctx as unknown as {
    inject?: (deps: readonly string[], callback: (injected: { get(name: string): unknown }) => unknown) => unknown;
  };
  dynamic.inject?.(['investActions'], (injected) => {
    const registry = injected.get('investActions') as {
      register(action: ReturnType<typeof finnhubDownloadAction>): () => void;
    } | undefined;
    if (registry === undefined) return undefined;
    return ctx.effect(
      () => registry.register(finnhubDownloadAction({
        auth,
        ...(ctx.invest.fetchBytes === undefined ? {} : { fetchBytes: ctx.invest.fetchBytes }),
      })),
      'finnhub:actions',
    );
  });

  log.info(`数据源 finnhub 已注册（Key: FINNHUB_API_KEY；配额档 ${plan}，${PLAN_BUDGET[plan]} 次/分；K 线需要付费档）`);
}
