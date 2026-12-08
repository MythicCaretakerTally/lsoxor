// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 「设置 → 数据源」的管理板（[24 §5](../../../../docs/architecture/24-workbench-plugin-page.md) 的 M2）。
 *
 * 一屏回答「每个源现在什么状态、开了没有、怎么配」：
 *
 *  · **摘要行** —— `N 个数据源 · M 运行中 · K 需要配置 · J 失败`；
 *  · **搜索 + 筛选** —— 名称/说明/市场/包名；全部 / 需要处理 / 已关闭；
 *  · **七个分组** —— 组头可折叠（状态记在 `dsh-invest:plugin-groups:v1`）；
 *  · **每个源一行** —— 名称 + 能力 chips + 一句说明 + 状态（圆点 + 文字，颜色不是唯一信号）
 *    + 在用（图 / 自选）+（可配置源的）齿轮；
 *  · **展开** —— 覆盖、注册了几个行情源 / 数据面、最近成功 / 失败、文档链接；
 *  · **配置弹窗** —— 宿主 `Modal` + `ProviderConfigEditor`（字段 / 掩码 / 保存）。
 *
 * ## 刻意不做（doc 24 的 M3）
 *
 * 开关、批量开关、关闭确认：它们要宿主 `remote.pluginManager`，而且「关掉一个正在用的源」
 * 需要先算影响面。这一版把「读 + 配」做完整，开关留给 M3 —— 画一个按下去没反应的控件比
 * 不画更糟。
 *
 * ## 数据从哪来
 *
 * 只有两处：`PROVIDER_CATALOG`（静态：分组、顺序、chips、说明、是否可配置）与
 * `/provider-status`（动态：注册了什么、配没配、最近成败、在用数）。配置字段只在**打开
 * 弹窗时**按需读一个 provider 的视图，不在板子挂载时把全部配置拉一遍。
 *
 * @module dsh-invest/client/components/provider-board
 */

