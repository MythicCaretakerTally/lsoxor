// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 表格设置弹层(列 / 外观 / 工具栏 / 分组)。
 *
 * 沿用 TradingView 的 Table settings:左侧是分区,右侧是能直接看到结果的控件。
 * 列显隐与顺序写回 `view`;密度写回 host 偏好;图标/工具栏是本地呈现偏好。
 *
 * @module dsh-invest-watchlist/client/components/table-settings
 */

import {
  Fragment,
  createElement,
  useId,
  useMemo,
  useState,
  type ReactElement,
} from 'react';
import { Activity, ArrowDown, ArrowUp, Lock, Pencil, X } from 'lucide-react';
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import type {
  WatchlistAiColumn,
  WatchlistDocument,
  WatchlistGroup,
  WatchlistView,
} from 'dsh-invest/client/service';
import {
  AI_LIMITS,
  aiContributionId,
  aiMetricLabel,
} from '../../shared/ai.ts';
import type { AiColumnState } from '../ai-columns.ts';
import { aiStateText } from '../ai-columns.ts';
import type { AiApi } from '../ai.ts';
import type { AiGroupSnapshot } from '../../shared/ai.ts';
import { AiRunPanel } from './ai-run-panel.tsx';
import { AiColumnEditor, type AiModelsResult } from './ai-column-editor.tsx';
import {
  moveColumn,
  moveColumnTo,
  withColumnVisibility,
  type ResolvedColumn,
} from '../columns.ts';
import type { Translate } from '../i18n.ts';
import { groupNameTaken } from '../group-ops.ts';
import { categoryOfColumn, type ColumnCategory } from '../column-category.ts';
import { byOrderThenName } from '../query.ts';
import type { WatchlistSettings, WatchlistSettingsStore } from '../settings.ts';
import {
  DEFAULT_TABLE_PREFS,
  HOTBAR_KEYS,
  type HotbarKey,
  type IconStyle,
  type TablePrefs,
} from '../table-prefs.ts';

/**
 * 工具栏显隐的形状住在 `table-prefs.ts`(它同时决定顺序与持久化)。
 * 这里只负责再导出一次,让旧的 `HotbarVisibility` 导入点仍然成立。
 */
export type { HotbarVisibility } from '../table-prefs.ts';

/**
 * 工具栏键的文案 key。
 *
 * 预览与设置列表都从这里取:两处各写一份标签,改一个键名就会有一处显示原始
 * key(`surface.groups`)—— 而那条路径通常没人打开。
 */
const HOTBAR_LABELS: Readonly<Record<HotbarKey, string>> = {
  group: 'surface.groups',
  search: 'surface.search',
  filter: 'filter.title',
  rowmode: 'rowMode.title',
  columns: 'chrome.columns',
  more: 'chrome.more',
};

/** AI 列的设置面。 */
export interface AiSettingsProps {
  readonly groupId: string | undefined;
  readonly columns: readonly WatchlistAiColumn[];
  readonly states: ReadonlyMap<string, AiColumnState>;
  readonly snapshot: AiGroupSnapshot | undefined;
  readonly errors: ReadonlyMap<string, string>;
  readonly api: AiApi | undefined;
  readonly models: () => Promise<AiModelsResult>;
  readonly onSave: (column: WatchlistAiColumn, refresh: boolean) => Promise<{ ok: boolean; message?: string }>;
  readonly onDelete: (columnId: string) => Promise<{ ok: boolean; message?: string }>;
  readonly onRefresh: (columnId: string) => Promise<{ ok: boolean; error?: string }>;
  readonly onRefreshCell: (columnId: string, membershipId: string) => Promise<{ ok: boolean; error?: string }>;
  readonly lookup: (membershipId: string) => { readonly ticker: string; readonly name?: string } | undefined;
}

/** 弹层 props。 */
export interface TableSettingsProps {
  readonly t: Translate;
  readonly columns: readonly ResolvedColumn[];
  readonly view: WatchlistView | undefined;
  readonly document: WatchlistDocument | undefined;
  /**
   * 宿主偏好(密度在这里)。
   *
   * 用完整的设置快照(含 `status`/`writable`),而不是只传值:宿主设置没到时
   * `density` 是默认值 —— 把它画成「当前设置」是在告诉用户一个还没读到的答案。
   */
  readonly prefs: WatchlistSettings;
  readonly settings: WatchlistSettingsStore;
  /** 表格呈现偏好(本地,`table-prefs.ts`)。 */
  readonly tablePrefs: TablePrefs;
  /** 一次写多个呈现字段;表面负责归一化、落盘与重画。 */
  readonly onTablePrefs: (patch: Partial<TablePrefs>) => void;
  /** 当前行情里至少有一条带资金费率(funding 列才有东西可标)。 */
  readonly hasFunding: boolean;
  /**
   * 核心是否提供图表联动面(缺省视为没有)。
   *
   * 没有它时图表标的按钮**整个不画**;设置里也把它标成不可用并写明原因 ——
   * 一个永远点不动的开关与一个点了没反应的按钮是同一类假控件。
   */
  /**
   * 最近一次导入的结果(JSON / TradingView)。
   *
   * 导入是从这个弹层里发起的,toast 却在弹层遮罩下面:不在这里再报一次,用户
   * 只看到表格变了而不知道「新增了几条、跳过了几行」。
   */
  readonly importNotice?: string;
  /** 导入提示是否带重试（源没读到/没注册）；缺省 false。 */
  readonly importRetryable?: boolean;
  /** 重试上次导入：先重读 `/sources`，再解析同一份文件。 */
  readonly onImportRetry?: () => void;
  /** 整份替换(自选 JSON)。 */
  readonly onImport: () => void;
  /** 追加一份 TradingView 纯文本列表。 */
  readonly onImportTradingView: () => void;
  readonly onSetView: (view: WatchlistView) => void;
  readonly onResetColumns: () => void;
  readonly onCreateGroup: (name: string) => void;
  /**
   * 分组排序:参数是**显示顺序**的分组 id。
   *
   * 这里不自己写文档:权威是表面手里的当前文档,面板只报告「用户把顺序拨成了
   * 这样」。未知 id、重复 id 与没有任何变化的顺序都由表面消化掉。
   */
  readonly onReorderGroups: (ids: readonly string[]) => void;
  /** AI 列设置面;缺席时列页不出现 AI 入口。 */
  readonly ai?: AiSettingsProps;
  /** 从列菜单进来时直接打开这一列的 AI 编辑器。 */
  readonly initialAiColumnId?: string;
  readonly onClose: () => void;
}

