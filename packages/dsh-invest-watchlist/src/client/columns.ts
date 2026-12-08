/**
 * 内建列 + 核心注册表合并 + 视图持久化。
 *
 * 内建列**也走核心的 `ctx.invest.watchlist` 注册表**(插件 `apply` 时注册),所以
 * 「另一个插件只改自己的包就能加一列」不是一条特殊路径 —— 内建列与注入列在
 * 主表看来完全一样。区别只在单元格格式:内建列由 Grid 适配器按 id 上色/画 spark。
 *
 * `view.columns` 里**未知列 id 保留**:插件卸载后那一列的宽度/显隐还在,重新装上
 * 就恢复,而不是被下一次写视图时静默删掉。
 *
 * @module dsh-invest-watchlist/client/columns
 */

import type {
  WatchlistColumnContribution,
  WatchlistDocument,
  WatchlistFieldDecl,
  WatchlistItem,
  WatchlistQuote,
  WatchlistView,
} from 'dsh-invest/client/service';
import { createElement } from 'react';
import type { Translate } from './i18n.ts';
import { displayNameOf, quoteStatusKey, quoteStatusOf } from './query.ts';

/** 列的允许宽度(与核心解析一致)。 */
export const COLUMN_WIDTH_MIN = 40;
export const COLUMN_WIDTH_MAX = 600;

/** 夹一次列宽。 */
export function clampWidth(width: number): number {
  if (!Number.isFinite(width)) return 120;
  return Math.min(COLUMN_WIDTH_MAX, Math.max(COLUMN_WIDTH_MIN, width));
}

/** 内建列的 id(顺序即默认显示顺序)。 */
const BUILT_IN_PREFIX = 'dsh-invest-watchlist:';

/** 内建列的短名(视图/排序里仍用它,兼容旧文档)。 */
export const BUILT_IN_KINDS = [
  'name',
  'price',
  'amount',
  'pct',
  'spark',
  'chg',
  'turnover',
  'vr',
  'status',
  'funding',
] as const;

/**
 * 内建列的注册 id。
 *
 * 核心注册表要求贡献 id 带命名空间(`<plugin>:<local>`)—— 内建列也走同一张
 * 注册表,所以不能叫 `name`。短名保留给 `view.sort.key`(排序键不是贡献 id)。
 */
export const BUILT_IN_COLUMN_IDS = BUILT_IN_KINDS.map((kind) => `${BUILT_IN_PREFIX}${kind}`) as readonly string[];

/** 列 id 的短名(去掉命名空间)。 */
export function columnKind(id: string): string {
  return id.includes(':') ? id.slice(id.lastIndexOf(':') + 1) : id;
}

/**
 * 是不是**内建**列。
 *
 * 短名(`name`,旧文档/单测)或以本插件命名空间注册的全名都算。别的插件贡献的
 * `x:price`/`x:amount` **不算** —— 它们只是名字撞上了内建列的短名,不该继承
 * 内建列的格式化、最小宽度或默认显隐。
 * @param id - 贡献 id。
 * @returns 是否是内建列。
 */
export function isBuiltInColumnId(id: string): boolean {
  return !id.includes(':') || id.startsWith(BUILT_IN_PREFIX);
}

/**
 * 默认隐藏的内建列。
 *
 * 行情面现在只有价格/涨跌/分时:没有换手率与量比,成交额也只是一个近似值。
 * 把三列 `—` 摆在第一屏既占宽度又不提供信息;它们仍在列菜单里,打开即写回
 * `view.columns`(显隐的唯一真源)。
 *
 * 资金费率同理,而且更彻底:它只存在于永续合约,现货/股票/A 股每一行都会是 `—`。
 * 想看的市场在列菜单里打开它(显隐只由这份视图决定,不按宽度自动裁)。
 */
const HIDDEN_BY_DEFAULT: ReadonlySet<string> = new Set(['pct', 'chg', 'turnover', 'vr', 'funding']);

/**
 * 一列的默认显隐(没有 `view` 条目时)。注入列默认隐藏,由用户在列菜单里打开。
 * @param id - 贡献 id。
 * @returns 是否默认显示。
 */
function visibleByDefault(id: string): boolean {
  if (!isBuiltInColumnId(id)) return false;
  const kind = columnKind(id);
  if (kind.startsWith('field.')) return false;
  return !HIDDEN_BY_DEFAULT.has(kind);
}

