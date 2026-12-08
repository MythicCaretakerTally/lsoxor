import { Menu } from '@deepseek-ai/dsh-client-ui-primitives';
import type { ExecutorSessionView, FillView, InstrumentRef, OrderView } from 'dsh-invest-executor-api';
import { FillCardFrame, formatDateText, formatNumberText, instrumentTickerOf, tradeAmountText } from 'dsh-invest-executor-ui';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type UIEvent } from 'react';
import { dateLocale, LOCAL_TRANSLATE, type Translate } from './i18n.ts';
import { executorLabel, executorName, fillSourceLabel, modeLabel, orderStatusLabel } from './labels.ts';
import { executorOrderCard } from './executor-order-card.tsx';
import { venueColor, venueGlyph } from './venue.ts';

export type RecordKind = 'orders' | 'fills';
export interface RecordFilters {
  readonly status?: string;
  readonly side?: string;
  readonly symbol?: string;
  readonly date?: string;
  readonly liquidity?: string;
  readonly executor?: string;
  /** 单号 / 标的的关键词；空串 = 不过滤。 */
  readonly query?: string;
}

/** 一页多少笔。首屏就是这一页 —— 进 tab 不点任何按钮也有记录看（自动加载）。 */
export const RECORD_PAGE_SIZE = 20;
/** 离底部还有这么多像素就开始追加下一页，用户不会看到「空了才加载」（预加载）。 */
export const RECORD_PREFETCH_PX = 240;

const ORDER_FILTERS = ['status', 'side', 'symbol', 'date', 'executor'] as const;
const FILL_FILTERS = ['liquidity', 'side', 'symbol', 'date', 'executor'] as const;

/**
 * 菜单候选值的稳定顺序。之前它们按「最近一条记录里出现的先后」排，
 * 同样的数据换一页就会出现新顺序；状态/方向应当按业务生命周期排。
 */
const STATUS_ORDER = ['new', 'intent', 'submitted', 'ack', 'partial', 'filled', 'canceled', 'cancelled', 'rejected', 'expired', 'unknown'] as const;
const SIDE_ORDER = ['buy', 'sell'] as const;
const LIQUIDITY_ORDER = ['session', 'external', 'reconciled'] as const;

const FILTER_LABEL: Readonly<Record<string, string>> = {
  status: 'executor.records.filter.status',
  side: 'executor.records.filter.side',
  symbol: 'executor.records.filter.symbol',
  date: 'executor.records.filter.date',
  liquidity: 'executor.records.filter.liquidity',
  executor: 'executor.records.filter.executor',
};

const SIDE_LABEL: Readonly<Record<string, string>> = {
  buy: 'executor.records.side.buy',
  sell: 'executor.records.side.sell',
};

const ORDER_TYPE_KEYS: Readonly<Record<string, string>> = {
  market: 'market',
  limit: 'limit',
  'stop-limit': 'stopLimit',
  'stop-market': 'stopMarket',
  'take-profit-limit': 'takeProfitLimit',
  'take-profit-market': 'takeProfitMarket',
  'trailing-stop': 'trailingStop',
  notional: 'notional',
  bracket: 'bracket',
  oco: 'oco',
  oto: 'oto',
};

/** SSR 下 `useLayoutEffect` 会告警；浏览器里用它避免「筛选后先画整份结果」的一帧。 */
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

function sideLabel(t: Translate, side: string | undefined): string {
  if (side === undefined || side === '') return '';
  const key = SIDE_LABEL[side];
  return key === undefined ? side : t(key);
}

