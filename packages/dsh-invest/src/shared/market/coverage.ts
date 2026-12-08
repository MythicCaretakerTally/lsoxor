// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 覆盖判定 —— 「全覆盖」的**可执行形式**(契约层)。
 *
 * ## 判定式
 *
 * 一次读取是四元组 `(instrument, resolution, asOf, fields)`。
 * 全覆盖成立,当且仅当对**任意**四元组,系统落到下面两者之一:
 * ① 数据(带 `asOf` 语义);② 可重试的失败说明(带机器可读原因)。
 * **永远不落进第三种状态:永恒的加载中,或静默的空。**
 *
 * 本模块把"谁覆盖这一格"变成一次纯函数调用,于是三件事同时成立:
 * - provider 的**能力是数据**,不是散落在 `if` 里的假设;
 * - "没有源"与"有源但要失败"被分成两个明确答案({@link planProvider});
 * - 新增一个市场/品种 = 新增一格能力,而不是修改任何分支。
 *
 * 反过来说:**全覆盖 ≠ 现在就握有全部数据**。全覆盖是**契约**的全覆盖,
 * 数据是一格一格被 provider 填上的;只有 A 股日线的部署与填满全部格子的部署
 * 用的是同一个契约 —— 这正是 v1 可以做得很小而不返工的原因。
 *
 * 依据:[05 数据基础架构](../../../../docs/architecture/05-data.md) §4、
 * [01 覆盖模型](../../../../docs/architecture/01-scope.md) §2。
 * @module dsh-invest/shared/market/coverage
 */

import type { LocalizedText } from '../locale.ts';
import { dataError, type DataError } from './result.ts';
import type { AssetClass, InstrumentId } from './ids.ts';
import type { Resolution } from './time.ts';

/**
 * 行情字段。
 *
 * 这是**归一化后的内部字段名**,不是任何 provider 的字段名 ——
 * 跨市场同名字段必须同义(01 §2 的"语义一致"),对不上的 provider 负责翻译。
 */
export const DATA_FIELDS = [
  'open',
  'high',
  'low',
  'close',
  'prevClose',
  'volume',
  'amount',
  'openInterest',
  'last',
  'bid',
  'ask',
] as const;

/** 行情字段。 */
export type DataField = (typeof DATA_FIELDS)[number];

/**
 * 判断一个值是不是已知字段。
 * @param value - 待判定的值。
 * @returns 属于 {@link DATA_FIELDS} 时为 true。
 */
export function isDataField(value: unknown): value is DataField {
  return typeof value === 'string' && (DATA_FIELDS as readonly string[]).includes(value);
}

/**
 * provider 的类别。
 *
 * 四类对应四种**信任与生命周期**,不是四种实现细节:
 * - `public-endpoint`:内建的公开端点代理(B 类数据源),装了就有数;
 * - `user-http` / `user-file`:用户自建(C 类数据源),一等公民;
 * - `broker`:券商通道,**永远是可选的第三方插件**,核心不实现(见 07 的 T3)。
 */
export type ProviderKind = 'public-endpoint' | 'user-http' | 'user-file' | 'broker';

/**
 * 数据的时效性。
 *
 * 必须在界面上说得出来 —— "延迟 15 分钟"与"实时"是两个不同的承诺,
 * 而假装实时是最容易失去信任的一种做法。
 */
export type Freshness = 'realtime' | 'delayed' | 'eod' | 'historical-only';

/**
 * 一格能力:`某市场的某品种类别,在这些频率上,能提供这些字段`。
 *
 * 维度取**交集**而不是逐条穷举:`(venue, assetClass)` 是必填的强约束,
 * `resolutions × fields` 是这一格内部的集合。
 */
export interface CoverageCell {
  /** 市场 id。 */
  readonly venue: string;
  /** 品种类别。 */
  readonly assetClass: AssetClass;
  /** 支持的频率。 */
  readonly resolutions: readonly Resolution[];
  /** 支持的字段。 */
  readonly fields: readonly DataField[];
}

/** provider 的速率/并发上限。它是**义务**不是优化:公开端点是借来的。 */
export interface ProviderLimits {
  /** 每秒请求数上限。 */
  readonly rps?: number;
  /** 并发上限。 */
  readonly concurrent?: number;
}

/** 一个数据源的声明。 */
export interface ProviderDescriptor {
  /** 稳定 id,例如 `builtin:public-quote` / `user:my-csv`。 */
  readonly id: string;
  /** 类别。 */
  readonly kind: ProviderKind;
  /** 展示名(双语)。 */
  readonly label: LocalizedText;
  /** 能力矩阵。空的 `capabilities` 等于"什么都不覆盖",是合法但不有用的声明。 */
  readonly capabilities: readonly CoverageCell[];
  /** 时效性。 */
  readonly freshness: Freshness;
  /** 是否需要用户提供凭据。核心**不持有**凭据,只记这个标记。 */
  readonly credentials: 'none' | 'user-provided';
  /** 速率上限。 */
  readonly limits?: ProviderLimits;
  /**
   * 只服务这些标的。缺省表示"这一格里的任何标的都行"。
   *
   * 存在的理由很具体:一份用户手写的 CSV 是**一个标的、一个频率**的序列。
   * 若描述符不声明这一点,同一份文件就会去回答任何标的的查询 —— 那是一条
   * 不会报错的错误(数字看着都对,只是属于另一只票)。
   */
  readonly instruments?: readonly InstrumentId[];
}

