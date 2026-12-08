// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * outbox 列表：一条按自然日分组的「提醒账本」。
 *
 * 不是卡片堆：同一天的消息共用一条时间轴细线，左侧圆形字形标记来源；未读行
 * 有一条品牌色竖条与浅底。筛选项是文字 + 下划线，不做胶囊按钮 —— 这一页首先
 * 是历史，不是仪表盘。
 *
 * 组件只接收快照与回调，不读单例：首页、图表页与用例都挂同一份。
 *
 * @module dsh-invest/client/outbox/panel
 */

import { createElement, useMemo, useState, type ReactElement } from 'react';
import { BellRing, CalendarClock, ChartCandlestick, Info, RefreshCw } from 'lucide-react';
import type { LocaleId } from '../../shared/locale.ts';
import type { OutboxKind, OutboxMessage } from '../../shared/invest/outbox.ts';
import type { Translate } from '../i18n.ts';
import type { OutboxSnapshot } from './store.ts';
import { groupLabelOf, relativeTimeOf } from './time.ts';

/** 筛选项。 */
export type OutboxFilter = 'all' | 'unread' | 'alerts' | 'charts';

/** 列表 props。 */
export interface OutboxPanelProps {
  readonly t: Translate;
  readonly locale?: LocaleId;
  readonly snapshot: OutboxSnapshot;
  /** 测试注入的「现在」；生产每次渲染取一次。 */
  readonly now?: number;
  readonly onSelect: (message: OutboxMessage) => void;
  readonly onMarkAllRead: () => void;
  readonly onRetry: () => void;
}

/** 一个分组。 */
interface DayGroup {
  readonly key: string;
  readonly label: string;
  readonly items: OutboxMessage[];
}

function matches(filter: OutboxFilter, message: OutboxMessage): boolean {
  if (filter === 'all') return true;
  if (filter === 'unread') return message.readAt === undefined;
  if (filter === 'alerts') return message.kind === 'price-alert' || message.kind === 'event-alert';
  return message.kind === 'chart-alert';
}

function iconOf(kind: OutboxKind): typeof BellRing {
  if (kind === 'price-alert') return BellRing;
  if (kind === 'event-alert') return CalendarClock;
  if (kind === 'chart-alert') return ChartCandlestick;
  return Info;
}