import { useCallback, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { Button, Modal, StateDot } from '@deepseek-ai/dsh-client-ui-primitives';
import type { Translate } from '../i18n.ts';
import type { LocalizedText } from '../../shared/locale.ts';
import type { ProviderConfigView, ProviderConfigPanel } from '../../shared/provider-config.ts';
import type { ProviderConfigApi } from '../provider-config-api.ts';
import type { ProviderStatusApi } from '../provider-status-api.ts';
import type { ProviderStatusEntry } from '../../shared/provider-status.ts';
import { describeError } from '../../shared/errors.ts';
import {
  PROVIDER_CATALOG,
  PROVIDER_GROUPS,
  WORKBENCH_COMPONENTS,
  type ProviderCatalogEntry,
  type ProviderGroupId,
} from '../provider-catalog.ts';
import { statusEntryOf, useProviderStatus, type StatusState } from '../provider-status-hook.ts';
import { ProviderConfigEditor } from './provider-settings.tsx';

/** 折叠状态的存取（测试注入内存实现；浏览器用 localStorage）。 */
export interface BoardStorage {
  read(): readonly string[];
  write(ids: readonly string[]): void;
}

/** 折叠状态的 localStorage 键。 */
export const GROUP_STORAGE_KEY = 'dsh-invest:plugin-groups:v1';

/** 默认存储：隐私模式下 localStorage 会抛，按「没有折叠」处理。 */
const LOCAL_STORAGE: BoardStorage = {
  read() {
    try {
      const raw = globalThis.localStorage?.getItem(GROUP_STORAGE_KEY);
      if (raw === null || raw === undefined) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((one): one is string => typeof one === 'string') : [];
    } catch {
      return [];
    }
  },
  write(ids) {
    try {
      globalThis.localStorage?.setItem(GROUP_STORAGE_KEY, JSON.stringify([...ids]));
    } catch {
      // 存不下就是「这次不记住」，不该让板子崩。
    }
  },
};

/** 管理板要的外面世界。 */
export interface ProviderBoardProps {
  readonly t: Translate;
  /** provider 配置客户端；缺席时齿轮收起（不画一个点开是空的入口）。 */
  readonly providerConfigs?: ProviderConfigApi;
  /** 运行状态客户端；缺席时状态位显示「—」并给一条说明。 */
  readonly providerStatus?: ProviderStatusApi;
  /** provider 注册的自定义配置面板。 */
  readonly panels?: readonly ProviderConfigPanel[];
  /** 折叠状态存储；测试注入。 */
  readonly storage?: BoardStorage;
}

/** 一行的状态（doc 24 §5.3 的词表）。 */
type RowStatus = 'running' | 'closed' | 'needs-config' | 'failed' | 'app-only' | 'unknown';

/** 筛选。 */
type BoardFilter = 'all' | 'attention' | 'closed';

/** 文案跟当前语言。 */
function textOf(value: LocalizedText, t: Translate): string {
  return value[t.locale === 'en' ? 'en' : 'zh'];
}

/**
 * 推导一行的状态。
 *
 * 顺序有讲究：`appOnly` 先判（它本来就不该出现在状态表里）、然后是「状态读不到」、
 * 再是「没注册 = 已关闭」。失败要**晚于**最近一次成功才叫失败，否则一次早已恢复的
 * 错误会永远挂在行上。
 */
function rowStatusOf(
  entry: ProviderCatalogEntry,
  statusEntry: ProviderStatusEntry | undefined,
  statusFailed: boolean,
): RowStatus {
  if (entry.appOnly === true) return 'app-only';
  if (statusFailed) return 'unknown';
  if (statusEntry === undefined) return 'closed';
  const health = statusEntry.health;
  if (health?.lastError !== undefined
    && (health.lastSuccess === undefined || health.lastError.at > health.lastSuccess)) {
    return 'failed';
  }
  if (statusEntry.configs.length > 0 && !statusEntry.configured) return 'needs-config';
  return 'running';
}

/** 状态 → 圆点语义 + 文案 key。 */
const STATUS_FACE: Readonly<Record<RowStatus, { readonly dot: 'done' | 'warning' | 'ongoing' | 'error' | 'idle'; readonly key: string }>> = {
  running: { dot: 'done', key: 'board.status.running' },
  closed: { dot: 'idle', key: 'board.status.closed' },
  'needs-config': { dot: 'warning', key: 'board.status.needsConfig' },
  failed: { dot: 'error', key: 'board.status.failed' },
  'app-only': { dot: 'done', key: 'board.status.appOnly' },
  unknown: { dot: 'idle', key: 'board.status.unknown' },
};

/** 一行里要显示的在用数。 */
function usageText(t: Translate, entry: ProviderStatusEntry | undefined): string | undefined {
  if (entry === undefined) return undefined;
  const parts = [
    entry.inUse.charts === 0 ? undefined : t('providerPage.statusInUseCharts', { count: entry.inUse.charts }),
    entry.inUse.watchlist === 0 ? undefined : t('providerPage.statusInUseWatchlist', { count: entry.inUse.watchlist }),
  ].filter((one): one is string => one !== undefined);
  return parts.length === 0 ? undefined : parts.join(' · ');
}

/** 一个源在板子里要显示的全部派生量。 */
interface RowView {
  readonly entry: ProviderCatalogEntry;
  readonly statusEntry: ProviderStatusEntry | undefined;
  readonly status: RowStatus;
  readonly title: string;
  readonly summary: string;
  readonly coverage: string;
}

/** 造一行。 */
function rowViewOf(
  entry: ProviderCatalogEntry,
  status: StatusState,
  failed: boolean,
  t: Translate,
): RowView {
  const statusEntry = statusEntryOf(status, entry.package);
  return {
    entry,
    statusEntry,
    status: rowStatusOf(entry, statusEntry, failed),
    title: textOf(entry.title, t),
    summary: textOf(entry.summary, t),
    coverage: textOf(entry.coverage, t),
  };
}

/** 搜索是否命中。 */
function matches(row: RowView, needle: string): boolean {
  if (needle === '') return true;
  const haystack = [
    row.title,
    row.summary,
    row.coverage,
    row.entry.package,
    row.entry.title.zh,
    row.entry.title.en,
    row.entry.summary.zh,
    row.entry.summary.en,
  ].join('\n').toLowerCase();
  return haystack.includes(needle);
}

/** 筛选是否放行。 */
function passes(row: RowView, filter: BoardFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'closed') return row.status === 'closed';
  return row.status === 'needs-config' || row.status === 'failed' || row.status === 'unknown';
}

