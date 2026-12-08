// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * manifest 的只读投影：Router / UI / health 共用同一份判据。
 *
 * 这一层是**纯数据**（没有函数、没有连接状态），所以可以放心给浏览器、给诊断、
 * 给测试。`caps.markets` 在 manifest 里可省略；投影时补成 manifest 声明的全部
 * 市场，于是 `supports()` 永远不可能把查询放到未声明的市场上。
 *
 * @module dsh-invest/shared/invest/projection
 */

import type { LocalizedText } from '../locale.ts';
import type { VenueClock } from '../venue-clock.ts';
import {
  marketKey,
  type ContractSpec,
  type MarketFamily,
  type MarketKey,
  type VenueId,
} from './identity.ts';
import type {
  CatalogCaps,
  DetailCaps,
  ExecutionCaps,
  ExecutionMethod,
  HistoryCaps,
  LakeCaps,
  SnapshotCaps,
  StreamCaps,
  VenueManifest,
} from './manifest.ts';
import type { QuoteCaps } from './quote.ts';
import type { StreamChannel } from './stream.ts';
import { canonicalTimeframe } from '../market/time.ts';
import type { Timeframe, TimeframeInput } from './timeframe.ts';
import type { DataKind } from '../lake/driver.ts';
import type { ExecutionMode } from '../trading/types.ts';
import type { DetailSection } from '../detail.ts';

/** 一个市场的只读投影。 */
export interface MarketInfo {
  readonly market: MarketKey;
  readonly family: MarketFamily;
  readonly contract?: ContractSpec;
  readonly display: LocalizedText;
  readonly clock?: VenueClock;
  /** 最小价格/数量变动。 */
  readonly tick?: { readonly price: number; readonly amount: number };
}

/** 执行能力：全局 modes 是并集，`modesByMarket` 是每个市场的真实答案。 */
export interface VenueExecutionCaps extends ExecutionCaps {
  readonly modesByMarket?: Readonly<Record<MarketKey, readonly ExecutionMode[]>>;
}

/** 能力投影。七个切面都有各自的 caps，Router / UI 不必再问 provider。 */
export interface VenueCaps {
  readonly catalog?: CatalogCaps;
  readonly history?: HistoryCaps;
  readonly snapshot?: SnapshotCaps;
  /**
   * wire/诊断可见的 stream 能力。
   *
   * `connKey` 是 host 半的连接账本（函数），不属于只读能力投影：留在 `VenueInfo`
   * 里会让 `venues()` 无法 JSON / structuredClone 往返，也会把内部实现细节发给
   * 消费者。需要 connKey 的地方直接读 manifest 的 stream 切面。
   */
  readonly stream?: Omit<StreamCaps, 'connKey'>;
  readonly lake?: LakeCaps;
  readonly execution?: VenueExecutionCaps;
  readonly detail?: DetailCaps;
  readonly quote?: QuoteCaps;
}

/** 一份 venue 的只读投影。 */
export interface VenueInfo {
  readonly id: VenueId;
  /** 注册它的 npm 包名；老插件可能没有。 */
  readonly plugin?: string;
  readonly display: LocalizedText;
  readonly description?: LocalizedText;
  readonly markets: readonly MarketInfo[];
  readonly caps: VenueCaps;
}

/** 一次能力查询。 */
export type CapabilityQuery =
  | { readonly kind: 'history'; readonly market: MarketKey; readonly timeframe: TimeframeInput }
  | { readonly kind: 'catalog'; readonly market?: MarketKey }
  | { readonly kind: 'snapshot'; readonly market?: MarketKey }
  | { readonly kind: 'stream'; readonly market: MarketKey; readonly channel: StreamChannel; readonly timeframe?: TimeframeInput }
  | { readonly kind: 'lake'; readonly market: MarketKey; readonly dataKind: DataKind }
  | { readonly kind: 'execution'; readonly market: MarketKey; readonly mode: ExecutionMode; readonly method: ExecutionMethod }
  | { readonly kind: 'detail'; readonly section: DetailSection }
  | { readonly kind: 'quote'; readonly market?: MarketKey };

