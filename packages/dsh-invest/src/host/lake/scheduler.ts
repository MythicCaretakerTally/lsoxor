// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 无队列调度器：每 tick 从「事实」重新派生 work，执行完立刻把结果写回事实。
 *
 * 没有队列文件，甚至没有内存队列：游标就是覆盖索引与尝试日志
 * （`coverage.ts` / `attempts.ts`）。于是重启不需要恢复任何东西，tick 之间也不存在
 * 「已排但还没做」的半状态；`sync.ts` 的持久队列在这里被刻意丢掉。
 *
 * 八处刻意的取舍：
 *
 * 1. **四份状态接受「值或读取器」**。读取器每 tick 现读：路由写入的暂停 / 重试 /
 *    完成事实下一 tick 就可见，不必重建调度器。传值仍然支持（测试与一次性调用点），
 *    但值的快照不会自己变新。
 * 2. **市场每 tick 从注册表重建**。驱动是晚注册的（`index.ts` 在 apply 期才拿到
 *    provider），构造时缓存一张市场表会让后注册的市场永远不存在。
 * 3. **执行前的逐序列围栏**。`planWork` 内部会调 `seriesIdOf` 与 `lastClosedBar`，
 *    两者对坏标的 / 装不下的 tf 都会抛；不在规划前按 series 粒度剥掉它们，
 *    一个坏序列会把整个 tick 的 work 全部取消。能力过滤（kind / tf）同理在这里做，
 *    因为规划器明确只回答「事实上的缺口在哪」。**被裁过的 Intent 记进 `pruned`**：
 *    它只下载了请求全集的一部分，永远不写「完成」（见第 6 条）。
 * 4. **权重令牌桶与退避都只在内存里，按 `venue:marketType`**。配额是分钟级事实，
 *    重启后从满桶重新开始即可；落盘只是给会过期的信息造第四份状态文件。令牌桶按
 *    `limits.cost(request)` 扣，不够就本轮跳过该市场且**不占** `perTick` —— 配额
 *    不足不是「试过了」，不该挤掉别的市场。fatal 不同：它写进尝试日志，由
 *    `blockedWindows` 跨越重启继续挡住那个序列。
 * 5. **上游错误与本地写入分开判**。只有 `fetchBars` 的异常交给 `classifyError`；
 *    `recordBars` / `appendAttempt` 失败（磁盘满、只读）只 warn + 瞬时退避，
 *    否则 FMP/CCXT 会把 ENOSPC 归成 fatal，把一个窗口永久钉死。
 * 6. **latest 完成从严**：`resolvedTo` 取所有 tf 的 `lastClosedBar` 最小值
 *    （`targetEnd` 对一个 Intent 的每个 tf 用同一个 `resolvedTo`，取最小值才不会
 *    把任一 tf 推出它自己的最后一根收盘 bar）；被裁过（`pruned`）、有 `missing`、
 *    有 `unknown`、被 `blockedWindows` 挡住，任一成立都不写，已有 completion 绝不覆盖。
 *    `unknown` 尤其不能当成「已覆盖」——它只说明这段区间读不出来。
 * 7. **每轮只扫一段**。规划成本是 O(序列数)，而执行上限是 `perTick`（缺省 90）：
 *    全市场 Intent 每轮全量解析覆盖就是拿几千次磁盘扫描换 3 个请求。所以每个 Intent
 *    维护一个扫描游标，每轮只看一段（`scanWindow`，缺省 512），跑满一圈回到起点。
 *    游标不改变任何事实，只决定「这一拍看哪一段」；latest 的完成判定也只在整圈
 *    没有活时才做，否则它会在每轮把同样的几千条序列重扫一遍。
 *    台账/日历同理：一个 tick 内按市场读一次，不再逐序列读 CSV。
 * 8. **结算（settlement）只写在真的终态上，而且只在整圈没有活的那一拍写**。
 *    `latest` 的终态事实就是 completion：第一次追平写它、紧接着按它的 `at` 结算；已有
 *    completion（升级前就追平、或上一次结算写盘失败）按同一个 `at` 补结算，重试写盘不会
 *    把完成时刻往后挪 —— 而且它比 `pruned` 更硬：冻结过的完成事实不会因为市场后来少了
 *    kind/tf 而退回未完成。`range` 的终态是「所有序列在 `[targetStart, targetEnd]` 上
 *    覆盖完整」**且 `target.to` 之后不会再有请求到的数据到达**：`to` 落在一根还没收盘的
 *    bar 里时先不结算，否则这一拍写下的 `done` 会被下一拍的新 work 推翻（代价是「下载到
 *    今天」要多等一根 bar）。区间必须与规划器/投影同源 —— `targetEnd` 会把 `to` 裁到
 *    最后一根已收盘的 bar 并按日线取整；直接拿 Intent 原始的 `to` 验覆盖会让 UI 提交的
 *    本地日界（或提交那一刻）永远差一小段，任务永远结算不了。被裁过（`pruned`）、暂停、
 *    `from > 终点`（区间还没开始）都不算 done；`follow` 没有终态，永不结算。detail 也
 *    不由这一层写：它是 UI 文案，要展示的「已完成」由投影/界面本地化。
 *    结算文件读不出来时只告警并跳过本拍结算：它是派生的展示事实，坏文件不能挡住下载。
 *    存储层仍然严格（不回落成空、不覆盖坏文件），兜底由消费者各自做。
 *
 * @module dsh-invest/host/lake/scheduler
 */

import { createLogger } from '../../shared/log.ts';
import { appendAttempt, blockedWindows, groupAttemptsBySeries, readAttempts, type AttemptEvent } from './attempts.ts';
import { upsertCheck } from './checks.ts';
import { readCalendar } from './calendar.ts';
import { readChecks, type CheckRow } from './checks.ts';
import { completionOf, readCompletions, setCompletion, type CompletionsFile } from './completions.ts';
import { resolveCoverage, type CoverageDeps, type CoverageSegment } from './coverage.ts';
import type { Intent, IntentsFile } from './intents.ts';
import { lastClosedBar, marketOfDriver, openRanges, type Market } from './market.ts';
import { isPortableSegment, seriesIdOf } from './paths.ts';
import { recordBars } from './record.ts';
import { readSettlements, settleMany, type SettlementInput, type SettlementsFile } from './settlements.ts';
import { isSuppressed, type SuppressionsFile } from './suppressions.ts';
import { lakeTimeframeMs, type LakeCache, type SeriesKey, type Timeframe } from './types.ts';
import type { VenueRegistry } from './venues/registry.ts';
import type {
  BarPage,
  BarRequest,
  MarketCalendar,
  MarketDriver,
  MarketMeta,
  VenueDriver,
  VenueErrorKind,
} from './venues/types.ts';
import { marketKeyOf, planWork, targetEnd, targetStart, type WorkItem } from './work.ts';

/** 没有注入诊断出口时的后备(console)。 */
const fallbackLog = createLogger(undefined, 'dsh-invest/lake/scheduler');

/** 一个状态源：值，或每 tick 现取的读取器。 */
type StoreSource<T> = T | (() => T | Promise<T>);