/** 配置读取的三态。 */
type ConfigsState =
  | { readonly state: 'idle' }
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly views: readonly ProviderConfigView[] }
  | { readonly state: 'failed'; readonly message: string };

/**
 * 打开弹窗时按需读这一个 provider 的配置视图。
 * @param api - 配置客户端；缺席时不读（弹窗里给一条「没有配置面」）。
 * @param packageName - 当前打开的包；undefined 表示没开弹窗。
 * @returns 三态与重试入口。
 */
function useProviderViews(
  api: ProviderConfigApi | undefined,
  packageName: string | undefined,
): { readonly state: ConfigsState; readonly reload: () => void } {
  const [state, setState] = useState<ConfigsState>({ state: 'idle' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (api === undefined || packageName === undefined) {
      setState({ state: 'idle' });
      return undefined;
    }
    let live = true;
    setState({ state: 'loading' });
    void api.list().then(
      (list) => {
        if (live) setState({ state: 'ready', views: list.providers.filter((one) => one.plugin === packageName) });
      },
      (error: unknown) => {
        if (live) setState({ state: 'failed', message: describeError(error) });
      },
    );
    return () => { live = false; };
  }, [api, packageName, attempt]);
  return { state, reload: () => { setAttempt((count) => count + 1); } };
}

/** 统计一行用的摘要。 */
function summaryParts(
  rows: readonly RowView[],
): { readonly total: number; readonly running: number; readonly needConfig: number; readonly failed: number } {
  const running = rows.filter((row) => row.status !== 'closed' && row.status !== 'unknown').length;
  return {
    total: rows.length,
    running,
    needConfig: rows.filter((row) => row.status === 'needs-config').length,
    failed: rows.filter((row) => row.status === 'failed').length,
  };
}

/**
 * 管理板。
 * @param props - 见 {@link ProviderBoardProps}。
 * @returns 整个「数据源」面板。
 */