/**
 * 标的市场属性。
 *
 * 它**不来自请求**:`SeriesRequest` 里只有 `instrumentId`,而市场与品种类别是
 * 标的主数据的属性。作为独立类型放在**契约层**而不是服务层,是因为两半都要用它:
 * host 半用它做选源,client 半用它构造 `DataRequest`。
 * 显式传参而不是在某处偷偷假设一个默认市场 —— 那样"标的主数据还没接"这件事
 * 就看不见了。
 */
export interface InstrumentScope {
  /** 市场 id。 */
  readonly venue: string;
  /** 品种类别。 */
  readonly assetClass: AssetClass;
}

/**
 * 一次读取对数据面的需求。
 *
 * 它是 {@link ProviderDescriptor.capabilities} 的对偶:能覆盖它的格子,
 * 必须市场与品种相等、频率与字段**全部**包含。
 */
export interface DataNeed {
  /** 标的。参与选源:只服务别的标的的 provider 不该被选中。 */
  readonly instrumentId: InstrumentId;
  /** 市场 id。 */
  readonly venue: string;
  /** 品种类别。 */
  readonly assetClass: AssetClass;
  /** 频率。 */
  readonly resolution: Resolution;
  /** 需要的字段。 */
  readonly fields: readonly DataField[];
}

/**
 * 判断一格能力是否覆盖一次需求。
 *
 * 市场与品种**必须相等**(不做"相近市场"的推断);频率与字段必须**全部**包含。
 * 字段是"包含"而不是"相交":少一个字段就不是这次读取的数据源 ——
 * 允许相交的后果是界面上一半的列永远是空的,而且没人知道为什么。
 * @param cell - 一格能力。
 * @param need - 一次需求。
 * @returns 覆盖时为 true。
 */
export function cellCovers(cell: CoverageCell, need: DataNeed): boolean {
  if (cell.venue !== need.venue || cell.assetClass !== need.assetClass) return false;
  if (!cell.resolutions.includes(need.resolution)) return false;
  return need.fields.every((field) => cell.fields.includes(field));
}

/**
 * 一次读取的选源结论。
 *
 * `missing` 分支刻意不返回 `undefined`:它要携带**为什么**没有源,
 * 而那个原因最终要出现在界面上(见文件头的判定式)。
 */
export type ProviderPlan =
  | { readonly kind: 'serve'; readonly provider: ProviderDescriptor }
  | { readonly kind: 'missing'; readonly error: DataError };

/**
 * 一个 provider 是否覆盖一次需求。
 *
 * 两道门:能力格要覆盖(`cellCovers`),而且若 provider 声明了 `instruments`,
 * 需求里的标的必须在其中。第二道门不是可选优化 —— 见
 * {@link ProviderDescriptor.instruments} 里那条"不会报错的错误"。
 * @param provider - 源声明。
 * @param need - 需求。
 * @returns 覆盖时为 true。
 */
export function providerCovers(provider: ProviderDescriptor, need: DataNeed): boolean {
  return provider.capabilities.some((cell) => cellCovers(cell, need))
    && (provider.instruments === undefined || provider.instruments.includes(need.instrumentId));
}

/**
 * 「没有源覆盖这一格」的失败说明。
 *
 * 抽出来是因为它有两个产地(选源与执行),而**两处给出不同的文案**会让同一个
 * 界面上出现两种说法 —— 用户会觉得是两个不同的问题。
 * @param need - 需求。
 * @returns 失败说明。
 */
export function notCoveredError(need: DataNeed): DataError {
  return dataError('not-covered', `没有 provider 覆盖 ${need.venue}/${need.assetClass}/${need.resolution}`);
}

/**
 * 从一组 provider 里为一次需求选源。
 *
 * 取**第一个**覆盖者,顺序即优先级 —— 于是优先级是部署方的数据(列表顺序),
 * 而不是代码里的权重表。真正需要"部分字段来自 A、部分来自 B"的合并策略
 * 属于服务层(05 §6)的查询规划,**不属于这里**:这里先回答"有没有人覆盖"。
 * @param providers - 按优先级排列的 provider 列表。
 * @param need - 一次需求。
 * @returns `serve`(带选中的 provider 声明)或 `missing`(带 `not-covered` 说明)。
 */
export function planProvider(
  providers: readonly ProviderDescriptor[],
  need: DataNeed,
): ProviderPlan {
  const provider = providers.find((candidate) => providerCovers(candidate, need));
  return provider === undefined
    ? { kind: 'missing', error: notCoveredError(need) }
    : { kind: 'serve', provider };
}
