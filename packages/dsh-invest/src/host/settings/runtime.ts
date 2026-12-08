// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 每个工作区一份设置 + 一份行情的运行时。
 *
 * 这一层存在的理由是把「设置」与「依赖它的出站」绑在**同一个根**上:
 *
 * · 全局设置 `~/.dsh/invest/settings.json` 放数据源/连接，工作区
 *   `<workspace>/.dsh/invest/settings.json` 只放 proxy;
 * · 行情缓存与出站探针都必须用**这个工作区**的代理/数据源配置;
 * · 改完设置后,下一次取行情要拿到按新配置建好的实例(否则代理或 baseUrl 的改动
 *   要重启宿主才生效)。
 *
 * 插件更新检查**不**在这里:它问的是 DSH 插件管理器(profile 级,与工作区无关),
 * 由装配侧注入 `updateCheck`,见 `host/update/`。
 *
 * 所以 feed 按根缓存,并用设置的**序列化签名**判断是否要重建。签名而不是「写设置
 * 时通知」:POST 与取行情是两条独立请求,轮询每秒都在发生;比较签名的成本是一次
 * 文件大小级别的字符串比较,而通知机制会在进程里引入一条容易漏掉的边。
 *
 * @module dsh-invest/host/settings/runtime
 */

import { join } from 'node:path';
import type { InvestSettings } from '../../shared/settings.ts';
import { DEFAULT_UPDATE_CHANNEL, type InvestUpdateSnapshot } from '../../shared/update.ts';
import type { ExchangeVenueFactory, Venue } from '../feed/venues.ts';
import type { FetchImpl, FetchJson, FeedSymbolsResult, HostFeed } from '../feed/index.ts';
import { createFetchJsonFor, createHostFeedFor } from '../feed/index.ts';
import { createBarsDiskCache, type BarsDiskCache } from '../feed/bars-cache.ts';
import { trafficMeterFor } from '../feed/meter.ts';
import { createSharedFeed, type LakeReaderLike } from '../feed/shared-feed.ts';
import type { LiveRegistry } from '../feed/live-registry.ts';
import { createOutboundGuard, createSemaphore, type OutboundGuard, type Semaphore } from '../feed/guard.ts';
import { hostGate as processHostGate, type HostGate, type HostGateSnapshot } from '../feed/host-gate.ts';
import { globalCacheDir, globalInvestDir, investDir } from '../paths.ts';
import type { WorkspaceHints } from '../workspace.ts';
import { createSettingsStore, createSplitSettingsStore, type SettingsStore } from './store.ts';

/** 构造参数。 */
export interface InvestRuntimeOptions {
  /** 会话/工具 → 工作区根(与 `/chart` 用同一个解析器)。 */
  readonly resolveRoot: (hints: WorkspaceHints) => Promise<string>;
  /** 插件更新检查(由装配侧接上 DSH 插件管理器;缺席时回答「本部署不支持」)。 */
  readonly updateCheck?: (options?: { readonly force?: boolean }) => Promise<InvestUpdateSnapshot>;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
  /** 结构化遥测出口(行情出站请求)。 */
  readonly telemetry?: (name: string, fields: Record<string, string | number | boolean | null>) => void;
  /** 注入的出站读取面(测试);代理生效时不用它。 */
  readonly fetchImpl?: FetchImpl;
  /** 行情湖的读面(晚绑定:湖在 webServer 注入回调里才建好)。 */
  readonly lake?: () => LakeReaderLike | undefined;
  /** 实时订阅注册表(共享订阅);没有它共享层就不省那几条「只取一根」的读。 */
  readonly live?: () => LiveRegistry | undefined;
  /** 时钟(测试)。 */
  readonly now?: () => number;
  /** 当前注册表里的插件 venue(每次造 feed 时读)。 */
  readonly pluginVenues?: () => readonly Venue[];
  /** 交易所 Key 派生源的 venue 工厂(来自 `ctx.execution 切面`)。 */
  readonly exchangeVenueFor?: ExchangeVenueFactory;
  /** 注册表版本;它变了就必须重建 feed(插件可能比第一次取数晚注册)。 */
  readonly venueSignature?: () => string;
  /**
   * 按工作区根取落盘缓存实例。不给时这里按根自建一个 —— 但同一个根在进程里
   * 只应有**一份**写队列,所以有多个消费者(行情、NAV、盯盘)时由装配侧注入。
   */
  readonly diskCacheFor?: (root: string) => BarsDiskCache;
  /**
   * 按主机的出站闸门（测试注入；缺省用进程里那一份）。
   *
   * 生产路径不传 —— 配额属于本机出口,不属于某个运行时。
   */
  readonly hostGate?: HostGate;
  /** 目录快照优先；返回 undefined 才走旧的 /symbols 缓存。 */
  readonly catalogSymbols?: (venue: string) => Promise<FeedSymbolsResult | undefined>;
}