export function ProviderBoard({ t, providerConfigs, providerStatus, panels, storage = LOCAL_STORAGE }: ProviderBoardProps): ReactElement {
  const { status, reload } = useProviderStatus(providerStatus);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<BoardFilter>('all');
  const [collapsed, setCollapsed] = useState<readonly string[]>(() => storage.read());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [openPackage, setOpenPackage] = useState<string | undefined>(undefined);

  const needle = query.trim().toLowerCase();
  const failed = status.state === 'failed';
  const rows = useMemo(
    () => PROVIDER_CATALOG.map((entry) => rowViewOf(entry, status, failed, t)),
    [status, failed, t],
  );
  const visible = useMemo(
    () => rows.filter((row) => matches(row, needle) && passes(row, filter)),
    [rows, needle, filter],
  );
  const totals = summaryParts(rows);

  const toggleGroup = useCallback((id: ProviderGroupId): void => {
    setCollapsed((current) => {
      const next = current.includes(id) ? current.filter((one) => one !== id) : [...current, id];
      storage.write(next);
      return next;
    });
  }, [storage]);

  const toggleRow = useCallback((packageName: string): void => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(packageName)) next.delete(packageName);
      else next.add(packageName);
      return next;
    });
  }, []);

  const loading = status.state === 'loading';

  return (
    <div className="dsh-invest-board">
      <p className="dsh-invest-board-summary" data-testid="provider-board-summary">
        {[
          t('board.total', { count: totals.total }),
          t('board.running', { count: totals.running }),
          totals.needConfig === 0 ? undefined : t('board.needsConfig', { count: totals.needConfig }),
          totals.failed === 0 ? undefined : t('board.failed', { count: totals.failed }),
        ].filter((one): one is string => one !== undefined).join(' · ')}
      </p>

      <div className="dsh-invest-board-toolbar">
        <input
          className="dsh-invest-board-search"
          type="search"
          value={query}
          placeholder={t('board.search')}
          aria-label={t('board.search')}
          onChange={(event) => { setQuery(event.currentTarget.value); }}
        />
        <div className="dsh-invest-board-filters" role="group" aria-label={t('board.filter')}>
          {(['all', 'attention', 'closed'] as const).map((id) => (
            <button
              key={id}
              type="button"
              className="dsh-invest-board-filter"
              aria-pressed={filter === id}
              onClick={() => { setFilter(id); }}
            >{t(`board.filter.${id}`)}</button>
          ))}
        </div>
      </div>

      {status.state === 'failed'
        ? (
          <p className="dsh-invest-board-note dsh-invest-board-error" role="alert" data-testid="provider-board-error">
            {t('board.statusFailed', { message: status.message })}
            {' '}
            <Button variant="ghost" onClick={reload}>{t('prefs.providers.retry')}</Button>
          </p>
        )
        : null}
      {status.state === 'unavailable'
        ? <p className="dsh-invest-board-note" role="status">{t('board.statusUnavailable')}</p>
        : null}

      {loading
        ? (
          <div className="dsh-invest-board-skeleton" aria-hidden="true" data-testid="provider-board-skeleton">
            {[0, 1, 2].map((index) => <span key={index} className="dsh-invest-board-skeleton-row" />)}
          </div>
        )
        : null}

      {!loading && visible.length === 0
        ? (
          <p className="dsh-invest-board-note" role="status" data-testid="provider-board-empty">
            {PROVIDER_CATALOG.length === 0 ? t('board.noSources') : t('board.empty')}
            {needle === '' ? null : (
              <>
                {' '}
                <Button variant="ghost" onClick={() => { setQuery(''); }}>{t('board.clearSearch')}</Button>
              </>
            )}
          </p>
        )
        : null}

      {loading ? null : PROVIDER_GROUPS.map((group) => {
        if (group.id === 'workbench') {
          return (
            <p key={group.id} className="dsh-invest-board-note dsh-invest-board-components">
              {t('board.components', { count: WORKBENCH_COMPONENTS.length })}
            </p>
          );
        }
        const groupRows = visible.filter((row) => row.entry.group === group.id);
        // 搜索/筛选把整组都滤掉时，连组头一起收起来 —— 留一个空组头只会让人以为它坏了。
        if (groupRows.length === 0) return null;
        const open = !collapsed.includes(group.id);
        const groupTotal = rows.filter((row) => row.entry.group === group.id);
        const groupRunning = groupTotal.filter((row) => row.status !== 'closed' && row.status !== 'unknown').length;
        return (
          <section key={group.id} className="dsh-invest-board-group" data-group={group.id}>
            <button
              type="button"
              className="dsh-invest-board-group-head"
              aria-expanded={open}
              onClick={() => { toggleGroup(group.id); }}
            >
              <span className="dsh-invest-board-group-title">{t(group.titleKey)}</span>
              <span className="dsh-invest-board-group-meta">
                {t('board.groupMeta', { total: groupTotal.length, running: groupRunning })}
              </span>
              <span className="dsh-invest-board-chevron" aria-hidden="true">{open ? '▾' : '▸'}</span>
            </button>
            {open ? groupRows.map((row) => renderRow(row, {
              t,
              open: expanded.has(row.entry.package),
              canConfigure: row.entry.configurable === true && providerConfigs !== undefined,
              onToggle: () => { toggleRow(row.entry.package); },
              onConfigure: () => { setOpenPackage(row.entry.package); },
            })) : null}
          </section>
        );
      })}

      {openPackage === undefined ? null : (
        <ProviderDialog
          t={t}
          packageName={openPackage}
          row={rows.find((row) => row.entry.package === openPackage)}
          status={status}
          api={providerConfigs}
          panels={panels}
          onClose={() => { setOpenPackage(undefined); }}
          onStatusReload={reload}
        />
      )}
    </div>
  );
}