/** 本地日期键（不是 UTC）：日期过滤器要和用户看到的本地时间一致。 */
export function recordDateKey(time: number): string {
  const date = new Date(time);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(date.getFullYear())}-${month}-${day}`;
}

function yesterdayKey(): string {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  return recordDateKey(date.getTime());
}

function dateLabel(t: Translate, key: string): string {
  const today = recordDateKey(Date.now());
  if (key === today) return t('executor.records.today', { date: key.slice(5) });
  if (key === yesterdayKey()) return t('executor.records.yesterday', { date: key.slice(5) });
  return key;
}

function dayLabel(t: Translate, key: string): string {
  return key === 'unknown' ? t('executor.records.day.unknown') : dateLabel(t, key);
}

function timeText(t: Translate, time: number | undefined): string {
  return formatDateText(time, dateLocale(t), 'short') ?? t('executor.dash');
}

function fullTimeText(t: Translate, time: number | undefined): string {
  return formatDateText(time, dateLocale(t), 'full') ?? t('executor.dash');
}

function numberText(t: Translate, value: string | number | undefined): string {
  return formatNumberText(value, dateLocale(t));
}

function priceTextOf(t: Translate, row: OrderView | FillView): string {
  if ('clientOrderId' in row && row.orderType === 'market') return t('executor.records.orderType.market');
  return row.price === '' ? t('executor.dash') : numberText(t, row.price);
}

function orderTypeLabel(t: Translate, orderType: string | undefined): string | undefined {
  if (orderType === undefined || orderType === '') return undefined;
  const key = ORDER_TYPE_KEYS[orderType];
  return key === undefined ? orderType : t(`executor.records.orderType.${key}`);
}

interface RecordCommon {
  readonly instrument?: InstrumentRef;
  readonly side?: string;
  readonly accountId: string;
  readonly executorId: string;
  readonly time?: number;
}

function matchesCommon(value: RecordCommon, filters: RecordFilters, accounts?: readonly string[]): boolean {
  // 显式传入的账户范围就是「只留这些」；空数组表示一个都不留，而不是不过滤。
  if (accounts !== undefined && !accounts.includes(value.accountId)) return false;
  if (filters.executor !== undefined && filters.executor !== '' && value.executorId !== filters.executor) return false;
  if (filters.side !== undefined && filters.side !== '' && value.side !== filters.side) return false;
  if (filters.symbol !== undefined && filters.symbol !== '' && instrumentTickerOf(value.instrument) !== filters.symbol) return false;
  // 选了日期就不放没有时间的行进来：把「不知道哪天」混进某一天，比少一行更误导。
  if (filters.date !== undefined && filters.date !== ''
    && (value.time === undefined || recordDateKey(value.time) !== filters.date)) return false;
  return true;
}

function matchesQuery(row: OrderView | FillView, query: string | undefined): boolean {
  const needle = query?.trim().toLowerCase() ?? '';
  if (needle === '') return true;
  const instrument = instrumentTickerOf(row.instrument);
  const values = 'clientOrderId' in row
    ? [row.clientOrderId, row.venueOrderId, instrument]
    : [row.fillId, row.orderId, instrument];
  return values.some((value) => value !== undefined && value.toLowerCase().includes(needle));
}

export function filterOrders(rows: readonly OrderView[], filters: RecordFilters, visibleAccountIds?: readonly string[]): readonly OrderView[] {
  return rows.filter((row) => matchesCommon(row, filters, visibleAccountIds)
    && matchesQuery(row, filters.query)
    && (filters.status === undefined || filters.status === '' || row.status === filters.status));
}

export function filterFills(rows: readonly FillView[], filters: RecordFilters, visibleAccountIds?: readonly string[]): readonly FillView[] {
  return rows.filter((row) => matchesCommon(row, filters, visibleAccountIds)
    && matchesQuery(row, filters.query)
    && (filters.liquidity === undefined || filters.liquidity === '' || row.source === filters.liquidity));
}

/** 新到旧。没有时间的行排在后面，同秒按 id 稳定排序。 */
function compareRecords(left: { readonly time?: number }, right: { readonly time?: number }, leftId: string, rightId: string): number {
  const leftTime = left.time;
  const rightTime = right.time;
  if (leftTime !== undefined && rightTime !== undefined && leftTime !== rightTime) return rightTime - leftTime;
  if (leftTime !== undefined && rightTime === undefined) return -1;
  if (leftTime === undefined && rightTime !== undefined) return 1;
  return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
}

export function sortOrders(rows: readonly OrderView[]): readonly OrderView[] {
  return [...rows].sort((left, right) => compareRecords(left, right, left.clientOrderId, right.clientOrderId));
}

export function sortFills(rows: readonly FillView[]): readonly FillView[] {
  return [...rows].sort((left, right) => compareRecords(left, right, left.fillId, right.fillId));
}

export interface RecordFilterOption {
  readonly value: string;
  readonly label: string;
}

function pushUnique(set: Set<string>, value: string | undefined): void {
  if (value !== undefined && value !== '') set.add(value);
}

function optionValueOf(key: string, row: OrderView | FillView): string | undefined {
  if (key === 'status') return 'clientOrderId' in row ? row.status : undefined;
  if (key === 'liquidity') return 'fillId' in row ? row.source : undefined;
  if (key === 'side') return row.side;
  if (key === 'symbol') return instrumentTickerOf(row.instrument);
  if (key === 'date') return row.time === undefined ? undefined : recordDateKey(row.time);
  if (key === 'executor') return row.executorId;
  return undefined;
}

function rankOf(order: readonly string[], value: string): number {
  const index = order.indexOf(value);
  return index === -1 ? order.length : index;
}

function sortFilterValues(
  key: string,
  values: readonly string[],
  view: ExecutorSessionView,
): readonly string[] {
  const list = [...values];
  if (key === 'date') return list.sort((left, right) => right.localeCompare(left));
  if (key === 'symbol') return list.sort((left, right) => left.localeCompare(right));
  if (key === 'status') return list.sort((left, right) => rankOf(STATUS_ORDER, left) - rankOf(STATUS_ORDER, right) || left.localeCompare(right));
  if (key === 'side') return list.sort((left, right) => rankOf(SIDE_ORDER, left) - rankOf(SIDE_ORDER, right) || left.localeCompare(right));
  if (key === 'liquidity') return list.sort((left, right) => rankOf(LIQUIDITY_ORDER, left) - rankOf(LIQUIDITY_ORDER, right) || left.localeCompare(right));
  if (key === 'executor') {
    const order = new Map(view.executors.map((executor, index) => [executor.executorId, index]));
    return list.sort((left, right) => (order.get(left) ?? Number.MAX_SAFE_INTEGER) - (order.get(right) ?? Number.MAX_SAFE_INTEGER) || left.localeCompare(right));
  }
  return list;
}

/**
 * 过滤器的候选值来自**账户作用域内的全部记录**，不是当前页或当前过滤结果：
 * 选了「已成交」之后，状态菜单里仍要有「已撤销」可换回去。
 */
function filterOptionsOf(
  t: Translate,
  key: string,
  rows: readonly (OrderView | FillView)[],
  view: ExecutorSessionView,
): readonly RecordFilterOption[] {
  const values = new Set<string>();
  for (const row of rows) pushUnique(values, optionValueOf(key, row));
  return sortFilterValues(key, [...values], view)
    .map((value) => ({ value, label: displayValue(t, key, value, view) }));
}

function displayValue(t: Translate, key: string, value: string | undefined, view: ExecutorSessionView): string {
  if (value === undefined || value === '') return t('executor.records.all');
  if (key === 'status') return orderStatusLabel(t, value);
  if (key === 'liquidity') return fillSourceLabel(t, value);
  if (key === 'side') return sideLabel(t, value);
  if (key === 'date') return dateLabel(t, value);
  if (key === 'executor') {
    const executor = view.executors.find((entry) => entry.executorId === value);
    return executor === undefined ? executorName(value) : executorLabel(t, executor);
  }
  return value;
}

function accountLabelOf(view: ExecutorSessionView, accountId: string): string {
  const account = view.accounts.find((entry) => entry.accountId === accountId);
  if (account === undefined) return accountId;
  return account.label === '' ? account.accountId : account.label;
}

function compactTitleOf(t: Translate, row: OrderView | FillView): string {
  const instrument = instrumentTickerOf(row.instrument) || ('clientOrderId' in row ? t('executor.records.orderFallback') : row.orderId ?? row.fillId);
  const side = sideLabel(t, row.side);
  return side === '' ? instrument : `${instrument} · ${side}`;
}

function compactMetaOf(t: Translate, row: OrderView | FillView, view: ExecutorSessionView): string {
  const parts = [
    `${numberText(t, row.qty)} @ ${priceTextOf(t, row)}`,
    accountLabelOf(view, row.accountId),
    modeLabel(t, row.mode),
    row.time === undefined ? '' : timeText(t, row.time),
  ];
  return parts.filter((part) => part !== '').join(' · ');
}

interface RecordDetailEntry {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

function detailEntriesOf(t: Translate, view: ExecutorSessionView, row: OrderView | FillView): readonly RecordDetailEntry[] {
  const account = view.accounts.find((entry) => entry.accountId === row.accountId);
  const accountValue = account === undefined
    ? row.accountId
    : [account.label === '' ? account.accountId : account.label, account.currency ?? ''].filter((part) => part !== '').join(' · ');
  const executor = view.executors.find((entry) => entry.executorId === row.executorId && entry.accountId === row.accountId);
  const side = sideLabel(t, row.side);
  const notional = tradeAmountText(row, executor?.marketType, account?.currency, dateLocale(t));
  const entries: RecordDetailEntry[] = [
    { key: 'symbol', label: t('executor.records.detail.symbol'), value: instrumentTickerOf(row.instrument) || t('executor.dash') },
    { key: 'side', label: t('executor.records.detail.side'), value: side === '' ? t('executor.dash') : side },
    { key: 'account', label: t('executor.records.detail.account'), value: accountValue === '' ? t('executor.dash') : accountValue },
    { key: 'executor', label: t('executor.records.detail.executor'), value: executor === undefined ? row.executorId : executorLabel(t, executor) },
    { key: 'mode', label: t('executor.records.detail.mode'), value: modeLabel(t, row.mode) },
  ];
  if ('clientOrderId' in row) {
    const type = orderTypeLabel(t, row.orderType);
    if (type !== undefined) entries.push({ key: 'type', label: t('executor.records.detail.type'), value: type });
    entries.push(
      { key: 'qty', label: t('executor.records.detail.qty'), value: numberText(t, row.qty) },
      { key: 'price', label: t('executor.records.detail.price'), value: priceTextOf(t, row) },
    );
    if (row.filledQty !== undefined && row.filledQty !== '' && row.filledQty !== '0') {
      entries.push({ key: 'filled', label: t('executor.records.detail.filled'), value: numberText(t, row.filledQty) });
    }
    if (row.reduceOnly === true) {
      entries.push({ key: 'reduceOnly', label: t('executor.records.detail.reduceOnly'), value: t('executor.records.detail.yes') });
    }
    if (row.leverage !== undefined) {
      entries.push({ key: 'leverage', label: t('executor.records.detail.leverage'), value: `${row.leverage}×` });
    }
    if (notional !== undefined) {
      entries.push({ key: 'notional', label: t('executor.records.detail.notional'), value: notional });
    }
    entries.push({ key: 'orderId', label: t('executor.records.detail.orderId'), value: row.clientOrderId });
    if (row.venueOrderId !== undefined && row.venueOrderId !== '') {
      entries.push({ key: 'venueOrderId', label: t('executor.records.detail.venueOrderId'), value: row.venueOrderId });
    }
  } else {
    entries.push(
      { key: 'source', label: t('executor.records.detail.source'), value: fillSourceLabel(t, row.source) },
      { key: 'qty', label: t('executor.records.detail.qty'), value: numberText(t, row.qty) },
      { key: 'price', label: t('executor.records.detail.price'), value: priceTextOf(t, row) },
    );
    if (row.fee !== undefined) {
      const currency = account?.currency === null || account?.currency === undefined ? '' : ` ${account.currency}`;
      entries.push({ key: 'fee', label: t('executor.records.detail.fee'), value: `${numberText(t, row.fee)}${currency}` });
    }
    if (notional !== undefined) {
      entries.push({ key: 'notional', label: t('executor.records.detail.notional'), value: notional });
    }
    if (row.orderId !== undefined) {
      entries.push({ key: 'orderId', label: t('executor.records.detail.orderId'), value: row.orderId });
    }
    entries.push({ key: 'fillId', label: t('executor.records.detail.fillId'), value: row.fillId });
  }
  entries.push({ key: 'time', label: t('executor.records.detail.time'), value: fullTimeText(t, row.time) });
  return entries;
}

interface RecordGroup {
  readonly key: string;
  readonly label: string;
  readonly rows: readonly (OrderView | FillView)[];
}

/** 按本地日期分组；没有时间的行落在末尾的「时间未知」。 */
function groupRecords(t: Translate, rows: readonly (OrderView | FillView)[]): readonly RecordGroup[] {
  const groups: { key: string; label: string; rows: (OrderView | FillView)[] }[] = [];
  for (const row of rows) {
    const key = row.time === undefined ? 'unknown' : recordDateKey(row.time);
    const last = groups.at(-1);
    if (last === undefined || last.key !== key) {
      groups.push({ key, label: dayLabel(t, key), rows: [] });
    }
    groups[groups.length - 1]!.rows.push(row);
  }
  return groups;
}

function recordDomId(kind: RecordKind, id: string): string {
  // 稳定 id：新订单 prepend 时索引会整体后移，用 id 才能让未变化的行保持 memo 命中。
  // encodeURIComponent 保留原 id 的唯一性（替换成下划线会让 a/b 与 a_b 撞车）。
  return `dsh-invest-record-${kind}-${encodeURIComponent(id)}`;
}

function RecordDetail({ t, view, row, copied, onCopy }: {
  readonly t: Translate;
  readonly view: ExecutorSessionView;
  readonly row: OrderView | FillView;
  readonly copied: boolean;
  onCopy(): void;
}): ReactElement {
  const entries = detailEntriesOf(t, view, row);
  return (
    <div className="dsh-invest-executor-session-record-detail" data-record-detail>
      <div className="dsh-invest-executor-session-record-detail-head">
        <span>{t('executor.records.detail.title')}</span>
        <button className="dsh-invest-executor-session-record-copy" type="button" data-record-copy aria-live="polite" onClick={onCopy}>
          {copied ? t('executor.records.copied') : t('executor.records.copyId')}
        </button>
      </div>
      <dl className="dsh-invest-executor-session-record-facts">
        {entries.map((entry) => (
          <div key={entry.key} data-record-fact={entry.key}>
            <dt>{entry.label}</dt>
            <dd title={entry.value}>{entry.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const RecordRow = memo(function RecordRow({ t, view, kind, row, expanded, copied, onToggle, onCopy }: {
  readonly t: Translate;
  readonly view: ExecutorSessionView;
  readonly kind: RecordKind;
  readonly row: OrderView | FillView;
  readonly expanded: boolean;
  readonly copied: boolean;
  onToggle(id: string): void;
  onCopy(id: string): void;
}): ReactElement {
  const id = 'clientOrderId' in row ? row.clientOrderId : row.fillId;
  const detailId = recordDomId(kind, id);
  const executor = view.executors.find((entry) => entry.executorId === row.executorId && entry.accountId === row.accountId);
  const account = view.accounts.find((entry) => entry.accountId === row.accountId);
  const orderCard = 'clientOrderId' in row ? executorOrderCard({ t, view, order: row, variant: 'history' }) : undefined;
  /*
   * 成交没有可替换的 provider 卡：字段与场馆无关，也不产出动作，所以直接画
   * 共享回单骨架。执行器/账户不在视图里时退回通用紧凑行 —— 那行至少还能给出
   * 单号、数量与时间，不要因为查不到品牌色就整行消失。
   */
  const fillCard = 'fillId' in row && executor !== undefined && account !== undefined
    ? (
      <FillCardFrame
        t={t}
        account={account}
        fill={row}
        marketType={executor.marketType}
        provider={executor.pluginId}
        venue={{ mark: venueGlyph(executor.pluginId), accent: venueColor(executor.pluginId), name: executorName(executor.pluginId) }}
      />
    )
    : undefined;
  const customCard = orderCard ?? fillCard;
  return (
    <div
      className="dsh-invest-executor-session-record-row"
      data-record-row
      data-record-id={id}
      data-record-custom={customCard === undefined ? undefined : true}
      data-record-expanded={expanded ? 'true' : undefined}
    >
      <div
        className="dsh-invest-executor-session-record-top"
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        aria-controls={detailId}
        data-record-toggle
        onClick={(event) => {
          const target = event.target as Element;
          if (target.closest('button, a, input, select, textarea, [data-record-interactive]') !== null) return;
          onToggle(id);
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          onToggle(id);
        }}
      >
        {customCard === undefined ? (
          <span className="dsh-invest-executor-session-record-compact">
            <span className="dsh-invest-executor-session-venue" aria-hidden="true">
              {(executor === undefined ? executorName(row.executorId) : executorName(executor.pluginId)).slice(0, 1)}
            </span>
            <span className="dsh-invest-executor-session-record-compact-main">
              <b>{compactTitleOf(t, row)}</b>
              <span>{compactMetaOf(t, row, view)}</span>
            </span>
            <span className="dsh-invest-executor-session-record-compact-id" title={id}>
              {id}
            </span>
            {'clientOrderId' in row ? (
              <span className="dsh-invest-executor-session-record-status" data-order-status={row.status}>{orderStatusLabel(t, row.status)}</span>
            ) : (
              <span className="dsh-invest-executor-session-record-status" data-fill-source={row.source}>{fillSourceLabel(t, row.source)}</span>
            )}
          </span>
        ) : (
          <div className="dsh-invest-executor-session-record-card-slot">{customCard}</div>
        )}
        <span className="dsh-invest-executor-session-record-chevron" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
        </span>
      </div>
      {expanded ? (
        <div id={detailId}>
          <RecordDetail t={t} view={view} row={row} copied={copied} onCopy={() => onCopy(id)} />
        </div>
      ) : null}
    </div>
  );
}, (prev, next) => prev.t === next.t
  && prev.view === next.view
  && prev.kind === next.kind
  && prev.row === next.row
  && prev.expanded === next.expanded
  && prev.copied === next.copied
  && prev.onToggle === next.onToggle
  && prev.onCopy === next.onCopy);

export interface RecordsViewProps {
  readonly t?: Translate;
  readonly view: ExecutorSessionView;
  readonly kind: RecordKind;
  readonly filters: RecordFilters;
  onFilters(filters: RecordFilters): void;
  /** 账户范围；`undefined` = 全部，`[]` = 一个都不留。 */
  readonly visibleAccountIds?: readonly string[];
  readonly pageSize?: number;
}

export function RecordsView({ t = LOCAL_TRANSLATE, view, kind, filters, onFilters, visibleAccountIds, pageSize: requestedPageSize = RECORD_PAGE_SIZE }: RecordsViewProps): ReactElement {
  const keys = kind === 'orders' ? ORDER_FILTERS : FILL_FILTERS;
  // 0/负数/NaN 会让 loadMore 永远不前进，自动加载 effect 就会空转；折回默认页大小。
  const pageSize = Number.isFinite(requestedPageSize) && requestedPageSize > 0 ? Math.trunc(requestedPageSize) : RECORD_PAGE_SIZE;
  const scroll = useRef<HTMLElement>(null);
  const [open, setOpen] = useState<string | undefined>(undefined);
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const [expandedId, setExpandedId] = useState<string | undefined>(undefined);
  const [copiedId, setCopiedId] = useState<string | undefined>(undefined);
  const copyTimer = useRef<number | undefined>(undefined);

  /*
   * 账户作用域先算一遍：过滤器候选值用这份（不随其它过滤器缩水），
   * 过滤后的 rows 再排序交给渲染。
   */
  const scopedRows = useMemo(
    () => kind === 'orders'
      ? filterOrders(view.orders, {}, visibleAccountIds)
      : filterFills(view.fills, {}, visibleAccountIds),
    [kind, view.orders, view.fills, visibleAccountIds],
  );
  const rows = useMemo(
    () => kind === 'orders'
      ? sortOrders(filterOrders(view.orders, filters, visibleAccountIds))
      : sortFills(filterFills(view.fills, filters, visibleAccountIds)),
    [kind, view.orders, view.fills, filters, visibleAccountIds],
  );
  const filterOptions = useMemo(
    () => Object.fromEntries(keys.map((key) => [key, filterOptionsOf(t, key, scopedRows, view)])) as Readonly<Record<string, readonly RecordFilterOption[]>>,
    [keys, scopedRows, t, view],
  );

  const hasMore = visibleCount < rows.length;
  const visible = useMemo(() => rows.slice(0, visibleCount), [rows, visibleCount]);
  const groups = useMemo(() => groupRecords(t, visible), [t, visible]);

  const scopeKey = visibleAccountIds === undefined ? '\u0000all' : visibleAccountIds.join('\u0001');
  const filterKey = [filters.status, filters.side, filters.symbol, filters.date, filters.liquidity, filters.executor, filters.query]
    .map((value) => value ?? '').join('\u0001');

  // 切 tab / 改过滤器 / 改账户都回到最新一页的顶部，不继承上一份数据的滚动位置。
  useIsomorphicLayoutEffect(() => {
    setVisibleCount(pageSize);
    setExpandedId(undefined);
    setCopiedId(undefined);
    if (scroll.current !== null) scroll.current.scrollTop = 0;
  }, [kind, pageSize, filterKey, scopeKey]);

  useEffect(() => () => {
    if (copyTimer.current !== undefined) window.clearTimeout(copyTimer.current);
  }, []);

  const loadMore = useCallback(() => {
    setVisibleCount((current) => (current >= rows.length ? current : Math.min(rows.length, current + pageSize)));
  }, [rows.length, pageSize]);

  /*
   * 自动加载：首屏一页若还没填满可视区（或只差一个预加载区），主动再放一页进去。
   * 只认「容器真的有高度」；jsdom / 隐藏 tab 的 clientHeight 是 0，不能在那里把全部行展开。
   */
  useEffect(() => {
    const element = scroll.current;
    if (element === null || !hasMore || element.clientHeight === 0) return;
    if (element.scrollHeight - element.clientHeight > RECORD_PREFETCH_PX) return;
    loadMore();
  }, [hasMore, loadMore, rows.length, visibleCount]);

  const onScroll = (event: UIEvent<HTMLElement>): void => {
    if (!hasMore) return;
    const element = event.currentTarget;
    if (element.scrollHeight - element.scrollTop - element.clientHeight > RECORD_PREFETCH_PX) return;
    // 无限加载：每次进入预加载区再放一页；到末尾后 hasMore 为 false，事件不再有副作用。
    loadMore();
  };

  const copyId = useCallback((id: string): void => {
    const clipboard = navigator.clipboard;
    if (clipboard === undefined) return;
    void clipboard.writeText(id).then(() => {
      setCopiedId(id);
      if (copyTimer.current !== undefined) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => { setCopiedId(undefined); }, 1200);
    }).catch(() => undefined);
  }, []);
  const toggleRow = useCallback((id: string): void => {
    setExpandedId((current) => (current === id ? undefined : id));
  }, []);

  const clearFilters = (): void => { onFilters({}); };
  const activeFilters = (filters.query !== undefined && filters.query.trim() !== '')
    || keys.some((key) => filters[key] !== undefined && filters[key] !== '');
  const scopedEmpty = scopedRows.length === 0;
  const scopedAccountCount = visibleAccountIds === undefined
    ? view.accounts.length
    : view.accounts.filter((account) => visibleAccountIds.includes(account.accountId)).length;
  const scopeActive = visibleAccountIds !== undefined && view.accounts.length > 0 && scopedAccountCount !== view.accounts.length;
  const totalRows = kind === 'orders' ? view.orders.length : view.fills.length;
  const scopedOut = scopedEmpty && totalRows > 0;
  const filteredEmpty = !scopedEmpty && rows.length === 0;
  const emptyTitle = scopedOut
    ? (kind === 'orders' ? t('executor.records.emptyScoped.orders') : t('executor.records.emptyScoped.fills'))
    : scopedEmpty
      ? (kind === 'orders' ? t('executor.records.empty.orders') : t('executor.records.empty.fills'))
      : (kind === 'orders' ? t('executor.records.emptyFilter.orders') : t('executor.records.emptyFilter.fills'));
  const emptyHint = scopedOut
    ? t('executor.records.emptyScopedHint')
    : scopedEmpty ? t('executor.records.emptyHint') : t('executor.records.emptyFilterHint');

  return (
    <section
      ref={scroll}
      className="dsh-invest-executor-session-pane dsh-invest-executor-session-records"
      data-records={kind}
      data-page-size={pageSize}
      onScroll={onScroll}
    >
      <div className="dsh-invest-executor-session-record-head">
        <div className="dsh-invest-executor-session-record-head-main">
          <h2>{kind === 'orders' ? t('executor.records.title.orders') : t('executor.records.title.fills')}</h2>
          <span data-record-count>{t('executor.records.count', { count: rows.length })}</span>
          {hasMore ? <span className="dsh-invest-executor-session-record-progress" data-record-progress>{t('executor.records.progress', { count: visible.length })}</span> : null}
          {scopeActive ? (
            <span className="dsh-invest-executor-session-record-scope" data-record-scope>
              {t('executor.records.scope', { visible: scopedAccountCount, total: view.accounts.length })}
            </span>
          ) : null}
          <label className="dsh-invest-executor-session-record-search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input
              type="search"
              data-record-search
              enterKeyHint="search"
              value={filters.query ?? ''}
              aria-label={t('executor.records.search.label')}
              placeholder={t('executor.records.search.placeholder')}
              onChange={(event) => { onFilters({ ...filters, query: event.target.value }); }}
            />
          </label>
        </div>
        <div className="dsh-invest-executor-session-record-head-filters">
          <div className="dsh-invest-executor-session-filters">
            {keys.map((key) => (
              <Menu
                key={key}
                open={open === key}
                portal
                align="end"
                listClassName="dsh-invest-executor-session-filter-menu"
                anchor={(
                  <button
                    className="dsh-invest-executor-session-filter"
                    type="button"
                    data-filter={key}
                    data-filter-active={filters[key] !== undefined && filters[key] !== '' ? 'true' : undefined}
                    aria-expanded={open === key}
                    aria-haspopup="menu"
                    onClick={() => setOpen(open === key ? undefined : key)}
                  >
                    <span>{FILTER_LABEL[key] === undefined ? key : t(FILTER_LABEL[key])}</span>
                    <b>{displayValue(t, key, filters[key], view)}</b>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                  </button>
                )}
                onClose={() => setOpen(undefined)}
              >
                <div className="dsh-invest-executor-session-menu-body" role="group" aria-label={t('executor.records.filter.menu', { label: FILTER_LABEL[key] === undefined ? key : t(FILTER_LABEL[key]) })}>
                  <div className="dsh-invest-executor-session-menu-title">
                    <span>{FILTER_LABEL[key] === undefined ? key : t(FILTER_LABEL[key])}</span>
                    <small>{kind === 'orders' ? t('executor.records.title.orders') : t('executor.records.title.fills')}</small>
                  </div>
                  <button
                    className="dsh-invest-executor-session-filter-option"
                    type="button"
                    role="menuitem"
                    data-filter-option=""
                    data-selected={filters[key] === undefined || filters[key] === '' ? 'true' : undefined}
                    aria-pressed={filters[key] === undefined || filters[key] === ''}
                    onClick={() => { onFilters({ ...filters, [key]: '' }); setOpen(undefined); }}
                  >
                    {t('executor.records.all')}
                  </button>
                  {(filterOptions[key] ?? []).map((option) => (
                    <button
                      key={option.value}
                      className="dsh-invest-executor-session-filter-option"
                      type="button"
                      role="menuitem"
                      data-filter-option={option.value}
                      data-selected={filters[key] === option.value ? 'true' : undefined}
                      aria-pressed={filters[key] === option.value}
                      onClick={() => { onFilters({ ...filters, [key]: option.value }); setOpen(undefined); }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </Menu>
            ))}
            {activeFilters ? (
              <button className="dsh-invest-executor-session-filter-clear" type="button" data-filter-clear onClick={clearFilters}>{t('executor.records.clear')}</button>
            ) : null}
          </div>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="dsh-invest-executor-session-record-empty" data-record-empty>
          <b>{emptyTitle}</b>
          <span>{emptyHint}</span>
          {filteredEmpty ? <button className="dsh-invest-executor-session-record-empty-action" type="button" data-record-clear onClick={clearFilters}>{t('executor.records.clearFilters')}</button> : null}
        </div>
      ) : null}
      <div className="dsh-invest-executor-session-record-list">
        {groups.map((group) => (
          <div key={group.key} className="dsh-invest-executor-session-record-day" data-record-day={group.key}>
            <div className="dsh-invest-executor-session-record-day-head">
              <span>{group.label}</span>
              <b>{t('executor.records.count', { count: group.rows.length })}</b>
            </div>
            {group.rows.map((row) => {
              const id = 'clientOrderId' in row ? row.clientOrderId : row.fillId;
              return (
                <RecordRow
                  key={id}
                  t={t}
                  view={view}
                  kind={kind}
                  row={row}
                  expanded={expandedId === id}
                  copied={copiedId === id}
                  onToggle={toggleRow}
                  onCopy={copyId}
                />
              );
            })}
          </div>
        ))}
      </div>
      {rows.length === 0 ? null : hasMore ? (
        <div className="dsh-invest-executor-session-record-more" data-record-more role="status">
          <span>{t('executor.records.more', { count: rows.length - visible.length })}</span>
          <button className="dsh-invest-executor-session-record-more-button" type="button" data-load-more onClick={loadMore}>{t('executor.records.loadMore')}</button>
        </div>
      ) : (
        <div className="dsh-invest-executor-session-record-end" data-record-end role="status">{t('executor.records.end', { count: rows.length })}</div>
      )}
    </section>
  );
}
