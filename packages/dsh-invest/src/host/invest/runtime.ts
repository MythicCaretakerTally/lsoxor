// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 注册运行时：`ctx.invest` 的实现，也是插件 venue 的**唯一权威**。
 *
 * 注册只有这一条路：provider 提交 manifest，运行时同时产出只读元数据
 * （{@link InvestRuntime.sources}）、取数 venue（{@link InvestRuntime.venueObjects}）
 * 与能力投影（{@link InvestRuntime.venues}）。没有第二张注册表，也没有旧表适配器。
 *
 * **dataset 是另一张表，纪律相同**：它没有 venue/symbol/timeframe 那些轴，所以不复用
 * manifest 的校验与投影；`provideDataset(s)` 只维护「有哪些 provider」，读缓存、超时
 * 与订阅扇出都在 host 的 reader/hub 里（`host/invest/datasets/`）。`homeDir` 同样是
 * 宿主的答案：插件不该各自再解析一遍 `$DSH_HOME`。
 *
 * 一次注册是一个**事务**：整批 manifest 先校验、再投影，最后才一次性提交；
 * 任何一步失败都不会留下半批。`replace` 也不碰旧表，只在运行时内部换掉一条投影。
 *
 * 运行时是普通对象（不是 Cordis `Service`）：核心用 `ctx.provide('invest', runtime)`
 * 提供它，provider 的 `inject` 等待它。provider 侧的 `InvestSeam` 刻意去掉
 * `stats` / `dispose` / `venueObjects`，注册面不该暴露「关掉自己」或宿主取数对象。
 *
 * @module dsh-invest/host/invest/runtime
 */

import { InvestError } from '../../shared/invest/errors.ts';
import type { DatasetInfo, DatasetProvider } from '../../shared/invest/dataset.ts';
import type { MarketKey } from '../../shared/invest/identity.ts';
import type { StreamFacet, VenueManifest } from '../../shared/invest/manifest.ts';
import type { CatalogVenueRegistration } from '../catalog/sources.ts';
import type { DetailProvider } from '../../shared/detail.ts';
import { createCredentialSeam, createSeamCredentialStore, type CredentialSeam, type CredentialStoreOptions, type ProviderCredentials } from '../trading/credentials.ts';
import { createWorkspaceCredentials } from '../trading/workspace-credentials.ts';
import type { ProviderConfigBackend } from '../../shared/provider-config.ts';
import type { ProviderConfigRegistry } from './provider-config.ts';
import type { ExecutorFactory } from '../trading/executors.ts';
import type { ExchangeAdapter } from '../trading/exchange-registry.ts';
import { sourceInfoOf } from '../sources/project.ts';
import type { Venue } from '../feed/venues.ts';

import { cloneVenueInfo, projectVenueInfo, type VenueInfo } from '../../shared/invest/projection.ts';
import { validateManifest, type ExistingVenue, type ValidatedManifest } from '../../shared/invest/validation.ts';
import { dshHome } from '../paths.ts';
import { createDatasetRegistry } from './datasets/registry.ts';
import { createSceneRegistry, type SceneRegistry } from './scenes/registry.ts';
import { sceneFloorMs } from './scenes/floor.ts';
import type { SceneBinding, SceneDeclaration, SceneInfo } from '../../shared/invest/scene.ts';
import { projectDetail } from './detail.ts';
import { projectExecution } from './execution.ts';
import { projectLake, type ManifestLakeFactory } from './lake.ts';
import { projectVenue } from './project.ts';
import type { VenueReadHooks } from './venue-health.ts';

/** 每个切面已注册的数量。 */
export interface InvestStats {
  readonly venues: number;
  readonly facets: {
    readonly catalog: number;
    readonly history: number;
    readonly snapshot: number;
    readonly stream: number;
    readonly detail: number;
    readonly lake: number;
    readonly execution: number;
  };
  /** 详情 provider 总数（manifest 的 detail 切面；详情源也是 manifest）。 */
  readonly detailProviders: number;
}

/** 一条注册的句柄：调用即撤销；`replace` 原子换一份 manifest。 */
export interface VenueHandle {
  (): void;
  replace(manifest: VenueManifest): void;
}

