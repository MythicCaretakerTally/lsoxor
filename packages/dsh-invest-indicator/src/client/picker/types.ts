// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 指标选择器的 family；与设计稿 8 个枚举一致。 */
export type IndicatorFamily =
  | 'trend' | 'channel' | 'momentum' | 'volatility'
  | 'volume' | 'statistics' | 'cycle' | 'other';

/** 视图；M2 只显示前三个，M3 再加「我的 / 收藏」。 */
export type IndicatorTab = 'onChart' | 'popular' | 'mine' | 'favorites' | 'all';

/** 排序下拉。 */
export type IndicatorSort = 'default' | 'title' | 'updated';

/** 来源归属。 */
export type PickerSourceKind = 'native' | 'official' | 'thirdparty' | 'my';

/** 一个 native 目录条目（已经补上 family / 主副图）。 */
export interface NativeEntry {
  readonly kind: 'native';
  readonly source: 'native';
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly family: IndicatorFamily;
  readonly overlay: boolean;
  readonly supported: boolean;
  readonly multiInstance: boolean;
  readonly beta?: boolean;
  readonly presentCount: number;
  readonly favoritedAt?: string;
  readonly inputs?: readonly NativeInput[];
}

/** 一条原生输入。 */
export interface NativeInput {
  readonly key: string;
  readonly title: string;
  readonly type: string;
  readonly defaultValue: unknown;
  readonly options?: readonly string[];
  readonly tooltip?: string;
  readonly group?: string;
}

/** 一条指标库脚本。 */
export interface LibraryEntry {
  readonly kind: 'script';
  readonly source: 'official' | 'thirdparty' | 'my';
  readonly id: string;
  readonly sourceId: string;
  readonly sourceSlug: string;
  readonly sourceName: string;
  readonly externalKey: string;
  readonly title: string;
  readonly nameZh: string;
  readonly family: IndicatorFamily;
  readonly overlay: boolean;
  readonly description: string;
  readonly descriptionZh: string;
  readonly descriptionEn: string;
  readonly origin?: string;
  readonly license?: string;
  readonly version: string;
  readonly sourceHash: string;
  readonly updatedAt: string;
  readonly scope?: 'global' | 'workspace';
  readonly favorite?: boolean;
  readonly favoritedAt?: string;
  readonly plots: readonly LibraryPlot[];
  readonly presentCount: number;
}

/** 一条输出。 */
export interface LibraryPlot {
  readonly id: string;
  readonly title: { readonly zh: string; readonly en: string };
}

/** 统一条目。 */
export type PickerEntry = NativeEntry | LibraryEntry;

/** 分类与搜索过滤。 */
export interface PickerFilter {
  readonly tab: IndicatorTab;
  readonly query: string;
  readonly families: ReadonlySet<IndicatorFamily>;
  readonly sourceId?: string;
  readonly sort?: IndicatorSort;
}

/** 兼容旧调用的原生过滤条件。 */
export type NativeFilter = Pick<PickerFilter, 'tab' | 'query' | 'families'>;
