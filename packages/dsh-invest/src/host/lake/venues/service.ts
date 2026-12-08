// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情湖的服务面：驱动注册 + 读取。
 *
 * `investLake` 是唯一入口（Task 3 起）：`registerVenue` 收 `VenueDriver`，读方法全部
 * 委托给 `LakeReader`。`lake 切面` 是 Task 1 留下的临时兼容层（provider 仍用
 * `(http) => BarSource` 工厂），Task 4 迁完后删除。
 *
 * 微内核不内置任何交易所驱动。插件按**工厂**注册:工厂拿到核心的出站面
 * (`FetchJson`,已按工作区代理/超时/上限配置好),再返回一个驱动。
 * 工厂是必要的,因为驱动作者不该自己造第二个取数入口。
 *
 * `http` 是**晚绑定**的:插件在 `apply` 时注册,而湖运行时(以及它的出站面)
 * 在 webServer 注入回调里才建好。工厂返回的驱动在真正取数时才调用它。
 *
 * @module dsh-invest/host/lake/venues/service
 */

import { describeError } from '../../../shared/errors.ts';
import type { Bar, RangeSpec } from '../../../shared/market/series.ts';
import type { FetchJson } from '../../feed/index.ts';
import type { SeriesCoverage } from '../coverage.ts';
import { recordFunding, type FundingCoverage } from '../funding.ts';
import type { InstrumentFile } from '../instrument.ts';
import type { SeriesKey, SeriesSummary } from '../types.ts';
import type { VenueRegistry } from './registry.ts';
import { missingSegments } from './reader.ts';
import type {
  BarSource,
  MarketMeta,
  FundingPage,
  FundingRecord,
  FundingSeriesKey,
  FundingSource,
  VenueDriver,
} from './types.ts';

/**
 * 驱动工厂:核心给出站面,插件给驱动。
 *
 * 仍接受旧的 bar-only 工厂（`BarSource`），也接受新的 `VenueDriver`（带可选的
 * `funding`）。两者都收是为了让 `lake 切面` 的临时兼容层能保留资金费
 * 驱动——否则 funding 序列永远没有生产者。
 */
export type LakeDriverFactory = (http: FetchJson) => BarSource | VenueDriver;

/** 注册表面;插件通过 `ctx.lake 切面` 拿到它。 */
export interface InvestLakeVenues {
  /**
   * 注册一个驱动工厂。
   * @param factory - 工厂。
   * @returns 撤销注册。
   */
  register(factory: LakeDriverFactory): () => void;
  /** 一个工厂返回多个驱动（manifest 的 lake 切面）；未实现时核心会报错。 */
  registerMany?(factory: (http: FetchJson) => readonly VenueDriver[]): () => void;
  /** 当前已注册的驱动(诊断用)。 */
  list(): readonly BarSource[];
}

/**
 * 造注册面。
 * @param registry - 湖运行时真正读的那张驱动表。
 * @param http - 出站面的读取器;湖运行时建好之前是 undefined。
 * @returns 注册面。
 */