type Tab = 'columns' | 'appearance' | 'hotbar' | 'watchlists';

/** 标题文本。 */
function titleOf(column: ResolvedColumn): string {
  return typeof column.contribution.title === 'function'
    ? column.contribution.title()
    : column.contribution.title;
}

/** 列在设置里的分类(用于「添加列」的分组与行内 tag)。 */
function categoryOf(column: ResolvedColumn): ColumnCategory {
  return categoryOfColumn(column);
}

/** 分类顺序与文案 key。 */
const CATEGORIES = ['ai', 'symbol', 'price', 'volume', 'trend', 'status', 'other'] as const;

/** 分类文案。 */
function categoryLabel(t: Translate, category: string): string {
  const keys: Record<string, Parameters<Translate>[0]> = {
    ai: 'tableSettings.catAi',
    symbol: 'tableSettings.catSymbol',
    price: 'tableSettings.catPrice',
    volume: 'tableSettings.catVolume',
    trend: 'tableSettings.catTrend',
    status: 'tableSettings.catStatus',
    other: 'tableSettings.catOther',
  };
  return t(keys[category] ?? 'tableSettings.catOther');
}

/**
 * 把 `id` 挪到 `to`(越界夹回两端)。
 *
 * 工具栏排序与分组排序共用这一条:两处各写一遍的话,「越界夹回」与「原地不动就
 * 不写」总有一处会漏,而漏掉后者的表现是一次空拖动也产生一次写入。
 * @param ids - 当前顺序。
 * @param id - 要挪的项。
 * @param to - 目标下标(越界夹回两端)。
 * @returns 新顺序;`id` 不在列表里或落点没变时 `undefined`(调用方据此不写)。
 */
function moveTo<T extends string>(ids: readonly T[], id: T, to: number): T[] | undefined {
  const from = ids.indexOf(id);
  if (from < 0) return undefined;
  const target = Math.max(0, Math.min(ids.length - 1, to));
  if (target === from) return undefined;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(target, 0, id);
  return next;
}

/** 一张缩略预览(静态,只表达列顺序与密度)。 */
function Preview(props: { t: Translate; columns: readonly ResolvedColumn[] }): ReactElement {
  const rows = [
    { symbol: 'BTC', price: '82,548.90', vol: '$8.46b', pct: '+0.97%' },
    { symbol: 'ETH', price: '2,422.99', vol: '$6.75b', pct: '+0.29%' },
    { symbol: 'SOL', price: '105.290', vol: '$1.31b', pct: '+1.47%' },
  ];
  const all = props.columns.filter((column) => column.visible);
  // 预览只回答「列顺序与密度」;列多到 20+ 时按前 8 列画,余下用省略号占位 ——
  // 全画出来每个 span 只剩几像素,文字会叠在一起。
  const visible = all.slice(0, 8);
  const extra = all.length - visible.length;
  const tail = (): ReactElement => createElement('span', {
    className: 'is-left',
    'aria-hidden': 'true',
  }, extra > 0 ? '…' : '');
  return createElement('div', { className: 'dsh-invest-watchlist-settings-preview' },
    createElement('div', { className: 'dsh-invest-watchlist-settings-preview-row is-head' },
      ...visible.map((column) => createElement('span', {
        key: column.contribution.id,
        className: `is-${column.contribution.align ?? 'left'}`,
      }, titleOf(column)))),
    ...rows.map((row) => createElement('div', {
      key: row.symbol,
      className: 'dsh-invest-watchlist-settings-preview-row',
    }, ...visible.map((column) => {
      const kind = column.contribution.id.split(':').at(-1);
      const value = kind === 'name' ? row.symbol
        : kind === 'price' ? row.price
          : kind === 'pct' ? row.pct
            : kind === 'amount' ? row.vol
              : '—';
      return createElement('span', {
        key: column.contribution.id,
        className: `is-${column.contribution.align ?? 'left'}`,
      }, value);
    }), ...(extra > 0 ? [tail()] : []))));
}

