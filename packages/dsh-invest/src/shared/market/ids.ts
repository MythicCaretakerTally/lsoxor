// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的空间的标识模型 —— 数据基础架构的第 ① 层(契约),双半共享。
 *
 * ## 为什么 `Instrument` 与 `Listing` 必须分开
 *
 * 把"股票代码"当主键是这一类系统最常见、也最贵的错误,因为它会在**时间轴上**
 * 的某个边界悄悄错掉,而在开发期完全看不出来:
 *
 * - **代码会被复用**:退市后重新分配给另一家公司;此时"600001 的历史"是两段无关的历史;
 * - **代码会变更**:改代码、迁板、同一只股票在 A 股与 H 股是两个代码(A+H);
 * - **合约会到期**:期货/期权有有效区间;
 * - **同一个实体有多个挂牌**:`Instrument`(贵州茅台)与 `Listing`(沪市 600519)是一对多。
 *
 * 所以身份是**内部生成的、不可读的 `InstrumentId`**,而代码只是 `Listing` 上的一个字段。
 * 代码、名称、拼音、ISIN 全都只是**别名索引**,不是身份 —— 用户输入"茅台"命中一个
 * `InstrumentId`,而不是命中一个字符串。
 *
 * 这条分离是 [05 数据基础架构](../../../../docs/architecture/05-data.md) §2 的实现,
 * 也是它标注为"全篇最不可返工的一节"的原因。
 * @module dsh-invest/shared/market/ids
 */

import type { LocalizedText } from '../locale.ts';
import type { EpochMs } from './time.ts';

declare const INSTRUMENT_ID: unique symbol;
declare const LISTING_ID: unique symbol;

/**
 * 可寻址实体的稳定 id。
 *
 * 刻意**不可读**:一旦它长得像代码,调用方就会开始解析它,而"解析 id"这个习惯
 * 会在 id 生成策略改变的那天变成一片散落的隐式契约。
 * 它**永不复用** —— 这是它相对代码的唯一优势,也是它存在的全部理由。
 */
export type InstrumentId = string & { readonly [INSTRUMENT_ID]: true };

/** 一次挂牌的 id。同一个 instrument 在不同市场/不同时期各有一次挂牌。 */
export type ListingId = string & { readonly [LISTING_ID]: true };

/**
 * 构造 `InstrumentId`。
 *
 * 校验只有一条 —— **非空**。这里刻意不做格式校验:格式是生成方的实现细节,
 * 而把它写进契约的代价是"换一种 id 生成策略就要改所有调用点"。
 * @param raw - 原始字符串。
 * @returns 带上身份标记的 id。
 */
export function instrumentId(raw: string): InstrumentId {
  const value = raw.trim();
  if (value === '') throw new TypeError('instrumentId: 空字符串不是合法标识');
  return value as InstrumentId;
}

/**
 * 构造 `ListingId`。与 {@link instrumentId} 同样只校验非空。
 * @param raw - 原始字符串。
 * @returns 带上身份标记的 id。
 */
export function listingId(raw: string): ListingId {
  const value = raw.trim();
  if (value === '') throw new TypeError('listingId: 空字符串不是合法标识');
  return value as ListingId;
}

/**
 * 品种类别。
 *
 * 开放式枚举**刻意的反面**:这里是封闭集合,因为"品种类别"决定的是**归一化规则**
 * (复权、结算、涨跌停、合约乘数),而一套规则不可能对未知类别成立。
 * 未知类别必须走 provider 的能力声明被拒(`not-covered`),不能悄悄落进某个默认分支。
 */
export const ASSET_CLASSES = [
  'equity',
  'etf',
  'fund',
  'index',
  'bond',
  'convertible',
  'future',
  'option',
  'fx',
  'crypto',
  'macro',
  'prediction',
] as const;

/** 品种类别。 */
export type AssetClass = (typeof ASSET_CLASSES)[number];

/**
 * 判断一个值是不是已知的品种类别。
 * @param value - 待判定的值。
 * @returns 属于 {@link ASSET_CLASSES} 时为 true。
 */