/** 补全省略的 `caps.markets`。 */
function withMarkets<T extends { readonly markets?: readonly MarketKey[] }>(
  caps: T,
  markets: readonly MarketKey[],
): T {
  return { ...caps, markets: caps.markets ?? markets };
}

/**
 * 深拷贝纯数据投影。
 *
 * 投影是**只读视图**，不是共享账本：调用方改 `venues()[0].caps.history.timeframes`
 * 不该改变注册快照或下一次读到的投影。函数（`stream.connKey`）按引用保留 ——
 * 它们不是数据。
 * @param value - 投影/纯数据。
 * @returns 不与输入共享对象/数组的副本。
 */
function cloneData<T>(value: T, seen: Map<object, unknown> = new Map()): T {
  if (Array.isArray(value)) return value.map((one) => cloneData(one, seen)) as T;
  if (typeof value !== 'object' || value === null) return value;
  const known = seen.get(value);
  if (known !== undefined) return known as T;
  const out: Record<string, unknown> = {};
  seen.set(value, out);
  for (const [key, one] of Object.entries(value)) out[key] = cloneData(one, seen);
  return out as T;
}

/**
 * 克隆一份 venue 投影。
 *
 * `venues()` 每次调用都返回独立副本：一个消费者原地改字段不会污染缓存里的投影，
 * 也不会让另一个消费者看到被改过的能力表。
 * @param info - 已投影的 venue。
 * @returns 深拷贝。
 */
export function cloneVenueInfo(info: VenueInfo): VenueInfo {
  return cloneData(info);
}

/**
 * stream caps 的纯数据投影：剥掉 `connKey`，数组也复制一份。
 * @param caps - manifest 的 stream 能力。
 * @returns 可 JSON / structuredClone 的投影。
 */
function normalizeTimeframes(list: readonly TimeframeInput[]): readonly Timeframe[] {
  return list.map((timeframe) => canonicalTimeframe(timeframe) ?? timeframe as Timeframe);
}

export function streamCapsOf(caps: StreamCaps): Omit<StreamCaps, 'connKey'> {
  return {
    channels: [...caps.channels],
    ...(caps.markets === undefined ? {} : { markets: [...caps.markets] }),
    ...(caps.timeframes === undefined ? {} : { timeframes: normalizeTimeframes(caps.timeframes) }),
    ...(caps.channelMarkets === undefined ? {} : {
      channelMarkets: Object.fromEntries(
        Object.entries(caps.channelMarkets).map(([channel, markets]) => [channel, markets === undefined ? undefined : [...markets]]),
      ),
    }),
    unwatch: caps.unwatch,
  };
}

/**
 * 把 manifest 折成只读投影。
 * @param manifest - 一份已注册（或待注册）的 manifest。
 * @returns 纯数据；函数与时钟仍在 manifest 里，投影只带描述。
 */