/** 调度器参数。 */
export interface SchedulerOptions {
  readonly root: string;
  readonly cache: LakeCache;
  readonly registry: VenueRegistry;
  readonly intents: StoreSource<IntentsFile | readonly Intent[]>;
  readonly suppressions: StoreSource<SuppressionsFile>;
  readonly completions: StoreSource<CompletionsFile>;
  readonly attempts: StoreSource<readonly AttemptEvent[]>;
  /** 测试注入；缺省是真的 `recordBars`。 */
  readonly record?: typeof recordBars;
  readonly now?: () => number;
  readonly warn?: (message: string) => void;
  /** 一轮最多执行多少次取数（失败也算）。缺省 50；市场权重桶 + 每市场最小间隔仍是硬上限。 */
  readonly perTick?: number;
  /**
   * 每个 Intent 每轮最多扫多少条序列（每条一次覆盖解析）。缺省 512。
   *
   * 全市场 Intent 有五千多条序列，而一轮最多发 {@link perTick} 个请求：每轮都从头
   * 解析全部覆盖，等于为了 3 个请求扫五千次盘（空湖实测 1.3 秒，真实湖上更慢，
   * 而且这段时间里宿主的事件循环什么都干不了）。给了窗口就只扫一段并推进游标，
   * 一圈下来每条序列都会被看到。`0` 表示不限制（测试与一次性调用点可用）。
   */
  readonly scanWindow?: number;
  /** 单个窗口的上限，原样交给 `planWork`。 */
  readonly maxWindowMs?: number;
  /**
   * 每拍最多规划多少个 Intent（按「最近活动」排序取前 N）。
   *
   * 这是给规划 CPU 设的上限，不是删除：更老的 Intent 留在湖里，等它们的优先级
   * 回到前 N（或用户重试）再继续。缺省 {@link DEFAULT_MAX_PLAN_INTENTS}。
   */
  readonly maxPlanIntents?: number;
  /** 从未取过数、且创建超过这么久的 Intent 不再规划；缺省 30 天。 */
  readonly staleAfterMs?: number;
  /** follow 的 `all` / `rank` 每轮重新解析标的；缺省用 Intent 自带的快照。 */
  readonly symbolsOf?: (intent: Intent) => Promise<readonly string[]> | readonly string[];
  /**
   * 该市场当前**可交易**的标的；缺省不过滤。
   *
   * frozen 的 selector 是创建时的快照：目录后来把某只标的下架/改名之后，快照里
   * 的旧代码会让每一拍都对上游发一次注定 400 的请求（用户看到「下载频繁 400」）。
   * 给了这个查询就只保留仍在目录里的；被丢掉的记 `pruned`，不把没下过的部分
   * 冻结成「完成」。
   *
   * **实现必须是缓存读**：这个查询在每拍 prepare 的临界路径上，回退到上游
   * （`listInstruments()`）会让冷启动的第一拍等完整份名录（ccxt 一百多个市场），
   * 名录还没建时返回 `undefined` 即可 —— 那只是「这一拍不收窄」。
   */
  readonly tradableSymbols?: (
    venue: string,
    marketType: string,
  ) => Promise<readonly string[] | undefined>;
  /**
   * reader 自建的 Intent（`lake-reader:`）遇到致命错误时删掉它。
   *
   * 这类 Intent 是读派生的需求，下一次读会重建；留着只会让每一拍对同一个坏序列
   * 重发一次注定失败的请求（`binance:spot:NVDAUSDT` 每 5 分钟一次 400）。
   * 没接这个端口时保持旧行为：只停本拍，不删 Intent。
   */
  readonly dropReaderIntent?: (intent: Intent) => Promise<void> | void;
  /**
   * 取数之间的最小间隔（毫秒）；缺省按驱动权重算 `60000 / weightPerMinute`。
   *
   * 权重桶只保证「每分钟不超过 N 个」，但允许 N 个在 tick 开头一起打出去 ——
   * 腾讯的 WAF、交易所的 edge 都是按突发也按总量算的。这里按每市场一个 slot
   * 串行化，突发被摊平成稳定的间隔。测试注入 no-op 以免真的等。
   */
  readonly sleep?: (ms: number) => Promise<void>;
}

/** 调度器。 */
export interface Scheduler {
  /** 跑一拍；已在跑时返回**那一拍**的 promise，不另起一拍。 */
  tick(): Promise<void>;
  /** 等正在跑的那一拍收尾；空闲时立即返回。 */
  idle(): Promise<void>;
}

/** 规划结果：可执行的 Intent、每条的标的、被裁剪过的 Intent。 */
interface PreparedIntents {
  readonly intents: readonly Intent[];
  readonly symbols: ReadonlyMap<string, readonly string[]>;
  readonly pruned: ReadonlySet<string>;
}

/** 一轮里跨 item 的共享状态。 */
interface TickState {
  readonly at: number;
  /** 本轮不再取的市场（429）。 */
  readonly stoppedMarkets: Set<string>;
  /** 本轮不再取的序列（fatal）。 */
  readonly stoppedSeries: Set<string>;
  /** 已告警过配额不足的市场。 */
  readonly outOfBudget: Set<string>;
  /** 每个序列本轮最早的 missing 起点（fatal 的 error attempt 用它）。 */
  readonly earliestFrom: ReadonlyMap<string, number>;
}

/** 一个 tick 内按市场共享的台账/日历（见 `extrasByMarket`）。 */
interface CoverageExtras {
  readonly calendar: MarketCalendar;
  readonly checks?: readonly CheckRow[];
}

/** 每市场的权重令牌。 */
interface WeightBucket {
  tokens: number;
  last: number;
}

/*
 * 每拍执行上限。5 分钟一拍、腾讯 3 秒一个请求，90 个约 270 秒，正好用满
 * 20/min 的额度又不会让一拍跨到下一拍。
 */
const DEFAULT_PER_TICK = 90;
/** 一个 work item 单拍最多连续取几页；页间的 slot 由 runItem 自己等。 */
const MAX_PAGES_PER_ITEM = 8;
/** 只有跨度够长的窗口才值得走批量源（归档）；短窗口的固定开销更大。 */
const BULK_MIN_SPAN_MS = 7 * 24 * 60 * 60 * 1000;
/** 每轮每个 Intent 的默认扫描窗口（见 {@link SchedulerOptions.scanWindow}）。 */
const DEFAULT_SCAN_WINDOW = 512;
/**
 * 每拍最多规划多少个 Intent。
 *
 * 规划是 O(Intent 数 × 每拍扫描的序列数)：几百个历史 Intent（尤其带几千标的的
 * `all`）会把一拍拖到分钟级，新下载一直排不上。只规划「最近有活动/最新创建」的
 * 前 N 个；更老的留在盘上但不再占规划预算（用户可在界面删除或重试）。
 */
const DEFAULT_MAX_PLAN_INTENTS = 32;
/** 从未取过数、且创建超过这么久的 Intent 不再规划（僵尸任务）。 */
const DEFAULT_STALE_AFTER_MS = 30 * 24 * 3_600_000;
/** 429 没给 `retryAfterMs` 时的退避。 */
const RATE_LIMIT_BACKOFF_MS = 60_000;
/** 瞬时错误的退避：只求别在一个坏窗口上打转。 */
const TRANSIENT_BACKOFF_MS = 30_000;
/** 单次请求的条数上限（与 `sync.ts` 同口径）。 */
const MAX_LIMIT = 1500;
const MINUTE_MS = 60_000;
/** 尝试日志里错误原因的截断长度：够看懂，又不至于让一行 JSON 长到影响读盘。 */
const MAX_ERROR_MESSAGE = 500;