/** 运行时面。 */
export interface InvestRuntime {
  /** 本次请求所属工作区的设置存储。 */
  settings(hints?: WorkspaceHints): Promise<SettingsStore>;
  /** 读当前设置。 */
  read(hints?: WorkspaceHints): Promise<InvestSettings>;
  /** 规整并保存设置。 */
  write(raw: unknown, hints?: WorkspaceHints): Promise<InvestSettings>;
  /** 按当前设置造好的行情缓存(设置变了就重建)。 */
  feed(hints?: WorkspaceHints): Promise<HostFeed>;
  /**
   * 这个工作区的出站读取面(与行情**共用**同一份计量、退避与并发闸)。
   *
   * 给「不走行情读路径」的调用方用:湖的采集、代理探针。它们各自造一个
   * `createFetchJsonFor` 的话,退避与计量就各记各的 —— 那正是要消掉的东西。
   */
  fetchJson(hints?: WorkspaceHints): Promise<FetchJson>;
  /**
   * 检查插件更新。
   *
   * 不看工作区:更新的是 profile 里的 bundle,与当前工作区无关。参数里留 `hints`
   * 只为不改变调用点形状(路由与动作都按「会话线索」调用)。
   */
  updateCheck(hints?: WorkspaceHints, options?: { readonly force?: boolean }): Promise<InvestUpdateSnapshot>;
  /**
   * 按主机的出站配额快照(见 `host-gate.ts`)。
   *
   * 与工作区无关:出口 IP 是整台机器的。`/health` 用它回答「现在谁在退避、
   * 还有几条在排队」。
   */
  pacing(): HostGateSnapshot;
}

/** 缓存的一条行情实例:签名相同才复用。 */
interface FeedEntry {
  readonly signature: string;
  readonly feed: HostFeed;
  readonly fetchJson: FetchJson;
}

/**
 * 造一个运行时。
 * @param options - 见 {@link InvestRuntimeOptions}。
 * @returns 运行时。
 */
