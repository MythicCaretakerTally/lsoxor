// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 一条榜的面板：挂载插件组件，交给它 `renderDefault`（首页的通用列表）。
 *
 * @module dsh-invest-home/client/rankings/panel
 */

import type { HomeOpenTarget } from '../../shared/cards.ts';
import {
  createElement,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import type { HomeRankingView } from '../../shared/rankings.ts';
import { DICT_EN } from '../i18nEn.ts';
import { DICT_ZH, type DictKey } from '../i18nZh.ts';
import { SurfaceBoundary } from '../surface-boundary.tsx';
import { useRankingFeed } from './feed.ts';
import { formatRankingValue, localizedText, toneOf } from './format.ts';
import type {
  RankingColumn,
  RankingEntry,
  RankingPanelComponent,
  RankingPanelProps,
  RankingRow,
} from './types.ts';

/** 面板入参。 */
export interface RankingPanelHostProps {
  readonly entry: RankingEntry;
  readonly component: RankingPanelComponent;
  readonly pageActive: boolean;
  readonly categoryActive: boolean;
  readonly view?: HomeRankingView;
  readonly locale?: string;
  readonly data?: InvestDataApi;
  readonly openInstrument: (target: HomeOpenTarget, template?: string, name?: string) => void;
}

function dictOf(locale: string | undefined): Readonly<Record<DictKey, string>> {
  return locale?.toLowerCase().startsWith('en') === true ? DICT_EN : DICT_ZH;
}

function clockOf(asOf: number): string {
  const date = new Date(asOf);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function interp(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) =>
    (Object.hasOwn(params, name) ? String(params[name]) : match));
}

/** 一个列值是否真的能画出来（空字符串、NaN、null 都算没有）。 */
function hasValue(value: unknown, column: RankingColumn): boolean {
  if (column.kind === 'text') return typeof value === 'string' && value.trim() !== '';
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string' && value.trim() !== '') return Number.isFinite(Number(value));
  return false;
}

const TIER_RANK: Readonly<Record<NonNullable<RankingColumn['tier']>, number>> = {
  primary: 0,
  secondary: 1,
  tertiary: 2,
};

/**
 * 兼容列：只保留这轮真的有值的列，并按先验优先级给出唯一的展示档位。
 *
 * 声明顺序不动（列的位置稳定），档位按原 tier 重排：第一列 primary、第二列
 * secondary、其余 tertiary。容器查询据此在窄屏只留一列、中屏两列、宽屏全留。
 * 没有行时保留声明列，表头在加载阶段就是完整的。
 * @param columns - 描述符声明的列。
 * @param rows - 当前行。
 * @returns 要渲染的列。
 */
export function visibleColumnsOf(
  columns: readonly RankingColumn[],
  rows: readonly RankingRow[],
): readonly RankingColumn[] {
  if (rows.length === 0) return columns;
  const present = columns.filter((column) => rows.some((row) => hasValue(row.values[column.key], column)));
  const byPriority = [...present].sort((left, right) => {
    const diff = TIER_RANK[left.tier ?? 'primary'] - TIER_RANK[right.tier ?? 'primary'];
    return diff !== 0 ? diff : columns.indexOf(left) - columns.indexOf(right);
  });
  const tierOf = new Map<string, NonNullable<RankingColumn['tier']>>();
  byPriority.forEach((column, index) => {
    tierOf.set(column.key, index === 0 ? 'primary' : index === 1 ? 'secondary' : 'tertiary');
  });
  return present.map((column) => ({ ...column, tier: tierOf.get(column.key) ?? 'primary' }));
}