/** 造调度器（不启动定时器；tick 由运行时调用）。 */
export function createScheduler(options: SchedulerOptions): Scheduler {
  const { root, cache, registry } = options;
  const warn = options.warn ?? ((message: string) => fallbackLog.warn(message));
  const now = options.now ?? Date.now;
  const sleep = options.sleep
    ?? ((ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); }));
  const record = options.record ?? recordBars;
  const perTick = Math.max(1, Math.trunc(options.perTick ?? DEFAULT_PER_TICK));
  const symbolsOf = options.symbolsOf ?? ((intent: Intent) => intent.selector.symbols);
  /** `venue:marketType` → 退避终点。 */
  const backoff = new Map<string, number>();
  /** `venue:marketType` → 权重令牌。 */
  const buckets = new Map<string, WeightBucket>();
  /** 每个市场下一次可以发请求的时刻（按 minIntervalMs 摊平突发）。 */
  const nextSlotAt = new Map<string, number>();
  let ticking = false;
  /** 正在跑的那一拍；`idle()` 与重叠的 `tick()` 都等它。 */
  let inFlight: Promise<void> | undefined;
  /** 每拍的「市场 → 可交易标的」缓存；按 tick 清空。 */
  const tradableByMarket = new Map<string, ReadonlySet<string> | null>();
  /** 跨 tick 的告警去重（重新出现的坏 Intent 不该每 60 秒刷一行）。 */
  const warned = new Set<string>();
  /**
   * 扫描游标：一个 Intent 每轮只看一段标的（见 {@link SchedulerOptions.scanWindow}）。
   * `workSeen` 记「这一圈有没有排出过活」，latest 的完成判定只在整圈无活时做。
   */
  const rotations = new Map<string, { offset: number; workSeen: boolean }>();
  /**
   * 本 tick 的台账/日历（按市场懒读一次）。
   *
   * 全市场 Intent 有几千条序列，而同一份 `calendar.csv` / `missing_data_checks.csv`
   * 在一个 tick 里不会变；逐序列各读一遍是纯浪费。每轮 tick 开头换一张新表，
   * 于是用户手改 CSV 下一轮仍然生效。
   */
  let extrasByMarket = new Map<string, Promise<CoverageExtras>>();

  function warnOnce(scope: string, message: string): void {
    if (warned.has(scope)) return;
    warned.add(scope);
    warn(message);
  }

  /** 覆盖判定要用的台账与日历；没有注册市场时返回 `undefined`。 */
  const extrasOf = (key: SeriesKey): Promise<CoverageExtras> | undefined => {
    const driver = registry.get(key.venue, key.marketType);
    if (driver === undefined) return undefined;
    const id = marketKeyOf(key.venue, key.marketType);
    let pending = extrasByMarket.get(id);
    if (pending !== undefined) return pending;
    let market: Market;
    try {
      market = marketOfDriver(marketDriverOf(driver), key.marketType);
    } catch {
      return undefined;
    }
    /*
     * 读不出来只 warn 并退回「注册日历 / 没有台账」：把读不出的区间判成
     * verified-empty 或 closed 会让调度器跳过实际的缺口，那比多下一次严重得多。
     */
    pending = (async (): Promise<CoverageExtras> => {
      let calendar = market.calendar;
      try {
        calendar = await readCalendar(root, market, market.calendar);
      } catch (error) {
        warnOnce(`calendar:${id}`, `[lake] ${key.venue} · ${key.marketType} 日历读不出来，沿用注册日历：${messageOf(error)}`);
      }
      try {
        return { calendar, checks: await readChecks(root, market) };
      } catch (error) {
        warnOnce(`checks:${id}`, `[lake] ${key.venue} · ${key.marketType} 缺口台账读不出来，按没有核对过处理：${messageOf(error)}`);
        return { calendar };
      }
    })();
    extrasByMarket.set(id, pending);
    return pending;
  };

  const coverageDepsOf = async (key: SeriesKey): Promise<CoverageDeps> => {
    const base: CoverageDeps = { root, cache, warn };
    const extras = extrasOf(key);
    if (extras === undefined) return base;
    const { calendar, checks } = await extras;
    return { ...base, calendar, ...(checks === undefined ? {} : { checks }) };
  };

  /** 规划用的宽松覆盖：读不出来就当本轮没有缺口（不重取 unknown 是湖的既有口径）。 */
  const coverage = async (
    key: SeriesKey,
    range: { from: number; to: number },
  ): Promise<readonly CoverageSegment[]> => {
    try {
      return await resolveCoverage(await coverageDepsOf(key), key, range);
    } catch (error) {
      warn(`[lake] ${nameOf(key)} 覆盖解析失败：${messageOf(error)}`);
      return [];
    }
  };

  /** 完成判定用的严格覆盖：任何异常或 unknown 都算「没追平」。 */
  async function completeCoverage(key: SeriesKey, from: number, to: number): Promise<boolean> {
    let segments: readonly CoverageSegment[];
    try {
      segments = await resolveCoverage(await coverageDepsOf(key), key, { from, to });
    } catch (error) {
      warn(`[lake] ${nameOf(key)} 完成判定读不到覆盖：${messageOf(error)}`);
      return false;
    }
    return segments.every((segment) => segment.status !== 'missing' && segment.status !== 'unknown');
  }

  /** 规划前的逐序列围栏：能力过滤、坏标的、算不出的时钟。 */
  async function prepare(
    intents: readonly Intent[],
    suppressions: SuppressionsFile,
    completions: CompletionsFile,
    markets: ReadonlyMap<string, Market>,
    at: number,
  ): Promise<PreparedIntents> {
    const prepared: Intent[] = [];
    const symbols = new Map<string, readonly string[]>();
    const pruned = new Set<string>();

    for (const intent of intents) {
      const marketKey = marketKeyOf(intent.venue, intent.marketType);
      const market = markets.get(marketKey);
      if (market === undefined) {
        // 规划器对缺失市场是静默 continue；这里补一次可诊断的告警（跨 tick 只报一次）。
        warnOnce(`market:${marketKey}`, `[lake] ${marketKey}: 没有注册驱动，跳过该市场的 Intent`);
        continue;
      }
      if (isSuppressed(suppressions, { intentId: intent.id })) continue;

      let resolved: readonly string[];
      try {
        resolved = await resolveSymbols(symbolsOf, intent);
      } catch (error) {
        // selector 解析失败只该丢这一条 Intent；否则一个坏 selector 会取消整轮。
        warnOnce(
          `selector:${intent.id}`,
          `[lake] ${intent.id}: 标的解析失败（${messageOf(error)}），跳过该 Intent`,
        );
        continue;
      }

      const usable: string[] = [];
      for (const symbol of resolved) {
        if (isPortableSegment(symbol)) usable.push(symbol);
        else warnOnce(
          `symbol:${intent.id}:${symbol}`,
          `[lake] ${intent.id}: 标的 ${symbol} 不是可移植路径段，已忽略该标的`,
        );
      }
      if (usable.length !== resolved.length) pruned.add(intent.id);
      if (usable.length === 0) continue;
      /*
       * 目录是活的：快照里的标的可能已经退市/改名。只保留当前可交易的，避免
       * 每一拍都对上游发一次注定 400 的请求；被裁掉的记 pruned（不写完成）。
       */
      if (options.tradableSymbols !== undefined) {
        let tradable = tradableByMarket.get(marketKey);
        if (tradable === undefined) {
          const listed = await options.tradableSymbols(intent.venue, intent.marketType).catch(() => undefined);
          tradable = listed === undefined || listed.length === 0 ? null : new Set(listed);
          tradableByMarket.set(marketKey, tradable);
        }
        if (tradable !== null) {
          const kept = usable.filter((symbol) => tradable.has(symbol));
          if (kept.length !== usable.length) {
            pruned.add(intent.id);
            warnOnce(
              `tradable:${intent.id}`,
              `[lake] ${intent.id}: ${usable.length - kept.length} 个标的不在当前可交易目录（退市/改名），已跳过`,
            );
            usable.length = 0;
            usable.push(...kept);
          }
          if (usable.length === 0) continue;
        }
      }

      const kinds = intent.kinds.filter((kind) => market.kinds.includes(kind));
      const clocked = needsClock(intent, completions);
      const tfs: Timeframe[] = [];
      for (const tf of intent.tfs) {
        if (!market.timeframes.includes(tf)) continue;
        if (clocked) {
          try {
            lastClosedBar(market, tf, at);
          } catch (error) {
            warnOnce(
              `tf:${intent.id}:${tf}`,
              `[lake] ${intent.id}: 跳过 ${tf}（${messageOf(error)}）`,
            );
            continue;
          }
        }
        tfs.push(tf);
      }
      if (kinds.length !== intent.kinds.length || tfs.length !== intent.tfs.length) {
        pruned.add(intent.id);
        if (kinds.length === 0 || tfs.length === 0) {
          warnOnce(
            `skip:${intent.id}`,
            `[lake] ${intent.id}: 市场 ${marketKey} 不支持所请求的 kind/tf，跳过该 Intent`,
          );
        } else {
          warnOnce(
            `prune:${intent.id}`,
            `[lake] ${intent.id}: 市场 ${marketKey} 不支持部分 kind/tf，已裁剪后继续（不写完成）`,
          );
        }
      }
      if (kinds.length === 0 || tfs.length === 0) continue;

      prepared.push({ ...intent, kinds, tfs, selector: { ...intent.selector, symbols: usable } });
      symbols.set(intent.id, usable);
    }
    return { intents: prepared, symbols, pruned };
  }

  /** 扣一个请求的权重；不够就返回 false（不扣）。 */
  function takeBudget(marketKey: string, driver: VenueDriver, request: BarRequest, at: number): boolean {
    const limits = driver.bars.limits;
    const bucket = buckets.get(marketKey) ?? { tokens: limits.weightPerMinute, last: at };
    const elapsed = Math.max(0, at - bucket.last);
    bucket.tokens = Math.min(
      limits.weightPerMinute,
      bucket.tokens + (elapsed / MINUTE_MS) * limits.weightPerMinute,
    );
    bucket.last = at;
    buckets.set(marketKey, bucket);
    const cost = limits.cost(request);
    if (bucket.tokens < cost) return false;
    bucket.tokens -= cost;
    return true;
  }

  async function handleFetchError(
    item: WorkItem,
    seriesId: string,
    driver: VenueDriver,
    error: unknown,
    marketKey: string,
    state: TickState,
    intent: Intent | undefined,
  ): Promise<void> {
    const classified = classify(driver, error);
    if (classified.kind === 'fatal') {
      // fatal 是序列级事实：按本轮最早的 missing 起点写，否则更旧的窗口下一 tick 还会
      // 拿同一个坏序列重试（只挡当前窗口不够）。
      const from = state.earliestFrom.get(seriesId) ?? item.from;
      state.stoppedSeries.add(seriesId);
      try {
        /*
         * 不写 `outcome:'error'`：error 是运行诊断，不是数据事实。这里记的是「这段
         * 没有取到数据」，原因放在 code/message；连续三次由 `blockedWindows` 挡住。
         * 于是尝试表里只有 bars / empty。
         */
        await appendAttempt(root, {
          intentId: item.intentId,
          seriesId,
          venue: item.key.venue,
          marketType: item.key.marketType,
          from,
          to: item.to,
          at: Math.trunc(now()),
          outcome: 'empty',
          code: codeOf(error) ?? 'fatal',
          // errno 码（ENOTFOUND/ECONNRESET）没有可读性；健康面板要的是驱动说的话。
          message: messageOf(error).slice(0, MAX_ERROR_MESSAGE),
        });
      } catch (writeError) {
        // 尝试日志写不进去时只能告警：这个 tick 没有别的办法把「已挡住」记下来。
        warn(`[lake] ${seriesId} 的致命错误写不进尝试日志：${messageOf(writeError)}`);
      }
      warn(`[lake] ${seriesId} 致命错误，本拍停止该序列：${messageOf(error)}`);
      if (intent !== undefined && (intent.requestId ?? '').startsWith('lake-reader:')) {
        try {
          await options.dropReaderIntent?.(intent);
        } catch (dropError) {
          warn(`[lake] 删除 reader Intent ${intent.id} 失败：${messageOf(dropError)}`);
        }
      }
      return;
    }
    if (classified.kind === 'rate-limit') {
      backoff.set(marketKey, now() + (classified.retryAfterMs ?? RATE_LIMIT_BACKOFF_MS));
      state.stoppedMarkets.add(marketKey);
      // 同市场剩下的窗口这一轮不再试：429 是市场级配额，换序列也一样撞。
      warn(`[lake] ${marketKey} 触发限流，本轮停止该市场`);
      return;
    }
    // 可重试错误不写 attempt（attempt 是「这个窗口已经试过了」的事实，不是错误日志）。
    backoff.set(marketKey, now() + TRANSIENT_BACKOFF_MS);
    warn(`[lake] ${nameOf(item.key)} 取数失败：${messageOf(error)}`);
  }

  /**
   * 取一个 work item：从当前窗口起连续取页，直到页未满/没有新的缺口/到页上限。
   *
   * 驱动按契约只回一页（binance 1h 一次 1000 根），90 天的 1h 要三页。以前每页
   * 等下一拍（60s），multi-tf 就这样被拉成十分钟；页间只该等市场的 slot。
   */
  async function runItem(
    item: WorkItem,
    driver: VenueDriver,
    request: BarRequest,
    marketKey: string,
    state: TickState,
    calendar: MarketCalendar,
    allowBulk: boolean,
    intent: Intent | undefined,
  ): Promise<number> {
    const seriesId = seriesIdOf(item.key);
    const prefixLearnable = intent !== undefined
      && !(intent.requestId ?? '').startsWith('lake-reader:')
      && driver.bars.startsAtFirstBar === true;
    const gapMs = Math.max(0, Math.ceil(60_000 / Math.max(1, driver.bars.limits.weightPerMinute)));
    let current = request;
    let pageSize: number | undefined;
    let pages = 0;
    for (;;) {
      let page: BarPage;
      try {
        const bulk = pages === 0 && allowBulk ? driver.bars.fetchBulk : undefined;
        page = (bulk === undefined ? undefined : await bulk(current)) ?? await driver.bars.fetchBars(current);
      } catch (error) {
        await handleFetchError(item, seriesId, driver, error, marketKey, state, intent);
        return pages;
      }
      // 本地写入单独一层：磁盘满 / 只读不是上游错误，不能交给 classifyError。
      try {
        await record({ root, cache, warn, now }, item.key, page.records);
        /*
         * 驱动声明「从请求起点开始返回全部可用 bar」时，首根晚于起点、且这一页
         * 没取满，说明中间那段确定没有数据（上市前/停牌）。写一条 verified-empty
         * 台账，下一拍规划就不会再把它当缺口死死地重取。
         *
         * 窗口起点来自 missing 段，所以前缀落在 missing 里，不会覆盖已有数据。
         */
        const firstBar = page.records[0];
        if (prefixLearnable && firstBar !== undefined && firstBar.eventTime > current.from
          && page.records.length < Math.max(1, Math.floor(current.limit))) {
          // 到首根时间戳的前 1ms：日线的时间戳代表一整天，减一个 tf 会漏掉
          // 「首根那天之前」的最后一格。
          const prefixTo = firstBar.eventTime - 1;
          if (prefixTo >= current.from
            && openRanges({ calendar }, { from: current.from, to: prefixTo }).length > 0) {
            await upsertCheck(root, {
              venue: item.key.venue,
              marketType: item.key.marketType,
              symbol: item.key.symbol,
              kind: item.key.kind,
              timeframe: item.key.tf,
              from: current.from,
              to: prefixTo,
              reasonType: 'no-data',
              reason: '上市前或停牌（驱动从首根 bar 开始返回）',
              verified: true,
            });
          }
        }
        /*
         * 只有**空页**才说明这段没有数据。返回了 bar 却「起点没有 bar」不是空结果：
         * 窗口可能比驱动的一页更大（驱动按契约只回靠近 `to` 的那一页），也可能市场
         * 在窗口起点休市/标的刚上市。把它记成 empty 会让 blockedWindows 在三次之后
         * 挡住**整个窗口**，而窗口里还有这一页没覆盖的段 —— 那是永久的数据丢失。
         *
         * 记录实际返回了什么就够了：下一页由覆盖把 missing 缩小后重新规划，跑不动
         * 的窗口最终会因为真的返回空页而进 empty 计数。
         */
        /*
         * 窗口整段落在交易日历的休市区里时，空页是**确定没有数据**，不需要 provider
         * 再声明 emptyIsVerified。2022 国庆、周末这类窗口以前会一直停在 empty 上重试，
         * 覆盖永远补不满，Intent 永远 done 不了。
         */
        const closedWindow = page.records.length === 0
          && openRanges({ calendar }, { from: current.from, to: current.to }).length === 0;
        const verifiedEmpty = page.records.length === 0
          && (closedWindow || driver.bars.emptyIsVerified === true);
        if (verifiedEmpty) {
          /*
           * 稀疏市场（预测市场）的空窗口是「核实过没有」，不是缺口：写进缺口台账的
           * verified 行，覆盖解析才会把它当 verified-empty。否则 blockedWindows 三次
           * 之后挡住窗口，Intent 永远 done 不了。
           */
          await upsertCheck(root, {
            venue: item.key.venue,
            marketType: item.key.marketType,
            symbol: item.key.symbol,
            kind: item.key.kind,
            timeframe: item.key.tf,
            from: current.from,
            to: current.to,
            reasonType: 'no-data',
            reason: closedWindow ? '窗口按交易日历休市' : '驱动报告该窗口没有 bar（稀疏市场）',
            verified: true,
          });
        }
        await appendAttempt(root, {
          intentId: item.intentId,
          seriesId,
          from: current.from,
          to: current.to,
          at: Math.trunc(now()),
          outcome: verifiedEmpty ? 'verified-empty' : (page.records.length === 0 ? 'empty' : 'bars'),
        });
      } catch (error) {
        backoff.set(marketKey, now() + TRANSIENT_BACKOFF_MS);
        warn(`[lake] ${nameOf(item.key)} 本地写入失败：${messageOf(error)}`);
        return pages;
      }
      pages += 1;
      if (page.records.length === 0) return pages;
      // 页未满说明这条序列在窗口里就这么多；剩下的交给覆盖判 missing/empty。
      if (pageSize !== undefined && page.records.length < pageSize) return pages;
      pageSize = page.records.length;
      if (pages >= MAX_PAGES_PER_ITEM) return pages;
      let segments: readonly CoverageSegment[];
      try {
        segments = await coverage(item.key, { from: item.from, to: item.to });
      } catch {
        return pages;
      }
      const gap = segments.find((segment) => segment.status === 'missing' && segment.from >= current.from);
      if (gap === undefined || gap.from <= current.from) return pages;
      if (gapMs > 0) await sleep(gapMs);
      current = { ...current, from: gap.from };
    }
  }

  /**
   * `latest` 追平：请求的全集都无缺口、无挡住时才冻结终点。
   *
   * @returns 可以冻结的终点；还没追平时 `undefined`。
   */
  async function latestResolvedTo(
    intent: Intent,
    market: Market,
    attempts: readonly AttemptEvent[],
    attemptsBySeries: ReadonlyMap<string, readonly AttemptEvent[]>,
    sinceRetry: number,
    at: number,
  ): Promise<number | undefined> {
    if (intent.selector.kind !== 'all' && intent.selector.kind !== 'rank') {
      return strictLatestResolvedTo(intent, market, attempts, attemptsBySeries, sinceRetry, at);
    }
    let resolvedTo = Number.POSITIVE_INFINITY;
    let ready = true;
    let available = 0;
    for (const symbol of intent.selector.symbols) {
      for (const kind of intent.kinds) {
        for (const tf of intent.tfs) {
          const key: SeriesKey = { venue: intent.venue, marketType: intent.marketType, symbol, kind, tf };
          let endpoint: number;
          try {
            endpoint = lastClosedBar(market, tf, at);
          } catch (error) {
            warn(`[lake] ${intent.id}: ${tf} 的终点算不出来（${messageOf(error)}）`);
            ready = false;
            continue;
          }
          resolvedTo = Math.min(resolvedTo, endpoint);
          // 起点按规划器的网格取：原始 from 是本地零点，1d 会落在前一个 UTC 日的
          // 中午，规划器从下一天开始，拿原始 from 验覆盖会永远差那半天。
          const start = targetStart(intent, market, tf);
          if (endpoint < start) {
            ready = false;
            continue;
          }
          const seriesId = seriesIdOf(key);
          if (blockedWindows(attemptsBySeries.get(seriesId) ?? attempts, seriesId, sinceRetry).length > 0) {
            // 全市场 latest：停牌/退市/未上市的少数票只算 degraded，不能挡住另外几千条。
            continue;
          }
          const firstTs = cache.seriesState(seriesId)?.firstTs;
          available += 1;
          const coveredFrom = firstTs !== undefined && firstTs > start ? firstTs : start;
          if (!(await completeCoverage(key, coveredFrom, endpoint))) ready = false;
        }
      }
    }
    if (available === 0 || !ready || !Number.isFinite(resolvedTo) || resolvedTo < intent.target.from) return undefined;
    return resolvedTo;
  }

  /** 单标的/显式列表的 latest：坏一条就挡住整个完成，保持原来的严格语义。 */
  async function strictLatestResolvedTo(
    intent: Intent,
    market: Market,
    attempts: readonly AttemptEvent[],
    attemptsBySeries: ReadonlyMap<string, readonly AttemptEvent[]>,
    sinceRetry: number,
    at: number,
  ): Promise<number | undefined> {
    let resolvedTo = Number.POSITIVE_INFINITY;
    let ready = true;
    for (const symbol of intent.selector.symbols) {
      for (const kind of intent.kinds) {
        for (const tf of intent.tfs) {
          const key: SeriesKey = { venue: intent.venue, marketType: intent.marketType, symbol, kind, tf };
          let endpoint: number;
          try {
            endpoint = lastClosedBar(market, tf, at);
          } catch {
            ready = false;
            continue;
          }
          const start = targetStart(intent, market, tf);
          resolvedTo = Math.min(resolvedTo, endpoint);
          if (endpoint < start) { ready = false; continue; }
          if (blockedWindows(attemptsBySeries.get(seriesIdOf(key)) ?? attempts, seriesIdOf(key), sinceRetry).length > 0) { ready = false; continue; }
          if (!(await completeCoverage(key, start, endpoint))) ready = false;
        }
      }
    }
    if (!ready || !Number.isFinite(resolvedTo) || resolvedTo < intent.target.from) return undefined;
    return resolvedTo;
  }

  /**
   * `range` 追平：每条序列在 `[targetStart, targetEnd]` 上都覆盖完整、没有挡住窗口，
   * 且 `target.to` 落在最后一根已收盘 bar 的周期内（否则那段数据还没到齐）。
   *
   * 区间取的是规划器与投影的同一口径（见模块注释第 8 条）；`from > 终点` 的序列
   * （整段都还没收盘）不算完成 —— 一根都没下过不等于用户要的数据已经齐了。
   */
  async function rangeCovered(
    intent: Intent,
    market: Market,
    attempts: readonly AttemptEvent[],
    attemptsBySeries: ReadonlyMap<string, readonly AttemptEvent[]>,
    sinceRetry: number,
    at: number,
  ): Promise<boolean> {
    if (intent.target.kind !== 'range') return false;
    for (const symbol of intent.selector.symbols) {
      for (const kind of intent.kinds) {
        for (const tf of intent.tfs) {
          const key: SeriesKey = { venue: intent.venue, marketType: intent.marketType, symbol, kind, tf };
          const from = targetStart(intent, market, tf);
          let endpoint: number;
          let closedEdge: number;
          try {
            endpoint = targetEnd(intent, market, undefined, at, tf);
            // 最后一根已收盘 bar 的右边界（开区间）：`to` 在它之前才不会再有数据到达。
            closedEdge = lastClosedBar(market, tf, at) + lakeTimeframeMs(tf);
          } catch (error) {
            warnOnce(
              `end:${intent.id}:${tf}`,
              `[lake] ${intent.id}: ${tf} 的终点算不出来（${messageOf(error)}），不结算`,
            );
            return false;
          }
          if (from > endpoint) return false;
          /*
           * 终点比最后一根已收盘 bar 的右边界还晚时，要看它落在哪：
           *
           *  · 落在交易时段里 —— 那根 bar 还没收线，写 done 等于把还会再来的
           *    数据说成已完成，继续等；
           *  · 落在休市里（周末/节假日，用户把「补齐到」选在周六很常见）——
           *    不会再有 bar 到达；targetEnd 已经裁到最后一根已收盘 bar，
           *    拿原始的 target.to 判就会永远等不到 done。
           *
           * 24x7 市场永远落在时段里，因此行为与以前一致。
           */
          if (!(intent.target.to < closedEdge)) {
            const stillOpen = openRanges(market, { from: intent.target.to, to: intent.target.to + 1 }).length > 0;
            if (stillOpen) return false;
          }
          if (blockedWindows(attemptsBySeries.get(seriesIdOf(key)) ?? attempts, seriesIdOf(key), sinceRetry).length > 0) return false;
          if (!(await completeCoverage(key, from, endpoint))) return false;
        }
      }
    }
    return true;
  }

  /**
   * 一次性 Intent 的终态结算：`latest` 冻结完成事实，`range` 追平即写 `done`。
   *
   * 只处理 `targets`（整圈没有活的那一拍，见 {@link SchedulerOptions.scanWindow}）；
   * `follow` 没有终态，永不结算。
   */
  async function settleFinished(
    targets: readonly Intent[],
    pruned: ReadonlySet<string>,
    markets: ReadonlyMap<string, Market>,
    suppressions: SuppressionsFile,
    settlements: SettlementsFile | undefined,
    at: number,
  ): Promise<void> {
    const [completions, attempts] = await Promise.all([
      readStore(options.completions),
      readStore(options.attempts),
    ]);
    const pending: SettlementInput[] = [];
    for (const intent of targets) {
      if (intent.target.kind === 'follow') continue;
      // 已有结算事实就不再验覆盖：first-wins 由存储层保证，这里只省一次全序列扫描。
      // 文件坏掉时 `settlements` 为 undefined：仍可冻结 latest completion，只是不写结算。
      if (settlements !== undefined && Object.hasOwn(settlements.items, intent.id)) continue;
      const market = markets.get(marketKeyOf(intent.venue, intent.marketType));
      if (market === undefined) continue;
      if (isSuppressed(suppressions, { intentId: intent.id })) continue;

      /*
       * completion 比 `pruned` 更硬：latest 的完成事实一旦冻结，市场后来少了 kind/tf
       * 不会让一个已完成的任务退回未完成 —— 这里补的是结算事实，不是重新完成。
       * 补结算用 completion 自己的 `at`，不是本 tick —— 否则一次写盘重试就会把
       * 「任务耗时」改长。
       */
      const completion = intent.target.kind === 'latest'
        ? completionOf(completions, intent.id)
        : undefined;
      if (completion !== undefined) {
        if (settlements !== undefined) pending.push({ intentId: intent.id, finishedAt: completion.at });
        continue;
      }
      // 被裁剪过的 Intent 只下载了请求全集的一部分；给它写完成就是把没下过的部分
      // 冻结成「不需要了」。
      if (pruned.has(intent.id)) continue;

      /*
       * blockedWindows 是「这条序列试过什么」，不是「这个 Intent 试过什么」。同一序列
       * 上另一个 Intent 的 fatal 会挡住规划器，但读侧 blockedBy 是按 Intent 判的：
       * 结算若用整条序列的 attempts，会把一个覆盖已经完整的 Intent 永久卡在
       * 「done 但没有 finishedAt」。这里按 intentId 收窄，与读侧口径一致。
       */
      const ownAttempts = attempts.filter((event) => event.intentId === intent.id);
      const ownBySeries = groupAttemptsBySeries(ownAttempts);
      const sinceRetry = latestRetryOf(ownAttempts, intent.id);
      if (intent.target.kind === 'latest') {
        const resolvedTo = await latestResolvedTo(intent, market, ownAttempts, ownBySeries, sinceRetry, at);
        if (resolvedTo === undefined) continue;
        await setCompletion(root, intent.id, resolvedTo, at);
        if (settlements !== undefined) pending.push({ intentId: intent.id, finishedAt: at });
        continue;
      }
      if (settlements === undefined) continue;
      // 不写 detail：这一层不存 UI 文案（要展示的「已完成」由投影/界面本地化）。
      if (await rangeCovered(intent, market, ownAttempts, ownBySeries, sinceRetry, at)) {
        pending.push({ intentId: intent.id, finishedAt: at });
      }
    }
    if (pending.length > 0) await settleMany(root, pending);
  }

  return {
    tick(): Promise<void> {
      // 长 tick（按间隔摊平请求）时不要让下一拍叠上来：两拍同时规划同一批
      // missing 会把同一窗口取两遍。重叠调用返回在跑的那一拍 —— 关闭路径要靠它
      // 等到写盘收尾（否则停机会和落盘重叠）。
      if (ticking) return inFlight ?? Promise.resolve();
      ticking = true;
      inFlight = (async (): Promise<void> => {
      try {
      tradableByMarket.clear();
      const at = Math.trunc(now());
      extrasByMarket = new Map();
      const [intentsInput, suppressions, completions, attempts, settlements] = await Promise.all([
        readStore(options.intents),
        readStore(options.suppressions),
        readStore(options.completions),
        readStore(options.attempts),
        /*
         * 结算是派生的展示事实：读不出来只告警，这一拍不写结算（`settleFinished` 整段跳过），
         * 否则一个坏文件会让所有下载停摆。坏文件原样留在盘上 —— 回落成空再写一次会抹掉
         * 用户的完成时刻，而且下一拍会把它们重新结算成更晚的时刻。
         */
        readSettlements(root).catch((error: unknown) => {
          warnOnce(`settlements:${root}`, `[lake] 结算文件读不出来，本轮不写结算：${messageOf(error)}`);
          return undefined;
        }),
      ]);
      for (const [marketKey, until] of backoff) {
        if (at >= until) backoff.delete(marketKey);
      }

      const markets = marketsOf(registry);
      // 注册表为空也要走 prepare：每个缺失市场都得留下一条可诊断的告警。
      const prepared = await prepare(
        intentsOf(intentsInput),
        suppressions,
        completions,
        markets,
        at,
      );
      if (prepared.intents.length === 0) return;

      /*
       * 规划预算 + 优先级：
       *
       * 1. 已结算 done 的不再规划（历史任务占着规划 CPU 是新下载排队的主因）。
       * 2. 按「最近一次 attempt / 创建时间」倒序，只规划前 N 个 —— 新下载永远是
       *    最新创建，第一时间进规划；长期没活动的僵尸任务不占预算。
       * 3. 从未取过数且创建超过 staleAfterMs 的直接跳过（等用户在界面删/重试）。
       */
      const lastAttemptAt = new Map<string, number>();
      for (const event of attempts) {
        if (event.type !== 'attempt') continue;
        lastAttemptAt.set(event.intentId, Math.max(lastAttemptAt.get(event.intentId) ?? 0, event.at));
      }
      const doneIds = new Set<string>(
        settlements === undefined
          ? []
          : Object.entries(settlements.items)
            .filter(([, value]) => value.status === 'done')
            .map(([id]) => id),
      );
      const maxPlan = Math.max(1, Math.trunc(options.maxPlanIntents ?? DEFAULT_MAX_PLAN_INTENTS));
      const staleAfter = Math.max(0, Math.trunc(options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS));
      const candidates = prepared.intents
        .filter((intent) => !doneIds.has(intent.id))
        .filter((intent) => {
          const last = lastAttemptAt.get(intent.id);
          if (last !== undefined) return true;
          if (at - intent.createdAt <= staleAfter) return true;
          warnOnce(
            `stale:${intent.id}`,
            `[lake] ${intent.id}: 创建后从未取过数且已超过 ${Math.round(staleAfter / 3_600_000)} 小时，暂不规划`,
          );
          return false;
        })
        /*
         * 按**创建时间**倒序：新下载永远排在前面。不能把 lastAttempt 也当优先级 ——
         * 一条正在反复取数的老任务每一拍都会刷新 lastAttempt，会永远压住刚创建的
         * 任务（实测：binance 的 11 条把 ccxt 的 11 条饿死，10 分钟 0 进度）。
         */
        .sort((left, right) => right.createdAt - left.createdAt);
      const selected = candidates.slice(0, maxPlan);
      if (selected.length === 0) return;

      const scanWindow = Math.max(0, Math.trunc(options.scanWindow ?? DEFAULT_SCAN_WINDOW));
      // 这一拍只看每个 Intent 的一段标的（见 SchedulerOptions.scanWindow）。
      const windowed = new Map<string, readonly string[]>();
      const planning: Intent[] = selected.map((intent) => {
        const all = prepared.symbols.get(intent.id) ?? intent.selector.symbols;
        const slice = scanWindow === 0 || all.length <= scanWindow
          ? all
          : windowAt(all, rotations.get(intent.id)?.offset ?? 0, scanWindow);
        windowed.set(intent.id, slice);
        return { ...intent, selector: { ...intent.selector, symbols: slice } };
      });

      const attemptsBySeries = groupAttemptsBySeries(attempts);
      const plannedWork = await planWork({
        intents: planning,
        suppressions,
        completions,
        attempts,
        attemptsBySeries,
        markets,
        now: at,
        coverage,
        symbolsOf: (intent) => windowed.get(intent.id) ?? intent.selector.symbols,
        ...(options.maxWindowMs === undefined ? {} : { maxWindowMs: options.maxWindowMs }),
      });
      /*
       * `planWork` 按窗口终点排（同一 Intent 内最新窗口先跑）；执行顺序再按 Intent
       * 优先级分组：最新/最近活跃的 Intent 的窗口先发，才谈得上「新下载拿 head burst」。
       * 同优先级内保持 planWork 的窗口顺序。
       */
      const priorityRank = new Map(selected.map((intent, index) => [intent.id, index]));
      const intentsById = new Map(selected.map((intent) => [intent.id, intent]));
      const work = [...plannedWork].sort((left, right) => {
        const rank = (priorityRank.get(left.intentId) ?? Number.MAX_SAFE_INTEGER)
          - (priorityRank.get(right.intentId) ?? Number.MAX_SAFE_INTEGER);
        return rank !== 0 ? rank : right.to - left.to;
      });

      const withWork = new Set(work.map((item) => item.intentId));
      // 只有「整整一圈都没排出活」的 Intent 才在下一拍做终态判定（latest 的完成、
      // range 的结算）：两者都要验全部序列，每拍都验等于把刚省下的扫描又做一遍。
      const completionTargets: Intent[] = [];
      for (const intent of selected) {
        const all = prepared.symbols.get(intent.id) ?? intent.selector.symbols;
        const state = rotations.get(intent.id) ?? { offset: 0, workSeen: false };
        if (withWork.has(intent.id)) state.workSeen = true;
        if (scanWindow === 0 || all.length <= scanWindow) {
          // 一条窗口扫得完：与旧行为一致，每拍都可以判完成。
          rotations.delete(intent.id);
          completionTargets.push(intent);
          continue;
        }
        /*
         * 这一段还有活就留在原地：游标只在窗口**干涸**时前进。反过来（每拍都推进）
         * 会让「只剩最后几段有活」的下载退化成每 N 拍才轮到一次，尾巴被拉长 N 倍。
         */
        if (!withWork.has(intent.id)) {
          const next = state.offset + scanWindow;
          if (next >= all.length) {
            if (!state.workSeen) completionTargets.push(intent);
            state.offset = 0;
            state.workSeen = false;
          } else {
            state.offset = next;
          }
        }
        rotations.set(intent.id, state);
      }
      // 只留下这一轮还在的 Intent，别让游标表跟着历史线性长。
      const selectedIds = new Set(selected.map((intent) => intent.id));
      for (const id of rotations.keys()) {
        if (!selectedIds.has(id)) rotations.delete(id);
      }

      // fatal 要挡住整条序列，所以先知道每个序列本轮最早还缺哪一段。
      const earliestFrom = new Map<string, number>();
      for (const item of work) {
        const seriesId = seriesIdOf(item.key);
        const current = earliestFrom.get(seriesId);
        if (current === undefined || item.from < current) earliestFrom.set(seriesId, item.from);
      }
      const state: TickState = {
        at,
        stoppedMarkets: new Set(),
        stoppedSeries: new Set(),
        outOfBudget: new Set(),
        earliestFrom,
      };

      let processed = 0;
      /*
       * 每轮给每条 Intent 一个公平配额：perTick 是全局限额，若按 work 顺序直接取
       * 前 N 个，一个 5224 标的的 Intent 会把另外几个 provider 的任务饿死（表现：
       * 新建的 binance/okx/bybit 一直 queued）。配额取 ceil(perTick / 有活的 Intent
       * 数)，至少 1；单 Intent 时仍是完整的 perTick。
       */
      const activeIntents = new Set(work.map((item) => item.intentId)).size;
      const perIntentCap = Math.max(1, Math.ceil(perTick / Math.max(1, activeIntents)));
      /*
       * 排在最前面的（最新/最近活跃）Intent 拿一半的 perTick：新下载不该和 155 个
       * 历史任务均分「每拍 1 个请求」。其余仍按公平配额分剩下的预算。
       */
      // work 的顺序来自规划器的 rotation，不是优先级；head 必须取本轮优先级最高的 Intent。
      const headIntentId = selected[0]?.id ?? work[0]?.intentId;
      const headCap = Math.max(perIntentCap, Math.ceil(perTick / 2));
      const perIntentDone = new Map<string, number>();
      for (const item of work) {
        if (processed >= perTick) break;
        const done = perIntentDone.get(item.intentId) ?? 0;
        const cap = item.intentId === headIntentId ? headCap : perIntentCap;
        if (done >= cap) continue;
        const marketKey = marketKeyOf(item.key.venue, item.key.marketType);
        const seriesId = seriesIdOf(item.key);
        if (state.stoppedMarkets.has(marketKey) || state.stoppedSeries.has(seriesId)) continue;
        /*
         * 暂停可能在**这一拍开始之后**才落盘（路由是另一个请求）。规划时的快照
         * 看不到它，所以每个 work item 前再读一次：当前这一条请求不能中断，但
         * 这一条之后不会再取下一个窗口。
         */
        const liveSuppressions = await readStore(options.suppressions);
        if (isSuppressed(liveSuppressions, { intentId: item.intentId })) continue;
        const market = markets.get(marketKey);
        if (market === undefined) {
          state.stoppedMarkets.add(marketKey);
          continue;
        }
        // 覆盖用的是「注册日历 + calendar.csv 覆盖」；空页判定必须同一份日历。
        const extras = await extrasOf(item.key);
        const calendar = extras?.calendar ?? market.calendar;
        const until = backoff.get(marketKey);
        if (until !== undefined && at < until) continue;
        const driver = registry.get(item.key.venue, item.key.marketType);
        if (driver === undefined) {
          state.stoppedMarkets.add(marketKey);
          continue;
        }
        const request = requestOf(item);
        /*
         * 按市场摊平请求：权重桶允许「一分钟 30 个」但不允许「开头一次性 30 个」。
         * slot 是每个市场一个；等待不占 perTick，也不影响别的市场（它们各自有 slot，
         * 但这个循环是串行的 —— 一个慢市场会让其它市场晚一点，换取上游不被打挂）。
         */
        const gap = Math.ceil(MINUTE_MS / Math.max(1, driver.bars.limits.weightPerMinute));
        const slot = nextSlotAt.get(marketKey) ?? 0;
        const wait = slot - now();
        if (wait > 0) await sleep(wait);
        const startedAt = now();
        nextSlotAt.set(marketKey, startedAt + gap);
        if (!takeBudget(marketKey, driver, request, startedAt)) {
          // 配额不足不是「试过了」：不占 perTick，只跳过这个市场剩下的窗口。
          if (!state.outOfBudget.has(marketKey)) {
            state.outOfBudget.add(marketKey);
            warn(`[lake] ${marketKey} 权重配额不足，本轮跳过该市场`);
          }
          continue;
        }
        // 先计数再执行：连续失败的窗口也必须吃掉配额，否则一个坏标的会把整轮卡住。
        processed += 1;
        perIntentDone.set(item.intentId, done + 1);
        const intent = intentsById.get(item.intentId);
        const allowBulk = intent !== undefined
          && !(intent.requestId ?? '').startsWith('lake-reader:')
          && item.to - item.from >= BULK_MIN_SPAN_MS;
        await runItem(item, driver, request, marketKey, state, calendar, allowBulk, intent);
      }

      /*
       * 结算文件坏掉时 `settlements` 为 undefined：仍要跑 `settleFinished`，因为
       * latest 的 completion 是独立事实，不能因为展示文件坏了就停止冻结；只是不写
       * settlement。坏文件原样留在盘上，修好后下一拍补结算。
       */
      await settleFinished(
        completionTargets,
        prepared.pruned,
        markets,
        suppressions,
        settlements,
        at,
      );
      } finally {
        ticking = false;
        inFlight = undefined;
      }
      })();
      return inFlight;
    },
    idle(): Promise<void> {
      return inFlight ?? Promise.resolve();
    },
  };
}