export function createInvestRuntime(options: InvestRuntimeOptions): InvestRuntime {
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  const stores = new Map<string, SettingsStore>();
  const feeds = new Map<string, FeedEntry>();
  /*
   * 全局设置（除 proxy 外）只有一份；工作区 settings 只写 proxy。
   * 全局 store 必须跨根共用，否则两个工作区各缓存一份，后写的覆盖先写的。
   */
  const globalSettingsFile = join(globalInvestDir(), 'settings.json');
  const globalSettingsStore = createSettingsStore({
    file: globalSettingsFile,
    warn,
    projectWrite: (settings) => {
      const { proxy: _proxy, ...rest } = settings;
      return rest;
    },
  });

  /** 根 → 设置存储(同一根必须共用同一个实例,否则内存缓存会互相覆盖)。 */
  const storeFor = (root: string): SettingsStore => {
    let store = stores.get(root);
    if (store === undefined) {
      store = createSplitSettingsStore({
        globalFile: globalSettingsFile,
        globalStore: globalSettingsStore,
        workspaceFile: join(investDir(root), 'settings.json'),
        warn,
      });
      stores.set(root, store);
    }
    return store;
  };

  /*
   * 退避与并发闸**按根**、比 feed 活得久:换设置会重建 feed(RLS 属于旧配置),
   * 但「这个端点刚失败过」是链路事实,不该因为改了一次代理就忘掉。
   */
  const guards = new Map<string, { guard: OutboundGuard; semaphore: Semaphore }>();
  const guardFor = (root: string): { guard: OutboundGuard; semaphore: Semaphore } => {
    let entry = guards.get(root);
    if (entry === undefined) {
      entry = { guard: createOutboundGuard(), semaphore: createSemaphore(6) };
      guards.set(root, entry);
    }
    return entry;
  };

  /*
   * 按主机的出站闸门**不按工作区拆**,也不按运行时拆:出口 IP 的配额是整台
   * 机器的,两个工作区各记一份等于两份配额。缺省拿进程里那一份,测试可注入。
   */
  const hostGate = options.hostGate ?? processHostGate();

  const settingsOf = async (hints: WorkspaceHints = {}): Promise<SettingsStore> =>
    storeFor(await options.resolveRoot(hints));

  const read = async (hints: WorkspaceHints = {}): Promise<InvestSettings> =>
    (await settingsOf(hints)).read();

  /*
   * `feed` 提到返回对象外面:返回对象里的 `fetchJson` 要用它,而 `this` 一旦被
   * 解构(`const { fetchJson } = runtime`)就丢了。闭包没有这个问题。
   *
   * 建实例按根登记 in-flight：冷启动时页面与盯盘（或 `fetchJson` 与 `feed`）会
   * 同时进来，而设置文件是异步读的 —— 不做去重就可能各建一份 LRU、两个落盘缓存
   * 门面与两条单飞账本。签名不同的在飞实例不能搭车（用户可能刚改过设置）。
   */
  const openingFeeds = new Map<string, { readonly signature: string; readonly promise: Promise<FeedEntry> }>();
  /**
   * 根 → 最近一次被请求的签名。
   *
   * 构建是异步的（设置文件读盘），慢一步的旧构建不能把新实例覆盖回旧签名：
   * 那会让下一次 `feed()` 拿到旧配置的 LRU/代理，而用户刚改过设置。
   */
  const desiredSignatures = new Map<string, string>();

  const buildFeed = async (
    root: string,
    settings: InvestSettings,
    signature: string,
    pluginVenues: readonly Venue[],
  ): Promise<FeedEntry> => {
    const { guard, semaphore } = guardFor(root);
    const meter = trafficMeterFor(root);
    const fetchJson = createFetchJsonFor(settings, {
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      ...(options.telemetry === undefined ? {} : { telemetry: options.telemetry }),
      guard,
      hostGate,
      semaphore,
      meter,
      warn,
    });
    // 旧实例没有需要释放的定时器(超时是每次请求的 AbortSignal),直接换掉即可;
    // 它的 LRU 随对象一起回收。
    const feed = createHostFeedFor(settings, {
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      pluginVenues,
      ...(options.exchangeVenueFor === undefined ? {} : { exchangeVenueFor: options.exchangeVenueFor }),
      /*
       * 缓存按**根**造,和 feed 同生命周期:换设置会换 feed,但缓存文件是工作区
       * 的资产,重建实例不该把它丢掉 —— 它只是个读写门面,不带内存状态。
       *
       * 注入优先:同一个根可能还有别的消费者(NAV 的 mark、盯盘的落盘),它们必须
       * 共用**同一个**实例,否则两个实例会各开一条写连接/写队列,同时改同一份存储。
       */
      diskCache: options.diskCacheFor?.(root)
        ?? createBarsDiskCache({ root: globalCacheDir(), warn }),
      ...(options.catalogSymbols === undefined ? {} : { catalogSymbols: options.catalogSymbols }),
      /*
       * 目录先问湖:与 K 线同一个来源,才不会「图能画、选择器搜不到」。
       * 湖没起来 / 索引没有 —— 一律 undefined,由磁盘与上游兜底。
       */
      lakeIndex: async ({ venue, marketType }) => {
        const reader = options.lake?.();
        if (reader?.instruments === undefined) return undefined;
        try {
          const files = await reader.instruments(venue, marketType);
          if (files === undefined || files.length === 0) return undefined;
          return files.map((file) => ({
            symbol: file.symbol,
            marketType: file.marketType,
            status: file.status,
            ...(file.name === undefined ? {} : { name: file.name }),
            ...(file.tickSize === undefined ? {} : { tickSize: file.tickSize }),
          }));
        } catch {
          return undefined;
        }
      },
      // 计量/退避/并发按根共享:即使 feed 因为设置变化重建,状态也还在。
      meter,
      guard,
      semaphore,
      // 遥测同一个出口:否则 venue 读(图表/自选/湖)的拨号进不了 feed.request,
      // 排查「同一请求被打了几次」时只能看到数据面那半。
      ...(options.telemetry === undefined ? {} : { telemetry: options.telemetry }),
      warn,
    });
    /*
     * 共享层包住内层:消费者(图表/自选/盯盘/agent)一律拿到这一层 —— 它们不用
     * 知道湖与实时订阅的存在,而「一份数据一次读」的规则只有一处。
     */
    const shared = createSharedFeed({
      inner: feed,
      ...(options.lake === undefined ? {} : { lake: options.lake }),
      ...(options.live === undefined ? {} : { live: options.live }),
      root,
      warn,
    });
    const entry: FeedEntry = { signature, feed: shared, fetchJson };
    /*
     * 只在「这个签名仍是最近一次请求」时写回缓存。期间可能出现更新的签名
     * （用户改了设置并已经发起新构建）：旧构建完成得晚，不能覆盖新实例。
     */
    if (desiredSignatures.get(root) === signature) feeds.set(root, entry);
    return entry;
  };

  /** 按根取这次设置对应的 entry（feed 与 fetchJson 必须是同一份构建）。 */
  const feedEntryOf = async (hints: WorkspaceHints = {}): Promise<FeedEntry> => {
    const root = await options.resolveRoot(hints);
    const store = storeFor(root);
    const settings = await store.read();
    const pluginVenues = options.pluginVenues?.() ?? [];
    /*
     * 签名带注册表版本:插件可能比第一次取数晚注册。只比较设置会让那次缓存
     * 一直缺一个 venue,直到用户改设置或重启 —— 表现是「装上了但没数据」。
     */
    const signature = `${JSON.stringify(settings)}\u0000${options.venueSignature?.() ?? ''}`;
    desiredSignatures.set(root, signature);
    const cached = feeds.get(root);
    if (cached !== undefined && cached.signature === signature) return cached;
    const pending = openingFeeds.get(root);
    if (pending !== undefined && pending.signature === signature) return pending.promise;
    const promise = buildFeed(root, settings, signature, pluginVenues).finally(() => {
      // 只清自己这一条：期间可能有签名不同的新实例在飞。
      if (openingFeeds.get(root)?.promise === promise) openingFeeds.delete(root);
    });
    openingFeeds.set(root, { signature, promise });
    return promise;
  };

  return {
    settings: settingsOf,
    read,
    async feed(hints = {}) {
      return (await feedEntryOf(hints)).feed;
    },

    async write(raw, hints = {}) {
      return (await settingsOf(hints)).write(raw);
    },

    async fetchJson(hints = {}) {
      /*
       * 直接用**这次**构建返回的 entry，不再回头读 `feeds` 表：那次回读会把
       * 「解析根」重做一遍，并把一个期间换过签名的实例当成本次的出站面。
       */
      return (await feedEntryOf(hints)).fetchJson;
    },

    async updateCheck(_hints = {}, checkOptions = {}) {
      if (options.updateCheck === undefined) {
        return {
          check: { state: 'unavailable', reason: 'host' },
          channel: DEFAULT_UPDATE_CHANNEL,
          checkedAt: options.now?.() ?? Date.now(),
          cached: false,
        };
      }
      return options.updateCheck(checkOptions);
    },

    pacing() {
      return hostGate.snapshot();
    },
  };
}