/**
 * 表头点击能排序的列(短名)。
 *
 * `spark` 只有一条序列、`status` 是派生的词,两者都没有可比较的值 —— 让它们可排
 * 只会把顺序退回 `order`,而用户看不出这一下点了什么。
 *
 * `funding` 也不在这里:`sortItems` 没有资金费率分支。放进来的后果是表头显示可点、
 * 点了把顺序换成按 `order` —— 一次静默的错误排序。
 */
const SORTABLE_KINDS: ReadonlySet<string> = new Set([
  'name',
  'price',
  'pct',
  'chg',
  'amount',
  'turnover',
  'vr',
]);

/**
 * 这个列短名有没有排序语义。
 * @param kind - 列短名。
 * @returns 是否可排序。
 */
export function isSortableKind(kind: string): boolean {
  return SORTABLE_KINDS.has(kind);
}

/**
 * 点表头第一次排序的方向。
 *
 * 涨跌幅/涨跌额/成交额是「最值得先看的排最前」——它们的基本问题是「今天谁最强」,
 * 所以默认降序;名称是查找,默认升序。其余数值沿用降序(大的在前)。
 * @param kind - 列短名。
 * @returns 默认方向。
 */
export function defaultSortDir(kind: string): 'asc' | 'desc' {
  if (kind === 'name' || kind === 'order' || kind === 'pinned') return 'asc';
  return 'desc';
}

/** 取一段文本。 */
function textOf(label: string | (() => string)): string {
  return typeof label === 'function' ? label() : label;
}
export { textOf as columnTitle };

/**
 * 内建列定义。
 *
 * `t` 是**取翻译函数的函数**:列在 `apply` 时注册一次,而语言可能在之后切换 ——
 * 所以 title 写成 thunk,每次读当前语言。
 * @param t - 取当前翻译函数。
 * @returns 10 个内建列。
 */
export function builtInColumns(t: () => Translate): WatchlistColumnContribution[] {
  /** 内建列的 cell 只给非表格消费者(详情/测试)用;Grid 用 formatter。 */
  const cellText = (
    key: string,
    value: (props: { item: WatchlistItem; quote?: WatchlistQuote }) => string,
    width: number,
    align: 'left' | 'right' = 'right',
    data?: readonly string[],
    category?: WatchlistColumnContribution['category'],
    titleKey?: string,
  ): WatchlistColumnContribution => ({
    id: `${BUILT_IN_PREFIX}${key}`,
    title: () => t()(titleKey ?? `column.${key}`),
    width,
    align,
    ...(data === undefined ? {} : { data }),
    ...(category === undefined ? {} : { category }),
    cell: (props) => value(props),
  });

  return [
    {
      id: `${BUILT_IN_PREFIX}name`,
      title: () => t()('column.name'),
      width: 152,
      align: 'left',
      category: 'symbol',
      cell: ({ item, quote }) => displayNameOf(item, quote).name,
    },
    // 价格列合并了涨幅:订阅必须同时请求 pct,否则价格格读不到涨跌幅。
    cellText('price', ({ quote }) => (quote === undefined ? '—' : quote.price.toFixed(2)), 92, 'right', ['price', 'pct'], undefined, 'column.quote'),
    cellText('amount', ({ quote }) => (quote?.amount === undefined ? '—' : String(quote.amount)), 92, 'right', ['amount']),
    cellText('pct', ({ quote }) => (quote === undefined ? '—' : `${quote.pct.toFixed(2)}%`), 72, 'right', ['pct']),
    cellText('spark', () => '', 84, 'right', ['spark'], 'trend'),
    cellText('chg', ({ quote }) => (quote === undefined ? '—' : quote.chg.toFixed(2)), 80, 'right', ['chg']),
    cellText('turnover', ({ quote }) => (quote?.turnover === undefined ? '—' : `${quote.turnover.toFixed(2)}%`), 72, 'right', ['turnover']),
    cellText('vr', ({ quote }) => (quote?.vr === undefined ? '—' : quote.vr.toFixed(2)), 68, 'right', ['vr']),
    // 状态词由 `quoteStatusOf` 一个判据给出:这里只把状态翻成当前语言。
    cellText('status', ({ quote }) => t()(quoteStatusKey(quoteStatusOf(quote, Date.now()))), 56, 'left', undefined, 'status'),
    /*
     * 资金费率排在最后:它是只在永续合约上存在的派生量,默认隐藏(见
     * HIDDEN_BY_DEFAULT)。宽度按 `-0.0100%` 这类最长文本留够。
     */
    cellText('funding', ({ quote }) => (quote?.funding === undefined ? '—' : `${quote.funding.toFixed(2)}%`), 84, 'right', ['funding']),
  ];
}

