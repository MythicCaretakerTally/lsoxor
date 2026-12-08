/**
 * 布局菜单（视觉目标：`docs/openchart/charts.png` 的下拉）。
 *
 * 结构照参考图：搜索 → 「已打开的标签页」→ 新建 / 复制 / 改名 / 我的全部布局 /
 * 导入 / 探索。**不抄**参考图里的 `. ` 快捷键提示 —— 我们没有那个快捷键，画一个
 * 按不动的提示就是在骗人。
 *
 * 「我的全部布局」与「导入」只在宿主给了回调时才出现：多图的第一天它们还没接线，
 * 与其放一个点了没反应的入口，不如先没有。
 *
 * @module dsh-invest/client/components/charts-menu
 */

import { ChevronRight, Compass, Copy, List, Pencil, Plus, Search, Upload, UploadCloud } from 'lucide-react';
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { chartLabelOf, type ChartCapabilities, type ChartSummary } from '../../shared/charts.ts';
import type { Translate } from '../i18n.ts';
import { avatarInitialOf, avatarToneOf, markGlyphSize, markOfChart, tickerOfChart } from './chart-avatar.ts';

/** 入参。 */
export interface ChartsMenuProps {
  readonly t: Translate;
  /** 已打开的图（顺序即 tab 顺序）。 */
  readonly open: readonly ChartSummary[];
  readonly active: string | null;
  readonly onSelect: (slug: string) => void;
  readonly onCreate: () => void;
  readonly onDuplicate: () => void;
  /** 请求页面打开改名弹窗（弹窗与保存都归页面所有）。 */
  readonly onRename: (slug: string, name: string) => void;
  readonly onExplore: () => void;
  readonly onClose: () => void;
  readonly onAll?: () => void;
  readonly onImport?: () => void;
  /**
   * 云端能力。缺席 = 全关：探索/发布这两个入口**不渲染**。
   *
   * `onPublish` 是留给未来云端发布流程的接口；今天没人传，能力也是关的，所以
   * 不会出现一个点了没反应的入口。
   */
  readonly capabilities?: ChartCapabilities;
  readonly onPublish?: () => void;
}

/** 能力缺席时按全关处理。 */
const NO_CLOUD: ChartCapabilities = { explore: false, publish: false };

