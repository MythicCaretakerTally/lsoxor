// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 「热榜」页：二级类目 tablist + 类目内榜单 chips + 通用面板。
 *
 * 所有类目面板都挂载（非当前类目 `hidden`），但只有当前类目选中的那条榜在
 * 页面活跃时订阅；首页 tab 不活跃或类目不可见都不订阅。
 *
 * @module dsh-invest-home/client/rankings/page
 */

import type { HomeOpenTarget } from '../../shared/cards.ts';
import {
  createElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import { TabList } from 'dsh-invest-ui-primitives';
import { dictTranslate } from '../dict.ts';
import { type DictKey } from '../i18nZh.ts';
import { useSlotEntries } from '../slots.ts';
import type { SlotsLike } from '../types.ts';
import { HOME_RANKINGS_SLOT } from '../constants.ts';
import { localizedText } from './format.ts';
import { RankingPanel } from './panel.tsx';
import { readRankingCategories, type RankingCategory } from './read.ts';
import { useRankingViews } from './views.ts';
import {
  readRankingDisplayPrefs,
  visibleRankingCategories,
  writeRankingDisplayPrefs,
  type RankingDisplayPrefs,
} from './prefs.ts';
import { RankingSettings } from './settings.tsx';
import type { RankingContribution } from './read.ts';

/** 页面 props。 */
export interface RankingPageProps {
  readonly slots?: SlotsLike;
  readonly data?: InvestDataApi;
  /** 首页「热榜」tab 是否活跃。 */
  readonly active: boolean;
  readonly locale?: string;
  readonly openInstrument: (target: HomeOpenTarget, template?: string, name?: string) => void;
}

/** 一个类目的面板（chips + 当前榜）。 */
function CategoryPanel(props: {
  readonly category: RankingCategory;
  readonly active: boolean;
  readonly pageActive: boolean;
  readonly locale?: string;
  readonly data?: InvestDataApi;
  readonly openInstrument: (target: HomeOpenTarget, template?: string, name?: string) => void;
  readonly t: (key: DictKey, params?: Record<string, string | number>) => string;
}): ReactElement {
  const { category, active, pageActive, locale, data, openInstrument, t } = props;
  const [selected, setSelected] = useState<string | undefined>(category.rankings[0]?.entry.id);
  useEffect(() => {
    if (category.rankings.some((one) => one.entry.id === selected)) return;
    setSelected(category.rankings[0]?.entry.id);
  }, [category, selected]);
  const ranking = category.rankings.find((one) => one.entry.id === selected)
    ?? category.rankings[0];
  if (ranking === undefined) return createElement('div', null);
  const chips = category.rankings.length > 1
    ? createElement('div', {
      className: 'dsh-invest-home-ranking-chips',
      role: 'group',
      'aria-label': t('ranking.chips'),
    }, category.rankings.map((one: RankingContribution) => createElement('button', {
      key: one.entry.id,
      type: 'button',
      className: 'dsh-invest-home-ranking-chip',
      'aria-pressed': one.entry.id === ranking.entry.id,
      onClick: () => { setSelected(one.entry.id); },
    }, localizedText(locale, one.entry.label))))
    : null;
  return createElement('div', { className: 'dsh-invest-home-ranking-category' },
    chips,
    createElement(RankingPanel, {
      key: ranking.entry.id,
      entry: ranking.entry,
      component: ranking.component,
      pageActive,
      categoryActive: active,
      ...(ranking.view === undefined ? {} : { view: ranking.view }),
      ...(locale === undefined ? {} : { locale }),
      ...(data === undefined ? {} : { data }),
      openInstrument,
    }));
}

/** 设置按钮的齿轮图标；按钮本身只靠 aria-label / title 说明用途。 */
function SettingsIcon(): ReactElement {
  return createElement('svg', {
    viewBox: '0 0 24 24',
    width: 14,
    height: 14,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round',
    'aria-hidden': 'true',
  },
  createElement('path', { d: 'M4 6h16M4 12h16M4 18h16' }),
  createElement('circle', { cx: 9, cy: 6, r: 2 }),
  createElement('circle', { cx: 15, cy: 12, r: 2 }),
  createElement('circle', { cx: 8, cy: 18, r: 2 }));
}

/** 热榜页。 */
export function RankingPage(props: RankingPageProps): ReactElement {
  const { slots, data, active, locale, openInstrument } = props;
  const base = useId().replace(/:/g, '');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const t = dictTranslate(locale);
  const entries = useSlotEntries(slots, HOME_RANKINGS_SLOT);
  const views = useRankingViews(data, active);
  const allCategories = useMemo(() => readRankingCategories(entries, views, (message) => {
    console.warn(`[dsh-invest-home] ${message}`);
  }), [entries, views]);
  const [prefs, setPrefs] = useState<RankingDisplayPrefs>(readRankingDisplayPrefs);
  const categories = useMemo(
    () => visibleRankingCategories(allCategories, prefs),
    [allCategories, prefs],
  );
  const [activeId, setActiveId] = useState<string | undefined>(categories[0]?.id);
  const [mounted, setMounted] = useState<ReadonlySet<string>>(() => new Set());
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    if (categories.some((one) => one.id === activeId)) return;
    setActiveId(categories[0]?.id);
  }, [categories, activeId]);
  useEffect(() => {
    if (activeId === undefined) return;
    setMounted((current) => (current.has(activeId) ? current : new Set(current).add(activeId)));
  }, [activeId]);

  const updatePrefs = (next: RankingDisplayPrefs): void => {
    setPrefs(next);
    writeRankingDisplayPrefs(next);
  };

  if (allCategories.length === 0) {
    return createElement('div', { className: 'dsh-invest-home-ranking', 'data-testid': 'ranking-page' },
      createElement('div', { className: 'dsh-invest-home-ranking-empty', role: 'status' },
        t('ranking.empty')));
  }

  const settingsButton = createElement('button', {
    type: 'button',
    className: 'dsh-invest-home-ranking-settings-button',
    'aria-label': t('ranking.settings.open'),
    title: t('ranking.settings.open'),
    onClick: () => { setSettingsOpen(true); },
  }, createElement(SettingsIcon));

  if (categories.length === 0) {
    return createElement('div', {
      ref: rootRef,
      className: 'dsh-invest-home-ranking',
      'data-testid': 'ranking-page',
    },
    createElement('div', { className: 'dsh-invest-home-ranking-cats-row' }, settingsButton),
    createElement('div', { className: 'dsh-invest-home-ranking-all-hidden', role: 'status' },
      t('ranking.allHidden')),
    settingsOpen
      ? createElement(RankingSettings, {
        categories: allCategories,
        prefs,
        onChange: updatePrefs,
        onClose: () => { setSettingsOpen(false); },
        ...(locale === undefined ? {} : { locale }),
        t,
      })
      : null);
  }

  const current = categories.find((one) => one.id === activeId) ?? categories[0]!;
  const select = (id: string): void => {
    setActiveId(id);
    const root = rootRef.current?.closest('.dsh-invest-home-root');
    if (root instanceof HTMLElement) root.scrollTop = 0;
  };
  const idOf = (index: number): string => `${base}-cat-${index}`;
  const panelIdOf = (index: number): string => `${base}-panel-${index}`;

  return createElement('div', {
    ref: rootRef,
    className: 'dsh-invest-home-ranking',
    'data-testid': 'ranking-page',
  },
  createElement('div', { className: 'dsh-invest-home-ranking-cats-row' },
    categories.length > 1
      ? createElement(TabList, {
        items: categories.map((one) => ({ value: one.id, label: localizedText(locale, one.label) })),
        value: current.id,
        onValueChange: select,
        label: t('ranking.categories'),
        idOf: (_value: string, index: number) => idOf(index),
        panelIdOf: (_value: string, index: number) => panelIdOf(index),
        className: 'dsh-invest-home-ranking-cats',
        itemClassName: 'dsh-invest-home-ranking-cat',
      })
      : null,
    settingsButton),
  categories.map((category, index) => {
    const isActive = category.id === current.id;
    const isMounted = isActive || mounted.has(category.id);
    return createElement('div', {
      key: category.id,
      id: panelIdOf(index),
      role: 'tabpanel',
      ...(categories.length > 1 ? { 'aria-labelledby': idOf(index) } : {}),
      className: 'dsh-invest-home-ranking-catpanel',
      hidden: !isActive,
    }, isMounted
      ? createElement(CategoryPanel, {
        category,
        active: isActive,
        pageActive: active,
        ...(locale === undefined ? {} : { locale }),
        ...(data === undefined ? {} : { data }),
        openInstrument,
        t,
      })
      : null);
  }),
  settingsOpen
    ? createElement(RankingSettings, {
      categories: allCategories,
      prefs,
      onChange: updatePrefs,
      onClose: () => { setSettingsOpen(false); },
      ...(locale === undefined ? {} : { locale }),
      t,
    })
    : null);
}