/** 设置弹层。 */
export function TableSettings(props: TableSettingsProps): ReactElement {
  const [tab, setTab] = useState<Tab>('columns');
  const [q, setQ] = useState('');
  const [groupDraft, setGroupDraft] = useState('');
  const groupDraftTaken = groupDraft.trim() !== '' && groupNameTaken(
    [...(props.document?.groups ?? [])],
    groupDraft,
  );
  const [dragId, setDragId] = useState<string | null>(null);
  /** 正在编辑的 AI 列;`{}` 表示新建。 */
  const [aiEditor, setAiEditor] = useState<{ readonly column?: WatchlistAiColumn } | null>(() => {
    const initial = props.initialAiColumnId === undefined
      ? undefined
      : props.ai?.columns.find((column) => column.id === props.initialAiColumnId);
    return initial === undefined ? null : { column: initial };
  });
  /** 正在查看运行状态的 AI 列。 */
  const [aiRun, setAiRun] = useState<{ readonly column: WatchlistAiColumn } | null>(null);
  const [aiDirty, setAiDirty] = useState(false);
  const [aiConfirm, setAiConfirm] = useState(false);
  /** 正在拖的工具栏键(拖动排序的源)。 */
  const [hotbarDrag, setHotbarDrag] = useState<HotbarKey | null>(null);
  /** 正在拖的分组 id(拖动排序的源)。 */
  const [groupDrag, setGroupDrag] = useState<string | null>(null);
  /** 拖动/快捷键说明的锚点:可重排行用 aria-describedby 指回它。 */
  const dragHintId = useId();
  /** 分组行的说明锚点(分组面板与工具栏面板不同屏,不能共用同一条说明)。 */
  const groupHintId = useId();
  const { t } = props;
  const aiById = useMemo(
    () => new Map((props.ai?.columns ?? []).map((column) => [aiContributionId(column.id), column])),
    [props.ai?.columns],
  );
  const aiColumnAt = (contributionId: string): WatchlistAiColumn | undefined => aiById.get(contributionId);
  const timeText = (at: number): string => new Date(at).toLocaleTimeString(undefined, {
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const aiMetaOf = (contributionId: string): { column: WatchlistAiColumn; labels: string; stateText: string } | undefined => {
    const column = aiColumnAt(contributionId);
    if (column === undefined) return undefined;
    const labels = column.metrics.map((metric, index) => aiMetricLabel(column, metric, index)).join(' · ');
    const state = props.ai?.states.get(contributionId);
    return { column, labels, stateText: aiStateText(state, t, timeText) };
  };
  const requestClose = (): void => {
    if (aiEditor !== null && aiDirty) { setAiConfirm(true); return; }
    props.onClose();
  };
  const requestEditorBack = (): void => {
    if (aiDirty) { setAiConfirm(true); return; }
    setAiEditor(null);
  };
  const openAiEditor = (column?: WatchlistAiColumn): void => {
    setAiRun(null);
    setAiEditor(column === undefined ? {} : { column });
    setAiDirty(false);
    setAiConfirm(false);
  };
  const openAiRun = (column: WatchlistAiColumn): void => {
    setAiEditor(null);
    setAiRun({ column });
  };

  /** AI 行第二行:指标标签 + 刷新状态。 */
  const aiSubOf = (column: ResolvedColumn, suffix = ''): ReactElement | null => {
    const meta = aiMetaOf(column.contribution.id);
    if (meta === undefined) return null;
    return createElement('span', {
      className: 'dsh-invest-watchlist-settings-column-sub',
      'data-testid': `settings-ai-sub-${meta.column.id}${suffix === '' ? '' : `-${suffix}`}`,
    }, `${meta.labels} · ${meta.stateText}`);
  };
  const aiGearOf = (column: ResolvedColumn): ReactElement | null => {
    const columnDef = aiColumnAt(column.contribution.id);
    if (columnDef === undefined) return null;
    return createElement('button', {
      type: 'button',
      className: 'dsh-invest-watchlist-icon-button',
      'aria-label': `${t('aiColumn.edit')} ${titleOf(column)}`,
      'data-testid': `settings-ai-edit-${columnDef.id}`,
      onClick: (event: { preventDefault(): void; stopPropagation(): void }) => {
        event.preventDefault();
        event.stopPropagation();
        openAiEditor(columnDef);
      },
    }, createElement(Pencil, {
      className: 'dsh-invest-watchlist-icon', size: 13, strokeWidth: 1.8, 'aria-hidden': 'true',
    }));
  };
  const aiRunButtonOf = (column: ResolvedColumn): ReactElement | null => {
    const columnDef = aiColumnAt(column.contribution.id);
    if (columnDef === undefined) return null;
    return createElement('button', {
      type: 'button',
      className: 'dsh-invest-watchlist-icon-button',
      'aria-label': `${t('tableSettings.aiRun')} ${titleOf(column)}`,
      title: t('tableSettings.aiRun'),
      'data-testid': `settings-ai-run-${columnDef.id}`,
      onClick: (event: { preventDefault(): void; stopPropagation(): void }) => {
        event.preventDefault();
        event.stopPropagation();
        openAiRun(columnDef);
      },
    }, createElement(Activity, {
      className: 'dsh-invest-watchlist-icon', size: 13, strokeWidth: 1.8, 'aria-hidden': 'true',
    }));
  };

  /**
   * 把一个布尔呈现开关画成一行。
   *
   * 每个开关都直接写回 `onTablePrefs`:设置面板里没有「先攒着、确定才生效」的值 ——
   * 那些看着能点、关掉面板就丢的控件比没有更糟。
   * @param key - 布尔字段名。
   * @param labelKey - 标题文案 key。
   * @param hintKey - 可选的一行说明。
   * @param options - `disabled`(今天点了也没有结果)与 `noteKey`(注解为什么)。
   * @returns 开关行(有注解时是行 + 注解的 fragment)。
   */
  const toggleRow = (
    key: 'fullNames' | 'symbolPanel' | 'resizable' | 'summaryRow'
      | 'colorBySign' | 'colorStrength' | 'redNegativeFunding' | 'candleColors',
    labelKey: string,
    hintKey?: string,
    options: { readonly disabled?: boolean; readonly noteKey?: string } = {},
  ): ReactElement => {
    const disabled = options.disabled === true;
    const row = createElement('label', {
      key,
      className: `dsh-invest-watchlist-settings-toggle${disabled ? ' is-disabled' : ''}`,
      'data-testid': `settings-toggle-${key}`,
    },
    createElement('span', null,
      t(labelKey),
      hintKey === undefined ? null : createElement('small', null, t(hintKey))),
    createElement('input', {
      type: 'checkbox',
      checked: props.tablePrefs[key],
      disabled,
      onChange: (event: { target: { checked: boolean } }) =>
        props.onTablePrefs({ [key]: event.target.checked } as Partial<TablePrefs>),
    }));
    if (options.noteKey === undefined) return row;
    return createElement(Fragment, { key },
      row,
      createElement('p', {
        className: 'dsh-invest-watchlist-settings-note',
        'data-testid': `settings-note-${key}`,
      }, t(options.noteKey)));
  };

  /**
   * 把某个工具栏键挪到 `to` 位置(拖动与 Alt+↑/↓ 共用这一条写入路径)。
   * @param key - 键。
   * @param to - 目标下标(越界夹回两端)。
   */
  const moveHotbar = (key: HotbarKey, to: number): void => {
    const order = moveTo(props.tablePrefs.hotbarOrder, key, to);
    if (order !== undefined) props.onTablePrefs({ hotbarOrder: order });
  };

  /** Alt+↑/↓:与列的排序同一套键位。 */
  const nudgeHotbar = (key: HotbarKey, delta: -1 | 1): void => {
    moveHotbar(key, props.tablePrefs.hotbarOrder.indexOf(key) + delta);
  };

  /** 拖动落点:把正在拖的键插到目标键的位置。 */
  const dropHotbarOn = (target: HotbarKey): void => {
    if (hotbarDrag === null || hotbarDrag === target) return;
    moveHotbar(hotbarDrag, props.tablePrefs.hotbarOrder.indexOf(target));
    setHotbarDrag(null);
  };

  const visible = props.columns.filter((column) => column.visible);
  const searched = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (needle === '') return props.columns;
    return props.columns.filter((column) => titleOf(column).toLowerCase().includes(needle));
  }, [props.columns, q]);
  const grouped = CATEGORIES
    .map((category) => ({
      category,
      columns: searched.filter((column) => categoryOf(column) === category),
    }))
    .filter((group) => group.columns.length > 0);

  const setVisible = (column: ResolvedColumn, show: boolean): void => {
    props.onSetView(withColumnVisibility(props.view, props.columns, column.contribution.id, show));
  };
  const move = (column: ResolvedColumn, delta: -1 | 1): void => {
    props.onSetView(moveColumn(props.view, props.columns, column.contribution.id, delta));
  };
  /**
   * 分组列表按 order/名字排:与分组下拉、分组树同一判据。
   *
   * 排序拖动算出来的 id 顺序就是这个显示顺序;写回时 order 会被重写成下标,
   * 所以「看到的顺序」与「存下来的顺序」是同一件事。
   */
  const groups = useMemo(
    () => [...(props.document?.groups ?? [])].sort(byOrderThenName),
    [props.document],
  );
  const countOf = (groupId: string): number =>
    props.document?.items.filter((item) => item.groupId === groupId).length ?? 0;

  /**
   * 把一个分组挪到 `to` 位置(拖动与 Alt+↑/↓ 共用这一条写入路径)。
   * @param id - 分组 id。
   * @param to - 目标下标(越界夹回两端)。
   */
  const moveGroup = (id: string, to: number): void => {
    const ids = moveTo(groups.map((group) => group.id), id, to);
    if (ids !== undefined) props.onReorderGroups(ids);
  };

  /** 拖动落点:把正在拖的分组插到目标分组的位置。 */
  const dropGroupOn = (target: string): void => {
    if (groupDrag === null || groupDrag === target) return;
    moveGroup(groupDrag, groups.findIndex((group) => group.id === target));
    setGroupDrag(null);
  };

  /**
   * 一行分组:可拖、可 Alt+↑/↓。
   *
   * 行是 focusable 的 div(`role="listitem"` 在 `role="list"` 里),不是 button:
   * 键位改的是**列表顺序**,button 的读屏语义会让人以为它会触发一个动作。
   */
  const groupRow = (group: WatchlistGroup): ReactElement => createElement('div', {
    key: group.id,
    role: 'listitem',
    className: `dsh-invest-watchlist-settings-watchlist is-draggable${groupDrag === group.id ? ' is-dragging' : ''}`,
    'data-group-id': group.id,
    tabIndex: 0,
    draggable: true,
    title: t('tableSettings.dragHint'),
    'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
    'aria-describedby': groupHintId,
    onDragStart: (event: { dataTransfer: DataTransfer | null | undefined }) => {
      setGroupDrag(group.id);
      // Firefox 只有在 dragstart 里写过数据时才真的开始拖(与工具栏排序同一条坑)。
      if (event.dataTransfer != null) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', group.id);
      }
    },
    onDragEnd: () => setGroupDrag(null),
    onDragOver: (event: { preventDefault(): void }) => event.preventDefault(),
    onDrop: (event: { preventDefault(): void }) => {
      event.preventDefault();
      dropGroupOn(group.id);
    },
    onKeyDown: (event: { key: string; altKey: boolean; preventDefault(): void }) => {
      if (!event.altKey) return;
      const index = groups.findIndex((one) => one.id === group.id);
      if (event.key === 'ArrowUp') { event.preventDefault(); moveGroup(group.id, index - 1); }
      if (event.key === 'ArrowDown') { event.preventDefault(); moveGroup(group.id, index + 1); }
    },
  },
  createElement('span', { className: 'dsh-invest-watchlist-settings-grip', 'aria-hidden': 'true' }, '⠿'),
  createElement('span', { className: 'dsh-invest-watchlist-settings-column-name' }, group.name),
  createElement('span', { className: 'dsh-invest-watchlist-settings-count' }, String(countOf(group.id))));

  /*
   * 品牌名与分区按钮分两层:宽屏是「标题 + 竖排列表」,窄屏(容器查询)把它们
   * 改成「标题 + 一行可横滚的页签」—— 没有这层包裹就没法只让页签横滚。
   */
  const nav = createElement('div', { className: 'dsh-invest-watchlist-settings-nav' },
    createElement('div', { className: 'dsh-invest-watchlist-settings-brand' }, t('tableSettings.title')),
    createElement('div', { className: 'dsh-invest-watchlist-settings-tabs' },
      ...[
        ['columns', t('tableSettings.columns')],
        ['appearance', t('tableSettings.appearance')],
        ['hotbar', t('tableSettings.hotbar')],
        ['watchlists', t('tableSettings.watchlists')],
      ].map(([id, label]) => createElement('button', {
        key: id,
        type: 'button',
        className: `dsh-invest-watchlist-settings-tab${tab === id ? ' is-active' : ''}`,
        'data-testid': `settings-tab-${id}`,
        onClick: () => setTab(id as Tab),
      }, label))));

  const inTableRow = (column: ResolvedColumn): ReactElement => createElement('div', {
    key: column.contribution.id,
    className: `dsh-invest-watchlist-settings-column is-draggable${dragId === column.contribution.id ? ' is-dragging' : ''}`,
    'data-column-id': column.contribution.id,
    tabIndex: 0,
    title: t('tableSettings.dragHint'),
    draggable: true,
    onDragStart: (event: { dataTransfer: DataTransfer | null }) => {
      setDragId(column.contribution.id);
      if (event.dataTransfer !== null) event.dataTransfer.effectAllowed = 'move';
    },
    onDragEnd: () => setDragId(null),
    onDragOver: (event: { preventDefault(): void }) => event.preventDefault(),
    onDrop: (event: { preventDefault(): void }) => {
      event.preventDefault();
      if (dragId === null || dragId === column.contribution.id) return;
      const target = props.columns.findIndex((one) => one.contribution.id === column.contribution.id);
      props.onSetView(moveColumnTo(props.view, props.columns, dragId, target));
      setDragId(null);
    },
    onKeyDown: (event: { key: string; altKey: boolean; preventDefault(): void }) => {
      if (!event.altKey) return;
      if (event.key === 'ArrowUp') { event.preventDefault(); move(column, -1); }
      if (event.key === 'ArrowDown') { event.preventDefault(); move(column, 1); }
    },
  },
  createElement('span', { className: 'dsh-invest-watchlist-settings-grip', 'aria-hidden': 'true' }, '⠿'),
  column.contribution.id.endsWith(':name')
    ? createElement('span', {
      className: 'dsh-invest-watchlist-settings-lock',
      title: t('tableSettings.locked'),
      'aria-label': t('tableSettings.locked'),
    }, createElement(Lock, { className: 'dsh-invest-watchlist-icon', size: 13, strokeWidth: 1.8, 'aria-hidden': 'true' }))
    : createElement('input', {
      type: 'checkbox',
      checked: true,
      'aria-label': titleOf(column),
      onChange: () => setVisible(column, false),
    }),
  createElement('span', { className: 'dsh-invest-watchlist-settings-column-stack' },
    createElement('span', { className: 'dsh-invest-watchlist-settings-column-name' }, titleOf(column)),
    aiSubOf(column)),
  createElement('span', {
    className: `dsh-invest-watchlist-settings-column-tag is-${categoryOf(column)}`,
  }, categoryLabel(t, categoryOf(column))),
  createElement('span', { className: 'dsh-invest-watchlist-settings-column-actions' },
    aiRunButtonOf(column),
    aiGearOf(column),
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-watchlist-icon-button',
      'aria-label': `${t('column.moveUp')} ${titleOf(column)}`,
      onClick: () => move(column, -1),
    }, createElement(ArrowUp, { className: 'dsh-invest-watchlist-icon', size: 14, strokeWidth: 1.8, 'aria-hidden': 'true' })),
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-watchlist-icon-button',
      'aria-label': `${t('column.moveDown')} ${titleOf(column)}`,
      onClick: () => move(column, 1),
    }, createElement(ArrowDown, { className: 'dsh-invest-watchlist-icon', size: 14, strokeWidth: 1.8, 'aria-hidden': 'true' }))));

  const addRow = (column: ResolvedColumn): ReactElement => createElement('label', {
    key: column.contribution.id,
    className: 'dsh-invest-watchlist-settings-column is-add',
    'data-column-id': column.contribution.id,
  },
  createElement('input', {
    type: 'checkbox',
    checked: column.visible,
    'aria-label': titleOf(column),
    onChange: () => setVisible(column, !column.visible),
  }),
  createElement('span', { className: 'dsh-invest-watchlist-settings-column-stack' },
    createElement('span', { className: 'dsh-invest-watchlist-settings-column-name' }, titleOf(column)),
    aiSubOf(column, 'add')),
  column.visible
    ? createElement('span', { className: 'dsh-invest-watchlist-settings-column-check', 'aria-hidden': 'true' }, '✓')
    : null,
  createElement('span', { className: 'dsh-invest-watchlist-settings-column-actions' },
    aiRunButtonOf(column),
    aiGearOf(column)));

  const addGroups = grouped.map((group) => createElement('div', {
    key: group.category,
    className: 'dsh-invest-watchlist-settings-column-group',
  },
  createElement('h5', null, categoryLabel(t, group.category)),
  ...group.columns.map(addRow)));

  const columnsPane = createElement('div', null,
    createElement('div', { className: 'dsh-invest-watchlist-settings-heading has-action' },
      createElement('div', null,
        createElement('h3', null, t('tableSettings.columns')),
        createElement('span', null, t('tableSettings.columnsHint'))),
      createElement('div', { className: 'dsh-invest-watchlist-settings-actions' },
        props.ai === undefined ? null : createElement('button', {
          type: 'button',
          className: 'dsh-invest-watchlist-settings-reset',
          'data-testid': 'settings-new-ai',
          disabled: props.ai.groupId === undefined || props.ai.columns.length >= AI_LIMITS.columns,
          title: props.ai.groupId === undefined ? t('aiColumn.groupRequired') : undefined,
          onClick: () => openAiEditor(),
        }, `+ ${t('tableSettings.newAiColumn')}`),
        props.ai === undefined ? null : createElement('span', {
          className: 'dsh-invest-watchlist-settings-ai-count',
        }, `${String(props.ai.columns.length)}/${String(AI_LIMITS.columns)}`),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-watchlist-settings-reset',
          onClick: props.onResetColumns,
        }, t('tableSettings.resetColumns')))),
    createElement(Preview, { t, columns: props.columns }),
    createElement('div', { className: 'dsh-invest-watchlist-settings-columns' },
      createElement('section', null,
        createElement('h4', null, `${t('tableSettings.inTable')} ${visible.length}`),
        ...visible.map(inTableRow),
        createElement('p', { className: 'dsh-invest-watchlist-settings-hint' }, t('tableSettings.dragHint')),
        toggleRow('resizable', 'tableSettings.resizable')),
      createElement('section', null,
        createElement('h4', null, t('tableSettings.addColumns')),
        createElement('input', {
          className: 'dsh-invest-watchlist-settings-search',
          type: 'search',
          placeholder: t('tableSettings.searchColumns'),
          value: q,
          'aria-label': t('tableSettings.searchColumns'),
          onChange: (event: { target: { value: string } }) => setQ(event.target.value),
        }),
        ...(addGroups.length === 0
          ? [createElement('p', { key: 'none', className: 'dsh-invest-watchlist-settings-empty' }, t('tableSettings.noColumns'))]
          : addGroups))));

  /*
   * 密度写的是**宿主设置**,所以先看它到底读到没有、写不写得动:
   * loading 时不知道当前值 —— 画默认值等于把「还没读到」说成「当前设置」;
   * 不可写时禁用并写明原因 —— 否则乐观回显一个永远不会落盘的值。
   */
  const densityLoading = props.prefs.status === 'loading';
  const densityWritable = !densityLoading && props.prefs.writable;

  const appearancePane = createElement('div', null,
    createElement('div', { className: 'dsh-invest-watchlist-settings-heading' },
      createElement('h3', null, t('tableSettings.appearance')),
      createElement('span', null, t('tableSettings.appearanceHint'))),
    createElement(Preview, { t, columns: props.columns }),
    createElement('section', { className: 'dsh-invest-watchlist-settings-section' },
      createElement('h4', null, t('tableSettings.rows')),
      createElement('div', { className: 'dsh-invest-watchlist-settings-field' },
        createElement('span', null, t('tableSettings.density')),
        densityLoading
          ? createElement('p', {
            className: 'dsh-invest-watchlist-settings-hint',
            'data-testid': 'settings-density-loading',
          }, t('settings.loading'))
          : createElement('div', { className: 'dsh-invest-watchlist-settings-segment' },
            ...[['compact', t('tableSettings.compact')], ['comfortable', t('tableSettings.comfortable')]].map(([value, label]) =>
              createElement('button', {
                key: value,
                type: 'button',
                className: value === props.prefs.density ? 'is-active' : '',
                'data-testid': `settings-density-${value}`,
                disabled: !densityWritable,
                onClick: () => {
                  if (!densityWritable) return;
                  props.settings.set('density', value === 'comfortable' ? 'comfortable' : 'compact');
                },
              }, label))))),
      densityLoading || densityWritable
        ? null
        : createElement('p', {
          className: 'dsh-invest-watchlist-settings-note',
          'data-testid': 'settings-density-note',
        }, t('tableSettings.densityUnavailable')),
      createElement('div', { className: 'dsh-invest-watchlist-settings-field' },
        createElement('span', null, t('tableSettings.coinLogos')),
        createElement('div', { className: 'dsh-invest-watchlist-settings-segment' },
          ...[
            ['show', t('tableSettings.show')],
            ['hide', t('tableSettings.hide')],
            ['monochrome', t('tableSettings.monochrome')],
          ].map(([value, label]) => createElement('button', {
            key: value,
            type: 'button',
            className: value === props.tablePrefs.iconStyle ? 'is-active' : '',
            'data-testid': `settings-icon-${value}`,
            onClick: () => props.onTablePrefs({ iconStyle: value as IconStyle }),
          }, label)))),
      toggleRow('fullNames', 'tableSettings.fullNames', 'tableSettings.fullNamesHint'),
      toggleRow('symbolPanel', 'tableSettings.symbolPanel', 'tableSettings.symbolPanelHint'),
      toggleRow('summaryRow', 'tableSettings.summaryRow', 'tableSettings.summaryRowHint'),
    createElement('section', { className: 'dsh-invest-watchlist-settings-section' },
      createElement('h4', null, t('tableSettings.colour')),
      toggleRow('colorBySign', 'tableSettings.colorBySign', 'tableSettings.colorBySignHint'),
      /*
       * 按幅度分深浅只在「按涨跌上色」打开时才有可见结果:那一位关掉后 direction
       * 不再参与着色。禁用而不是悄悄清值 —— 重新打开上色时用户的选择还在,注解说明
       * 它此刻为什么不生效。
       */
      toggleRow('colorStrength', 'tableSettings.colorStrength', 'tableSettings.colorStrengthHint', {
        disabled: !props.tablePrefs.colorBySign,
        ...(props.tablePrefs.colorBySign ? {} : { noteKey: 'tableSettings.colorStrengthNeedsSign' }),
      }),
      /*
       * 资金费率列默认隐藏,而且只有永续合约的数据源才给。行情里一条 funding 都没有
       * 时这个开关没有可标的单元格:标成不可用并写明前提,而不是保留一个点了没反应
       * 的控件。格式化本身是真的(见 grid.ts 的 funding 分支),不因为今天没有数据
       * 就假装不做。
       */
      toggleRow('redNegativeFunding', 'tableSettings.redNegativeFunding', 'tableSettings.redNegativeFundingHint', {
        disabled: !props.hasFunding,
        // 注解只解释「为什么现在不可用」;有 funding 时留着它就是一句噪音。
        ...(props.hasFunding ? {} : { noteKey: 'tableSettings.redNegativeFundingUnavailable' }),
      }),
      toggleRow('candleColors', 'tableSettings.candleColors', 'tableSettings.candleColorsHint'),
      createElement('p', { className: 'dsh-invest-watchlist-settings-hint' }, t('tableSettings.colourHint'))));

  /*
   * 工具栏预览:与真实工具栏**同一份**顺序表与同一批标签。它不接收点击 ——
   * 编辑在下面那份列表里;预览只回答「现在这行控件长什么样」。
   */
  const hotbarPreview = createElement('div', {
    className: 'dsh-invest-watchlist-settings-hotbar-preview',
    'data-testid': 'hotbar-preview',
    role: 'list',
    'aria-label': t('tableSettings.preview'),
  }, ...props.tablePrefs.hotbarOrder.map((key) => createElement('span', {
    key,
    role: 'listitem',
    className: `dsh-invest-watchlist-settings-hotbar-chip${props.tablePrefs.hotbar[key] ? '' : ' is-off'}`,
    'data-hotbar-key': key,
    title: props.tablePrefs.hotbar[key]
      ? t(HOTBAR_LABELS[key])
      : `${t(HOTBAR_LABELS[key])} · ${t('tableSettings.hidden')}`,
  }, t(HOTBAR_LABELS[key]))));

  /*
   * 工具栏设置列表:顺序就是真实工具栏的顺序(含行模式)。拖动与 Alt+↑/↓
   * 改的是同一份 `hotbarOrder`;勾选框只改显隐,不动顺序。
   *
   * 可重排的行是 focusable 的 div(`role="listitem"` 在 `role="list"` 里),不是
   * button:按下 Alt+↑/↓ 改的是**列表顺序**,而 button 的读屏语义会让人以为它会
   * 触发一个动作。`aria-keyshortcuts` + `aria-describedby` 把键位与说明挂上去。
   */
  const hotbarRows = props.tablePrefs.hotbarOrder.map((key) => createElement('div', {
    key,
    role: 'listitem',
    className: `dsh-invest-watchlist-settings-hotbar-row is-draggable${hotbarDrag === key ? ' is-dragging' : ''}`,
    'data-hotbar-key': key,
    tabIndex: 0,
    draggable: true,
    title: t('tableSettings.dragHint'),
    'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
    'aria-describedby': dragHintId,
    onDragStart: (event: { dataTransfer: DataTransfer | null | undefined }) => {
      setHotbarDrag(key);
      /*
       * Firefox 只有在 dragstart 里写过数据时才真的开始拖;只设 effectAllowed
       * 会让拖拽在它上面完全没反应。写入的是键本身,不是索引 —— 落点那边按
       * `hotbarOrder.indexOf(target)` 现算。
       */
      if (event.dataTransfer != null) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', key);
      }
    },
    onDragEnd: () => setHotbarDrag(null),
    onDragOver: (event: { preventDefault(): void }) => event.preventDefault(),
    onDrop: (event: { preventDefault(): void }) => {
      event.preventDefault();
      dropHotbarOn(key);
    },
    onKeyDown: (event: { key: string; altKey: boolean; preventDefault(): void }) => {
      if (!event.altKey) return;
      if (event.key === 'ArrowUp') { event.preventDefault(); nudgeHotbar(key, -1); }
      if (event.key === 'ArrowDown') { event.preventDefault(); nudgeHotbar(key, 1); }
    },
  },
  createElement('span', { className: 'dsh-invest-watchlist-settings-grip', 'aria-hidden': 'true' }, '⠿'),
  /*
   * 行文本与勾选框包进 label:点名字也能切换,与原来那行 `<label>` 的行为一致 ——
   * 一条只有 13px 见方的勾选框能点的行,点起来是在找像素。
   */
  createElement('label', { className: 'dsh-invest-watchlist-settings-hotbar-label' },
    createElement('span', { className: 'dsh-invest-watchlist-settings-column-name' }, t(HOTBAR_LABELS[key])),
    createElement('input', {
      type: 'checkbox',
      checked: props.tablePrefs.hotbar[key],
      'aria-label': t(HOTBAR_LABELS[key]),
      onChange: (event: { target: { checked: boolean } }) => props.onTablePrefs({
        hotbar: { ...props.tablePrefs.hotbar, [key]: event.target.checked },
      }),
    }))));

  const hotbarPane = createElement('div', null,
    createElement('div', { className: 'dsh-invest-watchlist-settings-heading has-action' },
      createElement('div', null,
        createElement('h3', null, t('tableSettings.hotbar')),
        createElement('span', null, t('tableSettings.hotbarHint'))),
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-watchlist-settings-reset',
        'data-testid': 'settings-reset-hotbar',
        onClick: () => props.onTablePrefs({
          hotbar: { ...DEFAULT_TABLE_PREFS.hotbar },
          hotbarOrder: [...HOTBAR_KEYS],
        }),
      }, t('tableSettings.resetHotbar'))),
    createElement('section', { className: 'dsh-invest-watchlist-settings-section' },
      createElement('h4', null, t('tableSettings.preview')),
      hotbarPreview),
    createElement('section', { className: 'dsh-invest-watchlist-settings-section' },
      createElement('h4', null, t('tableSettings.controls')),
      createElement('div', {
        role: 'list',
        'aria-label': t('tableSettings.controls'),
      }, ...hotbarRows),
      ...['addSymbol', 'tableSettings'].map((key) => createElement('div', {
        key,
        className: 'dsh-invest-watchlist-settings-toggle is-locked',
      },
      createElement('span', null, t(key === 'addSymbol' ? 'tableSettings.addSymbol' : 'tableSettings.title')),
      createElement('small', null, t('tableSettings.alwaysShown')),
      createElement(Lock, { className: 'dsh-invest-watchlist-icon', size: 13, strokeWidth: 1.8, 'aria-hidden': 'true' }))),
      /*
       * 隐藏搜索/筛选只藏**控件**,不会清掉已经生效的查询条件。不写这一句的话,
       * 用户关掉搜索框后会看到一张「无缘无故少了几行」的表,而没有任何地方能
       * 把那个条件清掉(得先把控件打开)。这里不把它做成一个清除按钮:那需要在
       * 工具栏上再造一个条件可见的落点,超出这次的范围。
       */
      createElement('p', {
        className: 'dsh-invest-watchlist-settings-hint',
        'data-testid': 'settings-hotbar-hidden-note',
      }, t('tableSettings.hiddenControls')),
      createElement('p', {
        id: dragHintId,
        className: 'dsh-invest-watchlist-settings-hint',
      }, t('tableSettings.dragHint'))));

  const watchlistsPane = createElement('div', null,
    createElement('div', { className: 'dsh-invest-watchlist-settings-heading has-action' },
      createElement('div', null,
        createElement('h3', null, t('tableSettings.watchlists')),
        createElement('span', null, t('tableSettings.watchlistsHint'))),
      /*
       * 两个导入入口并列,而且**名字分开**:JSON 那份是整份替换(会覆盖现有自选),
       * TradingView 那份是追加。把标题写成同一个词会让「覆盖」和「追加」看起来
       * 是同一件事。
       */
      createElement('div', { className: 'dsh-invest-watchlist-settings-actions' },
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-watchlist-settings-reset',
          'data-testid': 'settings-import-json',
          onClick: props.onImport,
        }, t('tableSettings.importJson')),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-watchlist-settings-reset',
          'data-testid': 'settings-import-tradingview',
          onClick: props.onImportTradingView,
        }, t('tableSettings.importTradingView')))),
    /*
     * 导入结果落在弹层**里面**:toast 在面板根上(z-index 55),遮罩是 1200,
     * 开着设置时那条提示整个被盖住。放在导入按钮正下方,读完计数还能直接看到
     * 下面的分组列表。
     */
    props.importNotice === undefined
      ? null
      : createElement('div', { className: 'dsh-invest-watchlist-settings-import-result' },
        createElement('p', {
          className: 'dsh-invest-watchlist-settings-import-notice',
          role: 'status',
          'data-testid': 'settings-import-notice',
        }, props.importNotice),
        props.importRetryable === true && props.onImportRetry !== undefined
          ? createElement('button', {
            type: 'button',
            className: 'dsh-invest-watchlist-settings-reset',
            'data-testid': 'settings-import-retry',
            onClick: props.onImportRetry,
          }, t('surface.retry'))
          : null),
    createElement('section', { className: 'dsh-invest-watchlist-settings-section' },
      /*
       * 「首先打开」只决定**打开时**先选中哪个分组,不跟着当前选中态走,也不在
       * 选完立刻换分组 —— 它写的是本地面板偏好,回答的是「下一次打开看哪一组」。
       *
       * 显示值收窄到真实存在的分组:存储里可能留着一个已被删掉的 id,直接把它
       * 交给原生 select 会画出一个不存在的选中项(浏览器退回第一项,值却仍是它)。
       */
      createElement('label', { className: 'dsh-invest-watchlist-settings-field' },
        createElement('span', null, t('tableSettings.opensFirst')),
        createElement('select', {
          className: 'dsh-invest-watchlist-settings-select',
          'data-testid': 'settings-open-group',
          value: groups.some((group) => group.id === props.tablePrefs.openGroupId)
            ? props.tablePrefs.openGroupId
            : '',
          'aria-label': t('tableSettings.opensFirst'),
          onChange: (event: { target: { value: string } }) =>
            props.onTablePrefs({ openGroupId: event.target.value }),
        },
        createElement('option', { value: '' }, t('tableSettings.opensFirstAll')),
        ...groups.map((group) => createElement('option', {
          key: group.id,
          value: group.id,
        }, group.name)))),
      createElement('div', {
        role: 'list',
        className: 'dsh-invest-watchlist-settings-watchlists',
        'aria-label': t('tableSettings.watchlists'),
      }, ...groups.map(groupRow)),
      createElement('p', {
        id: groupHintId,
        className: 'dsh-invest-watchlist-settings-hint',
      }, t('tableSettings.dragHint')),
      createElement('div', { className: 'dsh-invest-watchlist-settings-new-group' },
        createElement('input', {
          className: 'dsh-invest-watchlist-settings-search',
          value: groupDraft,
          placeholder: t('group.namePlaceholder'),
          'aria-label': t('group.namePlaceholder'),
          'aria-invalid': groupDraftTaken ? 'true' : undefined,
          'data-testid': 'settings-new-group-name',
          onChange: (event: { target: { value: string } }) => setGroupDraft(event.target.value),
        }),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-watchlist-button',
          'data-testid': 'settings-create-group',
          disabled: groupDraftTaken,
          onClick: () => {
            const name = groupDraft.trim();
            if (name === '' || groupNameTaken(groups, name)) return;
            props.onCreateGroup(name);
            setGroupDraft('');
          },
        }, t('group.new'))),
      groupDraftTaken
        ? createElement('p', {
          className: 'dsh-invest-watchlist-settings-hint is-error',
          role: 'alert',
        }, t('group.nameTaken'))
        : null));

  const aiEditorPane = aiEditor === null || props.ai === undefined ? null : createElement(AiColumnEditor, {
    t,
    column: aiEditor.column,
    columnCount: props.ai.columns.length,
    state: aiEditor.column === undefined ? undefined : props.ai.states.get(aiContributionId(aiEditor.column.id)),
    error: aiEditor.column === undefined ? undefined : props.ai.errors.get(aiEditor.column.id),
    models: props.ai.models,
    onSave: props.ai.onSave,
    onDelete: props.ai.onDelete,
    onRefresh: props.ai.onRefresh,
    onBack: () => { setAiEditor(null); setAiDirty(false); setAiConfirm(false); },
    onRequestBack: requestEditorBack,
    onDirtyChange: setAiDirty,
    confirming: aiConfirm,
    onConfirmDiscard: () => { setAiConfirm(false); setAiDirty(false); setAiEditor(null); },
    onCancelDiscard: () => setAiConfirm(false),
  });

  const aiRunPane = aiRun === null || props.ai === undefined ? null : createElement(AiRunPanel, {
    t,
    column: aiRun.column,
    state: props.ai.states.get(aiContributionId(aiRun.column.id)),
    snapshot: props.ai.snapshot,
    api: props.ai.api,
    groupId: props.ai.groupId,
    lookup: props.ai.lookup,
    onBack: () => setAiRun(null),
    onRefresh: props.ai.onRefresh,
    onRefreshCell: props.ai.onRefreshCell,
  });

  return createElement(Modal, {
    open: true,
    headless: true,
    title: t('tableSettings.title'),
    onClose: requestClose,
    className: 'dsh-invest-watchlist-settings',
    onKeyDownCapture: (event: { key: string; preventDefault(): void }) => {
      if (aiEditor !== null && aiDirty && event.key === 'Escape') {
        event.preventDefault();
        setAiConfirm(true);
      }
    },
  },
  createElement('div', {
    className: `dsh-invest-watchlist-settings-frame${aiEditor === null && aiRun === null ? '' : ' is-editing'}`,
    'data-testid': 'table-settings',
  },
  aiEditor === null && aiRun === null ? nav : null,
  createElement('div', {
    className: 'dsh-invest-watchlist-settings-body',
    'data-testid': aiEditor !== null
      ? 'settings-pane-ai-editor'
      : aiRun !== null
        ? 'settings-pane-ai-run'
        : `settings-pane-${tab}`,
  },
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-watchlist-settings-close',
      'aria-label': t('tableSettings.close'),
      'data-testid': 'settings-close',
      onClick: requestClose,
    }, createElement(X, { className: 'dsh-invest-watchlist-icon', size: 15, strokeWidth: 1.8, 'aria-hidden': 'true' })),
    aiEditor !== null
      ? aiEditorPane
      : aiRun !== null
        ? aiRunPane
        : (tab === 'columns' ? columnsPane
          : tab === 'appearance' ? appearancePane
            : tab === 'hotbar' ? hotbarPane
              : watchlistsPane))));
}