/** 一行要的回调。 */
interface RowHandlers {
  readonly t: Translate;
  readonly open: boolean;
  readonly canConfigure: boolean;
  readonly onToggle: () => void;
  readonly onConfigure: () => void;
}

/** 画一行（主体按钮 + 齿轮 + 展开体，按钮不嵌套）。 */
function renderRow(row: RowView, handlers: RowHandlers): ReactElement {
  const { t } = handlers;
  const face = STATUS_FACE[row.status];
  const usage = usageText(t, row.statusEntry);
  return (
    <div className="dsh-invest-board-row" data-package={row.entry.package} data-status={row.status}>
      <div className="dsh-invest-board-row-line">
        <button
          type="button"
          className="dsh-invest-board-row-main"
          aria-expanded={handlers.open}
          onClick={handlers.onToggle}
        >
          <span className="dsh-invest-board-row-title">{row.title}</span>
          <span className="dsh-invest-board-row-chips">
            {row.entry.chips.map((chip) => (
              <span key={chip} className="dsh-invest-source-chip">{t(`chip.${chip}`)}</span>
            ))}
          </span>
          <span className="dsh-invest-board-row-desc">{row.summary}</span>
          <span className="dsh-invest-board-row-status" data-tone={face.dot}>
            <StateDot state={face.dot} size={8} />
            <span>{t(face.key)}</span>
          </span>
          {usage === undefined ? null : <span className="dsh-invest-board-row-usage">{usage}</span>}
        </button>
        {handlers.canConfigure
          ? (
            <button
              type="button"
              className="dsh-invest-board-row-gear"
              aria-label={t('pluginPage.configureSource', { source: row.title })}
              title={t('pluginPage.configureSource', { source: row.title })}
              onClick={handlers.onConfigure}
            >⚙</button>
          )
          : null}
      </div>
      {handlers.open
        ? (
          <div className="dsh-invest-board-row-body">
            <p className="dsh-invest-board-row-coverage">
              <span className="dsh-invest-board-row-label">{t('providerPage.coverage')}</span>
              {row.coverage}
            </p>
            {row.statusEntry === undefined ? null : (
              <p className="dsh-invest-board-row-counts">
                {[
                  row.statusEntry.venues.length === 0 ? undefined : t('providerPage.statusVenues', { count: row.statusEntry.venues.length }),
                  row.statusEntry.datasets.length === 0 ? undefined : t('providerPage.statusDatasets', { count: row.statusEntry.datasets.length }),
                ].filter((one): one is string => one !== undefined).join(' · ')}
              </p>
            )}
            {row.statusEntry?.health?.lastError === undefined ? null : (
              <p className="dsh-invest-board-row-error">
                {t('providerPage.statusLastError', {
                  venue: row.statusEntry.health.lastError.venue,
                  message: row.statusEntry.health.lastError.message,
                })}
              </p>
            )}
            {row.statusEntry?.health?.lastSuccess === undefined ? null : (
              <p className="dsh-invest-board-row-note">
                {t('providerPage.statusLastSuccess', {
                  time: new Date(row.statusEntry.health.lastSuccess)
                    .toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
                })}
              </p>
            )}
            <a className="dsh-invest-board-row-docs" href={row.entry.docs} target="_blank" rel="noreferrer">
              {t('providerPage.docs')}
            </a>
          </div>
        )
        : null}
    </div>
  );
}