function dayKeyOf(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1)}-${String(date.getDate())}`;
}

function groupsOf(items: readonly OutboxMessage[], now: number, locale: LocaleId | undefined, t: Translate): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const item of items) {
    const key = dayKeyOf(item.at);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.key === key) {
      last.items.push(item);
      continue;
    }
    groups.push({ key, label: groupLabelOf(item.at, now, locale, t), items: [item] });
  }
  return groups;
}

/** 一行。 */
function OutboxRow(props: {
  readonly t: Translate;
  readonly locale?: LocaleId;
  readonly message: OutboxMessage;
  readonly now: number;
  readonly onSelect: (message: OutboxMessage) => void;
}): ReactElement {
  const { t, locale, message, now } = props;
  const unread = message.readAt === undefined;
  const Icon = iconOf(message.kind);
  const navigable = (message.refs?.ticker !== undefined && message.refs.ticker !== '')
    || (message.refs?.url !== undefined && message.refs.url !== '');
  const time = relativeTimeOf(message.at, now, locale, t);
  const kind = t(`outbox.kind.${message.kind}`);
  return createElement('li', { className: 'dsh-invest-outbox-item' },
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-outbox-row',
      'data-unread': unread ? '1' : '0',
      'data-kind': message.kind,
      'data-severity': message.severity,
      'data-navigable': navigable ? '1' : '0',
      'aria-label': [unread ? t('outbox.row.unread') : undefined, kind, message.title]
        .filter((part): part is string => part !== undefined && part !== '')
        .join(' '),
      onClick: () => { props.onSelect(message); },
    },
    createElement('span', { className: 'dsh-invest-outbox-glyph', 'aria-hidden': true },
      createElement(Icon, { size: 14, strokeWidth: 1.9 })),
    createElement('span', { className: 'dsh-invest-outbox-content' },
      createElement('span', { className: 'dsh-invest-outbox-headline' },
        createElement('span', { className: 'dsh-invest-outbox-title' }, message.title),
        createElement('time', { className: 'dsh-invest-outbox-time', dateTime: message.at }, time)),
      message.body === undefined || message.body === ''
        ? null
        : createElement('span', { className: 'dsh-invest-outbox-body' }, message.body)),
    navigable ? createElement('span', { className: 'dsh-invest-outbox-chevron', 'aria-hidden': true }, '›') : null)
  );
}

/** 首次同步的空骨架。 */
function Skeleton(): ReactElement {
  return createElement('div', { className: 'dsh-invest-outbox-skeleton', 'aria-busy': 'true' },
    [0, 1, 2].map((index) => createElement('div', {
      key: index,
      className: 'dsh-invest-outbox-skeleton-row',
    },
    createElement('span', { className: 'dsh-invest-outbox-skeleton-glyph' }),
    createElement('span', { className: 'dsh-invest-outbox-skeleton-lines' },
      createElement('span', { className: 'dsh-invest-outbox-skeleton-line' }),
      createElement('span', { className: 'dsh-invest-outbox-skeleton-line is-short' })))));
}

function Empty(props: { readonly t: Translate; readonly filtered: boolean }): ReactElement {
  return createElement('div', { className: 'dsh-invest-outbox-empty' },
    createElement('span', { className: 'dsh-invest-outbox-empty-glyph', 'aria-hidden': true },
      createElement(BellRing, { size: 20, strokeWidth: 1.6 })),
    createElement('p', { className: 'dsh-invest-outbox-empty-title' },
      props.filtered ? props.t('outbox.empty.filtered') : props.t('outbox.empty.title')),
    props.filtered
      ? null
      : createElement('p', { className: 'dsh-invest-outbox-empty-hint' }, props.t('outbox.empty.hint')));
}

/**
 * 列表主体。
 * @param props - 快照、语言与回调。
 * @returns 工具栏 + 列表。
 */
export function OutboxPanel(props: OutboxPanelProps): ReactElement {
  const { t, snapshot } = props;
  const [filter, setFilter] = useState<OutboxFilter>('all');
  const now = props.now ?? Date.now();
  const visible = useMemo(
    () => snapshot.items.filter((message) => matches(filter, message)),
    [snapshot.items, filter],
  );
  const groups = useMemo(() => groupsOf(visible, now, props.locale, t), [visible, now, props.locale, t]);
  const filters: Array<{ readonly id: OutboxFilter; readonly label: string; readonly count?: number }> = [
    { id: 'all', label: t('outbox.filter.all') },
    { id: 'unread', label: t('outbox.filter.unread'), ...(snapshot.unread > 0 ? { count: snapshot.unread } : {}) },
    { id: 'alerts', label: t('outbox.filter.alerts') },
    { id: 'charts', label: t('outbox.filter.charts') },
  ];
  const loading = snapshot.syncing && snapshot.items.length === 0;
  return createElement('div', { className: 'dsh-invest-outbox', 'data-testid': 'outbox-panel' },
    createElement('div', { className: 'dsh-invest-outbox-toolbar' },
      createElement('div', { className: 'dsh-invest-outbox-filters', role: 'group', 'aria-label': t('outbox.filter.label') },
        filters.map((item) => createElement('button', {
          key: item.id,
          type: 'button',
          className: 'dsh-invest-outbox-filter',
          'data-active': filter === item.id ? '1' : '0',
          'aria-pressed': filter === item.id,
          onClick: () => { setFilter(item.id); },
        }, item.label,
        item.count === undefined
          ? null
          : createElement('span', { className: 'dsh-invest-outbox-filter-count' }, String(item.count))))),
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-outbox-readall',
        disabled: snapshot.unread === 0,
        onClick: () => { props.onMarkAllRead(); },
      }, t('outbox.markAllRead'))),
    snapshot.status === 'error'
      ? createElement('div', { className: 'dsh-invest-outbox-notice', role: 'alert' },
        createElement('span', null, t('outbox.error.title')),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-outbox-retry',
          onClick: () => { props.onRetry(); },
        }, createElement(RefreshCw, { size: 12, strokeWidth: 2, 'aria-hidden': true }), t('outbox.retry')))
      : null,
    loading
      ? createElement(Skeleton)
      : snapshot.status === 'error' && visible.length === 0
        ? createElement('div', { className: 'dsh-invest-outbox-empty' },
          createElement('p', { className: 'dsh-invest-outbox-empty-title' }, t('outbox.error.title')),
          createElement('p', { className: 'dsh-invest-outbox-empty-hint' }, t('outbox.error.hint')))
        : visible.length === 0
          ? createElement(Empty, { t, filtered: filter !== 'all' })
          : createElement('div', { className: 'dsh-invest-outbox-scroll' },
            groups.map((group) => createElement('section', { key: group.key, className: 'dsh-invest-outbox-group' },
              createElement('h3', { className: 'dsh-invest-outbox-group-title' }, group.label),
              createElement('ul', { className: 'dsh-invest-outbox-group-body' },
                group.items.map((message) => createElement(OutboxRow, {
                  key: message.id,
                  t,
                  ...(props.locale === undefined ? {} : { locale: props.locale }),
                  message,
                  now,
                  onSelect: props.onSelect,
                })))))),
    snapshot.syncing && snapshot.items.length > 0
      ? createElement('p', { className: 'dsh-invest-outbox-sync' }, t('outbox.syncing'))
      : snapshot.cached
        ? createElement('p', { className: 'dsh-invest-outbox-sync' }, t('outbox.cached'))
        : null);
}