/** 注册运行时。 */
export interface InvestRuntime {
  /** 注册一份 manifest。 */
  provideVenue(manifest: VenueManifest): VenueHandle;
  /** 注册一批；整批成功或整批失败。 */
  provideVenues(manifests: readonly VenueManifest[]): () => void;
  /** 当前注册的只读投影。 */
  venues(): readonly VenueInfo[];
  /** 取数用的 venue（已投影；detail-only 源不在其中）。 */
  venueObjects(): readonly Venue[];
  /** 当前源的只读元数据；给 watchlist/设置页等跨插件消费者。 */
  sources(): readonly import('../../shared/sources.ts').PluginSourceInfo[];
  /**
   * 一个源的只读元数据。
   *
   * 按 manifest id 精确查表：详情页/详情 K 线只要一个 venue 的事实，不该为了
   * 它把 150 个 manifest 各投影一遍。
   * @param id - manifest id（与 `/sources` 的 `id` 相同）。
   * @returns 投影；没有这个源时 undefined。
   */
  source(id: string): import('../../shared/sources.ts').PluginSourceInfo | undefined;
  /** 当前占用的 venue id（旧注册表的撞车检查读它）。 */
  ids(): readonly string[];
  /** 一个 venue 的长连接切面；没有 stream 切面时 undefined。 */
  streamOf(venue: string): StreamFacet | undefined;
  /** 一个 venue 的批量报价切面；没有 quote 切面时 undefined。 */
  quoteOf(venue: string): import('../../shared/invest/manifest.ts').QuoteFacet | undefined;
  /** 当前带 stream 切面的 venue id（Hub 用）。 */
  streamIds(): readonly string[];
  /** `detail` 切面的旧 provider 投影；合并进 `detail 切面`。 */
  detailProviders(): readonly DetailProvider[];
  /** `lake` 切面的旧工厂投影；合并进 `lake 切面`。 */
  lakeFactories(): readonly ManifestLakeFactory[];
  /** `execution` 切面的旧工厂投影；合并进 `execution 切面`。 */
  executorFactories(): readonly ExecutorFactory[];
  /** `execution.adapter` 的旧适配器投影；合并进 `execution 切面`。 */
  exchangeAdapters(): readonly ExchangeAdapter[];
  /**
   * 造一份 provider 自己的凭据存储（官方凭据域 + 启动环境兜底）。
   *
   * provider 通过 `ctx.invest` 拿到它，核心只把账户/连接的读写委托回去 ——
   * 核心从不自己落盘 provider 密钥。
   */
  credentialStore(options: CredentialStoreOptions): ProviderCredentials;
  /**
   * 注册一份 provider 自己的配置（后端实现 + 字段声明）。
   *
   * 核心只把它投影给界面/agent，并把读写委托回来；不解释字段。
   */
  provideProviderConfig(backend: ProviderConfigBackend): () => void;
  /** 当前注册的 provider 配置（只读投影）。 */
  providerConfigs(): readonly ProviderConfigBackend[];
  /** 官方凭据域的接缝；provider 配置用它读写引用（env）值。 */
  readonly credentials: CredentialSeam;
  /**
   * 注册一个 dataset provider。
   *
   * 与 venue 注册同一套纪律：同 id 抛错、撤销按身份检查。dataset 的读路径与
   * 订阅都在注册表之外（reader/hub），所以这里只维护「有哪些 provider」。
   * @param provider - provider。
   * @returns 撤销函数；幂等。
   */
  provideDataset(provider: DatasetProvider): () => void;
  /** 注册一批 dataset；整批成功或整批失败。 */
  provideDatasets(providers: readonly DatasetProvider[]): () => void;
  /** 当前注册的 dataset 出站信息（下限已取过）。 */
  datasets(): readonly DatasetInfo[];
  /** 按 id 取 provider；撤销后返回 undefined。 */
  datasetOf(id: string): DatasetProvider | undefined;
  /**
   * 注册一个场景（应用插件声明）。
   * @param declaration - 场景 id、版本、校验与先验。
   * @returns 撤销函数；同 id 重复注册抛错。
   */
  provideScene(declaration: SceneDeclaration): () => void;
  /** 注册一个 provider 自荐；同 `(scene, version, source)` 重复注册抛错。 */
  provideSceneBinding(binding: SceneBinding): () => void;
  /** 当前场景的出站投影（含可枚举的候选）。 */
  scenes(): readonly SceneInfo[];
  /** 场景注册表本体；装配侧用它建选择 runtime 与诊断路由。 */
  sceneRegistry(): SceneRegistry;
  /**
   * 本机 DSH home（`$DSH_HOME` 或 `~/.dsh`）。
   *
   * 首页这类插件把全局文件放在这个根下（`home.sqlite`）；它们不该自己再解析一遍
   * 环境变量 —— 两个模块各写一份的结果就是设了 `DSH_HOME` 之后各看各的。
   */
  readonly homeDir: string;
  /** 单调递增；任何注册/替换/撤销/释放都 +1，旧表的缓存签名读它。 */
  revision(): number;
  /** 诊断计数。 */
  stats(): InvestStats;
  /** 单调不减的能力清单；provider 用 `includes()` 探测。 */
  readonly features: readonly string[];
  /**
   * 出站读一份**非 JSON** 资源（研报 PDF 之类），走与 dataset 同一条出站面
   * （代理、限速、计量都在宿主）。返回原始字节，不解析。
   *
   * provider 的动作（`investActions`）没有 `providers` 的 `EgressPort`，文件类下载
   * 只有这一条被记账的路。
   * @param url - 绝对 URL。
   * @param init - 只要请求头；method/body 不在这一版。
   * @returns 状态码与字节；2xx 之外的字节也可能是错误页，由调用方判 `status`。
   */
  fetchBytes(url: string, init?: { readonly headers?: Readonly<Record<string, string>> }): Promise<{
    readonly status: number;
    readonly bytes?: Uint8Array;
  }>;
  /** 撤销全部注册（核心 fiber 卸载时调用）。 */
  dispose(): void;
}

