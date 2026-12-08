// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情湖运行时：锁、定时器、组装控制面依赖。
 *
 * v1 无守护进程、无 worker：三个定时器（同步 / 压实 / 预算）跟插件实例同生共死。
 * 抢不到写锁时进入只读模式——缓存照常可读，采集与压实不启动，状态里说得清原因。
 *
 * @module dsh-invest/host/lake
 */

import { createLogger } from '../../shared/log.ts';
import { join } from 'node:path';
import type { FetchJson } from '../feed/index.ts';
import { openLakeCache } from './cache.ts';
import type { LakeCache } from './types.ts';
import { ensureLake } from './init.ts';
import { acquireWriterLock, readWriterPid, type WriterLock } from './lock.ts';
import { lakeRoot, marketKeyOf } from './paths.ts';
import { listSeries, reconcileAll, rebuildCache as rebuildCacheDb } from './reconcile.ts';
import { createScheduler, type Scheduler } from './scheduler.ts';
import { isTradableStatus } from './instrument.ts';
import type { CatalogSnapshot } from '../../shared/invest/catalog.ts';
import { closeStateDbs } from './state.ts';
import { healthMap, impossibleForMarket, type MarketHealth } from './health.ts';
import { projectIntent } from './projections.ts';
import {
  createIntent,
  type Intent,
  readIntents,
  removeIntent,
} from './intents.ts';
import {
  readSuppressions,
  removeIntentSuppressions,
  setSuppression,
} from './suppressions.ts';
import { readCompletions, removeCompletion } from './completions.ts';
import { appendRetry, pruneAttempts, readAttempts } from './attempts.ts';
import { marketOfDriver, type Market } from './market.ts';
import { sweepCompaction } from './sweep.ts';
import { handleLakeRoute, type LakeRouteDeps, type SelectorInput } from './routes.ts';
import { seriesForIntent, symbolsOfIntent, type SeriesResolverDeps } from './series.ts';
import type { HttpRequestLike, HttpResponseLike } from './http.ts';
import { createVenueRegistry, type VenueRegistry } from './venues/registry.ts';
import type { MarketMeta, VenueDriver } from './venues/types.ts';

/** 没有注入诊断出口时的后备(console)。 */
const fallbackLog = createLogger(undefined, 'dsh-invest/lake');

/**
 * 默认一拍 5 分钟。e2e/开发可以用 `DSH_INVEST_LAKE_TICK_MS` 缩短；生产不改。
 */
const TICK_MS = 300_000;
function tickIntervalMs(): number {
  const raw = Number(process.env.DSH_INVEST_LAKE_TICK_MS);
  return Number.isFinite(raw) && raw >= 250 ? Math.trunc(raw) : TICK_MS;
}
const SWEEP_MS = 300_000;
const BUDGET_MS = 3_600_000;
/** `rank` 排序时同时在飞的 `volumeOf` 上限（全市场目录有五千多条）。 */
const VOLUME_CONCURRENCY = 16;

/** 运行时参数。 */
export interface LakeRuntimeOptions {
  readonly root?: string;
  readonly http: FetchJson;
  readonly now?: () => number;
  readonly warn?: (message: string) => void;
  /**
   * 驱动表。插件注册的驱动写进同一张表,所以湖运行时读得到**晚到**的驱动。
   * 给了它就把 `drivers` 注册进同一张表;没有 registry 时新建一张。
   */
  readonly registry?: VenueRegistry;
  readonly drivers?: readonly VenueDriver[];
  /** `venue:marketType` → 本地模拟执行器 id；由宿主注入（湖不认识执行器 id 语法）。 */
  readonly paperExecutorOf?: (venue: string, marketType: string) => string | undefined;
  /** 目录快照优先；没有或为空时回退驱动名录。 */
  readonly catalog?: () => { snapshotFor(venue: string, marketType: string): CatalogSnapshot | undefined } | undefined;
}

/** 调度读数；给「自动化任务」内置分节用。 */
export interface LakeScheduleStatus {
  readonly started: boolean;
  readonly readOnly: boolean;
  readonly nextAt?: number;
  readonly lastRun?: { readonly at: number; readonly ok: boolean; readonly error?: string };
}