/** 注册表 → `venue:marketType` 的市场表。每 tick 重建，晚注册的驱动下一轮就在。 */
function marketsOf(registry: VenueRegistry): Map<string, Market> {
  const markets = new Map<string, Market>();
  for (const driver of registry.list()) {
    for (const marketType of driver.marketTypes) {
      markets.set(marketKeyOf(driver.id, marketType), marketOfDriver(marketDriverOf(driver), marketType));
    }
  }
  return markets;
}

/**
 * 把驱动折成市场层的入参。
 *
 * `VenueDriver` 还没声明 `MarketMeta`（Task 6 的遗留），但日历挂在驱动上时必须传进
 * 市场层：少了日历，`lastClosedBar` 会把有休市的市场当成 24x7。
 */
function marketDriverOf(driver: VenueDriver): MarketDriver {
  const meta = driver as VenueDriver & Partial<MarketMeta>;
  return {
    ...driver.bars,
    ...(meta.label === undefined ? {} : { label: meta.label }),
    ...(meta.timeframes === undefined ? {} : { timeframes: meta.timeframes }),
    ...(meta.calendar === undefined ? {} : { calendar: meta.calendar }),
  };
}

function requestOf(item: WorkItem): BarRequest {
  return {
    venue: item.key.venue,
    marketType: item.key.marketType,
    symbol: item.key.symbol,
    kind: item.key.kind,
    tf: item.key.tf,
    from: item.from,
    to: item.to,
    limit: limitOf(item.from, item.to, item.key.tf),
  };
}