/** provider 能看到的注册面。 */
export type InvestSeam = Pick<
  InvestRuntime,
  'provideVenue' | 'provideVenues' | 'venues' | 'features' | 'credentialStore'
  | 'provideProviderConfig' | 'providerConfigs' | 'credentials'
  | 'provideDataset' | 'provideDatasets' | 'datasets' | 'homeDir'
  | 'provideScene' | 'provideSceneBinding' | 'scenes'
  | 'fetchBytes'
>;

/** provider 的上下文切面（静态 `inject = ['invest']`）。 */
export interface InvestHostCtx {
  readonly invest: InvestSeam;
  /** Cordis 插件运行时；卡片等注册面从这里取完整插件名。 */
  readonly fiber?: { readonly name?: string };
  effect(fn: () => (() => void) | void, label?: string): unknown;
}

/** 构造参数。 */
export interface InvestRuntimeOptions {
  /**
   * 运行时之外已经占用的 venue id。
   *
   * 旧四张表已删除，不再有「两条注册路并存」；这个回调保留给嵌入/测试场景注入
   * 外部占用 id（核心当前传自己的投影）。注册仍是 all-or-nothing：撞 id 的整批
   * 拒绝，不会留下半条注册。
   */
  readonly taken?: () => readonly string[];
  /**
   * 把 manifest 的 lake 工厂同步进真实湖注册表。
   *
   * 湖运行时读的是实际 registry，而不是运行时里的数组；所以每次提交/替换/撤销
   * 都要把工厂注册/注销。返回 disposer。
   */
  readonly lakeSink?: (factory: ManifestLakeFactory) => () => void;
  /** 把 manifest 的目录切面同步进 catalog 源注册表。 */
  readonly catalogSink?: (registration: CatalogVenueRegistration) => () => void;
  /** 出站字节面；缺省时 `fetchBytes` 拒绝（老嵌入不实现它）。 */
  readonly fetchBytes?: (url: string, init?: { readonly headers?: Readonly<Record<string, string>> }) => Promise<{
    readonly status: number;
    readonly bytes?: Uint8Array;
  }>;
  /** 把 manifest 的执行器工厂同步进真实 `execution 切面`。 */
  readonly executorSink?: (factory: ExecutorFactory) => () => void;
  /** 把 manifest 的交易所适配器同步进真实 `execution 切面`。 */
  readonly exchangeSink?: (adapter: ExchangeAdapter) => () => void;
  /** 读上游的记账口:每次成功/失败给「这个 venue 最近怎么样」记一笔。 */
  readonly venueReadHooks?: VenueReadHooks;
  /** venue 被撤销/替换时通知宿主（Hub 用它关掉该 venue 的 slot）。 */
  readonly onVenueRemoved?: (venue: string) => void;
  /**
   * 官方凭据服务（晚绑定）。
   *
   * 凭据插件可能比核心晚到；每次操作现取，到达后不需要重挂。缺席时只能读启动
   * 环境，写操作会明确失败。
   */
  readonly credentials?: () => unknown;
  /**
   * 当前工作区根；给了就在读取时额外查工作区 .env（.env > 环境 > 全局凭据）。
   * 测试/嵌入不给时保持旧的全局流程。
   */
  readonly workspaceRoot?: () => string | undefined;
  /** provider 配置注册表；由宿主装配侧创建，HTTP 面与 seam 共用同一份。 */
  readonly providerConfig?: ProviderConfigRegistry;
  /**
   * 本机 DSH home；缺省 `$DSH_HOME` 或 `~/.dsh`。
   *
   * 装配侧显式传是为了让测试与嵌入场景不再依赖进程环境；不传就与其它 host 模块
   * 共用同一份解析（`dshHome()`）。
   */
  readonly homeDir?: string;
  /**
   * dataset provider 被撤销/释放时通知宿主。
   *
   * Hub 的 topic 还拿着 provider 对象；不通知的话它会继续轮询一个已经消失的
   * 上游。与 `onVenueRemoved` 同一条纪律：条目从表里消失就必须说一声。
   */
  readonly onDatasetRemoved?: (dataset: string) => void;
  /** 场景被撤销/释放时通知宿主（Hub 用它停掉该场景的 topic）。 */
  readonly onSceneRemoved?: (scene: string) => void;
  /** 诊断出口（场景注册表的订阅者抛错走它）。 */
  readonly warn?: (message: string) => void;
}