function Row(props: {
  readonly row: RankingRow;
  readonly index: number;
  readonly columns: readonly RankingColumn[];
  readonly locale?: string;
  readonly openInstrument: (target: HomeOpenTarget, template?: string, name?: string) => void;
}): ReactElement {
  const { row, index, columns, locale, openInstrument } = props;
  const body = [
    createElement('span', {
      key: 'rank',
      className: 'dsh-invest-home-ranking-rank',
      'data-tier': index < 3 ? 'top' : undefined,
    }, index + 1),
    createElement('span', { key: 'identity', className: 'dsh-invest-home-ranking-identity' },
      createElement('span', { className: 'dsh-invest-home-ranking-name-line' },
        createElement('span', { className: 'dsh-invest-home-ranking-name', title: row.name }, row.name),
        row.code === undefined
          ? null
          : createElement('span', { className: 'dsh-invest-home-ranking-code' }, row.code)),
      row.subtitle === undefined
        ? null
        : createElement('span', {
          className: 'dsh-invest-home-ranking-subtitle',
          title: row.subtitle,
        }, row.subtitle)),
    ...columns.map((column) => {
      const value = row.values[column.key];
      const tone = toneOf(value, column);
      return createElement('span', {
        key: column.key,
        className: `dsh-invest-home-ranking-metric ${tone === 'flat' ? '' : `is-${tone}`}`,
        'data-tier': column.tier ?? 'primary',
        'data-col': column.key,
      }, formatRankingValue(value, column, locale));
    }),
  ];
  const className = 'dsh-invest-home-ranking-row';
  if (row.instrument === undefined) {
    return createElement('li', { className, 'data-static': 'true' }, body);
  }
  return createElement('li', null,
    createElement('button', {
      type: 'button',
      className,
      onClick: () => { openInstrument(row.instrument!.target, row.instrument!.template, row.instrument!.name); },
      'aria-label': row.name,
    }, body));
}

/** 通用列表。 */
function DefaultRows(props: {
  readonly rows: readonly RankingRow[];
  readonly revealed: number;
  readonly columns: readonly RankingColumn[];
  readonly locale?: string;
  readonly t: (key: DictKey, params?: Record<string, string | number>) => string;
  readonly openInstrument: (target: HomeOpenTarget, template?: string, name?: string) => void;
}): ReactElement {
  const { rows, revealed, columns, locale, t, openInstrument } = props;
  const visible = rows.slice(0, Math.min(revealed, rows.length));
  return createElement('div', { className: 'dsh-invest-home-ranking-table' },
    createElement('div', { className: 'dsh-invest-home-ranking-head', 'aria-hidden': 'true' },
      createElement('span', { className: 'dsh-invest-home-ranking-rank' }, '#'),
      createElement('span', { className: 'dsh-invest-home-ranking-identity' }, t('ranking.name')),
      ...columns.map((column) => createElement('span', {
        key: column.key,
        className: 'dsh-invest-home-ranking-metric',
        'data-tier': column.tier ?? 'primary',
      }, localizedText(locale, column.label)))),
    createElement('ol', { className: 'dsh-invest-home-ranking-list' },
      visible.map((row, index) => createElement(Row, {
        key: row.key,
        row,
        index,
        columns,
        ...(locale === undefined ? {} : { locale }),
        openInstrument,
      }))));
}