/** 该 Intent 的目标终点要不要市场时钟（range 用 `target.to`；已有 completion 的 latest 用冻结终点）。 */
function needsClock(intent: Intent, completions: CompletionsFile): boolean {
  if (intent.target.kind === 'follow') return true;
  if (intent.target.kind === 'latest') return completionOf(completions, intent.id) === undefined;
  return false;
}

/** 与 `planWork` 同一口径：follow 的 all/rank 每轮重解，其余用 Intent 自带的快照。 */
async function resolveSymbols(
  symbolsOf: (intent: Intent) => Promise<readonly string[]> | readonly string[],
  intent: Intent,
): Promise<readonly string[]> {
  const fresh = intent.target.kind === 'follow' && intent.selector.kind !== 'list';
  const symbols = fresh ? await symbolsOf(intent) : intent.selector.symbols;
  return [...new Set(symbols)];
}

/** 要取的条数（两端闭）。 */
function limitOf(from: number, to: number, tf: Timeframe): number {
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor((to - from) / lakeTimeframeMs(tf)) + 1));
}

/**
 * 取环形窗口 `[offset, offset + size)`（越界回绕）。
 *
 * 游标不是队列：它只决定这一拍看哪一段，事实仍然每拍现读。回绕让每一圈都拿到
 * 满窗口，而不是每次都是一条越来越短的尾巴。
 */
