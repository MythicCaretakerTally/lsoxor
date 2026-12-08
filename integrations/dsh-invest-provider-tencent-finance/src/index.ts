// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口:把腾讯 A 股 / 指数行情注册进核心的微内核。
 *
 * 四个面:
 *  · `ctx.invest.provideVenues` —— 公开 K 线 venue(图表 / 自选 / 标的目录)
 *  · `lake 切面` —— 日线历史采集驱动
 *  · `ctx.invest.provideDatasets` —— 指数快照与两市成交额趋势
 *  · `ctx.investHomeCards` —— 首页发现页「成交趋势」「全球机会」两张卡的宿主元数据(动态注入)
 *
 * 本模块**不** value-import 核心,也不被核心 import —— 两侧只共享类型契约。
 * 核心不认识腾讯;缺了这个包,图表里就没有 `TENCENT`,湖里也没有
 * `tencent/stock` 这一格。
 *
 * @module dsh-invest-provider-tencent-finance
 */

import type { InvestHostCtx } from 'dsh-invest';
import {
  HK_SNAPSHOT_DATASET,
  SIZE_STYLE_DATASET,
  TENCENT_GLOBAL_DATASET,
  TURNOVER_DATASET,
  US_SNAPSHOT_DATASET,
} from './shared/datasets.ts';
import { tencentDatasets } from './host/datasets.ts';
import { tencentManifests } from './shared/manifest.ts';

/**
 * 在 `ctx.effect` 里注册；effect 在回调之后抛错时显式撤销，避免注册活过插件生命周期。
 * @param ctx - 宿主 context（只需要 effect）。
 * @param label - effect 的诊断名。
 * @param register - 实际注册；返回值就是它的 disposer。
 * @param log - 诊断出口；失败时先记一句再抛。
 */
function registerVenueEffect(
  ctx: { effect(callback: () => (() => void) | void, label: string): unknown },
  label: string,
  register: () => (() => void) | undefined,
  log?: LoggerLike,
): void {
  let dispose: (() => void) | undefined;
  try {
    ctx.effect(() => {
      dispose = register();
      return dispose;
    }, label);
  } catch (error) {
    if (typeof dispose === 'function') dispose();
    log?.warn?.(`${label} 注册失败：${describeError(error)}`);
    throw error;
  }
}

/**
 * 逐项注册卡片；一项失败不影响其余项，返回撤销全部成功项的 disposer。
 *
 * 卡片注册表按 id 去重、重复 id 会抛错；把整批当一次事务会让 Task 7 的第二张卡
 * 被第一张的失败一起带走。所以逐项 try/catch，单项失败只记诊断。
 * @param items - 待注册项。
 * @param register - 单项注册；返回值是 disposer。
 * @param log - 诊断出口。
 * @param what - 诊断用的动作名。
 * @returns 撤销函数。
 */
function _registerEach<T>(
  items: readonly T[],
  register: (item: T) => (() => void) | undefined,
  log: LoggerLike,
  what: string,
): () => void {
  const disposers: Array<() => void> = [];
  for (const item of items) {
    try {
      const dispose = register(item);
      if (typeof dispose === 'function') disposers.push(dispose);
    } catch (error) {
      log.warn?.(`${what} 有一项注册失败：${describeError(error)}`);
    }
  }
  return () => {
    for (const dispose of [...disposers].reverse()) {
      try {
        dispose();
      } catch {
        // 已撤销（重挂/宿主先行清理）；清理链不能因此中断。
      }
    }
  };
}

/** 插件名(宿主 loader 诊断用)。 */
export const name = 'dsh-invest-provider-tencent-finance';

/** 注册面是静态依赖；首页卡片服务仍动态注入（它可以缺席）。 */
export const inject = ['invest'];

/** 注入回调拿到的窄面：cordis 的 `ctx.inject(deps, cb)` 只给 `get`。 */
interface InjectedCtx {
  get(name: string): unknown;
}

/** 宿主半的 ctx 最小切面（invest 是静态依赖，卡片服务可选）。 */
export interface HostCtx {
  /** Cordis 插件运行时；卡片 id 前缀来自这里。 */
  readonly fiber?: { readonly name?: string };
  readonly invest: InvestHostCtx['invest'];
  effect(fn: () => (() => void) | void, label?: string): unknown;
  inject?(
    deps: readonly string[],
    fn: (injected: InjectedCtx) => (() => void) | void,
  ): { dispose?: () => void } | void;
  /** cordis 内建日志服务；缺席时静默（本包不写 console）。 */
  logger?: unknown;
}