/** 一条榜的面板。 */
export function RankingPanel(props: RankingPanelHostProps): ReactElement {
  const { entry, component, pageActive, categoryActive, view, locale, data, openInstrument } = props;
  const t = (key: DictKey, params?: Record<string, string | number>): string => {
    const template = dictOf(locale)[key];
    return params === undefined ? template : interp(template, params);
  };
  const step = entry.revealSize ?? 20;
  const feed = useRankingFeed({
    ...(data === undefined ? {} : { data }),
    entry,
    active: pageActive && categoryActive,
    ...(view === undefined ? {} : { view }),
    ...(locale === undefined ? {} : { locale }),
  });
  const [revealed, setRevealed] = useState(step);
  const sentinel = useRef<HTMLDivElement | null>(null);

  useEffect(() => { setRevealed(step); }, [entry.id, step]);

  useEffect(() => {
    if (revealed >= feed.rows.length) return undefined;
    const node = sentinel.current;
    if (node === null || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((one) => one.isIntersecting)) {
        setRevealed((current) => Math.min(current + step, feed.rows.length));
      }
    }, { rootMargin: '0px 0px 200px 0px' });
    observer.observe(node);
    return () => { observer.disconnect(); };
  }, [revealed, feed.rows.length, step]);

  const loadMore = (): void => {
    setRevealed((current) => Math.min(current + step, feed.rows.length));
  };

  const footer = (): ReactElement | null => {
    const parts: ReactElement[] = [];
    if (feed.state.status === 'ready' && feed.state.cached === true) {
      parts.push(createElement('span', { key: 'cached', className: 'dsh-invest-home-ranking-status' },
        t('ranking.cachedAt', { time: clockOf(feed.state.asOf) })));
    } else if (feed.state.status === 'ready') {
      parts.push(createElement('span', { key: 'updated', className: 'dsh-invest-home-ranking-status' },
        t('ranking.updatedAt', { time: clockOf(feed.state.asOf) })));
    }
    if (feed.state.status === 'ready' && feed.state.stale === true) {
      parts.push(createElement('span', {
        key: 'stale',
        className: 'dsh-invest-home-ranking-status is-warn',
      }, t('ranking.stale')));
    }
    /*
     * 表里还有旧行时才在页脚报失败：没有行的时候正文已经画出完整说明与重试，
     * 两处同屏会出现两个 Retry，用户不知道该点哪一个。
     */
    if (feed.rows.length > 0 && (feed.state.status === 'error' || feed.state.status === 'unavailable')) {
      parts.push(createElement('span', {
        key: 'failed',
        className: 'dsh-invest-home-ranking-status is-warn',
      }, feed.state.status === 'unavailable' ? t('ranking.unavailable') : t('ranking.updateFailed')));
      parts.push(createElement('button', {
        key: 'retry',
        type: 'button',
        className: 'dsh-invest-home-ranking-retry',
        onClick: feed.retry,
      }, t('card.retry')));
    }
    if (feed.rows.length > 0 && revealed >= feed.rows.length) {
      parts.push(createElement('span', {
        key: 'done',
        className: 'dsh-invest-home-ranking-status',
      }, t('ranking.allLoaded', { count: feed.rows.length })));
    }
    return parts.length === 0
      ? null
      : createElement('div', { className: 'dsh-invest-home-ranking-foot', role: 'status' }, parts);
  };

  const stateBlock = (): ReactElement | null => {
    if (feed.state.status === 'loading' && feed.rows.length === 0) {
      return createElement('div', {
        className: 'dsh-invest-home-ranking-skeleton',
        role: 'status',
        'aria-label': t('ranking.loading'),
      },
      /*
       * 骨架条在浅色主题里几乎与背景同色。只靠 aria-label 的话,用户看到的
       * 是一块空白;给一行可见的文字,「在加载」与「坏了」才分得开。
       */
      createElement('div', { className: 'dsh-invest-home-ranking-loading' }, t('ranking.loading')),
      [0, 1, 2, 3, 4, 5].map((index) => createElement('div', {
        key: index,
        className: 'dsh-invest-home-ranking-skel-row',
      },
      createElement('span', { className: 'dsh-invest-home-ranking-skel is-rank' }),
      createElement('span', { className: 'dsh-invest-home-ranking-skel is-name' }),
      createElement('span', { className: 'dsh-invest-home-ranking-skel is-metric' }))));
    }
    if (feed.rows.length === 0 && feed.state.status === 'empty') {
      return createElement('div', { className: 'dsh-invest-home-ranking-state' }, t('ranking.noData'));
    }
    if (feed.rows.length === 0 && (feed.state.status === 'error' || feed.state.status === 'unavailable')) {
      return createElement('div', { className: 'dsh-invest-home-ranking-state', role: 'alert' },
        createElement('span', null, feed.state.status === 'unavailable'
          ? t('ranking.unavailable')
          : feed.state.message),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-home-ranking-retry',
          onClick: feed.retry,
        }, t('card.retry')));
    }
    return null;
  };

  const renderDefault = (): ReactElement => {
    const state = stateBlock();
    const columns = visibleColumnsOf(entry.columns, feed.rows);
    return createElement('div', { className: 'dsh-invest-home-ranking-panel-body' },
      createElement(DefaultRows, {
        rows: feed.rows,
        revealed,
        columns,
        ...(locale === undefined ? {} : { locale }),
        t,
        openInstrument,
      }),
      state,
      feed.rows.length > 0 && revealed < feed.rows.length
        ? createElement('div', { ref: sentinel, className: 'dsh-invest-home-ranking-sentinel' })
        : null,
      footer());
  };

  const panelProps: RankingPanelProps = {
    spec: entry,
    active: pageActive && categoryActive,
    ...(locale === undefined ? {} : { locale }),
    data: feed.state,
    rows: feed.rows,
    revealed,
    loadMore,
    retry: feed.retry,
    openInstrument,
    renderDefault,
  };

  return createElement(SurfaceBoundary, {
    label: t('ranking.panelError'),
  }, createElement(component, panelProps));
}