/**
 * 字段目录里还没被任何列覆盖的字段 → 通用列。
 * 单字段列按 id 后缀去重（`tencent:open`、`eastmoney:pe`）；组合列（`sina:range`）不抑制目录列。
 */
export function fieldCatalogColumns(
  fields: readonly WatchlistFieldDecl[],
  existing: readonly WatchlistColumnContribution[],
  t: () => Translate,
  locale: string,
): WatchlistColumnContribution[] {
  const covered = new Set<string>();
  for (const column of existing) {
    if (isBuiltInColumnId(column.id)) covered.add(columnKind(column.id));
    else {
      const suffix = column.id.slice(column.id.lastIndexOf(':') + 1);
      if (suffix !== column.id) covered.add(suffix);
    }
  }
  return fields.filter((field) => !covered.has(field.id)).map((field) => ({
    id: `${BUILT_IN_PREFIX}field.${field.id}`,
    title: () => t()(`field.${field.id}`),
    width: 96,
    align: 'right',
    data: [field.id],
    cell: ({ quote }) => {
      const value = fieldValueOf(quote, field.id);
      if (value === undefined) return '—';
      const text = formatFieldValue(value, field, locale);
      const at = quote?.fieldAsOf?.[field.id];
      return at === undefined
        ? text
        : createElement('span', { title: new Date(at).toLocaleTimeString(locale === 'en' ? 'en' : 'zh-CN') }, text);
    },
  }));
}

function fieldValueOf(quote: WatchlistQuote | undefined, field: string): number | undefined {
  if (quote === undefined) return undefined;
  const cell = quote.cells?.[field];
  if (typeof cell === 'number' && Number.isFinite(cell)) return cell;
  switch (field) {
    case 'open': return quote.open;
    case 'high': return quote.high;
    case 'low': return quote.low;
    case 'volume': return quote.volume;
    case 'amount': return quote.amount;
    case 'turnover': return quote.turnover;
    case 'vr': return quote.vr;
    case 'funding': return quote.funding;
    default: return undefined;
  }
}