/** 诊断出口（只用到 warn）。 */
interface LoggerLike {
  warn?(message: string): void;
}

/** 异常 → 一句可读文本（不 value-import 核心的 describeError）。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 探测宿主 logger 的形状（结构探测，不假定它是函数还是对象）。
 *
 * 没有 logger 时返回空的 warn：本包不写 `console`，日志是诊断而非行为。
 * @param ctx - 宿主 context。
 * @returns 只带 warn 的日志面。
 */
function loggerOf(ctx: HostCtx): LoggerLike {
  const source = ctx.logger;
  if (typeof source === 'function') {
    try {
      const named = (source as (namespace?: string) => unknown)(name);
      if (typeof named === 'object' && named !== null) return named as LoggerLike;
    } catch {
      // 老宿主的 logger 形状不同：按「没有日志」处理，不改注册行为。
    }
  }
  if (typeof source === 'object' && source !== null) return source as LoggerLike;
  return { warn: () => {} };
}

/**
 * 插件入口。
 *
 * 各注册面彼此独立、各自可缺席:缺任何一个服务都不该把宿主启动链拖下去。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: HostCtx): void {
  const log = loggerOf(ctx);

  // 行情源：一份 manifest（catalog + history），注册随 provider fiber 撤销。
  registerVenueEffect(ctx, 'tencent:venues', () => ctx.invest.provideVenues(
    tencentManifests().map((manifest) => ({ ...manifest, plugin: name })),
  ), log);

  // 横截面数据与 venue 是两套身份（没有标的/周期轴），分两次注册；
  // 老宿主没有这个面时跳过，不影响 K 线。
  const provideDatasets = ctx.invest.provideDatasets;
  if (typeof provideDatasets === 'function') {
    registerVenueEffect(ctx, 'tencent:datasets', () => provideDatasets.call(
      ctx.invest,
      tencentDatasets().map((provider) => ({ ...provider, plugin: name })),
    ), log);
  }

  // 自荐行情页的场景；场景 id/版本属于应用契约，这里只是字符串。
  const provideSceneBinding = ctx.invest.provideSceneBinding;
  if (typeof provideSceneBinding === 'function') {
    const bindings: ReadonlyArray<{ scene: string; source: string }> = [
      { scene: 'market:a-share-indices', source: 'tencent:index-quotes' },
      // 大小盘对比的主源：四个规模指数一次报价。
      { scene: 'market:a-share-size', source: SIZE_STYLE_DATASET },
      // 首页「成交趋势」卡的主源：场景声明里必须由自己自荐，不能只写在 order 里。
      { scene: 'home:turnover', source: TURNOVER_DATASET },
      { scene: 'market:turnover', source: TURNOVER_DATASET },
      // 成分股/持仓可见块的批量报价：单源也走场景。
      { scene: 'instrument:constituent-quotes', source: 'tencent:quotes' },
      // 首页「全球机会」卡的第二家：腾讯只覆盖五个资产，缺的进 unavailable。
      { scene: 'market:global', source: TENCENT_GLOBAL_DATASET },
      { scene: 'market:hk-quotes', source: HK_SNAPSHOT_DATASET },
      { scene: 'market:us-quotes', source: US_SNAPSHOT_DATASET },
      // 首页「指数」榜原源是东财，四个 id 与字段一致，腾讯是第二家。
      { scene: 'home:ranking:eastmoney.index-quotes', source: 'tencent:index-quotes' },
    ];
    registerVenueEffect(ctx, 'tencent:scene', () => {
      const disposers: Array<() => void> = [];
      for (const binding of bindings) {
        const dispose = provideSceneBinding.call(ctx.invest, {
          scene: binding.scene,
          sceneVersion: 1,
          source: binding.source,
          plugin: name,
        });
        if (typeof dispose === 'function') disposers.push(dispose);
      }
      return () => {
        for (const dispose of [...disposers].reverse()) dispose();
      };
    }, log);
  }
}