export function projectVenueInfo(manifest: VenueManifest): VenueInfo {
  const markets: MarketInfo[] = manifest.markets.map((decl) => ({
    market: marketKey(decl.family, decl.contract),
    family: decl.family,
    ...(decl.contract === undefined ? {} : { contract: decl.contract }),
    display: decl.display,
    ...(decl.clock === undefined ? {} : { clock: decl.clock }),
    ...(decl.tick === undefined ? {} : { tick: { ...decl.tick } }),
  }));
  const marketKeys = markets.map((one) => one.market);
  const caps: VenueCaps = {
    ...(manifest.facets.catalog === undefined
      ? {}
      : { catalog: withMarkets(manifest.facets.catalog.caps, marketKeys) }),
    ...(manifest.facets.history === undefined
      ? {}
      : {
        history: withMarkets({
          ...manifest.facets.history.caps,
          timeframes: normalizeTimeframes(manifest.facets.history.caps.timeframes),
        }, marketKeys),
      }),
    ...(manifest.facets.snapshot === undefined
      ? {}
      : { snapshot: withMarkets(manifest.facets.snapshot.caps, marketKeys) }),
    ...(manifest.facets.stream === undefined
      ? {}
      : { stream: withMarkets(streamCapsOf(manifest.facets.stream.caps), marketKeys) }),
    ...(manifest.facets.lake === undefined
      ? {}
      : { lake: { ...manifest.facets.lake.caps, markets: [...manifest.facets.lake.caps.markets] } }),
    ...(manifest.facets.execution === undefined
      ? {}
      : {
        execution: {
          ...manifest.facets.execution.caps,
          markets: [...manifest.facets.execution.caps.markets],
          ...(manifest.facets.execution.modesFor === undefined
            ? {}
            : {
              modesByMarket: Object.fromEntries(
                manifest.facets.execution!.caps.markets.map((market) => [market, manifest.facets.execution!.modesFor!(market)]),
              ),
            }),
        },
      }),
    ...(manifest.facets.detail === undefined
      ? {}
      : { detail: { sections: [...manifest.facets.detail.caps.sections] } }),
    ...(manifest.facets.quote === undefined
      ? {}
      : { quote: withMarkets(manifest.facets.quote.caps, marketKeys) }),
  };
  return cloneData({
    id: manifest.id,
    ...(manifest.plugin === undefined ? {} : { plugin: manifest.plugin }),
    display: manifest.display,
    ...(manifest.description === undefined ? {} : { description: manifest.description }),
    markets,
    caps,
  });
}

/**
 * 这个能力投影支不支持一次查询。
 *
 * 不调用 provider、不打网络：Router 与 UI 靠它回答「能不能」。
 * @param caps - 投影出来的能力。
 * @param q - 查询。
 * @returns 支持为 true。
 */
export function supports(caps: VenueCaps, q: CapabilityQuery): boolean {
  if (q.kind === 'history') {
    const history = caps.history;
    if (history === undefined) return false;
    const timeframe = canonicalTimeframe(q.timeframe);
    if (timeframe === undefined || !history.timeframes.includes(timeframe)) return false;
    return (history.markets ?? []).includes(q.market);
  }
  if (q.kind === 'catalog') {
    const catalog = caps.catalog;
    if (catalog === undefined) return false;
    return q.market === undefined || (catalog.markets ?? []).includes(q.market);
  }
  if (q.kind === 'snapshot') {
    const snapshot = caps.snapshot;
    if (snapshot === undefined) return false;
    return q.market === undefined || (snapshot.markets ?? []).includes(q.market);
  }
  if (q.kind === 'quote') {
    const quote = caps.quote;
    if (quote === undefined) return false;
    return q.market === undefined || (quote.markets ?? []).includes(q.market);
  }
  if (q.kind === 'stream') {
    const stream = caps.stream;
    if (stream === undefined) return false;
    if (!stream.channels.includes(q.channel)) return false;
    if (!(stream.markets ?? []).includes(q.market)) return false;
    if (q.timeframe === undefined || stream.timeframes === undefined) return true;
    const timeframe = canonicalTimeframe(q.timeframe);
    return timeframe !== undefined && stream.timeframes.includes(timeframe);
  }
  if (q.kind === 'lake') {
    const lake = caps.lake;
    if (lake === undefined) return false;
    return lake.markets.includes(q.market) && lake.kinds.includes(q.dataKind);
  }
  if (q.kind === 'execution') {
    const execution = caps.execution;
    if (execution === undefined) return false;
    const modes = execution.modesByMarket?.[q.market] ?? execution.modes;
    return execution.markets.includes(q.market)
      && modes.includes(q.mode)
      && execution.methods.includes(q.method);
  }
  const detail = caps.detail;
  return detail !== undefined && detail.sections.includes(q.section);
}