export function isAssetClass(value: unknown): value is AssetClass {
  return typeof value === 'string' && (ASSET_CLASSES as readonly string[]).includes(value);
}

/**
 * 一个市场。
 *
 * **市场是一组规则**:交易日历、交易时段(含集合竞价)、币种、结算与交收、
 * 涨跌停、最小变动单位、复权算法。所以 `Venue` 是数据而不是枚举 —— 新增一个市场
 * 应该是**加一行数据**,不是改一处联合类型再修一片 `switch`。
 */
export interface Venue {
  /** 稳定 id,例如 `SSE` / `SZSE` / `HKEX` / `NASDAQ`。 */
  readonly id: string;
  /** 展示名(双语,两种语言都必填)。 */
  readonly name: LocalizedText;
  /** IANA 时区名,例如 `Asia/Shanghai`。日历按它解析,**展示**也按它。 */
  readonly timeZone: string;
  /** 报价币种(ISO 4217),例如 `CNY` / `HKD` / `USD`。 */
  readonly currency: string;
}

/**
 * 一次挂牌:`某实体在某市场用某代码交易`的那一段时间。
 *
 * `validFrom` / `validTo` 是**半开区间** `[validFrom, validTo)`:
 * 交界那一天必须唯一归属一侧,否则"某天的行情属于哪个代码"会有两个答案。
 * `validTo` 缺省表示**仍在交易**。
 */
export interface Listing {
  /** 挂牌 id。 */
  readonly id: ListingId;
  /** 属于哪个实体。 */
  readonly instrumentId: InstrumentId;
  /** 在哪个市场。 */
  readonly venue: string;
  /** 该市场的交易代码。 */
  readonly code: string;
  /** 挂牌币种。与 {@link Venue.currency} 通常相同,但 B 股这类例外必须能表达。 */
  readonly currency: string;
  /** 生效时刻(含)。 */
  readonly validFrom: EpochMs;
  /** 失效时刻(不含)。缺省 = 仍在交易。 */
  readonly validTo?: EpochMs;
}

/**
 * 衍生品的额外轴。
 *
 * 它们让"标的空间"不再是 `(市场 × 代码)` 的笛卡尔积 —— 期权有三个额外轴,
 * 期货有到期滚动。这正是 `Instrument` 必须是**可寻址实体**而不能是二元组的原因。
 */
export interface DerivativeAxes {
  /** 标的物。 */
  readonly underlying: InstrumentId;
  /** 到期时刻。 */
  readonly expiry: EpochMs;
  /** 行权价(期权)。 */
  readonly strike?: number;
  /** 看涨/看跌(期权)。 */
  readonly right?: 'call' | 'put';
}

/** 一个可寻址实体。 */
export interface Instrument {
  /** 稳定 id。 */
  readonly id: InstrumentId;
  /** 品种类别。 */
  readonly assetClass: AssetClass;
  /** 展示名(双语)。 */
  readonly name: LocalizedText;
  /** 它在各市场的挂牌。可以为空:尚未挂牌的实体也是实体(例如已退市)。 */
  readonly listings: readonly Listing[];
  /** 衍生品的额外轴;非衍生品缺省。 */
  readonly derivative?: DerivativeAxes;
}

/**
 * 找出某实体在某市场、某时刻的挂牌。
 *
 * 用**时刻**而不是"当前"来查,是因为这个函数会被回测调用:问"2020-01-02 那天
 * 这只票在沪市的代码是什么"必须有唯一答案。
 * @param instrument - 实体。
 * @param venue - 市场 id。
 * @param at - 查询时刻。
 * @returns 命中的挂牌;该时刻没有挂牌时返回 `undefined`(而不是抛错 —— "当时没挂牌"是正常事实)。
 */
export function listingAt(
  instrument: Instrument,
  venue: string,
  at: EpochMs,
): Listing | undefined {
  return instrument.listings.find((listing) => listing.venue === venue
    && listing.validFrom <= at
    && (listing.validTo === undefined || at < listing.validTo));
}
