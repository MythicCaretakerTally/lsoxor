/**
 * 标签页宿主：一份 `chart.json` = 一个 tab = 一个 Vela workspace。
 *
 * 三件事只在这里发生：
 *  · **一次只活一张 Vela** —— 只渲染当前 slug 的 `ChartPage`（`key={slug}`）；
 *  · **切之前先落盘** —— `switchToChart` 先 flush 再改 active，超时仍然切但要说出来；
 *  · **关 tab 不删文件** —— `×` 只把它从 open 里拿掉，删除只走「我的全部布局」。
 *
 * @module dsh-invest/client/components/chart-tabs-page
 */

import { Copy, PanelLeftClose, PanelRightClose, Pencil, Settings as SettingsIcon, Trash2, X, XCircle, XSquare } from 'lucide-react';
import { Button, Menu, Modal, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { openedCharts, type ChartsList } from '../../shared/charts.ts';
import { describeError } from '../../shared/errors.ts';
import type { LocaleId } from '../../shared/locale.ts';
import type { Translate } from '../i18n.ts';
import { getShell } from '../shell.ts';
import { identityOf } from '../session.ts';
import { subscribeChartActivation, takePendingChartActivation } from '../invest/chart-activation.ts';
import { OPEN_CHART_SETTINGS_EVENT } from '../chart/extensions.ts';
import { ChartPage } from './chart-page.tsx';
import { ChartsTabStrip } from './charts-tab-strip.tsx';
import { ChartsMenu } from './charts-menu.tsx';
import { ImportChartDialog } from './import-chart-dialog.tsx';
import { AllChartsDialog } from './all-charts-dialog.tsx';

/** 页面入参（与其它路径页面同形，slug 由页面自己持有）。 */
export interface ChartTabsPageProps {
  readonly t: Translate;
  readonly locale?: LocaleId;
  /**
   * 本页所属的 agent session 与工作区（`ShellBody` 按宿主给的值传下来）。
   *
   * 图库列表与图表文档都按这两个值分桶（见 `shell.bootstrap`）:右栏正文在切
   * 会话时可能原地复用,不跟着它重读,屏上就会留着上一个会话的标签条。
   */
  readonly sessionId?: string;
  readonly workspace?: string;
}

/** 切 tab 的顺序契约。抽成纯函数是为了让「先 flush」能被一条普通用例钉住。 */
export interface SwitchDeps {
  flush?: () => Promise<void>;
  activate: (slug: string) => Promise<void>;
  onFlushTimeout: () => void;
  timeoutMs: number;
}

/**
 * 切换：等当前图的写入排空，再改 active。
 * @param deps - flush / activate / 超时回调。
 * @param slug - 目标图。
 */
export async function switchToChart(deps: SwitchDeps, slug: string): Promise<void> {
  let timedOut = false;
  const pending = deps.flush?.() ?? Promise.resolve();
  // flush 之后可能才 reject（超时先到）：挂个空 catch，别让它变成未处理拒绝。
  const guarded = pending.catch(() => { /* 失败由页面自己的提示回答 */ });
  await Promise.race([
    guarded,
    new Promise<void>((resolve) => {
      setTimeout(() => { timedOut = true; resolve(); }, deps.timeoutMs);
    }),
  ]);
  if (timedOut) deps.onFlushTimeout();
  await deps.activate(slug);
}

/** 默认的 flush 等待上限（与页面卸载路径一致）。 */
const FLUSH_TIMEOUT_MS = 1000;

/**
 * 一次列表读取,连同它属于哪个 agent session。
 *
 * 宿主切会话时旧状态还在;会话对不上就一律不画,不能把上一个会话的列表当成
 * 新会话「还没读到」之前的内容显示出来。
 */
interface LoadedCharts {
  readonly identity: string;
  readonly list: ChartsList;
}

/** 一次失败,连同它发生在哪个 agent session。 */
interface ChartsFailure {
  readonly identity: string;
  readonly message: string;
}

/** 右键菜单的落点与来源。 */
interface TabMenuState {
  readonly slug: string;
  readonly point: { readonly x: number; readonly y: number };
  /** 键盘唤起：菜单拿初始焦点，关闭/选中后把焦点还给 tab。 */
  readonly keyboard: boolean;
}

/** 标签页宿主。 */
export function ChartTabsPage(props: ChartTabsPageProps): ReactElement {
  const { t } = props;
  /** 这一屏的列表属于哪个请求身份(会话 + 工作区);变了就重读。 */
  const identity = identityOf(props.sessionId, props.workspace);
  const [loaded, setLoaded] = useState<LoadedCharts | null>(null);
  const [failure, setFailure] = useState<ChartsFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tabMenu, setTabMenu] = useState<TabMenuState | null>(null);
  const [renaming, setRenaming] = useState<{ slug: string; value: string } | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [allOpen, setAllOpen] = useState(false);
  const flushRef = useRef<(() => Promise<void>) | undefined>(undefined);
  /*
   * 导航条浮层发来的切图请求。浮层与图表页是两棵子树，请求可能在列表到达前
   * 就到了；先记下，等列表能解释 slug 之后再走与标签条相同的切换路径。
   */
  const pendingActivation = useRef<string | null>(null);
  const listRef = useRef<ChartsList | null>(null);
  const selectRef = useRef<(slug: string) => void>(() => { /* 挂载后才有效 */ });
  /*
   * 改名弹窗打开时把旧名字整段选中：直接敲字就是替换。输入框自己的
   * `data-modal-autofocus` 只负责聚焦，不会选文本。
   */
  const renameOpen = renaming !== null;
  useEffect(() => {
    if (!renameOpen) return;
    const input = renameInputRef.current;
    input?.focus();
    input?.select();
  }, [renameOpen]);

  const list = loaded !== null && loaded.identity === identity ? loaded.list : null;
  const error = failure !== null && failure.identity === identity ? failure.message : null;
  /** 丢弃比这一次更早的读取结果:同一会话下的乱序响应也不该盖掉新结果。 */
  const loadSeq = useRef(0);
  const bootstrapped = useRef(false);
  const reload = useCallback(async (): Promise<void> => {
    const shell = getShell();
    /* v8 ignore next -- 没有壳时页面自己也不渲染 */
    if (shell === undefined) return;
    const owner = identity;
    const seq = ++loadSeq.current;
    try {
      if (!bootstrapped.current) {
        bootstrapped.current = true;
        const boot = await shell.bootstrap();
        if (seq !== loadSeq.current) return;
        if (boot?.charts !== undefined) {
          setLoaded({ identity: owner, list: boot.charts });
          setFailure(null);
          return;
        }
      }
      const next = await shell.charts.list();
      if (seq !== loadSeq.current) return;
      setLoaded({ identity: owner, list: next });
      setFailure(null);
    } catch (caught) {
      if (seq !== loadSeq.current) return;
      setFailure({ identity: owner, message: describeError(caught) });
    }
  }, [identity]);

  /*
   * 会话变了就重来:上一个会话的首帧聚合与列表都不能再画。首次挂载也走这一条
   * (与原来「挂载后读一次」相同的时序)。
   */
  useEffect(() => {
    bootstrapped.current = false;
    void reload();
  }, [identity, reload]);

  /**
   * 重取摘要，但保留本地已经切好的 open/active。
   *
   * 显示名由 Host 按文档里的标的重算（还会做同名去重）；图表页换标的后必须再取一次，
   * 否则标签上会一直挂着上一个标的的名字，直到刷新页面。这里不把索引写回去 ——
   * 切换可能正在写，摘要刷新不该跟它抢 active。
   */
  const refreshSummaries = useCallback(async (): Promise<void> => {
    const shell = getShell();
    if (shell === undefined) return;
    const owner = identity;
    try {
      const next = await shell.charts.list();
      setLoaded((current) => (current === null || current.identity !== owner
        ? { identity: owner, list: next }
        : { identity: owner, list: { ...next, open: current.list.open, active: current.list.active } }));
    } catch {
      // 名字刷新失败不该盖掉已经画出来的标签；下一次列表请求会纠正。
    }
  }, [identity]);

  const onMarketPersisted = useCallback((): void => {
    void refreshSummaries();
  }, [refreshSummaries]);

  useEffect(() => {
    listRef.current = list;
  }, [list]);

  useEffect(() => subscribeChartActivation((slug) => {
    if (listRef.current === null) {
      pendingActivation.current = slug;
      return;
    }
    selectRef.current(slug);
  }), []);

  const open = list?.open ?? [];
  const active = list?.active !== null && list?.active !== undefined && open.includes(list.active)
    ? list.active
    : open[0] ?? null;
  const openCharts = list === null ? [] : openedCharts(list);

  /** 把 open/active 写回宿主；界面已经先动了，索引丢一次只影响下次打开。 */
  const persist = useCallback(async (nextActive: string | null, nextOpen: string[]): Promise<void> => {
    const shell = getShell();
    if (shell === undefined) return;
    setLoaded((current) => (current === null
      ? current
      : { identity: current.identity, list: { ...current.list, active: nextActive, open: nextOpen } }));
    try {
      await shell.charts.setActive({ active: nextActive, open: nextOpen });
    } catch (failure) {
      setNotice(describeError(failure));
    }
  }, []);

  const activate = useCallback(async (slug: string): Promise<void> => {
    await persist(slug, open.includes(slug) ? open : [...open, slug]);
  }, [open, persist]);

  const onSelect = useCallback((slug: string): void => {
    if (slug === active) return;
    void switchToChart({
      ...(flushRef.current === undefined ? {} : { flush: flushRef.current }),
      activate,
      onFlushTimeout: () => setNotice(t('chartTabs.flushTimeout')),
      timeoutMs: FLUSH_TIMEOUT_MS,
    }, slug);
  }, [activate, active, t]);

  useEffect(() => {
    selectRef.current = (slug) => { onSelect(slug); };
  }, [onSelect]);

  /*
   * 列表刚到达时消费两类请求：页面挂载前记在模块里的，以及挂载后、列表还没
   * 到时暂存在本地的。只切列表里真的有的 slug，避免一个已经删掉的标签把页面
   * 带到空状态。
   */
  useEffect(() => {
    if (list === null) return;
    // 本地暂存与模块暂存只会有一边有值；两边都取走，别留给下一次列表变化。
    const queued = takePendingChartActivation();
    const slug = pendingActivation.current ?? queued;
    if (slug === null || slug === undefined) return;
    pendingActivation.current = null;
    if (list.charts.some((chart) => chart.slug === slug)) onSelect(slug);
  }, [list, onSelect]);

  const onClose = useCallback((slug: string): void => {
    const index = open.indexOf(slug);
    /* v8 ignore next -- 关 tab 只由标签条发起，slug 必然在 open 里 */
    if (index < 0) return;
    const nextOpen = open.filter((one) => one !== slug);
    const nextActive = slug === active
      ? nextOpen[Math.min(index, nextOpen.length - 1)] ?? null
      : active;
    void persist(nextActive, nextOpen);
  }, [active, open, persist]);

  /**
   * 复制任意一张图:读它的文档,再用同一个文档建一份新图。
   *
   * 名字取**基础名**(文档里的 name,没有就用标的 ticker)再加「副本」—— 不能拿标签上
   * 的展示名,那个可能已经带序号(`BTCUSDT 2`),拼出来会变成 `BTCUSDT 2 副本`。
   * 第二份副本开始由列表层的同名去重加序号(`X 副本 2`)。
   */
  const duplicateChart = useCallback(async (slug: string): Promise<void> => {
    const shell = getShell();
    /* v8 ignore next -- 没有壳时页面自己也不渲染 */
    if (shell === undefined) return;
    try {
      const current = await shell.documentsFor(slug).read();
      const base = current.document.name
        ?? current.document.instrument.name
        ?? current.document.instrument.ticker;
      await shell.charts.create({
        document: current.document,
        name: `${base} ${t('chartTabs.copySuffix')}`,
      });
      await reload();
      setNotice(null);
    } catch (failure) {
      setNotice(describeError(failure));
    }
  }, [reload, t]);

  const onDuplicate = useCallback(async (): Promise<void> => {
    /* v8 ignore next -- 没有当前图时菜单根本不会渲染 */
    if (active === null) return;
    await duplicateChart(active);
  }, [active, duplicateChart]);

  /**
   * 导出一份 `chart.json`：走文档客户端读**当前落盘版本**，而不是重新序列化界面状态
   * —— 导出的东西必须和磁盘上那份一致，否则「导出再导入」会悄悄丢字段。
   */
  const exportChart = useCallback(async (slug: string): Promise<void> => {
    const shell = getShell();
    /* v8 ignore next -- 没有壳时页面自己也不渲染 */
    if (shell === undefined) throw new Error('图表客户端不可用');
    const record = await shell.documentsFor(slug).read();
    const anchor = document.createElement('a');
    anchor.href = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(record.document, null, 2))}`;
    anchor.download = `${slug}.json`;
    anchor.click();
  }, []);

  const renameChart = useCallback(async (slug: string, name: string): Promise<void> => {
    const shell = getShell();
    if (shell === undefined) return;
    try {
      await shell.charts.rename(slug, name);
      // 先让标签立刻改名；再按 Host 的结果重算同名去重（用户起的名字要先占位）。
      // 留空表示跟随标的，名字由 Host 重算，不能先把标签清成空白。
      if (name !== '') {
        setLoaded((current) => (current === null ? current : {
          identity: current.identity,
          list: {
            ...current.list,
            charts: current.list.charts.map((chart) => (chart.slug === slug ? { ...chart, name } : chart)),
          },
        }));
      }
      await refreshSummaries();
      setNotice(null);
    } catch (failure) {
      setNotice(describeError(failure));
    }
  }, [refreshSummaries]);

  const submitTabRename = useCallback((): void => {
    const pending = renaming;
    const next = pending?.value.trim() ?? '';
    setRenaming(null);
    // 留空是合法输入：显示名交回 Host，跟随标的名称。
    if (pending === null) return;
    void renameChart(pending.slug, next);
  }, [renaming, renameChart]);

  /**
   * 删除一张图：**先 flush 再卸载**（否则它的收尾写入会撞一个 404），然后才 DELETE。
   * 删除在后端是搬进 `.trash`，所以这里不需要「不可恢复」的恐吓文案。
   */
  const deleteChart = useCallback(async (slug: string): Promise<void> => {
    const shell = getShell();
    if (shell === undefined) return;
    try {
      if (slug === active) await flushRef.current?.();
      const index = open.indexOf(slug);
      const nextOpen = open.filter((one) => one !== slug);
      const nextActive = slug === active
        ? nextOpen[Math.min(Math.max(index, 0), nextOpen.length - 1)] ?? null
        : active;
      setLoaded((current) => (current === null
        ? current
        : { identity: current.identity, list: { ...current.list, open: nextOpen, active: nextActive } }));
      await shell.charts.remove(slug);
      await persist(nextActive, nextOpen);
      await reload();
      setNotice(null);
    } catch (failure) {
      setNotice(describeError(failure));
    }
  }, [active, open, persist, reload]);

  const onCreate = useCallback(async (): Promise<void> => {
    const shell = getShell();
    if (shell === undefined) return;
    try {
      await shell.charts.create();
      await reload();
      setNotice(null);
    } catch (failure) {
      setNotice(describeError(failure));
    }
  }, [reload]);

  /**
   * 批量关闭：`keep` 决定留下哪些，`fallback` 是当前 tab 也被关掉时的落点。
   * 只写索引，不碰文件 —— 与 `×` 的语义相同（关 tab ≠ 删图）。
   */
  const closeTabs = (keep: (slug: string, index: number) => boolean, fallback: string | null): void => {
    const nextOpen = open.filter(keep);
    const removed = open.filter((slug) => !nextOpen.includes(slug));
    const nextActive = active !== null && !removed.includes(active) && nextOpen.includes(active)
      ? active
      : fallback !== null && nextOpen.includes(fallback)
        ? fallback
        : nextOpen[0] ?? null;
    void persist(nextActive, nextOpen);
  };

  const openTabMenu = (
    slug: string,
    point: { readonly x: number; readonly y: number },
    keyboard = false,
  ): void => {
    setTabMenu({ slug, point, keyboard });
  };

  /**
   * 菜单关掉后把焦点还给 tab：优先给指定那张，它刚被关掉就给新的当前 tab。
   * 等一拍再找，让「关闭」那批状态先落进 DOM。
   */
  const focusTab = (slug?: string): void => {
    setTimeout(() => {
      const known = slug === undefined
        ? null
        : document.querySelector<HTMLElement>(`.dsh-invest-chart-tabs [role="tab"][data-slug="${slug}"]`);
      (known ?? document.querySelector<HTMLElement>('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]'))?.focus();
    }, 0);
  };

  const closeTabMenu = (): void => {
    if (tabMenu?.keyboard === true) focusTab(tabMenu.slug);
    setTabMenu(null);
  };

  const tabMenuItems = (slug: string): MenuEntry[] => {
    const index = open.indexOf(slug);
    const chart = openCharts.find((one) => one.slug === slug);
    return [
      {
        id: 'duplicate',
        label: t('chartTabs.duplicateTab'),
        icon: <Copy size={14} aria-hidden="true" />,
        ...(chart?.broken === undefined ? {} : { disabled: true }),
      },
      {
        id: 'rename',
        label: t('chartTabs.renameTab'),
        icon: <Pencil size={14} aria-hidden="true" />,
        ...(chart?.broken === undefined ? {} : { disabled: true }),
      },
      { type: 'separator', id: 'tab-menu-separator-1' },
      { id: 'close', label: t('chartTabs.close'), icon: <X size={14} aria-hidden="true" /> },
      {
        id: 'close-others',
        label: t('chartTabs.closeOthers'),
        icon: <XSquare size={14} aria-hidden="true" />,
        disabled: open.length <= 1,
      },
      {
        id: 'close-left',
        label: t('chartTabs.closeLeft'),
        icon: <PanelLeftClose size={14} aria-hidden="true" />,
        disabled: index <= 0,
      },
      {
        id: 'close-right',
        label: t('chartTabs.closeRight'),
        icon: <PanelRightClose size={14} aria-hidden="true" />,
        disabled: index < 0 || index >= open.length - 1,
      },
      { id: 'close-all', label: t('chartTabs.closeAll'), icon: <XCircle size={14} aria-hidden="true" /> },
      { type: 'separator', id: 'tab-menu-separator-2' },
      { id: 'delete', label: t('chartTabs.delete'), icon: <Trash2 size={14} aria-hidden="true" />, danger: true },
    ];
  };

  const onTabMenuSelect = (id: string): void => {
    const state = tabMenu;
    setTabMenu(null);
    if (state === null) return;
    // 宿主 Menu 的锚点是这个右键菜单的落点，没有可回焦的按钮；焦点还给 tab。
    if (id === 'duplicate') {
      focusTab(state.slug);
      void duplicateChart(state.slug);
      return;
    }
    if (id === 'rename') {
      // 焦点交给改名弹窗；它关闭后不再抢回 tab。
      const chart = openCharts.find((one) => one.slug === state.slug);
      setRenaming({
        slug: state.slug,
        // 自动跟随标的的图没有显式名字：留空才能把「跟随」这个状态表达出来。
        value: chart === undefined || chart.named === false ? '' : chart.name,
      });
      return;
    }
    if (id === 'close') {
      focusTab();
      onClose(state.slug);
      return;
    }
    if (id === 'close-others') {
      focusTab();
      closeTabs((one) => one === state.slug, state.slug);
      return;
    }
    if (id === 'close-left') {
      focusTab();
      const at = open.indexOf(state.slug);
      if (at > 0) closeTabs((_one, index) => index >= at, state.slug);
      return;
    }
    if (id === 'close-right') {
      focusTab();
      const at = open.indexOf(state.slug);
      if (at >= 0 && at < open.length - 1) closeTabs((_one, index) => index <= at, state.slug);
      return;
    }
    if (id === 'close-all') {
      focusTab();
      closeTabs(() => false, null);
      return;
    }
    if (id === 'delete') {
      // 焦点交给确认弹窗，别再抢回 tab。
      setDeleting(state.slug);
    }
  };

  if (error !== null) {
    return (
      <div className="dsh-invest-chart-tabs-page">
        <div className="dsh-invest-chart-tabs-error" role="status">
          <span>{t('chartTabs.listFailed')}</span>
          <button
            type="button"
            className="dsh-invest-chart-tabs-retry"
            onClick={() => { void reload(); }}
          >
            {t('chartTabs.retry')}
          </button>
        </div>
      </div>
    );
  }

  if (list === null) {
    return (
      <div className="dsh-invest-chart-tabs-page">
        <div className="dsh-invest-chart-tabs-loading" role="status">{t('chartTabs.loading')}</div>
      </div>
    );
  }

  return (
    <div className="dsh-invest-chart-tabs-page">
      <div className="dsh-invest-chart-tabs-header">
        <ChartsTabStrip
          t={t}
          charts={openCharts}
          active={active}
          menuOpen={menuOpen}
          onSelect={onSelect}
          onClose={onClose}
          onCreate={() => { void onCreate(); }}
          onOpenMenu={() => setMenuOpen((value) => !value)}
          onContextMenu={openTabMenu}
          tipHidden={tabMenu !== null}
        />
        <button
          type="button"
          className="dsh-invest-chart-settings"
          aria-label={t('chart.toolbar.settings')}
          title={t('chart.toolbar.settings')}
          onClick={() => { window.dispatchEvent(new CustomEvent(OPEN_CHART_SETTINGS_EVENT)); }}
        >
          <SettingsIcon size={15} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
      {tabMenu === null ? null : (
        <Menu
          anchorPoint={tabMenu.point}
          contextual
          open
          portal
          align="start"
          autoFocus={tabMenu.keyboard}
          items={tabMenuItems(tabMenu.slug)}
          onSelect={onTabMenuSelect}
          onClose={closeTabMenu}
          anchor={<span />}
        />
      )}
      {menuOpen ? (
        <ChartsMenu
          t={t}
          open={openCharts}
          active={active}
          onSelect={(slug) => { setMenuOpen(false); onSelect(slug); }}
          onCreate={() => { setMenuOpen(false); void onCreate(); }}
          onDuplicate={() => { setMenuOpen(false); void onDuplicate(); }}
          onRename={(slug, name) => { setMenuOpen(false); setRenaming({ slug, value: name }); }}
          onExplore={() => { setMenuOpen(false); setNotice(t('chartTabs.exploreCloud')); }}
          capabilities={list.capabilities}
          onImport={() => { setMenuOpen(false); setImportOpen(true); }}
          onAll={() => { setMenuOpen(false); setNotice(null); setAllOpen(true); }}
          onClose={() => setMenuOpen(false)}
        />
      ) : null}
      {allOpen ? (
        <AllChartsDialog
          t={t}
          charts={list.charts}
          active={active}
          {...(props.locale === undefined ? {} : { locale: props.locale })}
          {...(props.workspace === undefined ? {} : { workspace: props.workspace })}
          {...(list.capabilities === undefined ? {} : { capabilities: list.capabilities })}
          onOpen={(slug) => { setAllOpen(false); onSelect(slug); }}
          onCreate={() => { setAllOpen(false); void onCreate(); }}
          onDuplicate={(slug) => { void duplicateChart(slug); }}
          onRename={(slug, name) => { void renameChart(slug, name); }}
          onDelete={(slug) => { void deleteChart(slug); }}
          onExport={exportChart}
          error={notice}
          onClose={() => setAllOpen(false)}
        />
      ) : null}
      {importOpen ? (
        <ImportChartDialog
          t={t}
          onCancel={() => setImportOpen(false)}
          onImported={(slug) => { setImportOpen(false); void reload().then(() => activate(slug)); }}
        />
      ) : null}
      <Modal
        open={renaming !== null}
        title={t('chartTabs.renameTabTitle')}
        closeLabel={t('chartTabs.renameCancel')}
        onClose={() => setRenaming(null)}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setRenaming(null)}>
              {t('chartTabs.renameCancel')}
            </Button>
            <Button
              variant="primary"
              data-testid="chart-tab-rename-save"
              onClick={submitTabRename}
            >
              {t('chartTabs.renameSave')}
            </Button>
          </>
        )}
      >
        <input
          ref={renameInputRef}
          type="text"
          className="dsh-invest-chart-tabs-rename-input"
          data-testid="chart-tab-rename-input"
          data-modal-autofocus
          aria-label={t('chartTabs.renameTabTitle')}
          placeholder={t('chartTabs.renamePlaceholder')}
          value={renaming?.value ?? ''}
          onChange={(event) => {
            const value = event.target.value;
            setRenaming((current) => (current === null ? current : { ...current, value }));
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            submitTabRename();
          }}
        />
      </Modal>
      <Modal
        open={deleting !== null}
        title={t('chartTabs.delete')}
        description={t('chartTabs.deleteConfirm')}
        closeLabel={t('chartTabs.deleteCancel')}
        onClose={() => setDeleting(null)}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              {t('chartTabs.deleteCancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const slug = deleting;
                setDeleting(null);
                if (slug !== null) void deleteChart(slug);
              }}
            >
              {t('chartTabs.deleteYes')}
            </Button>
          </>
        )}
      />
      {notice === null ? null : (
        <div className="dsh-invest-chart-tabs-notice" role="status">{notice}</div>
      )}
      {active === null ? (
        <div className="dsh-invest-chart-tabs-empty" role="status">
          <span>{t('chartTabs.empty')}</span>
          <button
            type="button"
            className="dsh-invest-chart-tabs-empty-new"
            onClick={() => { void onCreate(); }}
          >
            {t('workspace.new')}
          </button>
        </div>
      ) : (
        <ChartPage
          // 换会话时同一 slug 是另一份文件:会话进 key,文档的整套生命周期跟着重来。
          key={`${identity}:${active}`}
          slug={active}
          t={t}
          {...(props.locale === undefined ? {} : { locale: props.locale })}
          registerFlush={(fn) => { flushRef.current = fn; }}
          onMarketPersisted={onMarketPersisted}
        />
      )}
    </div>
  );
}