function windowAt(symbols: readonly string[], offset: number, size: number): readonly string[] {
  if (size <= 0 || symbols.length <= size) return symbols;
  const start = ((offset % symbols.length) + symbols.length) % symbols.length;
  const window: string[] = [];
  for (let index = 0; index < size; index += 1) {
    window.push(symbols[(start + index) % symbols.length]!);
  }
  return window;
}

/**
 * 上游错误 → 湖的三分类。
 *
 * **先认核心出站层自己的错误码，再问驱动**：出站守卫在端点冷却期内不拨号，直接抛
 * `FeedError('rate-limited')`。它不是驱动对上游的判断，但驱动的 `classifyError`
 * 只认识自己的错误类型；Tencent / ccxt 这类「认不出就 fatal」的分类器会把它写成
 * 永久 error attempt，于是一次 2 秒的端点冷却能连续钉死几千条序列
 * （2026-11-07 的真实湖里 5132 条 tencent 序列就是这样被判死的）。
 *
 * `classifyError` 自己抛错时按可重试处理：分类失败不该变成 tick 失败。
 */
function classify(driver: VenueDriver, error: unknown): VenueErrorKind {
  const core = coreFailureKind(error);
  if (core !== undefined) return core;
  try {
    return driver.bars.classifyError(error);
  } catch {
    return { kind: 'transient' };
  }
}

