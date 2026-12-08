// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 注册面的宿主入口。
 *
 * 把运行时以 `invest` 服务键提供出去，并把它的生命周期挂到核心 fiber 上：
 * 核心卸载时 `runtime.dispose()` 撤销所有插件 venue 的注册。
 *
 * 与核心其它 `provide*` 函数同一条纪律：`ctx.provide` 缺席/已提供只告警，
 * 绝不让整个插件起不来。
 *
 * @module dsh-invest/host/invest
 */

import { describeError } from '../../shared/errors.ts';
import type { CatalogScreenResult, CatalogSlotSummary } from '../../shared/invest/catalog.ts';
import { createLogger, type InvestLogger } from '../../shared/log.ts';
import type { InvestRuntime, InvestSeam } from './runtime.ts';

export * from './runtime.ts';

/** 目录读面（给自选等消费方用；目录服务晚于 `investMarket` 就绪）。 */
export interface InvestMarketCatalog {
  /** 全部 slot 的声明与状态摘要，按声明顺序。 */
  slots(): readonly CatalogSlotSummary[];
  /** text2sql：只读 `screen_instrument`，最多返回 `limit` 行。 */
  screen(sql: string, limit: number): CatalogScreenResult;
}

/**
 * 消费面看到的 `ctx.investMarket`。
 *
 * 消费者（自选、CLI、未来的 Remote 投影）只需要「现在有哪些源/venue」，
 * 拿不到注册方法。类型上是窄面，运行时也只 provide 这一个冻结对象 —— 不是把
 * 整个 runtime 换个名字。
 */
export interface InvestMarketSeam {
  venues(): ReturnType<InvestRuntime['venues']>;
  sources(): ReturnType<InvestRuntime['sources']>;
  revision(): number;
  /** 标的目录读面；旧宿主或目录服务未就绪时没有这个字段。 */
  catalog?: () => InvestMarketCatalog | undefined;
  /** 这个 venue 有没有批量报价切面（有就不必逐只读 bar）。 */
  quoteBatch(venue: string): boolean;
}

/** `investMarket` 的可选装配项。 */
export interface InvestMarketOptions {
  readonly catalog?: () => InvestMarketCatalog | undefined;
}

/** 宿主 context 的最小切面。 */
interface HostCtxLike {
  provide?(name: string, value: unknown): unknown;
  effect(fn: () => (() => void) | void, label?: string): unknown;
}

/**
 * 提供 `ctx.invest`。
 * @param ctx - 宿主 context。
 * @param runtime - 刚建好的注册运行时。
 * @param log - 诊断出口。
 * @param options - `investMarket` 的可选装配项（目录读面）。
 */
export function provideInvest(
  ctx: HostCtxLike,
  runtime: InvestRuntime,
  log?: InvestLogger,
  options?: InvestMarketOptions,
): void {
  const out = log ?? createLogger(undefined, 'dsh-invest');
  if (typeof ctx.provide !== 'function') {
    out.warn('ctx.provide 不可用,invest 未提供(插件数据源无法注册)。');
    return;
  }
  /*
   * 提供的是**窄面**，不是 runtime 本身：消费者拿不到 `dispose()` / `stats()` /
   * 取数 venue。注册方法绑定 runtime，其余是只读投影。
   */
  const seam: InvestSeam = Object.freeze({
    provideVenue: (manifest) => runtime.provideVenue(manifest),
    provideVenues: (manifests) => runtime.provideVenues(manifests),
    venues: () => runtime.venues(),
    features: runtime.features,
    credentialStore: (options) => runtime.credentialStore(options),
    provideProviderConfig: (backend) => runtime.provideProviderConfig(backend),
    providerConfigs: () => runtime.providerConfigs(),
    credentials: runtime.credentials,
    /*
     * dataset 注册面：provider 只提交自己的 dataset，读缓存/订阅扇出都在宿主。
     * `homeDir` 是宿主解析好的本机 home，插件不必再各读一遍环境变量。
     */
    provideDataset: (provider) => runtime.provideDataset(provider),
    provideDatasets: (providers) => runtime.provideDatasets(providers),
    datasets: () => runtime.datasets(),
    provideScene: (declaration) => runtime.provideScene(declaration),
    provideSceneBinding: (binding) => runtime.provideSceneBinding(binding),
    scenes: () => runtime.scenes(),
    homeDir: runtime.homeDir,
    fetchBytes: (url, init) => runtime.fetchBytes(url, init),
  });
  try {
    ctx.provide('invest', seam);
  } catch (error) {
    out.warn(`invest 未提供(可能已被提供):${describeError(error)}`);
  }
  /*
   * 生命周期挂在这次 apply 的 runtime 上，与 `invest` 是否已被别的实例占用无关；
   * 分成独立 try 是为了不让一个服务键的失败吞掉清理链（否则 runtime 永远不 dispose）。
   */
  try {
    ctx.effect(() => () => runtime.dispose(), 'invest:runtime');
  } catch (error) {
    out.warn(`invest 的生命周期未能挂上:${describeError(error)}`);
  }
  /*
   * `investMarket` 是另一个消费面，独立提供：它失败不该反向抹掉 `invest`。
   */
  try {
    const market: InvestMarketSeam = Object.freeze({
      venues: () => runtime.venues(),
      sources: () => runtime.sources(),
      revision: () => runtime.revision(),
      quoteBatch: (venue: string) => runtime.quoteOf(venue) !== undefined,
      ...(options?.catalog === undefined ? {} : { catalog: options.catalog }),
    });
    ctx.provide('investMarket', market);
  } catch (error) {
    out.warn(`investMarket 未提供(可能已被提供):${describeError(error)}`);
  }
}