/** 一条已注册的条目。 */
interface Entry {
  /** 注册时的快照；provider 之后改自己的对象不会影响这里。 */
  readonly manifest: VenueManifest;
  readonly marketKeys: readonly MarketKey[];
  readonly venue: Venue | undefined;
  /** 注册时算好；`venues()` 直接返回它，避免每次重算与投影漂移。 */
  readonly info: VenueInfo;
  readonly details: readonly DetailProvider[];
  readonly lakeFactory: ManifestLakeFactory | undefined;
  readonly executors: readonly ExecutorFactory[];
  readonly adapter: ExchangeAdapter | undefined;
}

/**
 * 注册时对 manifest 做一层**数据快照**。
 *
 * 函数（切面的 `fetch` / `list` / `classifyError`）保持引用——它们不是数据，
 * 复制没有意义；被复制的是会被 `venues()` / `sources()` 读到的对象与数组
 * （display、markets、clock、caps）。这样 provider 在注册后改自己的 manifest
 * 不会让两份投影各说各话；要改就走 `replace`。
 * @param manifest - 已校验的 manifest。
 * @returns 数据层独立的副本。
 */
function snapshotManifest(manifest: VenueManifest): VenueManifest {
  const clock = (value: NonNullable<VenueManifest['markets'][number]['clock']>) => ({
    ...value,
    sessions: value.sessions.map((session) => ({ ...session })),
    ...(value.extended === undefined
      ? {}
      : { extended: value.extended.map((session) => ({ ...session })) }),
    holidays: [...(value.holidays ?? [])],
  });
  return {
    ...manifest,
    display: { ...manifest.display },
    ...(manifest.description === undefined ? {} : { description: { ...manifest.description } }),
    ...(manifest.links === undefined ? {} : { links: manifest.links.map((link) => ({ ...link })) }),
    ...(manifest.aliases === undefined ? {} : { aliases: [...manifest.aliases] }),
    markets: manifest.markets.map((market) => ({
      ...market,
      symbols: Array.isArray(market.symbols) ? [...market.symbols] : market.symbols,
      display: { ...market.display },
      ...(market.tick === undefined ? {} : { tick: { ...market.tick } }),
      ...(market.clock === undefined ? {} : { clock: clock(market.clock) }),
      ...(market.clocks === undefined
        ? {}
        : { clocks: Object.fromEntries(Object.entries(market.clocks).map(([key, value]) => [key, clock(value)])) }),
    })),
    facets: {
      ...(manifest.facets.catalog === undefined
        ? {}
        : {
          catalog: {
            ...manifest.facets.catalog,
            caps: {
              ...manifest.facets.catalog.caps,
              ...(manifest.facets.catalog.caps.markets === undefined
                ? {}
                : { markets: [...manifest.facets.catalog.caps.markets] }),
            },
          },
        }),
      ...(manifest.facets.stream === undefined
        ? {}
        : {
          stream: {
            ...manifest.facets.stream,
            caps: {
              ...manifest.facets.stream.caps,
              channels: [...manifest.facets.stream.caps.channels],
              ...(manifest.facets.stream.caps.markets === undefined
                ? {}
                : { markets: [...manifest.facets.stream.caps.markets] }),
              ...(manifest.facets.stream.caps.timeframes === undefined
                ? {}
                : { timeframes: [...manifest.facets.stream.caps.timeframes] }),
            },
          },
        }),
      ...(manifest.facets.quote === undefined
        ? {}
        : {
          quote: {
            ...manifest.facets.quote,
            caps: {
              ...manifest.facets.quote.caps,
              ...(manifest.facets.quote.caps.markets === undefined
                ? {}
                : { markets: [...manifest.facets.quote.caps.markets] }),
            },
          },
        }),
      ...(manifest.facets.snapshot === undefined
        ? {}
        : {
          snapshot: {
            ...manifest.facets.snapshot,
            caps: {
              ...manifest.facets.snapshot.caps,
              ...(manifest.facets.snapshot.caps.markets === undefined
                ? {}
                : { markets: [...manifest.facets.snapshot.caps.markets] }),
            },
          },
        }),
      ...(manifest.facets.execution === undefined
        ? {}
        : {
          execution: {
            ...manifest.facets.execution,
            caps: {
              ...manifest.facets.execution.caps,
              modes: [...manifest.facets.execution.caps.modes],
              markets: [...manifest.facets.execution.caps.markets],
              methods: [...manifest.facets.execution.caps.methods],
            },
            credential: [...manifest.facets.execution.credential],
          },
        }),
      ...(manifest.facets.lake === undefined
        ? {}
        : {
          lake: {
            ...manifest.facets.lake,
            caps: {
              ...manifest.facets.lake.caps,
              markets: [...manifest.facets.lake.caps.markets],
              kinds: [...manifest.facets.lake.caps.kinds],
              calendars: { ...manifest.facets.lake.caps.calendars },
              ...(manifest.facets.lake.caps.backfillOnlyMarkets === undefined
                ? {}
                : { backfillOnlyMarkets: [...manifest.facets.lake.caps.backfillOnlyMarkets] }),
            },
            ...(manifest.facets.lake.map === undefined
              ? {}
              : { map: { ...manifest.facets.lake.map } }),
            ...(manifest.facets.lake.maps === undefined
              ? {}
              : {
                maps: Object.fromEntries(
                  Object.entries(manifest.facets.lake.maps).map(([market, map]) => [market, { ...map }]),
                ),
              }),
          },
        }),
      ...(manifest.facets.detail === undefined
        ? {}
        : {
          detail: {
            ...manifest.facets.detail,
            caps: {
              sections: [...manifest.facets.detail.caps.sections],
              ...(manifest.facets.detail.caps.planes === undefined
                ? {}
                : { planes: [...manifest.facets.detail.caps.planes] }),
            },
          },
        }),
      ...(manifest.facets.history === undefined
        ? {}
        : {
          history: {
            ...manifest.facets.history,
            caps: {
              ...manifest.facets.history.caps,
              ...(manifest.facets.history.caps.markets === undefined
                ? {}
                : { markets: [...manifest.facets.history.caps.markets] }),
              timeframes: [...manifest.facets.history.caps.timeframes],
              adjust: [...manifest.facets.history.caps.adjust],
              ...(manifest.facets.history.caps.notCoveredStatus === undefined
                ? {}
                : { notCoveredStatus: [...manifest.facets.history.caps.notCoveredStatus] }),
              ...(manifest.facets.history.caps.planes === undefined
                ? {}
                : { planes: { ...manifest.facets.history.caps.planes } }),
            },
          },
        }),
    },
  };
}