/** 布局菜单。 */
export function ChartsMenu(props: ChartsMenuProps): ReactElement {
  const { t, open, active } = props;
  const cloud = props.capabilities ?? NO_CLOUD;
  const [query, setQuery] = useState('');
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') props.onClose();
    };
    const onPointerDown = (event: Event): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popoverRef.current?.contains(target) === true) return;
      if (target instanceof Element && target.closest('.dsh-invest-chart-tabs') !== null) return;
      props.onClose();
    };
    const onSlash = (event: KeyboardEvent): void => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (event.key !== '/') return;
      event.preventDefault();
      popoverRef.current?.querySelector<HTMLInputElement>('.dsh-invest-workspace-search-input')?.focus();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('keydown', onSlash);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('keydown', onSlash);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [props]);

  const needle = query.trim().toLowerCase();
  const visible = needle === ''
    ? open
    : open.filter((chart) => `${chart.name} ${chartLabelOf(chart)}`.toLowerCase().includes(needle));

  /** 当前图；没有当前图或它读不出来时，「复制 / 改名」都是点了没反应的空入口。 */
  const current = active === null ? undefined : open.find((chart) => chart.slug === active);
  const canEditCurrent = current !== undefined && current.broken === undefined;

  const startRename = (): void => {
    if (current === undefined || current.broken !== undefined) return;
    props.onRename(current.slug, current.named === false ? '' : current.name);
  };

  return (
    <MenuSurface
      className="dsh-invest-workspace-popover"
      role="dialog"
      aria-label={t('chartTabs.menu')}
      ref={popoverRef}
    >
      <label className="dsh-invest-workspace-search">
        <Search size={15} aria-hidden="true" />
        <input
          type="search"
          className="dsh-invest-workspace-search-input"
          placeholder={t('workspace.search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoFocus
        />
        <kbd className="dsh-invest-workspace-kbd" aria-hidden="true">/</kbd>
      </label>
      <div className="dsh-invest-workspace-label">{t('chartTabs.openTabs')}</div>
      <div className="dsh-invest-workspace-list">
        {visible.map((chart) => {
          const mark = markOfChart(chart);
          return (
            <div
              key={chart.slug}
              role="button"
              tabIndex={0}
              className="dsh-invest-workspace-row"
              data-active={chart.slug === active}
              data-slug={chart.slug}
              onClick={() => props.onSelect(chart.slug)}
              onKeyDown={(event) => { if (event.key === 'Enter') props.onSelect(chart.slug); }}
            >
              <button type="button" className="dsh-invest-workspace-item">
                <span
                  className={mark === undefined
                    ? 'dsh-invest-workspace-avatar'
                    : `dsh-invest-workspace-avatar dsh-invest-asset-mark mark-${mark.key}`}
                  {...(mark === undefined ? { 'data-tone': avatarToneOf(chart.instrument?.ticker ?? chart.slug) } : {})}
                  {...(mark === undefined ? {} : { style: { fontSize: markGlyphSize(20, mark.label) } })}
                  aria-hidden="true"
                >
                  {mark?.label ?? avatarInitialOf(chart)}
                </span>
                <span className="dsh-invest-workspace-name">{chart.name}</span>
                <span className="dsh-invest-workspace-date">
                  {chart.name === tickerOfChart(chart)
                    ? chart.timeframe
                    : `${tickerOfChart(chart)} · ${chart.timeframe}`}
                </span>
              </button>
            </div>
          );
        })}
        {visible.length === 0 ? <div className="dsh-invest-workspace-empty">{t('chartTabs.noMatch')}</div> : null}
      </div>
      <button type="button" className="dsh-invest-workspace-item" data-role="new" onClick={props.onCreate}>
        <Plus size={14} aria-hidden="true" />
        {t('workspace.new')}
      </button>
      <button
        type="button"
        className="dsh-invest-workspace-item"
        data-role="duplicate"
        disabled={!canEditCurrent}
        onClick={props.onDuplicate}
      >
        <Copy size={14} aria-hidden="true" />
        {t('chartTabs.duplicate')}
      </button>
      <button
        type="button"
        className="dsh-invest-workspace-item"
        data-role="rename"
        disabled={!canEditCurrent}
        onClick={startRename}
      >
        <Pencil size={14} aria-hidden="true" />
        {t('chartTabs.rename')}
      </button>
      {props.onAll === undefined ? null : (
        <button type="button" className="dsh-invest-workspace-item" data-role="all" onClick={props.onAll}>
          <List size={14} aria-hidden="true" />
          {t('workspace.mine')}
        </button>
      )}
      {props.onImport === undefined ? null : (
        <button type="button" className="dsh-invest-workspace-item" data-role="import" onClick={props.onImport}>
          <Upload size={12} aria-hidden="true" />
          {t('chartTabs.import')}
        </button>
      )}
      {cloud.publish && props.onPublish !== undefined ? (
        <button type="button" className="dsh-invest-workspace-item" data-role="publish" onClick={props.onPublish}>
          <UploadCloud size={14} aria-hidden="true" />
          {t('chartTabs.publish')}
        </button>
      ) : null}
      {cloud.explore ? (
        <button type="button" className="dsh-invest-workspace-item" data-role="explore" onClick={props.onExplore}>
          <Compass size={14} aria-hidden="true" />
          {t('workspace.explore')}
          <ChevronRight size={13} className="dsh-invest-workspace-chevron" aria-hidden="true" />
        </button>
      ) : null}
    </MenuSurface>
  );
}
