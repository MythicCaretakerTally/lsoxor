// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的详情三段内容的纯渲染器：资讯 / 公告 / 简况。
 *
 * 与壳无关：只认 `DetailSectionState` 与回调。旧的 Vela 面板与新的详情实例
 * 共用这一份，避免两套 loading/error/empty 文案漂移。
 *
 * @module dsh-invest/client/detail-section-body
 */

import { createElement, useEffect, useState, type ReactNode } from 'react';
import type {
  DetailSection,
  ProfileDocument,
  ProfileSection,
} from '../shared/detail.ts';
import {
  formatAmount,
  formatDateTime,
  formatPercent,
  formatPrice,
  formatRelativeTime,
  formatVolume,
} from './detail-format.ts';
import {
  copy,
  newsOf,
  profileOf,
  type DetailSectionState,
} from './detail-model.ts';

/** 失败卡。 */
function ErrorBody(props: {
  readonly state: DetailSectionState;
  readonly locale: 'zh' | 'en';
  readonly onRetry: () => void;
}): ReactNode {
  return createElement('div', {
    className: 'dsh-invest-detail-state dsh-invest-detail-error',
    'data-testid': 'stock-detail-error',
    role: 'alert',
  },
  createElement('span', null, props.state.message ?? copy(props.locale, '读取失败。', 'Could not load.')),
  props.state.code === undefined ? null : createElement('span', { className: 'dsh-invest-detail-code' }, props.state.code),
  createElement('button', {
    type: 'button',
    className: 'dsh-invest-detail-retry',
    'data-testid': 'stock-detail-retry',
    onClick: props.onRetry,
  }, copy(props.locale, '重试', 'Retry')));
}

/** 新闻列表。 */
function NewsBody(props: {
  readonly state: DetailSectionState;
  readonly locale: 'zh' | 'en';
  readonly onRetry: () => void;
  readonly onMore: () => void;
}): ReactNode {
  const { state, locale, onRetry, onMore } = props;
  if (state.status === 'loading') {
    return createElement('div', { className: 'dsh-invest-detail-state', 'data-testid': 'stock-detail-loading' },
      copy(locale, '正在读取资讯…', 'Loading news…'));
  }
  if (state.status === 'empty') {
    return createElement('div', { className: 'dsh-invest-detail-state', 'data-testid': 'stock-detail-empty' },
      state.message ?? copy(locale, '暂无相关资讯。', 'No news yet.'));
  }
  if (state.status === 'error') return ErrorBody({ state, locale, onRetry });
  const feed = newsOf(state);
  if (feed === undefined) return null;
  return createElement('div', { className: 'dsh-invest-detail-news' },
    createElement('div', { className: 'dsh-invest-detail-news-list', 'data-testid': 'stock-detail-news-list' },
      ...feed.items.map((item) => {
        const external = item.url !== undefined && /^https?:\/\//i.test(item.url);
        const content = [
          createElement('div', { className: 'dsh-invest-detail-news-top', key: 'top' },
            createElement('span', { className: 'dsh-invest-detail-news-source' }, item.source),
            createElement('span', { className: 'dsh-invest-detail-news-time' }, formatRelativeTime(item.publishedAt))),
          createElement('span', { className: 'dsh-invest-detail-news-title', key: 't' }, item.title),
          item.summary === undefined ? null : createElement('span', { className: 'dsh-invest-detail-news-summary', key: 's' }, item.summary),
        ];
        return external
          ? createElement('a', {
            key: item.id,
            className: 'dsh-invest-detail-news-item',
            'data-testid': 'stock-detail-news-item',
            href: item.url,
            target: '_blank',
            rel: 'noopener noreferrer',
          }, ...content)
          : createElement('div', {
            key: item.id,
            className: 'dsh-invest-detail-news-item',
            'data-testid': 'stock-detail-news-item',
          }, ...content);
      })),
    state.nextCursor === undefined ? null : createElement('button', {
      type: 'button',
      className: 'dsh-invest-detail-more',
      'data-testid': 'stock-detail-news-more',
      onClick: onMore,
    }, copy(locale, '加载更多', 'Load more')));
}

/** 把 "1,234.5亿" / "12.3%" 读成可比较的数；百分比保留原值。 */
function numberOfText(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const text = value.replace(/[，,]/g, '').trim();
  if (text === '' || text === '—') return undefined;
  const match = /(-?\d+(?:\.\d+)?)/.exec(text);
  if (match === null) return undefined;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return undefined;
  if (text.includes('亿')) return base * 1e8;
  if (text.includes('万')) return base * 1e4;
  if (text.includes('千')) return base * 1e3;
  return base;
}