export function createLakeVenueService(
  registry: VenueRegistry,
  http: () => FetchJson | undefined,
): InvestLakeVenues {
  const factories: LakeDriverFactory[] = [];
  const disposers = new Map<LakeDriverFactory, () => void>();
  const lateHttp: FetchJson = async (url, init) => {
    const fetchJson = http();
    if (fetchJson === undefined) throw new Error('lake: 出站面尚未就绪');
    return fetchJson(url, init);
  };

  /** 把一个已实例化的驱动注册进真表；返回撤销。 */
  const registerDriver = (driver: BarSource | VenueDriver): (() => void) => {
    const bars = 'bars' in driver ? driver.bars : driver;
    const funding = 'funding' in driver ? driver.funding : undefined;
    /*
     * 驱动级元数据必须原样带进注册表：`volumeOf` 丢了，`rank` 就永远退回目录
     * 顺序（「按成交量前 N」名不副实）；`calendar`/`timeframes` 丢了，市场会
     * 被当成 24x7/全周期。`bars` 里的同名字段仍优先（下面的展开顺序保证）。
     */
    const meta = driver as (BarSource | VenueDriver) & Partial<MarketMeta>;
    return registry.register({
      id: bars.id,
      marketTypes: bars.marketTypes,
      kinds: bars.kinds,
      bars,
      ...(funding === undefined ? {} : { funding }),
      ...(meta.label === undefined ? {} : { label: meta.label }),
      ...(meta.timeframes === undefined ? {} : { timeframes: meta.timeframes }),
      ...(meta.calendar === undefined ? {} : { calendar: meta.calendar }),
      ...(meta.volumeOf === undefined ? {} : { volumeOf: meta.volumeOf }),
    });
  };

  return {
    register(factory) {
      if (factories.includes(factory)) throw new Error('lake: 同一个驱动工厂重复注册');
      const disposeDriver = registerDriver(factory(lateHttp));
      factories.push(factory);
      const dispose = (): void => {
        if (!disposers.has(factory)) return;
        disposers.delete(factory);
        const index = factories.indexOf(factory);
        if (index >= 0) factories.splice(index, 1);
        disposeDriver();
      };
      disposers.set(factory, dispose);
      return dispose;
    },

    registerMany(factory) {
      const drivers = factory(lateHttp);
      const disposersList: (() => void)[] = [];
      try {
        for (const driver of drivers) disposersList.push(registerDriver(driver));
      } catch (error) {
        /*
         * 一个工厂返回多个驱动时，中途失败（第二个与已注册的键撞车）必须把
         * 前面那些**倒序**撤掉：否则注册表里留下半组驱动，而调用方拿到的是
         * 一次 throw —— 它没有任何句柄能撤销这些残留。
         */
        for (const dispose of disposersList.reverse()) dispose();
        throw error;
      }
      return () => {
        for (const dispose of disposersList.reverse()) dispose();
      };
    },
    list: () => registry.list().map((driver) => driver.bars),
  };
}

/** 覆盖缺口（两端闭）。 */
export interface MissingSegment {
  readonly from: number;
  readonly to: number;
}

/** 一次 `ensure` / `ensureFunding` 的结果；`jobId` 只在真的建了回填 Intent 时有值（Intent id）。 */
export interface LakeReadResult {
  readonly complete: boolean;
  readonly missing: readonly MissingSegment[];
  readonly jobId?: string;
}

/**
 * 湖的读面。
 *
 * `root` 与所有方法都**晚绑定**：湖运行时起来之前调用会抛 `lake-unavailable`，
 * 不返回空数组——空数组是在说「湖里没有数据」，两者必须分得清。
 */
export interface LakeReader {
  readonly root: string;
  listSeries(query: { venue?: string; symbol?: string }): Promise<readonly SeriesSummary[]>;
  readSeries(key: SeriesKey, range: RangeSpec): Promise<readonly Bar[]>;
  readFunding(key: FundingSeriesKey, range: { from: number; to: number }): Promise<readonly FundingRecord[]>;
  readInstrument(key: Pick<SeriesKey, 'venue' | 'marketType' | 'symbol'>): Promise<InstrumentFile | undefined>;
  coverage(key: SeriesKey): Promise<SeriesCoverage | undefined>;
  fundingCoverage(key: FundingSeriesKey): Promise<FundingCoverage | undefined>;
  /**
   * 写一批 bar(共享行情面把「已收盘的那几根」写回湖)。
   *
   * 与同步器走**同一个** `recordBars`:湖的 part/tail/覆盖只有一条写路径,否则
   * 两条路各写各的会把覆盖算错。
   */
  record(key: SeriesKey, bars: readonly Bar[]): Promise<void>;
  /**
   * 湖里某个 venue 的标的目录(`_cache/lake.sqlite` 的 `instrument` 表,名录刷新写的那一份)。
   *
   * 让 `/data/:venue/symbols` 先读它:目录与 K 线用**同一个**来源,才不会出现
   * 「图上能画、选择器里搜不到」的两份缓存。
   */
  instruments(venue: string, marketType?: string): Promise<readonly InstrumentFile[] | undefined>;
  ensure(
    key: SeriesKey,
    range: { from: number; to: number },
    options?: { backfill?: boolean },
  ): Promise<LakeReadResult>;
  ensureFunding(
    key: FundingSeriesKey,
    range: { from: number; to: number },
    options?: { backfill?: boolean },
  ): Promise<LakeReadResult>;
  /**
   * 湖市场是否支持这条序列（kind × tf）。
   *
   * 读面据此在**进湖之前**决定要不要读/订阅；旧读面没有这个方法时按 true 处理。
   * 与 `ensure` 里的能力检查同一条判据，见 `reader.ts`。
   */
  supportsSeries?(key: SeriesKey): boolean;
}

