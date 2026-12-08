// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户数据的记录形状与校验器。
 *
 * ## 四张表,以及它们**不是**同一种东西
 *
 * | 表 | 性质 | 权威性 |
 * |---|---|---|
 * | `watchlist` | 用户手输 | 权威 |
 * | `fills` | 成交流水(用户手输/导入) | **权威** |
 * | `holdings` | 持仓快照 | **派生(缓存)** |
 * | `providers` | 数据源配置 | 权威(但删了能重建) |
 *
 * `holdings` 是**从 `fills` 物化出来的缓存**,不是独立真相 —— 这条不是洁癖:
 * 宿主的 storage domain **没有跨表事务**(同一 domain 只有一条写链,
 * `update()` 是链上的原子 RMW),所以"改一笔成交"与"改一行持仓"之间必然存在
 * 一个可能崩溃的窗口。把持仓定义成派生物,那个窗口就退化成"缓存略旧",
 * 而不是"账实不符":重算一次就自愈,`derivedFromRevision` 就是重算的依据。
 *
 * ## 每一笔金额都带币种
 *
 * `Fill` 与 `HoldingSnapshot` 都有 `currency`。这不是冗余:跨币种组合的净值计算
 * 必须显式换汇(见 05 §5 规则 2),而"金额不带币种"会让那个换汇点无处可放。
 *
 * ## `credentialsRef` 是**引用**,不是凭据
 *
 * 核心永远停在 T0/T1:它不持有明文凭据。这里存的只是一个**名字**
 * (宿主凭据缝里的 key 名),实际的值由凭据服务解析。宿主那条"设计不变量"——
 * *通用状态域里不得出现明文令牌* —— 就是靠这个字段的类型是"引用"来维持的。
 *
 * @module dsh-invest/host/storage/records
 */

import { instrumentId, type InstrumentId } from '../../shared/market/ids.ts';
import type { ProviderKind } from '../../shared/market/coverage.ts';
import type { EpochMs } from '../../shared/market/time.ts';
import {
  bool,
  epoch,
  int,
  nonEmptyStr,
  num,
  oneOf,
  optionalOf,
  record,
  str,
  type Check,
} from './validate.ts';

/**
 * 标的 id 的校验器。
 *
 * 走共享的 `instrumentId()` 而不是自己判一次非空:存储边界与业务边界用**同一个
 * 定义**,这样"什么算合法 id"只有一个答案。
 */
const instrumentIdCheck: Check<InstrumentId> = (raw) => instrumentId(nonEmptyStr(raw));

/** 一条自选。 */
export interface WatchlistEntry {
  /** 标的。 */
  readonly instrumentId: InstrumentId;
  /** 市场。与 `instrumentId` 一起构成这张表的键 —— 同一实体在两地的行情不同。 */
  readonly venue: string;
  /** 分组名。空串 = 默认分组(不让"没分组"变成一种需要额外状态表达的东西)。 */
  readonly group: string;
  /** 组内排序。 */
  readonly order: number;
  /** 备注。允许空串。 */
  readonly note: string;
  /** 加入时刻。 */
  readonly addedAt: EpochMs;
}

/** {@link WatchlistEntry} 的校验器。 */
export const watchlistEntry: Check<WatchlistEntry> = record<WatchlistEntry>({
  instrumentId: instrumentIdCheck,
  venue: nonEmptyStr,
  group: str,
  order: int,
  note: str,
  addedAt: epoch,
});

/** 一笔成交。 */
export interface Fill {
  /** 成交 id(由我们生成,不复用)。 */
  readonly id: string;
  /** 标的。 */
  readonly instrumentId: InstrumentId;
  /** 市场。 */
  readonly venue: string;
  /** 买/卖。 */
  readonly side: 'buy' | 'sell';
  /** 数量(股/张)。 */
  readonly quantity: number;
  /** 成交价(未复权、成交币种)。 */
  readonly price: number;
  /** 费用(佣金+税费)。可以为 0。 */
  readonly fee: number;
  /** 币种(ISO 4217)。 */
  readonly currency: string;
  /** 成交时刻。 */
  readonly tradedAt: EpochMs;
  /** 备注。 */
  readonly note: string;
}

/** {@link Fill} 的校验器。 */
export const fill: Check<Fill> = record<Fill>({
  id: nonEmptyStr,
  instrumentId: instrumentIdCheck,
  venue: nonEmptyStr,
  side: oneOf(['buy', 'sell']),
  quantity: num,
  price: num,
  fee: num,
  currency: nonEmptyStr,
  tradedAt: epoch,
  note: str,
});

/**
 * 持仓快照 —— **派生数据**。
 *
 * 见文件头:它由 `fills` 物化而来,重算即自愈。`derivedFromRevision` 是物化时
 * 所见到的流水代次,用来判断"这份快照是否已经落后于流水"。
 */
export interface HoldingSnapshot {
  /** 标的。 */
  readonly instrumentId: InstrumentId;
  /** 市场。 */
  readonly venue: string;
  /** 持仓数量。 */
  readonly quantity: number;
  /** 持仓成本(未复权)。 */
  readonly costBasis: number;
  /** 币种。 */
  readonly currency: string;
  /** 这份快照对应的时刻。 */
  readonly asOf: EpochMs;
  /** 物化时所见到的流水代次;小于当前代次即表示需要重算。 */
  readonly derivedFromRevision: number;
}

/** {@link HoldingSnapshot} 的校验器。 */
export const holdingSnapshot: Check<HoldingSnapshot> = record<HoldingSnapshot>({
  instrumentId: instrumentIdCheck,
  venue: nonEmptyStr,
  quantity: num,
  costBasis: num,
  currency: nonEmptyStr,
  asOf: epoch,
  derivedFromRevision: int,
});

/** 一个数据源的配置。 */
export interface ProviderConfig {
  /** provider id,与 `ProviderDescriptor.id` 同一命名空间。 */
  readonly id: string;
  /** 类别。决定它属于哪一档信任。 */
  readonly kind: ProviderKind;
  /** 是否启用。用户可以在不改部署的情况下关掉一个源。 */
  readonly enabled: boolean;
  /** 凭据**引用**(名字),绝不是凭据本身。 */
  readonly credentialsRef?: string;
  /** 本地文件源的文件路径(仅 `user-file`)。 */
  readonly filePath?: string;
  /** 自建 HTTP 源的基址(仅 `user-http`)。 */
  readonly baseUrl?: string;
}

/** {@link ProviderConfig} 的校验器。 */
export const providerConfig: Check<ProviderConfig> = record<ProviderConfig>({
  id: nonEmptyStr,
  kind: oneOf(['public-endpoint', 'user-http', 'user-file', 'broker']),
  enabled: bool,
  credentialsRef: optionalOf(nonEmptyStr),
  filePath: optionalOf(nonEmptyStr),
  baseUrl: optionalOf(nonEmptyStr),
});
