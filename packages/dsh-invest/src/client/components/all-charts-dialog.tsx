// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「我的布局」的管理弹窗。
 *
 * 两层：列表回答「我有哪些布局」，详情回答「这一份里有什么」。列表行本身不负责
 * 打开图表 —— 打开是一个明确的动作（行尾 `…` 菜单或详情页底部的「打开布局」），
 * 因为点一行就切走会让人来不及看清那份布局里有什么。
 *
 * 视觉目标：`docs/trading/chart_tabs/my_charts.png` 与 `edit_chart_tab.png`。参考图
 * 里的「分享」与「已发布」属于云端，能力没开时不渲染（点了没反应的入口比没有更糟）；
 * 收藏是**本机偏好**（localStorage），不进 `chart.json`，也不假装是云端数据。
 *
 * 删除仍是两步，并且文案里写明文件会移到回收站 —— 后端确实是搬进 `.trash`。
 *
 * @module dsh-invest/client/components/all-charts-dialog
 */

import {
  ChevronDown,
  ChevronLeft,
  Copy,
  Download,
  FolderOpen,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { Menu, Modal, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives';
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { chartLabelOf, type ChartCapabilities, type ChartSummary } from '../../shared/charts.ts';
import type { ChartDocument } from '../../shared/document.ts';
import { describeError } from '../../shared/errors.ts';
import type { LocaleId } from '../../shared/locale.ts';
import { pluralKey, type Translate } from '../i18n.ts';
import { getShell } from '../shell.ts';
import { formatDate } from '../trading-format.ts';

/** 收藏只存在本机：它回答「我的桌面怎么排」，不是布局文件的一部分。 */
const FAVORITES_KEY = 'dsh-invest.chart-favorites';

/** 列表排序。 */
export type LayoutSort = 'name' | 'updated' | 'created';

/** 排序选项（顺序即下拉顺序，照参考图：名称 / 最近修改 / 创建日期）。 */
const SORTS: readonly LayoutSort[] = ['name', 'updated', 'created'];

/**
 * 收藏的存储键：slug 是工作区里的文件，两个工作区可能有同名布局。
 * 不知道工作区时退回旧键(旧宿主/测试)。
 */
function favoritesKeyOf(workspace: string | undefined): string {
  const path = workspace?.trim() ?? '';
  return path === '' ? FAVORITES_KEY : `${FAVORITES_KEY}:${path}`;
}

/** 读本机收藏；存储被禁用时按空集处理，不让一个偏好挡住整个弹窗。 */
function readFavorites(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

/** 写本机收藏；写不进去只是下次打开少几个星标。 */
function writeFavorites(key: string, slugs: readonly string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(slugs));
  } catch {
    /* 浏览器可能禁用存储：界面仍要能关 */
  }
}

/**
 * 排序（纯函数，便于用一条普通用例钉住顺序）。
 * @param charts - 全部布局。
 * @param sort - 排序字段。
 * @returns 新数组。
 */
export function sortLayouts(
  charts: readonly ChartSummary[],
  sort: LayoutSort,
): ChartSummary[] {
  const byName = (a: ChartSummary, b: ChartSummary): number => a.name.localeCompare(b.name);
  const created = (chart: ChartSummary): number => chart.createdAt ?? chart.updatedAt;
  const list = [...charts];
  if (sort === 'updated') {
    list.sort((a, b) => b.updatedAt - a.updatedAt || byName(a, b));
  } else if (sort === 'created') {
    list.sort((a, b) => created(b) - created(a) || byName(a, b));
  } else {
    list.sort(byName);
  }
  return list;
}

/** 详情里读文档的三态。 */
type Detail =
  | { status: 'loading' }
  | { status: 'ready'; document: ChartDocument }
  | { status: 'failed'; message: string };

/**
 * 从保存的 workspace 里数窗格。
 *
 * `workspace` 在文档里是**不透明字段**（见 `shared/document.ts`），所以这里只读
 * 一个可证形状的 `charts` 数组；认不出就当单窗格 —— 默认值比猜测更诚实。
 * @param document - 已读到的布局文档。
 * @returns 窗格数，至少 1。
 */
export function paneCountOf(document: ChartDocument | undefined): number {
  const workspace = document?.workspace;
  if (typeof workspace !== 'object' || workspace === null) return 1;
  const charts = (workspace as Record<string, unknown>).charts;
  return Array.isArray(charts) && charts.length > 0 ? charts.length : 1;
}

/** 详情页的预览网格列数：1/2/3+ 都落在一个小方阵里。 */
function previewColumns(panes: number): number {
  return Math.min(2, Math.max(1, Math.ceil(Math.sqrt(panes))));
}

/** 入参。 */
export interface AllChartsDialogProps {
  readonly t: Translate;
  readonly charts: readonly ChartSummary[];
  readonly active: string | null;
  readonly locale?: LocaleId;
  /** 本页所属工作区;收藏按它分片(同名 slug 在两个工作区是两份布局)。 */
  readonly workspace?: string;
  /** 云端能力。缺席 = 全关：「已发布」页签不渲染。 */
  readonly capabilities?: ChartCapabilities;
  readonly onOpen: (slug: string) => void;
  readonly onCreate: () => void;
  readonly onDuplicate: (slug: string) => void;
  readonly onRename: (slug: string, name: string) => void;
  readonly onDelete: (slug: string) => void;
  /** 导出原始 chart.json；由页面实现文件读写，弹窗只发起意图。 */
  readonly onExport?: (slug: string) => Promise<void>;
  /**
   * 页面级失败说明。
   *
   * 改名/复制/删除由页面执行，失败时页面只有一条 `role=status` 的提示；弹窗盖在
   * 它上面，所以那条提示必须同时放进弹窗，否则用户点完只觉得「没反应」。
   */
  readonly error?: string | null;
  readonly onClose: () => void;
}

/** 「我的布局」管理弹窗。 */
export function AllChartsDialog(props: AllChartsDialogProps): ReactElement {
  const { t, charts, active } = props;
  const [view, setView] = useState<{ kind: 'list' } | { kind: 'detail'; slug: string }>({ kind: 'list' });
  const [tab, setTab] = useState<'private' | 'published'>('private');
  const [sort, setSort] = useState<LayoutSort>('name');
  const [sortOpen, setSortOpen] = useState(false);
  const [menuSlug, setMenuSlug] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ slug: string; value: string } | null>(null);
  const favoritesKey = favoritesKeyOf(props.workspace);
  const [favorites, setFavorites] = useState<readonly string[]>(() => readFavorites(favoritesKey));
  const [actionError, setActionError] = useState<string | null>(null);
  const shownError = actionError ?? props.error ?? null;
  const [detail, setDetail] = useState<Detail>({ status: 'loading' });
  const [detailAttempt, setDetailAttempt] = useState(0);

  const detailSlug = view.kind === 'detail' ? view.slug : null;
  const current = detailSlug === null ? undefined : charts.find((chart) => chart.slug === detailSlug);

  // 工作区在弹窗打开期间变了(全局面板原地换会话):收藏跟着换到那一份。
  useEffect(() => { setFavorites(readFavorites(favoritesKey)); }, [favoritesKey]);

  useEffect(() => {
    if (detailSlug === null) return;
    let cancelled = false;
    setDetail({ status: 'loading' });
    const shell = getShell();
    /* v8 ignore next -- 弹窗由页面打开，没有壳时页面自己也画不出来 */
    if (shell === undefined) {
      setDetail({ status: 'failed', message: t('layouts.detailFailed') });
      return;
    }
    shell.documentsFor(detailSlug).read().then(
      (record) => { if (!cancelled) setDetail({ status: 'ready', document: record.document }); },
      (failure: unknown) => {
        if (!cancelled) setDetail({ status: 'failed', message: describeError(failure) });
      },
    );
    return () => { cancelled = true; };
  }, [detailSlug, detailAttempt, t]);

  /* 详情对应的图被删掉时退回列表，而不是对着一份不存在的布局继续画。 */
  useEffect(() => {
    if (detailSlug !== null && current === undefined) setView({ kind: 'list' });
  }, [detailSlug, current]);

  const sorted = useMemo(() => sortLayouts(charts, sort), [charts, sort]);

  const toggleFavorite = useCallback((slug: string): void => {
    setFavorites((currentList) => {
      const next = currentList.includes(slug)
        ? currentList.filter((one) => one !== slug)
        : [...currentList, slug];
      writeFavorites(favoritesKey, next);
      return next;
    });
  }, [favoritesKey]);

  const submitRename = (): void => {
    const next = renaming?.value.trim() ?? '';
    const slug = renaming?.slug;
    setRenaming(null);
    // 留空是合法输入：显示名交回 Host，跟随标的名称。
    if (slug !== undefined) props.onRename(slug, next);
  };

  const exportLayout = (slug: string): void => {
    if (props.onExport === undefined) return;
    setActionError(null);
    props.onExport(slug).catch((failure: unknown) => { setActionError(describeError(failure)); });
  };

  const onMenuAction = (slug: string, action: string): void => {
    setMenuSlug(null);
    if (action === 'open') {
      props.onOpen(slug);
    } else if (action === 'rename') {
      const chart = charts.find((one) => one.slug === slug);
      setRenaming({ slug, value: chart === undefined || chart.named === false ? '' : chart.name });
    } else if (action === 'duplicate') {
      props.onDuplicate(slug);
    } else if (action === 'export') {
      exportLayout(slug);
    } else if (action === 'delete') {
      setConfirming(slug);
    }
  };

  const confirmDelete = (): void => {
    const slug = confirming;
    setConfirming(null);
    if (slug === null) return;
    if (detailSlug === slug) setView({ kind: 'list' });
    props.onDelete(slug);
  };

  const isBroken = (slug: string): boolean =>
    charts.find((one) => one.slug === slug)?.broken !== undefined;

  const menuItems = (slug: string): MenuEntry[] => [
    { id: 'open', label: t('chartTabs.open'), icon: <FolderOpen size={14} aria-hidden="true" /> },
    { id: 'rename', label: t('layouts.rename'), icon: <Pencil size={14} aria-hidden="true" /> },
    ...(isBroken(slug)
      ? []
      : [
          { id: 'duplicate', label: t('layouts.duplicate'), icon: <Copy size={14} aria-hidden="true" /> } as const,
          ...(props.onExport === undefined
            ? []
            : [{ id: 'export', label: t('layouts.export'), icon: <Download size={14} aria-hidden="true" /> } as const]),
        ]),
    { type: 'separator' as const, id: 'sep' },
    { id: 'delete', label: t('chartTabs.delete'), icon: <Trash2 size={14} aria-hidden="true" />, danger: true },
  ];

  const close = (): void => { setMenuSlug(null); props.onClose(); };

  const toolbar = (
    <header className="dsh-invest-layouts-head">
      <div className="dsh-invest-layouts-tabs" role="tablist" aria-label={t('workspace.mine')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'private'}
          className="dsh-invest-layouts-tab"
          data-active={tab === 'private'}
          data-modal-autofocus
          onClick={() => { setTab('private'); }}
        >
          {t('layouts.tab.private')}
        </button>
        {props.capabilities?.publish === true ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'published'}
            className="dsh-invest-layouts-tab"
            data-active={tab === 'published'}
            onClick={() => { setTab('published'); }}
          >
            {t('layouts.tab.published')}
          </button>
        ) : null}
      </div>
      <div className="dsh-invest-layouts-tools">
        <button
          type="button"
          className="dsh-invest-layouts-new"
          onClick={() => { close(); props.onCreate(); }}
        >
          <Plus size={14} aria-hidden="true" />
          {t('workspace.new')}
        </button>
        <Menu
          open={sortOpen}
          align="end"
          portal
          selection="fill"
          selectedId={sort}
          items={SORTS.map((value) => ({ id: value, label: t(`layouts.sort.${value}`) }))}
          onSelect={(id) => { setSort(id as LayoutSort); setSortOpen(false); }}
          onClose={() => { setSortOpen(false); }}
          anchor={(
            <button
              type="button"
              className="dsh-invest-layouts-sort"
              aria-haspopup="menu"
              aria-expanded={sortOpen}
              aria-label={t('layouts.sort')}
              title={t('layouts.sort')}
              onClick={() => { setSortOpen((value) => !value); }}
            >
              <span className="dsh-invest-layouts-sort-value">{t(`layouts.sort.${sort}`)}</span>
              <ChevronDown size={12} aria-hidden="true" />
            </button>
          )}
        />
        <button type="button" className="dsh-invest-all-charts-close" aria-label={t('layouts.close')} title={t('layouts.close')} onClick={close}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    </header>
  );

  const confirmBar = confirming === null ? null : (
    <div className="dsh-invest-all-charts-confirm" role="alert">
      <span>{t('chartTabs.deleteConfirm')}</span>
      <button type="button" className="dsh-invest-all-charts-confirmed" onClick={confirmDelete}>
        {t('chartTabs.deleteYes')}
      </button>
      <button type="button" className="dsh-invest-all-charts-cancel" onClick={() => { setConfirming(null); }}>
        {t('chartTabs.importCancel')}
      </button>
    </div>
  );

  if (view.kind === 'detail' && current !== undefined) {
    const panes = detail.status === 'ready' ? paneCountOf(detail.document) : 1;
    const studies = detail.status === 'ready' ? detail.document.studies : [];
    const favorite = favorites.includes(current.slug);
    const columns = previewColumns(panes);
    return (
      <Modal
        open
        headless
        title={t('workspace.mine')}
        onClose={close}
        className="dsh-invest-layouts"
      >
        <header className="dsh-invest-layouts-detail-head">
          <button type="button" className="dsh-invest-layouts-back" onClick={() => { setView({ kind: 'list' }); }}>
            <ChevronLeft size={14} aria-hidden="true" />
            {t('workspace.mine')}
          </button>
          <button type="button" className="dsh-invest-all-charts-close" aria-label={t('layouts.close')} title={t('layouts.close')} onClick={close}>
            <X size={15} aria-hidden="true" />
          </button>
        </header>
        <div className="dsh-invest-layouts-detail">
          <div
            className="dsh-invest-layouts-preview"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            aria-hidden="true"
          >
            {Array.from({ length: panes }, (_value, index) => (
              <span className="dsh-invest-layouts-pane" key={index}>
                <span className="dsh-invest-layouts-pane-index">{index + 1}</span>
                <span className="dsh-invest-layouts-pane-symbol">{chartLabelOf(current)}</span>
                <span className="dsh-invest-layouts-pane-timeframe">{current.timeframe}</span>
              </span>
            ))}
          </div>

          <div className="dsh-invest-layouts-detail-title">
            {renaming?.slug === current.slug ? (
              <div className="dsh-invest-layouts-rename">
                <input
                  className="dsh-invest-all-charts-rename-input"
                  aria-label={t('chartTabs.rename')}
                  placeholder={t('chartTabs.renamePlaceholder')}
                  value={renaming.value}
                  autoFocus
                  onChange={(event) => setRenaming({ slug: current.slug, value: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') submitRename();
                    if (event.key === 'Escape') setRenaming(null);
                  }}
                />
                <button type="button" className="dsh-invest-layouts-text-button" onClick={submitRename}>
                  {t('layouts.save')}
                </button>
                <button type="button" className="dsh-invest-layouts-text-button" onClick={() => { setRenaming(null); }}>
                  {t('chartTabs.importCancel')}
                </button>
              </div>
            ) : (
              <>
                <h2>{current.name}</h2>
                {current.slug === active ? (
                  <span className="dsh-invest-layouts-badge" data-tone="active">{t('layouts.active')}</span>
                ) : null}
                <span className="dsh-invest-layouts-badge" data-tone="private">
                  <Lock size={11} aria-hidden="true" />
                  {t('layouts.private')}
                </span>
                {current.broken === undefined ? null : (
                  <span className="dsh-invest-layouts-badge" data-tone="warn">{t('chartTabs.broken')}</span>
                )}
                <div className="dsh-invest-layouts-detail-actions">
                  <button
                    type="button"
                    className="dsh-invest-layouts-icon-button"
                    aria-pressed={favorite}
                    aria-label={favorite ? t('layouts.unfavorite') : t('layouts.favorite')}
                    title={favorite ? t('layouts.unfavorite') : t('layouts.favorite')}
                    onClick={() => { toggleFavorite(current.slug); }}
                  >
                    <Star size={15} aria-hidden="true" fill={favorite ? 'currentColor' : 'none'} />
                  </button>
                  <button
                    type="button"
                    className="dsh-invest-layouts-icon-button"
                    aria-label={t('chartTabs.rename')}
                    title={t('chartTabs.rename')}
                    onClick={() => { setRenaming({ slug: current.slug, value: current.name }); }}
                  >
                    <Pencil size={15} aria-hidden="true" />
                  </button>
                  {current.broken === undefined ? (
                    <>
                      <button
                        type="button"
                        className="dsh-invest-layouts-icon-button"
                        aria-label={t('layouts.duplicate')}
                        title={t('layouts.duplicate')}
                        onClick={() => { props.onDuplicate(current.slug); }}
                      >
                        <Copy size={15} aria-hidden="true" />
                      </button>
                      {props.onExport === undefined ? null : (
                        <button
                          type="button"
                          className="dsh-invest-layouts-icon-button"
                          aria-label={t('layouts.export')}
                          title={t('layouts.export')}
                          onClick={() => { exportLayout(current.slug); }}
                        >
                          <Download size={15} aria-hidden="true" />
                        </button>
                      )}
                    </>
                  ) : null}
                </div>
              </>
            )}
          </div>

          <p className="dsh-invest-layouts-detail-meta">
            {t(pluralKey('layouts.meta', panes), { count: panes, date: formatDate(current.updatedAt, props.locale) })}
          </p>
          <p className="dsh-invest-layouts-hint">{t('layouts.detailNote')}</p>

          <div className="dsh-invest-layouts-columns">
            <section className="dsh-invest-layouts-section">
              <h3>{t('layouts.layoutSection')}</h3>
              <div className="dsh-invest-layouts-pane-picker" aria-label={t('layouts.layoutSection')}>
                {Array.from({ length: panes }, (_value, index) => (
                  <span className="dsh-invest-layouts-pane-chip" key={index}>{index + 1}</span>
                ))}
              </div>
              <p className="dsh-invest-layouts-hint">{t('layouts.paneHint')}</p>
            </section>
            <section className="dsh-invest-layouts-section">
              <h3>{t('layouts.indicatorSection')}</h3>
              {detail.status === 'loading' ? (
                <p className="dsh-invest-layouts-hint" role="status">{t('layouts.detailLoading')}</p>
              ) : detail.status === 'failed' ? (
                <div className="dsh-invest-layouts-detail-error" role="alert">
                  <span>{detail.message}</span>
                  <button
                    type="button"
                    className="dsh-invest-layouts-text-button"
                    onClick={() => { setDetailAttempt((value) => value + 1); }}
                  >
                    {t('chartTabs.retry')}
                  </button>
                </div>
              ) : studies.length === 0 ? (
                <p className="dsh-invest-layouts-hint">{t('layouts.noIndicators')}</p>
              ) : (
                <ul className="dsh-invest-layouts-indicators">
                  {studies.map((study, index) => (
                    <li className="dsh-invest-layouts-indicator" key={study.id}>
                      <span className="dsh-invest-layouts-indicator-index">{index + 1}</span>
                      <span className="dsh-invest-layouts-indicator-name">{study.title}</span>
                      <span className="dsh-invest-layouts-indicator-meta">
                        {study.nativeType ?? study.language}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
        {shownError === null ? null : <p className="dsh-invest-layouts-error" role="alert">{shownError}</p>}
        {confirmBar}
        <footer className="dsh-invest-layouts-foot">
          <button
            type="button"
            className="dsh-invest-all-charts-delete"
            onClick={() => { setConfirming(current.slug); }}
          >
            <Trash2 size={13} aria-hidden="true" />
            {t('chartTabs.delete')}
          </button>
          <button type="button" className="dsh-invest-layouts-open" onClick={() => { props.onOpen(current.slug); }}>
            <FolderOpen size={13} aria-hidden="true" />
            {t('layouts.openLayout')}
          </button>
        </footer>
      </Modal>
    );
  }

  return (
    <Modal
      open
      headless
      title={t('workspace.mine')}
      onClose={close}
      className="dsh-invest-layouts"
    >
      {toolbar}
      {tab === 'published' ? (
        <div className="dsh-invest-layouts-empty" role="status">{t('layouts.publishedEmpty')}</div>
      ) : (
        <>
          <p className="dsh-invest-layouts-note">{t('layouts.note')}</p>
          {shownError === null ? null : <p className="dsh-invest-layouts-error" role="alert">{shownError}</p>}
          <div className="dsh-invest-layouts-list">
            {sorted.map((chart) => {
              const favorite = favorites.includes(chart.slug);
              return (
                <div
                  className="dsh-invest-all-charts-row"
                  data-slug={chart.slug}
                  data-active={chart.slug === active}
                  key={chart.slug}
                >
                  {renaming?.slug === chart.slug ? (
                    <div className="dsh-invest-layouts-rename">
                      <input
                        className="dsh-invest-all-charts-rename-input"
                        aria-label={t('chartTabs.rename')}
                        placeholder={t('chartTabs.renamePlaceholder')}
                        value={renaming.value}
                        autoFocus
                        onChange={(event) => setRenaming({ slug: chart.slug, value: event.target.value })}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') submitRename();
                          if (event.key === 'Escape') setRenaming(null);
                        }}
                      />
                      <button type="button" className="dsh-invest-layouts-text-button" onClick={submitRename}>
                        {t('layouts.save')}
                      </button>
                      <button type="button" className="dsh-invest-layouts-text-button" onClick={() => { setRenaming(null); }}>
                        {t('chartTabs.importCancel')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="dsh-invest-layouts-row-main"
                      onClick={() => { setView({ kind: 'detail', slug: chart.slug }); }}
                    >
                      <span className="dsh-invest-layouts-row-name">{chart.name}</span>
                      {chart.slug === active ? (
                        <span className="dsh-invest-layouts-badge" data-tone="active">{t('layouts.active')}</span>
                      ) : null}
                      {chart.broken === undefined ? null : (
                        <span className="dsh-invest-layouts-badge" data-tone="warn">{t('chartTabs.broken')}</span>
                      )}
                      <span className="dsh-invest-layouts-row-date">{formatDate(chart.updatedAt, props.locale)}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="dsh-invest-layouts-star"
                    aria-pressed={favorite}
                    aria-label={favorite ? t('layouts.unfavorite') : t('layouts.favorite')}
                    title={favorite ? t('layouts.unfavorite') : t('layouts.favorite')}
                    onClick={() => { toggleFavorite(chart.slug); }}
                  >
                    <Star size={14} aria-hidden="true" fill={favorite ? 'currentColor' : 'none'} />
                  </button>
                  <Menu
                    open={menuSlug === chart.slug}
                    align="end"
                    portal
                    items={menuItems(chart.slug)}
                    onSelect={(id) => { onMenuAction(chart.slug, id); }}
                    onClose={() => { setMenuSlug(null); }}
                    anchor={(
                      <button
                        type="button"
                        className="dsh-invest-layouts-more"
                        aria-label={t('layouts.more')}
                        title={t('layouts.more')}
                        aria-haspopup="menu"
                        aria-expanded={menuSlug === chart.slug}
                        onClick={() => { setMenuSlug((value) => (value === chart.slug ? null : chart.slug)); }}
                      >
                        <MoreHorizontal size={15} aria-hidden="true" />
                      </button>
                    )}
                  />
                </div>
              );
            })}
            {sorted.length === 0 ? (
              <div className="dsh-invest-layouts-empty" role="status">
                <span>{t('layouts.empty')}</span>
                <button
                  type="button"
                  className="dsh-invest-layouts-text-button"
                  onClick={() => { close(); props.onCreate(); }}
                >
                  {t('workspace.new')}
                </button>
              </div>
            ) : null}
          </div>
        </>
      )}
      {confirmBar}
    </Modal>
  );
}