function formatFieldValue(value: number, field: WatchlistFieldDecl, locale: string): string {
  const digits = field.precision ?? 2;
  if (field.kind === 'percent') return `${value.toFixed(digits)}%`;
  if (field.kind === 'price' || field.kind === 'ratio') return value.toFixed(digits);
  return new Intl.NumberFormat(locale === 'en' ? 'en' : 'zh', {
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(value);
}

/** 一列解析后的呈现状态。 */
export interface ResolvedColumn {
  readonly contribution: WatchlistColumnContribution;
  readonly width: number;
  readonly visible: boolean;
  readonly order: number;
}

/**
 * 把注册表里的列与 `view.columns` 合并。
 *
 * 没有 view 条目时按注册顺序;有 view 时按它排;view 里多出来的未知 id 不渲染
 * (但没有贡献就无从渲染),它们仍留在 `view` 里(见 {@link syncViewColumns})。
 * @param contributions - 注册表快照。
 * @param view - 文档里的视图(可缺席)。
 * @returns 排好序的列。
 */
export function resolveColumns(
  contributions: readonly WatchlistColumnContribution[],
  view: WatchlistView | undefined,
): ResolvedColumn[] {
  const entries = new Map((view?.columns ?? []).map((entry) => [entry.id, entry]));
  return contributions
    .map((contribution, index) => {
      // 旧文档写的是短名(`name`),内建列现在注册成全名;两代都认。
      // 注入列不认短名:否则 `x:price` 会捡到内建 `price` 的旧显隐/宽度。
      const entry = entries.get(contribution.id)
        ?? (isBuiltInColumnId(contribution.id) ? entries.get(columnKind(contribution.id)) : undefined);
      return {
        contribution,
        width: clampWidth(entry?.width ?? contribution.width),
        visible: entry?.visible ?? visibleByDefault(contribution.id),
        order: entry?.order ?? 1000 + index,
      };
    })
    .sort((a, b) => (a.order - b.order) || a.contribution.id.localeCompare(b.contribution.id));
}

/**
 * 写回视图:已知列按当前顺序写,未知列原样保留在末尾之前。
 * @param view - 旧视图(可缺席)。
 * @param columns - 当前解析后的列。
 * @returns 新视图的 columns 数组。
 */
export function syncViewColumns(
  view: WatchlistView | undefined,
  columns: readonly ResolvedColumn[],
): WatchlistView['columns'] {
  const known = new Set(columns.map((column) => column.contribution.id));
  const unknown = (view?.columns ?? []).filter((entry) => !known.has(entry.id));
  return [
    ...columns.map((column, index) => ({
      id: column.contribution.id,
      order: index,
      width: column.width,
      visible: column.visible,
    })),
    ...unknown,
  ];
}

/**
 * 改一列的显隐。
 * @param view - 旧视图。
 * @param columns - 当前列。
 * @param id - 列 id。
 * @param visible - 新显隐。
 * @returns 新视图。
 */
export function withColumnVisibility(
  view: WatchlistView | undefined,
  columns: readonly ResolvedColumn[],
  id: string,
  visible: boolean,
): WatchlistView {
  const next = columns.map((column) => ({
    ...column,
    visible: column.contribution.id === id ? visible : column.visible,
  }));
  return {
    sort: view?.sort ?? { key: 'order', dir: 'asc' },
    columns: syncViewColumns(view, next),
  };
}

/**
 * 改一列的宽度。
 * @param view - 旧视图。
 * @param columns - 当前列。
 * @param id - 列 id。
 * @param width - 新宽度。
 * @returns 新视图。
 */
export function withColumnWidth(
  view: WatchlistView | undefined,
  columns: readonly ResolvedColumn[],
  id: string,
  width: number,
): WatchlistView {
  const next = columns.map((column) => ({
    ...column,
    width: column.contribution.id === id ? clampWidth(width) : column.width,
  }));
  return {
    sort: view?.sort ?? { key: 'order', dir: 'asc' },
    columns: syncViewColumns(view, next),
  };
}

/**
 * 把一列上移/下移一位。
 * @param view - 旧视图。
 * @param columns - 当前列。
 * @param id - 列 id。
 * @param delta - -1 上移,1 下移。
 * @returns 新视图。
 */
export function moveColumn(
  view: WatchlistView | undefined,
  columns: readonly ResolvedColumn[],
  id: string,
  delta: -1 | 1,
): WatchlistView {
  const index = columns.findIndex((column) => column.contribution.id === id);
  return moveColumnTo(view, columns, id, index + delta);
}

/**
 * 把一列移到指定下标(拖放用)。
 * @param view - 旧视图。
 * @param columns - 当前列。
 * @param id - 列 id。
 * @param target - 目标下标。
 * @returns 新视图。
 */
export function moveColumnTo(
  view: WatchlistView | undefined,
  columns: readonly ResolvedColumn[],
  id: string,
  target: number,
): WatchlistView {
  const index = columns.findIndex((column) => column.contribution.id === id);
  if (index < 0 || target < 0 || target >= columns.length || target === index) {
    return { sort: view?.sort ?? { key: 'order', dir: 'asc' }, columns: syncViewColumns(view, columns) };
  }
  const next = [...columns];
  const [moved] = next.splice(index, 1);
  if (moved === undefined) {
    return { sort: view?.sort ?? { key: 'order', dir: 'asc' }, columns: syncViewColumns(view, columns) };
  }
  next.splice(target, 0, moved);
  return { sort: view?.sort ?? { key: 'order', dir: 'asc' }, columns: syncViewColumns(view, next) };
}

/**
 * 改排序。
 * @param view - 旧视图。
 * @param key - 列 id。
 * @param dir - 方向。
 * @returns 新视图。
 */
export function withSort(view: WatchlistView | undefined, key: string, dir: 'asc' | 'desc'): WatchlistView {
  return {
    sort: { key, dir },
    columns: view?.columns ? [...view.columns] : [],
  };
}

/** 文档里一次视图写入需要的形状。 */
export type WatchlistViewInput = NonNullable<WatchlistDocument['view']>;