/**
 * 核心出站层的失败码，含 `cause` 链（最多看四层）。
 *
 * 直接抛的 `FeedError` 带 `.code`；但 ccxt 这类 SDK 会把它包成自己的异常，码可能只剩
 * 在 `cause` 上。只看最外层的 `.code` 会让「驱动包了一层」重新退化成 fatal。
 * @param error - 取数抛出的东西。
 * @returns 核心自己认得的分类；不是核心错误时 `undefined`。
 */
function coreFailureKind(error: unknown): VenueErrorKind | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === 'object' && current !== null; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (code === 'rate-limited') return { kind: 'rate-limit' };
    if (code === 'upstream-error') return { kind: 'transient' };
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** 该 Intent 最近一次 retry 的时刻；与 `work.ts` 同口径（没有 retry 时所有尝试都算数）。 */
function latestRetryOf(attempts: readonly AttemptEvent[], intentId: string): number {
  let latest = 0;
  for (const event of attempts) {
    if (event.type === 'retry' && event.intentId === intentId && event.at > latest) latest = event.at;
  }
  return latest;
}

async function readStore<T>(source: StoreSource<T>): Promise<T> {
  return typeof source === 'function' ? (source as () => T | Promise<T>)() : source;
}

function intentsOf(input: IntentsFile | readonly Intent[]): readonly Intent[] {
  return Array.isArray(input) ? input : (input as IntentsFile).intents;
}

/** 只用于告警文本：`seriesIdOf` 对坏路径段会抛，日志里不能再抛一次。 */
function nameOf(key: SeriesKey): string {
  return [key.venue, key.marketType, key.symbol, key.kind, key.tf].join(':');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code !== '' ? code : undefined;
}