/** 运行时。 */
export interface LakeRuntime {
  start(): Promise<void>;
  stop(): Promise<void>;
  deps(): LakeRouteDeps | undefined;
  /**
   * 湖的只读视图:根、是否只读、以及**另一个**写者的 pid。
   *
   * 与 `deps()` 分开是刻意的:`deps()` 会 `ensureCache()`(建 `_cache/lake.sqlite`),
   * 而 `/health` 一次都不该因为「看一眼湖」而写盘。`writerPid` 只在只读时出现
   * —— 非只读意味着锁在本进程手里,报自己的 pid 对调用方没有信息量。
   */
  face(): { root: string; readOnly: boolean; writerPid?: number };
  handle(req: HttpRequestLike, res: HttpResponseLike, route: string): Promise<boolean>;
  /** 运行时健康（旧 syncer 状态面下线后的替代：由事实重算，见 `health.ts`）。 */
  status(): { readonly state: MarketHealth['state']; readonly readOnly: boolean };
  /** 调度读数：是否已启动、只读、下次 tick 与上一拍结果。 */
  schedule(): LakeScheduleStatus;
  tick(): Promise<void>;
}

/** 造运行时（不启动）。 */
export function createLakeRuntime(options: LakeRuntimeOptions): LakeRuntime {
  const now = options.now ?? Date.now;
  const warn = options.warn ?? ((message: string) => fallbackLog.warn(message));
  const root = options.root ?? lakeRoot();
  const cachePath = join(root, '_cache', 'lake.sqlite');

  let cache: LakeCache | undefined;
  const registry = options.registry ?? createVenueRegistry();
  for (const driver of options.drivers ?? []) registry.register(driver);

  let lock: WriterLock | undefined;
  let readOnly = false;
  let starting: Promise<void> | undefined;
  let closed = false;
  let startedAt: number | undefined;
  let lastTickAt: number | undefined;
  let lastTickOk: boolean | undefined;
  let lastTickError: string | undefined;
  const timers: NodeJS.Timeout[] = [];

  const ensureCache = (): LakeCache | undefined => {
    if (cache !== undefined) return cache;
    try {
      cache = openLakeCache({ path: cachePath, lakeRoot: root, now, warn });
      return cache;
    } catch (error) {
      warn(`[lake] 缓存不可用: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  };

  /**
   * `venue:marketType` → 市场。
   *
   * 与调度器内部的折叠同口径：驱动级元数据（日历/周期/文案）挂在 `driver` 上，把
   * `driver.bars` 当市场驱动会丢掉日历，让有休市的市场在投影里被当成 24x7。
   */
  function marketOf(venue: string, marketType: string): Market | undefined {
    const driver = registry.get(venue, marketType);
    if (driver === undefined) return undefined;
    const meta = driver as VenueDriver & Partial<MarketMeta>;
    return marketOfDriver({
      ...driver.bars,
      ...(meta.label === undefined ? {} : { label: meta.label }),
      ...(meta.timeframes === undefined ? {} : { timeframes: meta.timeframes }),
      ...(meta.calendar === undefined ? {} : { calendar: meta.calendar }),
      ...(meta.volumeOf === undefined ? {} : { volumeOf: meta.volumeOf }),
    }, marketType);
  }

  /**
   * 某个市场的标的清单：名录索引优先，索引里还没有这个市场才问上游。
   *
   * `driver.bars.listInstruments()` 是一次**网络请求**（binance 的 exchangeInfo、
   * ccxt 的 load_markets），而 follow 的 `all` / `rank` 每拍都要重解 selector —— 让
   * 调度器每一拍都打一次上游，既费配额也会在上游变慢时把 tick 卡住。名录是慢变量
   * （一天一刷），索引就是它的权威读面；新湖上索引还没建时才回退到实时目录。
   */
  async function symbolsOfVenue(
    venue: string,
    marketType: string,
    driver: VenueDriver,
  ): Promise<readonly string[]> {
    /*
     * 只要**可交易**的标的：目录里留着历史 BREAK/退市（币安现货 5123 条里 2375 条
     * 是 BREAK），排序/全量下载会把它们当正常标的，取数必然 400。状态词各家不同
     * （binance TRADING、sse/szse active），所以按语义归一后过滤。
     */
    /*
     * 名录缓存里的 symbol 才是湖的取数单位（上游认的写法）。目录（catalog）的
     * ticker 是展示身份：币安期货是 `linear-usdt:BTC/USDT:USDT` 这种带市场段和
     * 结算段的规范形状，直接当 selector.symbols 会被 `seriesId` 的冒号判据拒掉，
     * 也会拼出上游不认的 K 线 URL。缓存没有这个市场时才退到目录。
     */
    const cache = ensureCache();
    const cached = cache === undefined ? [] : cache.instrumentsOf(venue, marketType);
    const rows = cached.length > 0 ? cached : await driver.bars.listInstruments();
    const symbols = rows
      .filter((instrument) => isTradableStatus(instrument.status))
      .map((instrument) => instrument.symbol);
    if (symbols.length > 0) return [...new Set(symbols)].sort();
    const snapshot = options.catalog?.()?.snapshotFor(venue, marketType);
    if (snapshot === undefined) return [];
    const fallback: string[] = [];
    const prefix = `${marketType}:`;
    for await (const page of snapshot.iterate({ status: 'trading' })) {
      for (const row of page) {
        fallback.push(row.ticker.startsWith(prefix) ? row.ticker.slice(prefix.length) : row.ticker);
      }
    }
    return [...new Set(fallback)].sort();
  }

  /**
   * 解析 selector：`list` 直接返回清单，`all` / `rank` 走驱动目录。
   *
   * `rank` 的排序依据是市场层的 `volumeOf`；provider 目前都没提供它，此时按目录顺序取
   * 前 N —— 不在这里编一个假成交量。`/lake/markets/:venue/:marketType/symbols?order=volume`
   * 用同一份 `volumeOf`，没有它时也如实退回 symbol 顺序（响应里的 `order` 说清实际口径）。
   */
  async function resolveSelection(
    venue: string,
    marketType: string,
    selector: SelectorInput,
  ): Promise<readonly string[]> {
    if (selector.kind === 'list') return selector.symbols;
    const driver = registry.get(venue, marketType);
    if (driver === undefined) throw new TypeError(`行情湖没有注册市场 ${venue}:${marketType}`);
    const symbols = await symbolsOfVenue(venue, marketType, driver);
    if (selector.kind === 'all') return symbols;
    const order = selector.order ?? 'volume';
    const volumeOf = marketOf(venue, marketType)?.volumeOf;
    if (order === 'symbol' || volumeOf === undefined) {
      // 没有成交量源时如实退回目录顺序；调用方从 /symbols 的 order 字段能看出实际口径。
      return symbols.slice(0, selector.rank);
    }
    if (volumeOf !== undefined) {
      /*
       * 目录可能有五千多个标的：一次 `Promise.all` 把 `volumeOf` 全打出去，等于同时
       * 发起几千个请求（上游限流、事件循环也跟着堵）。分批就够把 I/O 打满。
       */
      const scored: { symbol: string; volume: number | undefined }[] = [];
      for (let start = 0; start < symbols.length; start += VOLUME_CONCURRENCY) {
        const chunk = symbols.slice(start, start + VOLUME_CONCURRENCY);
        scored.push(...await Promise.all(chunk.map(async (symbol) => ({
          symbol,
          volume: await volumeOf(symbol).catch(() => undefined),
        }))));
      }
      scored.sort((a, b) => (b.volume ?? -Infinity) - (a.volume ?? -Infinity));
      return scored.slice(0, selector.rank).map((entry) => entry.symbol);
    }
    return symbols.slice(0, selector.rank);
  }

  /**
   * 调度器懒建：缓存可能还没打开（`deps()` 也能在 `start()` 前被调用），而
   * `rebuildCache` 会换掉缓存对象 —— 那时必须重建，否则调度器手里是已 close 的旧库。
   * 代价是内存里的权重桶/退避清零；缓存重建本身就是一次全量重扫，可以接受。
   */
  let scheduler: Scheduler | undefined;
  /** 调度器绑在哪个缓存实例上：`rebuildCache` 会关掉旧的，必须跟着换。 */
  let schedulerCache: LakeCache | undefined;
  function schedulerOf(): Scheduler | undefined {
    const current = ensureCache();
    if (current === undefined) return undefined;
    if (scheduler !== undefined && schedulerCache === current) return scheduler;
    schedulerCache = current;
    scheduler = createScheduler({
      root,
      cache: current,
      registry,
      intents: () => readIntents(root),
      suppressions: () => readSuppressions(root),
      completions: () => readCompletions(root),
      attempts: () => readAttempts(root),
      /*
       * reader Intent 是读派生的需求：坏的序列（例如被记成 spot 的永续）每拍重试
       * 都只换一次 400。删掉它，下一读若还需要会自己重建。
       */
      dropReaderIntent: async (intent) => { await removeIntent(root, intent.id); },
      now,
      warn,
      symbolsOf: async (intent) => {
        if (intent.selector.kind === 'list') return intent.selector.symbols;
        if (intent.selector.kind === 'rank') {
          return resolveSelection(intent.venue, intent.marketType, {
            kind: 'rank',
            rank: intent.selector.rank ?? 1,
          });
        }
        return resolveSelection(intent.venue, intent.marketType, { kind: 'all' });
      },
      /*
       * 可交易目录是**缓存读**，刻意不走 `symbolsOfVenue` 的上游回退（那条回退是给
       * follow 的 `all` / `rank` 的 —— 它们非有目录不可）。它在这里只是一个可选的
       * 收窄：索引还没建时返回 `undefined` 就是不收窄，而不是在规划里插一次网络请求。
       * 否则冷启动的第一拍会被后台名录刷新（ccxt 一百多个市场）卡住，重新变成
       * 「点开始下载后一直 queued」；索引一落盘，下一拍自然开始收窄。
       */
      tradableSymbols: async (venue, marketType) => {
        const current = ensureCache();
        if (current === undefined) return undefined;
        const rows = current.instrumentsOf(venue, marketType);
        if (rows.length === 0) return undefined;
        const symbols = rows
          .filter((instrument) => isTradableStatus(instrument.status))
          .map((instrument) => instrument.symbol);
        return symbols.length === 0 ? undefined : [...new Set(symbols)];
      },
    });
    return scheduler;
  }

  /**
   * 跑一拍并把结果记成展示事实。定时器与手动 tick 都走这里，避免两条路径各记一份。
   */
  async function runTick(): Promise<void> {
    if (lock === undefined) return;
    const at = now();
    try {
      await schedulerOf()?.tick();
      lastTickAt = at;
      lastTickOk = true;
      lastTickError = undefined;
    } catch (error) {
      lastTickAt = at;
      lastTickOk = false;
      lastTickError = error instanceof Error ? error.message : String(error);
      warn(`[lake] Intent 调度失败: ${String(error)}`);
    }
  }

  /**
   * 一次读齐健康事实并折算成每个市场的快照。
   *
   * `/lake/status` 与 `/lake/markets` 是**轮询**接口，所以事实读取带 2 秒 TTL：
   * 一次轮询里每个市场问一次，共用同一份读取；跨轮询重新读，健康不会在内存里过期到
   * 误导的程度（2 秒对面板足够新）。
   *
   * 一次性 Intent 的「完成」不能只看 completion（只有 latest 写它）：range 要用覆盖
   * 事实判定，所以这里借 `projectIntent` 的同一套口径算一遍 `done` 集合 —— 否则已完成
   * 的 range 会被永远算进 `pendingJobs`。
   */
  let healthCache: { at: number; value: Promise<Map<string, MarketHealth>> } | undefined;
  const HEALTH_TTL_MS = 2_000;
  /**
   * 每次快照最多验这么多条一次性 Intent 的覆盖。读面会给每条序列建一条 reader Intent，
   * 序列多时逐一验覆盖会把一次轮询拖成秒级；超出的按「未完成」算（宁可多报待处理，
   * 也不为了一个计数去扫全湖）。
   */
  const HEALTH_DONE_MAX = 100;
  function currentHealth(): Promise<Map<string, MarketHealth>> {
    const at = now();
    if (healthCache !== undefined && at - healthCache.at < HEALTH_TTL_MS) return healthCache.value;
    const value = (async (): Promise<Map<string, MarketHealth>> => {
      const [intents, suppressions, completions, attempts] = await Promise.all([
        readIntents(root),
        readSuppressions(root),
        readCompletions(root),
        readAttempts(root),
      ]);
      const done = await finishedOneShot(intents, suppressions, completions, at);
      const refs = registry.list().flatMap((driver) => driver.marketTypes.map((marketType) => ({
        venue: driver.id,
        marketType,
        market: marketOf(driver.id, marketType),
      })));
      return healthMap(
        {
          intents,
          suppressions,
          completions,
          attempts,
          readOnly: lock === undefined,
          now: at,
          done,
        },
        refs,
      );
    })();
    healthCache = { at, value };
    // 读失败不留缓存：下一次轮询直接重试，而不是把一次失败钉住 2 秒。
    value.catch(() => { if (healthCache?.value === value) healthCache = undefined; });
    return value;
  }

  /** 已完成的一次性 Intent（latest 看 completion，range 看覆盖投影；读不出来算未完成）。 */
  async function finishedOneShot(
    intents: Awaited<ReturnType<typeof readIntents>>,
    suppressions: Awaited<ReturnType<typeof readSuppressions>>,
    completions: Awaited<ReturnType<typeof readCompletions>>,
    at: number,
  ): Promise<Set<string>> {
    const done = new Set<string>();
    const cacheNow = ensureCache();
    if (cacheNow === undefined) return done;
    const paused = new Set(
      suppressions.items
        .filter((item) => item.scope.kind === 'intent')
        .map((item) => (item.scope as { readonly intentId: string }).intentId),
    );
    const resolver: SeriesResolverDeps = {
      root,
      cache: cacheNow,
      warn,
      market: (venue, marketType) => marketOf(venue, marketType),
      resolveSeries: (request) => resolveSelection(request.venue, request.marketType, request.selector),
      completions: { read: async () => completions },
      now,
    };
    let checked = 0;
    for (const intent of intents.intents) {
      if (intent.target.kind === 'follow' || paused.has(intent.id)) continue;
      const market = marketOf(intent.venue, intent.marketType);
      if (market === undefined) continue;
      /*
       * 市场根本不支持这条 Intent 的 kind/tf：调度器每一拍都会跳过它，它永远等不到
       * 完成。把它当成已结算，否则一条 1m Intent 打到一个只有 1d 的市场，就会让这个
       * 市场永远显示「回补中」、pendingJobs 永远不归零。
       */
      if (impossibleForMarket(intent, market)) {
        done.add(intent.id);
        continue;
      }
      const completion = completions.items[intent.id];
      if (intent.target.kind === 'latest') {
        // latest 没有 completion 就一定没完成；不要为了 health 去展开 5224 条序列。
        if (completion !== undefined) done.add(intent.id);
        continue;
      }
      if (checked >= HEALTH_DONE_MAX) continue;
      checked += 1;
      try {
        const rows = await seriesForIntent(resolver, intent, completion === undefined ? {} : { completion });
        const view = projectIntent({
          intent,
          series: rows,
          market,
          suppressions,
          ...(completion === undefined ? {} : { completion }),
          now: at,
        });
        if (view.state === 'done') done.add(intent.id);
      } catch {
        // 读不出来就当没完成：宁可多报一条待处理，也不谎称已经完成。
      }
    }
    return done;
  }

  const deps = (): LakeRouteDeps | undefined => {
    const current = ensureCache();
    if (current === undefined) return undefined;
    // 序列解析器与路由共用同一份事实读取器；`deps()` 每次现建，所以缓存重建后自动拿到新库。
    const resolver: SeriesResolverDeps = {
      root,
      cache: current,
      warn,
      market: (venue, marketType) => marketOf(venue, marketType),
      resolveSeries: (request) => resolveSelection(request.venue, request.marketType, request.selector),
      completions: { read: () => readCompletions(root) },
      now,
    };
    return {
    root,
    cache: current,
    registry,
    // 只有**持有写锁**的实例才能写：`start()` 之前 lock 也是 undefined，
    // 所以启动前的请求同样回 409（而不是先写盘再被锁真相打脸）。
    readOnly: () => lock === undefined,
    writerPid: () => lock?.pid,
    now,
    warn,
    market: (venue, marketType) => marketOf(venue, marketType),
    ...(options.paperExecutorOf === undefined ? {} : { paperExecutorOf: options.paperExecutorOf }),
    resolveSeries: (request) => resolveSelection(request.venue, request.marketType, request.selector),
    seriesForIntent: (intent, options) => seriesForIntent(resolver, intent, options),
    intentSymbols: (intent) => symbolsOfIntent(resolver, intent),
    intents: {
      read: () => readIntents(root),
      create: (input, at) => createIntent(root, input, at),
      remove: (id) => removeIntent(root, id),
    },
    suppressions: {
      read: () => readSuppressions(root),
      set: (scope, paused, at) => setSuppression(root, scope, paused, at),
      removeIntent: (id) => removeIntentSuppressions(root, id),
    },
    completions: {
      read: () => readCompletions(root),
      remove: (id) => removeCompletion(root, id),
    },
    attempts: {
      read: () => readAttempts(root),
      retry: (id, at) => appendRetry(root, id, at),
    },
    // 与 timer 同一道门：没有写锁就绝不跑调度器（`tick()` 会写 tail/attempt）。
    scheduler: { tick: async () => { if (lock === undefined) return; await runTick(); } },
    health: async (venue, marketType) => (await currentHealth()).get(marketKeyOf(venue, marketType))
      ?? {
        state: 'idle',
        readOnly: lock === undefined,
        lastClosedBar: null,
        lagMs: null,
        pendingJobs: 0,
        rateLimitedUntil: null,
        lastError: null,
      },
    rebuildCache: async () => {
      const previous = cache;
      previous?.close();
      // 换库之后调度器手里那份引用已经 close，下一次用必须重建。
      scheduler = undefined;
      try {
        cache = await rebuildCacheDb({ root, cachePath, lakeRoot: root, now, warn });
      } catch (error) {
        cache = openLakeCache({ path: cachePath, lakeRoot: root, now, warn });
        throw error;
      }
    },
    listSeries: (query) => listSeries(ensureCache() as LakeCache, query),
    };
  };

  /**
   * 不建缓存、不建目录、不清理锁:只回答「根在哪、谁能写、写的是谁」。
   *
   * `readOnly` 的判据与 `deps().readOnly()` 一致(`lock === undefined`),
   * 但 `writerPid` 的语义反过来:只读时读锁文件,拿**别人**的 pid;自己持锁时
   * 不给这个字段。deps() 里的 `lock?.pid` 恰好相反 —— 那会让 doctor 在
   * 「本实例能写」时报一个 pid,真正想知道「谁占着」时反而什么都没有。
   */
  const face = (): { root: string; readOnly: boolean; writerPid?: number } => {
    const readOnly = lock === undefined;
    if (!readOnly) return { root, readOnly };
    const writerPid = readWriterPid(root);
    return writerPid === undefined ? { root, readOnly } : { root, readOnly, writerPid };
  };

  return {
    start(): Promise<void> {
      if (starting !== undefined) return starting;
      starting = (async (): Promise<void> => {
        await ensureLake(root);
        if (closed) return;
        if (ensureCache() === undefined) { readOnly = true; return; }
        lock = await acquireWriterLock(root, now);
        readOnly = lock === undefined;
        if (readOnly) {
          warn('[lake] 另一个实例正在写这个湖，本实例只读');
        }
        await reconcileAll({ root, cache: ensureCache() as LakeCache, warn });
        if (closed) return;
        if (!readOnly) {
          await sweepCompaction({ root, cache: ensureCache() as LakeCache, warn, now, force: true });
          /*
           * 启动时先清一次尝试日志：库里可能积着已经删掉的 Intent 的失败历史，
           * 每一拍/每次健康轮询都要读它。放后台，不挡第一拍；删完 VACUUM 缩文件。
           */
          void pruneAttempts(root, { now: now() })
            .then((result) => {
              if (result.removed > 0) {
                warn(`[lake] 尝试日志清理：删除 ${result.removed} 条，剩余 ${result.remaining} 条 / ${result.bytes} 字节`);
              }
            })
            .catch((error: unknown) => warn(`[lake] 尝试日志清理失败: ${String(error)}`));
        }
        if (closed) return;
        startedAt = now();
        const tickMs = tickIntervalMs();
        const tick = setInterval(() => {
          // 只读实例不能写：调度器会写 tail/attempt/completion。
          if (lock === undefined) return;
          void runTick();
        }, tickMs);
        const sweep = setInterval(() => {
          if (readOnly) return;
          void sweepCompaction({ root, cache: ensureCache() as LakeCache, warn, now }).catch((error: unknown) => warn(`[lake] 压实失败: ${String(error)}`));
        }, SWEEP_MS);
        const budget = setInterval(() => {
          const current = ensureCache();
          current?.evict(256 * 1024 * 1024);
          current?.indicatorEvict(128 * 1024 * 1024);
        }, BUDGET_MS);
        // 尝试日志的保留策略：6 小时一轮。
        const attemptsPrune = setInterval(() => {
          if (lock === undefined) return;
          void pruneAttempts(root, { now: now() }).catch((error: unknown) => {
            warn(`[lake] 尝试日志清理失败: ${String(error)}`);
          });
        }, 6 * 3_600_000);
        for (const timer of [tick, sweep, budget, attemptsPrune]) {
          timer.unref();
          timers.push(timer);
        }
        // 启动先跑一拍，别让新宿主空等一个兜底周期。
        await runTick();
      })().catch((error: unknown) => {
        warn(`[lake] 启动失败: ${error instanceof Error ? error.message : String(error)}`);
      }).finally(() => { starting = undefined; });
      return starting;
    },
    async stop(): Promise<void> {
      closed = true;
      await starting?.catch(() => undefined);
      for (const timer of timers) clearInterval(timer);
      timers.length = 0;
      /*
       * 先等在途的那一拍写完再关缓存/放写锁：路由建完 Intent 会 fire-and-forget
       * 踢一拍，停在它中间的话，下个实例可能看到半份文件（测试里删临时目录也会
       * 撞 ENOTEMPTY）。关掉定时器之后调用，不会再起新的一拍。
       */
      await scheduler?.idle().catch(() => undefined);
      try { cache?.close(); } catch { /* 已关闭 */ }
      /*
       * 状态库的连接是进程级复用的（`_state/invest.sqlite`）：不关就会拖住 WAL 与
       * 文件句柄。这里只关本湖根的 —— `closeStateDbs` 关全部，因为测试会在同一进程里
       * 反复建/删临时湖；生产里通常也只有一个。
       */
      closeStateDbs();
      await lock?.release();
      lock = undefined;
    },
    deps,
    face,
    handle: async (req, res, route) => {
      const current = deps();
      if (current === undefined) return false;
      return handleLakeRoute(req, res, route, current);
    },
    /*
     * 全局状态没有独立真源了：实际的健康按市场给（`/lake/status` 的 venues、
     * `/lake/markets` 的 health）。这里只回答「本实例能不能写」。
     */
    status: () => ({ state: 'idle' as const, readOnly: lock === undefined }),
    schedule() {
      const anchor = lastTickAt ?? startedAt;
      const nextAt = anchor === undefined || lock === undefined ? undefined : anchor + tickIntervalMs();
      return {
        started: startedAt !== undefined,
        readOnly: lock === undefined,
        ...(nextAt === undefined ? {} : { nextAt }),
        ...(lastTickAt === undefined || lastTickOk === undefined
          ? {}
          : {
              lastRun: {
                at: lastTickAt,
                ok: lastTickOk,
                ...(lastTickError === undefined ? {} : { error: lastTickError }),
              },
            }),
      };
    },
    // 只读实例（或 start 之前）不 tick：调度器会写 tail / 尝试日志 / 完成事实。
    tick: runTick,
  };
}