/** 配置弹窗要的东西。 */
interface DialogProps {
  readonly t: Translate;
  readonly packageName: string;
  readonly row: RowView | undefined;
  readonly status: StatusState;
  readonly api: ProviderConfigApi | undefined;
  readonly panels?: readonly ProviderConfigPanel[];
  readonly onClose: () => void;
  readonly onStatusReload?: () => void;
}

/**
 * 一个源的配置弹窗：状态 → 覆盖 → 字段 → 文档。
 *
 * 用宿主 `Modal`（焦点陷阱 / Esc / 点遮罩关闭都由它管），底部只放「关闭」：保存是每个
 * 编辑面自己的按钮 —— 一个 provider 可能有多个后端，底部再放一个保存会分不清存哪个。
 */
function ProviderDialog({ t, packageName, row, status, api, panels, onClose, onStatusReload }: DialogProps): ReactElement {
  const { state, reload } = useProviderViews(api, packageName);
  const [saved, setSaved] = useState<Record<string, ProviderConfigView>>({});
  const statusEntry = statusEntryOf(status, packageName);
  const title = row?.title ?? packageName;
  let body: ReactNode;
  if (api === undefined) {
    body = <p className="dsh-invest-board-note" role="status">{t('prefs.providers.unavailable')}</p>;
  } else if (state.state === 'loading' || state.state === 'idle') {
    body = <p className="dsh-invest-board-note" role="status">{t('providerPage.loading')}</p>;
  } else if (state.state === 'failed') {
    body = (
      <p className="dsh-invest-board-note dsh-invest-board-error" role="alert">
        {t('providerPage.error', { message: state.message })}
        {' '}
        <Button variant="ghost" onClick={reload}>{t('prefs.providers.retry')}</Button>
      </p>
    );
  } else if (state.views.length === 0) {
    body = <p className="dsh-invest-board-note" role="status">{t('providerPage.noFields')}</p>;
  } else {
    body = state.views.map((entry) => {
      const view = saved[entry.id] ?? entry;
      return (
        <ProviderConfigEditor
          key={view.id}
          view={view}
          api={api}
          t={t}
          testIdPrefix={`board-provider-${view.id}`}
          {...(panels === undefined ? {} : { panels })}
          showDescription={false}
          onSaved={(next) => {
            setSaved((current) => ({ ...current, [next.id]: next }));
            onStatusReload?.();
          }}
        />
      );
    });
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={packageName}
      closeLabel={t('board.close')}
      className="dsh-invest-board-dialog"
      contentClassName="dsh-invest-board-dialog-body"
      footer={<Button variant="ghost" onClick={onClose}>{t('board.close')}</Button>}
    >
      {row === undefined ? null : (
        <p className="dsh-invest-board-row-coverage">
          <span className="dsh-invest-board-row-label">{t('providerPage.coverage')}</span>
          {row.coverage}
        </p>
      )}
      {statusEntry === undefined ? null : (
        <p className="dsh-invest-board-row-counts">
          {[
            statusEntry.venues.length === 0 ? undefined : t('providerPage.statusVenues', { count: statusEntry.venues.length }),
            statusEntry.datasets.length === 0 ? undefined : t('providerPage.statusDatasets', { count: statusEntry.datasets.length }),
            statusEntry.configs.length === 0
              ? undefined
              : t(statusEntry.configured ? 'providerPage.statusConfigured' : 'providerPage.statusNotConfigured'),
          ].filter((one): one is string => one !== undefined).join(' · ')}
        </p>
      )}
      <div className="dsh-invest-board-dialog-fields">{body}</div>
      {row === undefined ? null : (
        <a className="dsh-invest-board-row-docs" href={row.entry.docs} target="_blank" rel="noreferrer">
          {t('providerPage.docs')}
        </a>
      )}
    </Modal>
  );
}