/** 唯一的湖服务：注册驱动 + 读面。 */
export interface InvestLake extends LakeReader {
  /**
   * 注册一个驱动工厂。
   * @param factory - 工厂；拿到的是晚绑定的出站面。
   * @returns 撤销注册。
   */
  registerVenue(factory: (http: FetchJson) => VenueDriver): () => void;
  /** 当前已注册的驱动。 */
  listVenues(): readonly VenueDriver[];
}

/** 资金费没有「每 tf 一根」的概念；没有历史可参考时按 8h 结算周期算。 */
const DEFAULT_FUNDING_INTERVAL_MS = 8 * 3_600_000;
/** 与 spec §5.6 一致：空洞超过最近间隔的 1.5 倍才算缺段。 */
const FUNDING_GAP_FACTOR = 1.5;
const FUNDING_PAGE_LIMIT = 1000;
const MAX_FUNDING_PAGES = 1000;

interface FundingSnapshot {
  readonly coverage: FundingCoverage | undefined;
  readonly times: readonly number[];
  readonly interval: number;
}

/**
 * 读一次本地 funding 的覆盖与最近间隔。
 *
 * `fundingCoverage` 只给首尾/条数，判断内部空洞还需要记录时刻；资金费一天几条，
 * 重读 tail 的代价可以忽略。最近间隔用最后两条记录之差。
 */
async function fundingSnapshot(reader: LakeReader, key: FundingSeriesKey): Promise<FundingSnapshot> {
  const coverage = await reader.fundingCoverage(key);
  if (coverage === undefined) {
    return { coverage: undefined, times: [], interval: DEFAULT_FUNDING_INTERVAL_MS };
  }
  const records = await reader.readFunding(key, { from: coverage.firstTime, to: coverage.lastTime });
  const times = records.map((record) => record.eventTime);
  const last = times[times.length - 1];
  const previous = times[times.length - 2];
  return {
    coverage,
    times,
    interval: last === undefined || previous === undefined
      ? DEFAULT_FUNDING_INTERVAL_MS
      : last - previous,
  };
}

function fundingGaps(snapshot: FundingSnapshot, range: { from: number; to: number }): MissingSegment[] {
  return missingSegments(
    range,
    snapshot.coverage === undefined
      ? undefined
      : { first: snapshot.coverage.firstTime, last: snapshot.coverage.lastTime },
    snapshot.times,
    snapshot.interval * FUNDING_GAP_FACTOR,
  );
}

/**
 * 按页拉 `[from, to]`。
 *
 * 失败在**写盘之前**分类：429 折成 `rate-limit`（明确告诉调用方可以等），其余折成
 * `funding-data-unavailable`。两种都直接抛，绝不落半批，coverage 因此不会前进。
 */