/** 顶部数字带的标题、期间与 3–4 个关键数字。 */
interface ProfileFigures {
  readonly title: string;
  readonly period?: string;
  readonly items: readonly { readonly label: string; readonly value: string }[];
}

/**
 * 简况顶部的数字带：财务表优先（营收 / 归母净利 / ROE / 毛利率），
 * 没有财务时退到行情 facts（加密的 24h 行情、ETF 的规模）。
 *
 * 期间要与数字一起出现 —— 一串「1504.20亿」不写清是三季报还是年报，
 * 读者会把它当成最新一期而不知道口径。
 * @param sections - 简况各段。
 * @returns 数字带；没有可用的数字时 undefined。
 */
function profileFigures(sections: readonly ProfileSection[]): ProfileFigures | undefined {
  const financials = sections.find((one) => one.id === 'financials');
  if (financials?.kind === 'table' && financials.rows.length > 0) {
    const row = financials.rows[0]!;
    const pick = (index: number): { label: string; value: string } | undefined => {
      const label = financials.columns[index];
      const value = row[index];
      return label === undefined || value === undefined || value === '—' ? undefined : { label, value };
    };
    const items = [pick(1), pick(3), pick(7), pick(8)].filter((one): one is { label: string; value: string } => one !== undefined);
    if (items.length >= 2) {
      return {
        title: financials.title,
        ...(row[0] === undefined ? {} : { period: row[0] }),
        items,
      };
    }
  }
  const market = sections.find((one) => one.id === 'asset-market' || one.id === 'coin-market' || one.id === 'fund-size');
  if (market?.kind === 'facts') {
    const items = market.facts.filter((one) => one.value !== '—').slice(0, 4);
    if (items.length > 0) return { title: market.title, items };
  }
  return undefined;
}

/**
 * 简况的时间口径：中文用相对时间，英文自己拼一句话。
 *
 * 不复用 `formatRelativeTime` 的返回值：它写死中文（「3小时前」），
 * 英文界面里会突然冒出一段中文。
 * @param updatedAt - 数据源给的更新时间（epoch ms）。
 * @param locale - 插件语言。
 * @returns 可读的更新时间；缺失时 undefined。
 */