const FEATURES = Object.freeze([
  'manifest',
  'provideVenue',
  'provideVenues',
  'catalog',
  'history',
  'snapshot',
  'stream',
  'detail',
  'lake',
  'execution',
  'datasets',
  'scenes',
  'fetchBytes',
] as const);

/**
 * 造一个注册运行时。
 * @param options - 诊断出口与「外部已占用的 venue id」。
 * @returns 运行时。
 */
export function createInvestRuntime(options: InvestRuntimeOptions = {}): InvestRuntime {
  const entries = new Map<string, Entry>();
  const lakeDisposers = new Map<Entry, () => void>();
  const catalogDisposers = new Map<Entry, () => void>();
  const seam = createCredentialSeam(
    options.credentials ?? (() => undefined),
    undefined,
    options.workspaceRoot === undefined ? undefined : createWorkspaceCredentials(options.workspaceRoot),
  );
  const credentialStore = (storeOptions: CredentialStoreOptions): ProviderCredentials =>
    createSeamCredentialStore({ ...storeOptions, seam: () => seam });
  const datasets = createDatasetRegistry();
  const sceneRegistry = createSceneRegistry({ warn: options.warn ?? (() => {}) });
  const homeDir = options.homeDir ?? dshHome();
  let disposed = false;
  let revision = 0;
  // 场景/绑定的任何变化都要让依赖 revision 的缓存（provider 状态、诊断）失效。
  sceneRegistry.subscribe(() => { revision += 1; });

  /**
   * 撤销一批 dataset，并在**真的撤掉了**时通知宿主。
   *
   * 注册表自己按身份检查（晚注册的同 id provider 不会被上一任的 disposer 删掉），
   * 所以通知也必须先问一遍「现在挂着的还是不是这一项」—— 否则一次迟到的清理会
   * 停掉别人刚注册的上游。
   * @param providers - 这次注册的那批。
   * @param dispose - 注册表给的撤销函数。
   * @returns 幂等的撤销函数。
   */
  const notifyOnDatasetRemoval = (
    providers: readonly DatasetProvider[],
    dispose: () => void,
  ): (() => void) => {
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const removed = providers.filter((provider) => datasets.get(provider.id) === provider);
      dispose();
      for (const provider of removed) options.onDatasetRemoved?.(provider.id);
    };
  };

  const assertActive = (): void => {
    if (disposed) throw new InvestError('invest 注册面已经释放', 'registration-disposed');
  };

  /** 校验时可见的全部占用者：外部传入的 + 本运行时已提交的。 */
  const existing = (): ExistingVenue[] => [
    ...(options.taken?.() ?? []).map((id) => ({ id, markets: [] as readonly MarketKey[] })),
    ...[...entries.values()].map((entry) => ({ id: entry.manifest.id, markets: entry.marketKeys })),
  ];

  /** 校验 + 投影；不写任何状态。 */
  const prepare = (manifests: readonly VenueManifest[]): Entry[] => {
    const known = existing();
    const validated: ValidatedManifest[] = [];
    for (const manifest of manifests) {
      const one = validateManifest(manifest, known);
      known.push({ id: one.manifest.id, markets: one.marketKeys });
      validated.push(one);
    }
    return validated.map((one) => {
      const manifest = snapshotManifest(one.manifest);
      return {
        manifest,
        marketKeys: one.marketKeys,
        venue: projectVenue(manifest, options.venueReadHooks),
        info: projectVenueInfo(manifest),
        details: manifest.facets.detail === undefined
          ? []
          : projectDetail(manifest, manifest.facets.detail, options.venueReadHooks),
        lakeFactory: manifest.facets.lake === undefined
          ? undefined
          : projectLake(manifest, manifest.facets.lake),
        executors: manifest.facets.execution === undefined
          ? []
          : projectExecution(manifest, manifest.facets.execution),
        adapter: manifest.facets.execution?.adapter,
      };
    });
  };

  const executorDisposers = new Map<Entry, (() => void)[]>();
  const adapterDisposers = new Map<Entry, () => void>();

  const attachAdapter = (entry: Entry): void => {
    if (entry.adapter === undefined || options.exchangeSink === undefined) return;
    adapterDisposers.set(entry, options.exchangeSink(entry.adapter));
  };

  const detachAdapter = (entry: Entry): void => {
    const dispose = adapterDisposers.get(entry);
    if (dispose === undefined) return;
    adapterDisposers.delete(entry);
    dispose();
  };

  const attachExecutors = (entry: Entry): void => {
    const sink = options.executorSink;
    if (sink === undefined || entry.executors.length === 0) return;
    const disposers: (() => void)[] = [];
    try {
      for (const factory of entry.executors) disposers.push(sink(factory));
    } catch (error) {
      for (const dispose of disposers.reverse()) dispose();
      throw error;
    }
    executorDisposers.set(entry, disposers);
  };

  const detachExecutors = (entry: Entry): void => {
    const disposers = executorDisposers.get(entry);
    if (disposers === undefined) return;
    executorDisposers.delete(entry);
    for (const dispose of disposers.reverse()) dispose();
  };

  const attachLake = (entry: Entry): void => {
    const factory = entry.lakeFactory;
    if (factory === undefined || options.lakeSink === undefined) return;
    lakeDisposers.set(entry, options.lakeSink(factory));
  };

  const detachLake = (entry: Entry): void => {
    const dispose = lakeDisposers.get(entry);
    if (dispose === undefined) return;
    lakeDisposers.delete(entry);
    dispose();
  };

  const attachCatalog = (entry: Entry): void => {
    if (options.catalogSink === undefined) return;
    catalogDisposers.set(entry, options.catalogSink({
      manifest: entry.manifest,
      marketKeys: entry.marketKeys,
    }));
  };

  const detachCatalog = (entry: Entry): void => {
    const dispose = catalogDisposers.get(entry);
    if (dispose === undefined) return;
    catalogDisposers.delete(entry);
    dispose();
  };

  const removeEntry = (entry: Entry): void => {
    if (entries.get(entry.manifest.id) !== entry) return;
    detachAdapter(entry);
    detachExecutors(entry);
    detachLake(entry);
    detachCatalog(entry);
    entries.delete(entry.manifest.id);
    revision += 1;
    options.onVenueRemoved?.(entry.manifest.id);
  };

  const entryOfId = (id: string): Entry | undefined => {
    const exact = entries.get(id);
    if (exact !== undefined) return exact;
    const key = id.trim().toLowerCase();
    if (key === '') return undefined;
    const aliased = [...entries.values()].filter((entry) => (entry.manifest.aliases ?? [])
      .some((alias) => alias.trim().toLowerCase() === key));
    return aliased.length === 1 ? aliased[0] : undefined;
  };

  return {
    fetchBytes(url, init) {
      if (options.fetchBytes === undefined) {
        return Promise.reject(new InvestError('这个部署没有提供出站字节面', 'unsupported-feature'));
      }
      return options.fetchBytes(url, init);
    },

    provideVenues(manifests) {
      assertActive();
      if (manifests.length === 0) return () => {};
      const prepared = prepare(manifests);
      const attached: Entry[] = [];
      try {
        for (const entry of prepared) {
          // 先入列再挂：这样失败的那一条自己也会被回滚，而不是只撤掉前几条。
          attached.push(entry);
          attachLake(entry);
          attachCatalog(entry);
          attachExecutors(entry);
          attachAdapter(entry);
        }
      } catch (error) {
        for (const entry of attached.reverse()) {
          detachAdapter(entry);
          detachExecutors(entry);
          detachLake(entry);
          detachCatalog(entry);
        }
        throw error;
      }
      for (const entry of prepared) entries.set(entry.manifest.id, entry);
      revision += 1;
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        for (const entry of [...prepared].reverse()) removeEntry(entry);
      };
    },

    provideVenue(manifest) {
      assertActive();
      const [entry] = prepare([manifest]);
      if (entry === undefined) throw new InvestError('未注册任何 venue', 'invalid-manifest');
      try {
        attachLake(entry);
        attachCatalog(entry);
        attachExecutors(entry);
        attachAdapter(entry);
      } catch (error) {
        // 半注册比不注册更糟：已经挂上的湖/执行器/适配器全部撤掉。
        detachAdapter(entry);
        detachExecutors(entry);
        detachCatalog(entry);
        detachLake(entry);
        throw error;
      }
      entries.set(entry.manifest.id, entry);
      revision += 1;
      let current = entry;

      const handle = ((): void => {
        removeEntry(current);
      }) as VenueHandle;

      handle.replace = (next) => {
        assertActive();
        if (entries.get(current.manifest.id) !== current) {
          throw new InvestError(`venue ${current.manifest.id} 的注册已经撤销`, 'registration-disposed');
        }
        /*
         * 先校验（返回 trim 后的 id，所以 `' sse '` 与 `'sse'` 是同一个身份），
         * 再投影，最后换表：候选非法时旧条目一个字节都没动。
         * 运行时不写外部注册表，所以这里没有「撤旧失败要回滚」的问题。
         */
        const known = existing().filter((one) => one.id !== current.manifest.id);
        const validated = validateManifest(next, known);
        if (validated.manifest.id !== current.manifest.id) {
          throw new InvestError(
            `replace 不允许改 venue id（${current.manifest.id} → ${validated.manifest.id}）`,
            'invalid-manifest',
          );
        }
        const manifest = snapshotManifest(validated.manifest);
        const replaced: Entry = {
          manifest,
          marketKeys: validated.marketKeys,
          venue: projectVenue(manifest, options.venueReadHooks),
          info: projectVenueInfo(manifest),
          details: manifest.facets.detail === undefined
            ? []
            : projectDetail(manifest, manifest.facets.detail, options.venueReadHooks),
          lakeFactory: manifest.facets.lake === undefined
            ? undefined
            : projectLake(manifest, manifest.facets.lake),
          executors: manifest.facets.execution === undefined
            ? [] : projectExecution(manifest, manifest.facets.execution),
          adapter: manifest.facets.execution?.adapter,
        };
        // 注册表同 id 会抛，所以必须先撤旧再挂新。新条目挂不上时把旧条目挂回去；
        // 连旧条目都挂不回来，就只能让它从表里消失（宁可没有，也不要半注册）。
        detachAdapter(current);
        detachExecutors(current);
        detachLake(current);
        detachCatalog(current);
        try {
          attachLake(replaced);
          attachCatalog(replaced);
          attachExecutors(replaced);
          attachAdapter(replaced);
        } catch (error) {
          detachAdapter(replaced);
          detachExecutors(replaced);
          detachLake(replaced);
          detachCatalog(replaced);
          try {
            attachLake(current);
            attachCatalog(current);
            attachExecutors(current);
            attachAdapter(current);
          } catch {
            // 旧条目可能已经挂回了一部分（lake 成功、executor 失败）。删表前
            // 必须把这次挂回的那部分也摘掉，否则条目从表里消失、sink 里却留着
            // 无法再被寻址的注册。
            detachAdapter(current);
            detachExecutors(current);
            detachLake(current);
            detachCatalog(current);
            // 与 `removeEntry` 同一条出口：条目从表里消失就必须通知宿主，
            // 否则 Hub 的 slot/facets/重试账本会留着一条永远查不到的 venue。
            options.onVenueRemoved?.(current.manifest.id);
            entries.delete(current.manifest.id);
            revision += 1;
          }
          throw error;
        }
        entries.set(replaced.manifest.id, replaced);
        current = replaced;
        revision += 1;
      };

      return handle;
    },

    venues() {
      /*
       * 详情源（空 markets）不是 venue：它没有可读的序列，出现在图表/选择器里
       * 只会多一个点了就 not-covered 的条目。它的展示走 `detailProviders()`。
       */
      return [...entries.values()]
        .filter((entry) => entry.venue !== undefined)
        // 每次给一份深拷贝：投影是只读视图，消费者原地改它不能污染注册快照。
        .map((entry) => cloneVenueInfo(entry.info));
    },

    sources() {
      return [...entries.values()].map((entry) =>
        sourceInfoOf(entry.manifest, entry.venue, entry.manifest.facets.stream !== undefined));
    },

    source(id) {
      const entry = entries.get(id);
      return entry === undefined
        ? undefined
        : sourceInfoOf(entry.manifest, entry.venue, entry.manifest.facets.stream !== undefined);
    },

    venueObjects() {
      return [...entries.values()].flatMap((entry) => (entry.venue === undefined ? [] : [entry.venue]));
    },

    ids() {
      return [...entries.keys()];
    },

    streamOf(venue) {
      return entryOfId(venue)?.manifest.facets.stream;
    },

    quoteOf(venue) {
      return entryOfId(venue)?.manifest.facets.quote;
    },

    streamIds() {
      return [...entries.values()]
        .filter((entry) => entry.manifest.facets.stream !== undefined)
        .map((entry) => entry.manifest.id);
    },



    detailProviders() {
      return [...entries.values()].flatMap((entry) => entry.details);
    },

    lakeFactories() {
      return [...entries.values()].flatMap((entry) => entry.lakeFactory === undefined ? [] : [entry.lakeFactory]);
    },

    executorFactories() {
      return [...entries.values()].flatMap((entry) => entry.executors);
    },

    exchangeAdapters() {
      return [...entries.values()].flatMap((entry) => entry.adapter === undefined ? [] : [entry.adapter]);
    },

    revision() {
      return revision;
    },

    stats() {
      let catalog = 0;
      let history = 0;
      let snapshot = 0;
      let stream = 0;
      let detail = 0;
      let lake = 0;
      let execution = 0;
      for (const entry of entries.values()) {
        if (entry.manifest.facets.catalog !== undefined) catalog += 1;
        if (entry.manifest.facets.history !== undefined) history += 1;
        if (entry.manifest.facets.snapshot !== undefined) snapshot += 1;
        if (entry.manifest.facets.stream !== undefined) stream += 1;
        if (entry.manifest.facets.detail !== undefined) detail += 1;
        if (entry.manifest.facets.lake !== undefined) lake += 1;
        if (entry.manifest.facets.execution !== undefined) execution += 1;
      }
      return {
        venues: [...entries.values()].filter((entry) => entry.venue !== undefined).length,
        facets: { catalog, history, snapshot, stream, detail, lake, execution },
        detailProviders: detail,
      };
    },

    features: FEATURES,

    credentialStore,
    credentials: seam,

    provideProviderConfig(backend) {
      assertActive();
      if (options.providerConfig === undefined) {
        throw new Error('provider config registry is not available in this composition');
      }
      return options.providerConfig.register(backend);
    },

    providerConfigs: () => options.providerConfig?.list() ?? [],

    provideDataset(provider) {
      assertActive();
      return notifyOnDatasetRemoval([provider], datasets.provide(provider));
    },

    provideDatasets(providers) {
      assertActive();
      return notifyOnDatasetRemoval(providers, datasets.provideMany(providers));
    },

    datasets: () => datasets.info(),

    datasetOf: (id) => datasets.get(id),

    provideScene(declaration) {
      assertActive();
      const dispose = sceneRegistry.provideScene(declaration);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        const present = sceneRegistry.scene(declaration.id) === declaration;
        dispose();
        if (present) options.onSceneRemoved?.(declaration.id);
      };
    },

    provideSceneBinding(binding) {
      assertActive();
      return sceneRegistry.provideBinding(binding);
    },

    scenes: () => sceneRegistry.list().map((declaration) => {
      const candidates = sceneRegistry.candidatesOf(declaration.id);
      return {
        id: declaration.id,
        version: declaration.version,
        title: declaration.title,
        candidates: candidates.map((candidate) => candidate.source),
        minIntervalMs: sceneFloorMs(
          declaration,
          candidates,
          (source) => datasets.get(source),
        ),
      };
    }),

    sceneRegistry: () => sceneRegistry,

    homeDir,

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of [...entries.values()]) {
        detachAdapter(entry);
        detachExecutors(entry);
        detachLake(entry);
      }
      entries.clear();
      // 注册表清空也是一次「条目从表里消失」：Hub 的 topic 还拿着那些 provider。
      const remainingDatasets = datasets.list().map((provider) => provider.id);
      datasets.dispose();
      for (const dataset of remainingDatasets) options.onDatasetRemoved?.(dataset);
      const remainingScenes = sceneRegistry.list().map((declaration) => declaration.id);
      sceneRegistry.dispose();
      for (const scene of remainingScenes) options.onSceneRemoved?.(scene);
      revision += 1;
    },
  };
}