async function fetchFundingPages(
  source: FundingSource,
  key: FundingSeriesKey,
  range: { readonly from: number; readonly to: number },
): Promise<FundingRecord[]> {
  const records: FundingRecord[] = [];
  let from = range.from;
  for (let page = 0; page < MAX_FUNDING_PAGES; page += 1) {
    let result: FundingPage;
    try {
      result = await source.fetchFunding({ key, from, to: range.to, limit: FUNDING_PAGE_LIMIT });
    } catch (error) {
      const classified = source.classifyError(error);
      if (classified.kind === 'rate-limit') {
        throw new Error(`funding: rate-limit (${describeError(error)})`);
      }
      throw new Error(`funding-data-unavailable: ${describeError(error)}`);
    }
    records.push(...result.records);
    const next = result.nextFrom;
    // 翻页必须严格前进，否则一个坏驱动就能把这里变成死循环。
    if (next === undefined || next <= from || next > range.to) break;
    from = next;
  }
  return records;
}

/** 出站面的晚绑定壳：工厂拿到的函数真正调用时才去取当前出站面。 */
function lateBoundHttp(http: () => FetchJson | undefined): FetchJson {
  return async (url, init) => {
    const current = http();
    if (current === undefined) throw new Error('lake: 出站面尚未就绪');
    return current(url, init);
  };
}

/**
 * 造湖服务。
 * @param registry - 湖运行时与同步器共用的驱动表。
 * @param http - 出站面的读取器；湖运行时建好之前是 `undefined`。
 * @param reader - 读面的读取器；湖运行时建好之前是 `undefined`。
 * @param now - 写 funding 覆盖时的时间源。
 * @returns 服务面；读方法在运行时未就绪时抛 `lake-unavailable`。
 */
export function createLakeService(
  registry: VenueRegistry,
  http: () => FetchJson | undefined,
  reader: () => LakeReader | undefined,
  now: () => number,
): InvestLake {
  const required = (): LakeReader => {
    const current = reader();
    if (current === undefined) throw new Error('lake-unavailable');
    return current;
  };

  const ensureFunding = async (
    key: FundingSeriesKey,
    range: { from: number; to: number },
    options?: { backfill?: boolean },
  ): Promise<LakeReadResult> => {
    const current = required();
    const before = fundingGaps(await fundingSnapshot(current, key), range);
    if (before.length === 0) return { complete: true, missing: before };
    if (options?.backfill !== true) return { complete: false, missing: before };

    const source = registry.get(key.venue, key.marketType)?.funding;
    if (source === undefined) throw new Error('funding-data-unavailable');
    const records = await fetchFundingPages(source, key, range);
    if (records.length > 0) await recordFunding({ root: current.root, now }, key, records);

    // 重查覆盖：驱动可能只给了一部分，`complete` 必须按落盘后的真相回答。
    const after = fundingGaps(await fundingSnapshot(current, key), range);
    return { complete: after.length === 0, missing: after };
  };

  return {
    get root(): string {
      return required().root;
    },
    async listSeries(query) {
      return await required().listSeries(query);
    },
    async readSeries(key, range) {
      return await required().readSeries(key, range);
    },
    async readFunding(key, range) {
      return await required().readFunding(key, range);
    },
    async readInstrument(key) {
      return await required().readInstrument(key);
    },
    async coverage(key) {
      return await required().coverage(key);
    },
    async record(key, bars) {
      return await required().record(key, bars);
    },
    async instruments(venue, marketType) {
      return await required().instruments(venue, marketType);
    },
    async fundingCoverage(key) {
      return await required().fundingCoverage(key);
    },
    async ensure(key, range, options) {
      return await required().ensure(key, range, options);
    },
    supportsSeries(key) {
      const current = required();
      return current.supportsSeries?.(key) ?? true;
    },
    ensureFunding,
    registerVenue(factory) {
      return registry.register(factory(lateBoundHttp(http)));
    },
    listVenues(): readonly VenueDriver[] {
      return registry.list();
    },
  };
}