function updatedText(updatedAt: number | undefined, locale: 'zh' | 'en'): string | undefined {
  if (updatedAt === undefined || !Number.isFinite(updatedAt)) return undefined;
  if (locale === 'zh') return `更新于 ${formatRelativeTime(updatedAt)}`;
  const diff = Date.now() - updatedAt;
  if (diff < 60_000) return 'Updated just now';
  if (diff < 3_600_000) return `Updated ${Math.floor(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `Updated ${Math.floor(diff / 3_600_000)} h ago`;
  return `Updated ${new Date(updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/**
 * 报告期的短标签：A 股「2026三季报」→ `2026Q3`，年报只留年份。
 *
 * 图表每格只有 30px 左右，完整报告期放不下；「2026…」又会让三期看似相同。
 * 认不出的写法只截前 6 个字符，不猜它的口径。
 * @param label - 原始报告期。
 * @returns 轴上的短标签。
 */
function shortPeriod(label: string): string {
  const year = /(\d{4})/.exec(label)?.[1];
  if (year === undefined) return label.slice(0, 6);
  if (label.includes('一季报')) return `${year}Q1`;
  if (label.includes('中报') || label.includes('半年报')) return `${year}H1`;
  if (label.includes('三季报')) return `${year}Q3`;
  return year;
}

/** 一列是否该按数字右对齐：除首列外每一格都是数字 / 百分比 / 金额或 —。 */
function numericColumns(section: Extract<ProfileSection, { kind: 'table' }>): readonly boolean[] {
  return section.columns.map((_, index) => {
    if (index === 0) return false;
    const cells = section.rows
      .map((row) => row[index]?.trim())
      .filter((cell): cell is string => cell !== undefined && cell !== '');
    if (cells.length === 0) return false;
    return cells.every((cell) => cell === '—' || /^[-+]?\d[\d,.]*(?:%|亿|万|千|倍|元|股|手|份)?$/.test(cell));
  });
}

/** 摘要仍然要截断:视觉上有省略号,但装进 DOM 的应该是它真正显示的那一段。 */
function clipDigest(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean;
}

/** 折叠时的一行摘要：让 15 段在展开前也能扫。 */
function sectionDigest(section: ProfileSection): string | undefined {
  if (section.kind === 'facts') {
    const fact = section.facts.find((one) => one.value !== '—' && one.value.trim() !== '');
    return fact === undefined ? undefined : clipDigest(fact.value);
  }
  if (section.kind === 'table') {
    const row = section.rows[0];
    if (row === undefined) return undefined;
    const cells = row.filter((cell) => cell !== '—' && cell.trim() !== '').slice(0, 2);
    return cells.length === 0 ? undefined : clipDigest(cells.join(' · '));
  }
  const text = clipDigest(section.text);
  return text === '' ? undefined : text;
}

/** 一段财务/主营数字，供图表排版。 */
interface PeriodValue {
  readonly label: string;
  readonly first?: number;
  readonly second?: number;
  readonly firstText?: string;
  readonly secondText?: string;
}

/**
 * 报告期柱状图：营收与净利并排，零线按正负值分。
 *
 * 不是「每期一行、每行一根对数柱」：那让 6 个报告期占掉 250px，而且两期之间的
 * 高低差看不出来。并排柱共用一个零线，亏损期会真的画到零线下方。
 * @param props - 段、取数下标与图例文案。
 * @returns 图表；不足两期时 null。
 */
function ProfileBars(props: {
  readonly section: Extract<ProfileSection, { kind: 'table' }>;
  readonly firstIndex: number;
  readonly secondIndex: number;
  readonly locale: 'zh' | 'en';
}): ReactNode {
  const { section, firstIndex, secondIndex } = props;
  const values: PeriodValue[] = section.rows
    .slice()
    .reverse()
    .map((row) => {
      const first = numberOfText(row[firstIndex]);
      const second = numberOfText(row[secondIndex]);
      return {
        label: row[0] ?? '',
        ...(first === undefined ? {} : { first }),
        ...(second === undefined ? {} : { second }),
        ...(row[firstIndex] === undefined ? {} : { firstText: row[firstIndex] }),
        ...(row[secondIndex] === undefined ? {} : { secondText: row[secondIndex] }),
      };
    })
    .filter((one) => one.first !== undefined || one.second !== undefined)
    .slice(-8);
  if (values.length < 2) return null;
  const numbers = values.flatMap((one) => [one.first ?? 0, one.second ?? 0]);
  const max = Math.max(0, ...numbers);
  const min = Math.min(0, ...numbers);
  const span = max - min;
  if (span <= 0) return null;
  /** 零线距底部的百分比：全为正时就是底边。 */
  const zero = (-min / span) * 100;
  const bar = (tone: 'is-revenue' | 'is-profit', value: number | undefined, text: string | undefined): ReactNode => {
    if (value === undefined) return null;
    const height = `${(Math.abs(value) / span) * 100}%`;
    return createElement('span', {
      className: `dsh-invest-detail-profile-bar ${tone}${value < 0 ? ' is-negative' : ''}`,
      style: value < 0 ? { height, top: `${100 - zero}%` } : { height, bottom: `${zero}%` },
      ...(text === undefined ? {} : { title: text }),
    });
  };
  return createElement('div', { className: 'dsh-invest-detail-profile-chart', 'data-testid': 'stock-detail-financial-chart' },
    createElement('div', { className: 'dsh-invest-detail-profile-legend' },
      createElement('span', { className: 'is-revenue' }, section.columns[firstIndex] ?? copy(props.locale, '营收', 'Revenue')),
      createElement('span', { className: 'is-profit' }, section.columns[secondIndex] ?? copy(props.locale, '净利', 'Profit'))),
    createElement('div', { className: 'dsh-invest-detail-profile-plot' },
      ...values.map((one, index) => createElement('div', { className: 'dsh-invest-detail-profile-group', key: `${one.label}-${index}` },
        createElement('div', { className: 'dsh-invest-detail-profile-columns' },
          createElement('span', { className: 'dsh-invest-detail-profile-zero', style: { bottom: `${zero}%` } }),
          bar('is-revenue', one.first, one.firstText),
          bar('is-profit', one.second, one.secondText)),
        createElement('span', { className: 'dsh-invest-detail-profile-bar-label', title: one.label }, shortPeriod(one.label))))));
}

/** 主营构成：占比条。 */
function CompositionBars(props: {
  readonly section: Extract<ProfileSection, { kind: 'table' }>;
}): ReactNode {
  const rows = props.section.rows.slice(0, 8).map((row) => ({
    label: [row[0], row[1]].filter((one) => one !== undefined && one !== '—' && one !== '').join(' · '),
    share: numberOfText(row[3]),
  })).filter((one) => one.share !== undefined && one.share > 0).slice(0, 6);
  if (rows.length === 0) return null;
  return createElement('div', { className: 'dsh-invest-detail-profile-chart', 'data-testid': 'stock-detail-business-chart' },
    ...rows.map((one, index) => createElement('div', { className: 'dsh-invest-detail-profile-composition-row', key: `${one.label}-${index}` },
      createElement('span', { className: 'dsh-invest-detail-profile-composition-label', title: one.label }, one.label),
      createElement('span', { className: 'dsh-invest-detail-profile-composition-value' }, `${one.share!.toFixed(2)}%`),
      createElement('span', { className: 'dsh-invest-detail-profile-composition-track' },
        createElement('span', { className: 'dsh-invest-detail-profile-composition-fill', style: { width: `${Math.min(100, one.share!)}%` } })))));
}

/** 简况里的适度可视化；未知 section 返回 null（仍显示原表格）。 */
function ProfileVisual(props: {
  readonly section: ProfileSection;
  readonly locale: 'zh' | 'en';
}): ReactNode {
  if (props.section.kind !== 'table') return null;
  if (props.section.id === 'financials') {
    return ProfileBars({ section: props.section, firstIndex: 1, secondIndex: 3, locale: props.locale });
  }
  if (props.section.id === 'business') return CompositionBars({ section: props.section });
  return null;
}

/**
 * 一段简况展开后的正文。
 *
 * 单独成组件是为了**折叠时不建**：`numericColumns` 要按列扫一遍全部行，
 * 表格还要把每一格都造成 React 元素。以前这两步在 `ProfileSectionView` 里
 * 无条件做，15 段里只有 3 段默认展开 —— 另外 12 棵表建完就丢。
 */
function ProfileSectionBody(props: {
  readonly section: ProfileSection;
  readonly locale: 'zh' | 'en';
}): ReactNode {
  const { section, locale } = props;
  const numeric = section.kind === 'table' ? numericColumns(section) : [];
  const body = section.kind === 'facts'
    ? createElement('dl', { className: 'dsh-invest-detail-facts' },
      ...section.facts.map((fact) => createElement('div', { className: 'dsh-invest-detail-fact', key: fact.label },
        createElement('dt', null, fact.label),
        createElement('dd', null, fact.value))))
    : section.kind === 'table'
      ? createElement('div', { className: `dsh-invest-detail-table-wrap${section.columns.length >= 5 ? ' is-wide' : ''}` },
        createElement('table', { className: 'dsh-invest-detail-table' },
          createElement('thead', null, createElement('tr', null, ...section.columns.map((col, at) => createElement('th', {
            key: col,
            ...(numeric[at] === true ? { className: 'is-numeric' } : {}),
          }, col)))),
          createElement('tbody', null, ...section.rows.map((row, index) => createElement('tr', { key: `${section.id}-${index}` },
            ...row.map((cell, at) => createElement('td', {
              key: `${index}-${at}`,
              ...(numeric[at] === true ? { className: 'is-numeric' } : {}),
            }, cell)))))))
      : createElement('p', { className: 'dsh-invest-detail-text' }, section.text);
  return createElement('div', { className: `dsh-invest-detail-section-body${section.kind === 'table' ? ' is-table' : ''}` },
    ProfileVisual({ section, locale }),
    body);
}

/** 一段简况。 */
function ProfileSectionView(props: {
  readonly section: ProfileSection;
  readonly locale: 'zh' | 'en';
  readonly open: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  const { section, locale, open, onToggle } = props;
  const digest = open ? undefined : sectionDigest(section);
  return createElement('section', {
    className: 'dsh-invest-detail-section',
    'data-testid': `stock-detail-section-${section.id}`,
    'data-open': open ? '1' : '0',
  },
  createElement('button', {
    type: 'button',
    className: 'dsh-invest-detail-section-toggle',
    'data-testid': 'stock-detail-section-toggle',
    'aria-expanded': open ? 'true' : 'false',
    onClick: onToggle,
  },
  createElement('span', { className: 'dsh-invest-detail-section-caret', 'aria-hidden': 'true' }),
  createElement('span', { className: 'dsh-invest-detail-section-title' }, section.title),
  digest === undefined ? null : createElement('span', { className: 'dsh-invest-detail-section-digest' }, digest)),
  open ? createElement(ProfileSectionBody, { section, locale }) : null);
}

/** 简况。 */
function ProfileBody(props: {
  readonly state: DetailSectionState;
  readonly locale: 'zh' | 'en';
  readonly onRetry: () => void;
}): ReactNode {
  const { state, locale, onRetry } = props;
  if (state.status === 'loading') {
    return createElement('div', { className: 'dsh-invest-detail-state', 'data-testid': 'stock-detail-loading' },
      copy(locale, '正在读取简况…', 'Loading profile…'));
  }
  if (state.status === 'empty') {
    return createElement('div', { className: 'dsh-invest-detail-state', 'data-testid': 'stock-detail-empty' },
      state.message ?? copy(locale, '该标的暂无可展示的简况。', 'No profile for this instrument.'));
  }
  if (state.status === 'error') return ErrorBody({ state, locale, onRetry });
  const doc = profileOf(state);
  if (doc === undefined) return null;
  return createElement(ProfileDocumentView, { doc, locale, onRetry });
}

/** 简况文档（拆出来是因为折叠状态要跟着文档变）。 */
function ProfileDocumentView(props: {
  readonly doc: ProfileDocument;
  readonly locale: 'zh' | 'en';
  readonly onRetry: () => void;
}): ReactNode {
  const { doc, locale, onRetry } = props;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(doc.sections.slice(0, 3).map((one) => one.id)));
  const [allOpen, setAllOpen] = useState(false);
  useEffect(() => {
    setOpen(new Set(doc.sections.slice(0, 3).map((one) => one.id)));
    setAllOpen(false);
  }, [doc]);
  const toggle = (id: string): void => {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const toggleAll = (): void => {
    if (allOpen) setOpen(new Set());
    else setOpen(new Set(doc.sections.map((one) => one.id)));
    setAllOpen((value) => !value);
  };
  const figures = profileFigures(doc.sections);
  const updated = updatedText(doc.updatedAt, locale);
  const count = copy(locale, `${doc.sections.length} 段`, `${doc.sections.length} sections`);
  return createElement('div', { className: 'dsh-invest-detail-profile', 'data-testid': 'stock-detail-profile' },
    createElement('div', { className: 'dsh-invest-detail-profile-head' },
      doc.subtitle === undefined && updated === undefined
        ? null
        : createElement('div', { className: 'dsh-invest-detail-profile-meta' },
          doc.subtitle === undefined ? null : createElement('span', { className: 'dsh-invest-detail-subtitle' }, doc.subtitle),
          updated === undefined ? null : createElement('span', { className: 'dsh-invest-detail-profile-updated' }, updated)),
      figures === undefined
        ? null
        : createElement('div', { className: 'dsh-invest-detail-profile-figures' },
          createElement('div', { className: 'dsh-invest-detail-profile-figures-head' },
            createElement('span', { className: 'dsh-invest-detail-profile-figures-caption' }, figures.title),
            figures.period === undefined
              ? null
              : createElement('span', { className: 'dsh-invest-detail-profile-figures-period' }, figures.period)),
          createElement('div', { className: 'dsh-invest-detail-profile-kpis', 'data-testid': 'stock-detail-profile-kpis' },
            ...figures.items.map((one) => createElement('div', { className: 'dsh-invest-detail-profile-kpi', 'data-testid': 'stock-detail-profile-kpi', key: one.label },
              createElement('span', { className: 'dsh-invest-detail-profile-kpi-label' }, one.label),
              createElement('strong', { className: 'dsh-invest-detail-profile-kpi-value' }, one.value))))),
      createElement('div', { className: 'dsh-invest-detail-profile-tools' },
        createElement('span', { className: 'dsh-invest-detail-profile-count' }, count),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-detail-expand',
          'data-testid': 'stock-detail-expand-all',
          'aria-pressed': allOpen ? 'true' : 'false',
          onClick: toggleAll,
        }, allOpen ? copy(locale, '全部收起', 'Collapse all') : copy(locale, '全部展开', 'Expand all')))),
    ...doc.sections.map((section) => createElement(ProfileSectionView, {
      key: section.id,
      section,
      locale,
      open: open.has(section.id),
      onToggle: () => { toggle(section.id); },
    })),
    ...(doc.warnings ?? []).map((warning, index) => createElement('div', {
      key: `warning-${index}`,
      className: 'dsh-invest-detail-warning',
      'data-testid': 'stock-detail-warning',
      role: 'status',
    },
    warning,
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-detail-retry',
      'data-testid': 'stock-detail-retry',
      onClick: onRetry,
    }, copy(locale, '重试', 'Retry')))));
}

/** 内容区。 */
export function DetailSectionBody(props: {
  readonly tab: DetailSection;
  readonly state: DetailSectionState;
  readonly locale: 'zh' | 'en';
  readonly onRetry: () => void;
  readonly onMore: () => void;
}): ReactNode {
  // 公告与资讯同形状（`NewsFeed`），共用同一个渲染器；只有 section 不同。
  if (props.tab === 'news' || props.tab === 'announcements') return NewsBody(props);
  if (props.tab === 'profile') return ProfileBody(props);
  return null;
}
