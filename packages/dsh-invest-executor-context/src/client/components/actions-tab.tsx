// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 「动作」页签：一张卡片仪表盘，而不是一叠互不相干的卡片。
 *
 * 三块数据来自两个来源：Compose 卡直接读 `view.actions`（spec 的 compose.actions
 * 的 UI action list，不建第二套注册表）；目录与痕迹读宿主的两条只读路由。页签
 * 只在激活时挂载，痕迹每 5s 轮询；页面在后台时暂停，切回前台先补一拍。卸下即停。
 *
 * 视觉上是卡片仪表盘：Compose / 目录 / 统计 / 耗时 / 趋势 / 事件六张卡落在同一张
 * masonry 网格里，统计与耗时是 1 列窄卡，其余 2 列、事件整行；台账式的双线分节与
 * 状态印章留在卡片内部。
 *
 * @module dsh-invest-executor-context/client/components/actions-tab
 */
import type { ActionView, ExecutorSessionView } from 'dsh-invest-executor-api';
import type { ExecutorSessionTabProps } from 'dsh-invest-executor-ui';
import { useMasonrySpan } from 'dsh-invest-ui-primitives';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import {
  fetchActionCatalog,
  fetchActionTraces,
  type ActionCatalogData,
  type ActionCatalogEntry,
  type ActionTrace,
  type FetchLike,
} from '../action-catalog.ts';
import {
  actionStatsOf,
  callCountsOf,
  composeActionGroups,
  latencyBucketsOf,
  filterCatalog,
  sortCatalog,
  filterTraces,
  latencySlicesOf,
  schemaParamsOf,
  traceStatsOf,
  tracesInRange,
  previousTracesOf,
  type CatalogSort,
  type LatencySort,
  type TraceFilter,
  type TraceRange,
  type ComposeActionGroup,
} from '../actions-model.ts';
import { formatDay, formatLatency } from '../format.ts';
import type { LocaleHub } from '../i18n.ts';
import { useActionsViewState } from '../actions-view-state.ts';
import { useSurfaceWindow } from '../use-row-window.ts';
import { PieBlock, SLICE_COLORS, sliceColorOf, sliceColorsOf, type DonutSegment, type SliceRow } from './donut.tsx';
import {
  IconActivity,
  IconChart,
  IconCheck,
  IconCopy,
  IconDownload,
  IconList,
  IconMinus,
  IconPlus,
  IconRefresh,
  IconTerminal,
} from '../icons.tsx';

/** 页签入参；`hub`/`fetchImpl` 由 apply 或测试注入。 */
export interface ActionsTabProps extends ExecutorSessionTabProps {
  readonly hub: LocaleHub;
  readonly fetchImpl?: FetchLike;
}

type Translate = LocaleHub['t'];
type LoadState<T> = {
  readonly status: 'loading' | 'ready' | 'error';
  readonly data?: T;
  readonly message?: string;
  readonly stale?: boolean;
};

const POLL_MS = 5_000;

function text(t: Translate, key: string, params?: Record<string, string | number>): string {
  return t(key, params);
}

function CardHead({
  icon,
  title,
  meta,
  children,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly meta?: string;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <header className="dsh-invest-executor-context-act-card-head">
      <span className="dsh-invest-executor-context-act-card-icon">{icon}</span>
      <h3 className="dsh-invest-executor-context-act-card-title">{title}</h3>
      {meta === undefined && children === undefined ? null : (
        <div className="dsh-invest-executor-context-act-card-tail">
          {meta === undefined || meta === '' ? null : <span className="dsh-invest-executor-context-act-card-meta">{meta}</span>}
          {children === undefined ? null : <div className="dsh-invest-executor-context-act-card-actions">{children}</div>}
        </div>
      )}
    </header>
  );
}

/** 卡片在 masonry 网格里的跨列宽度：1 = 窄卡，2 = 宽卡，all = 整行。 */
type CardSpan = 1 | 2 | 'all';

/**
 * masonry 卡槽：行跨度按实测高度写进 `grid-row-end`，列跨度由 `data-span` 交给
 * 容器查询。卡槽自己承担底部留白，卡片本身不设固定高度。
 * @param props - 跨列宽度与卡片。
 * @returns 网格里的一个卡槽。
 */
function MasonrySlot({ span, children }: { readonly span: CardSpan; readonly children: ReactElement }): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  const rowSpan = useMasonrySpan(ref);
  return (
    <div
      ref={ref}
      className="dsh-invest-executor-context-act-masonry-item"
      data-span={span}
      style={{ gridRowEnd: `span ${rowSpan}` }}
    >
      {children}
    </div>
  );
}

function Tag({ children, tone }: { readonly children: string; readonly tone?: string }): ReactElement {
  return <span className="dsh-invest-executor-context-act-tag" data-tone={tone}>{children}</span>;
}

function SkeletonRows({ rows = 3 }: { readonly rows?: number }): ReactElement {
  return (
    <div className="dsh-invest-executor-context-act-skeleton" role="status" aria-busy="true">
      {Array.from({ length: rows }, (_, index) => <i key={index} data-width={index % 3} />)}
    </div>
  );
}

function SkeletonPie(): ReactElement {
  return (
    <div className="dsh-invest-executor-context-act-skeleton-pie" role="status" aria-busy="true">
      <i className="dsh-invest-executor-context-act-skeleton-ring" />
      <span className="dsh-invest-executor-context-act-skeleton-lines">
        <i /><i /><i />
      </span>
    </div>
  );
}

function SkeletonPies(): ReactElement {
  return (
    <div className="dsh-invest-executor-context-act-skeleton-pies">
      <SkeletonPie /><SkeletonPie /><SkeletonPie />
    </div>
  );
}

function SkeletonKpi(): ReactElement {
  return (
    <div className="dsh-invest-executor-context-act-kpi-skeleton" data-kpi-skeleton role="status" aria-busy="true">
      {Array.from({ length: 4 }, (_, index) => <i key={index}><span /><b /></i>)}
    </div>
  );
}

function CardError({
  message,
  label,
  t,
  onRetry,
}: {
  readonly message: string;
  readonly label?: string;
  readonly t: Translate;
  onRetry(): void;
}): ReactElement {
  return (
    <div className="dsh-invest-executor-context-act-card-error" data-card-error role="alert">
      <span>{label ?? text(t, 'executor.actions.error', { message })}</span>
      {label === undefined ? null : <span className="dsh-invest-executor-context-act-card-error-detail">{message}</span>}
      <button type="button" className="dsh-invest-executor-context-act-text-button" data-card-retry onClick={onRetry}>
        {text(t, 'executor.actions.retry')}
      </button>
    </div>
  );
}

function riskLabel(t: Translate, value: ActionView['riskClass']): string {
  return text(t, `executor.actions.risk.${value}`);
}

function ownerLabel(t: Translate, value: ActionView['owner']): string {
  return text(t, `executor.actions.owner.${value}`);
}

function modeLabel(t: Translate, value: string): string | undefined {
  return value === 'paper' || value === 'live' || value === 'testnet' || value === 'backtest'
    ? text(t, `executor.actions.mode.${value}`)
    : undefined;
}

function sideLabel(t: Translate, value: 'host' | 'client'): string {
  return text(t, `executor.actions.side.${value}`);
}

function classLabel(t: Translate, value: string | undefined): string | undefined {
  return value === 'render' || value === 'display' || value === 'headless'
    ? text(t, `executor.actions.class.${value}`)
    : undefined;
}

function linkLabel(t: Translate, status: ExecutorSessionView['link']['status']): string {
  return text(t, `executor.actions.link.${status}`);
}

function outcomeLabel(t: Translate, outcome: ActionTrace['outcome']): string {
  return text(t, `executor.actions.outcome.${outcome}`);
}

function downloadJson(name: string, body: string): void {
  if (typeof URL.createObjectURL !== 'function') return;
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

function traceMatchesQuery(trace: ActionTrace, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  return trace.action.toLowerCase().includes(needle)
    || (trace.payload ?? '').toLowerCase().includes(needle)
    || (trace.code ?? '').toLowerCase().includes(needle);
}

function formatTime(at: number, locale: string): string {
  try {
    return new Date(at).toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', { hour12: false });
  } catch {
    return new Date(at).toISOString().slice(11, 19);
  }
}

function toneOf(group: ComposeActionGroup): string {
  if (group.total === 0) return 'idle';
  if (group.available === 0) return 'bad';
  return group.available === group.total ? 'good' : 'warn';
}

function DashboardHead({
  view,
  range,
  dirty,
  t,
  onRange,
  onReset,
  onRefresh,
}: {
  readonly view: ExecutorSessionView;
  readonly range: TraceRange;
  readonly dirty: boolean;
  readonly t: Translate;
  onRange(value: TraceRange): void;
  onReset(): void;
  onRefresh(): void;
}): ReactElement {
  return (
    <header className="dsh-invest-executor-context-act-mast">
      <div className="dsh-invest-executor-context-act-mast-lead">
        <h2 className="dsh-invest-executor-context-act-title">{text(t, 'executor.actions.contextTab')}</h2>
        <p className="dsh-invest-executor-context-act-kicker">
          {(view.link.sessionIds?.length ?? 0) === 0
            ? linkLabel(t, view.link.status)
            : `${text(t, 'executor.actions.debug.linked')} · ${linkLabel(t, view.link.status)}`}
        </p>
      </div>
      <div className="dsh-invest-executor-context-act-mast-actions">
        <div className="dsh-invest-executor-context-act-filters" role="group">
          {(['all', '30m', '5m'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className="dsh-invest-executor-context-act-filter"
              data-range={value}
              aria-pressed={range === value}
              onClick={() => onRange(value)}
            >
              {text(t, `executor.actions.range.${value}`)}
            </button>
          ))}
        </div>
        {dirty ? (
          <button type="button" className="dsh-invest-executor-context-act-text-button" data-actions-reset onClick={onReset}>
            {text(t, 'executor.actions.reset')}
          </button>
        ) : null}
        <button type="button" className="dsh-invest-executor-context-act-button" data-actions-refresh onClick={onRefresh}>
          <IconRefresh size={13} />
          {text(t, 'executor.actions.refresh')}
        </button>
      </div>
    </header>
  );
}

function ComposeCard({ groups, highlight, t }: { readonly groups: readonly ComposeActionGroup[]; readonly highlight: string | null; readonly t: Translate }): ReactElement {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const total = groups.reduce((sum, group) => sum + group.total, 0);
  const available = groups.reduce((sum, group) => sum + group.available, 0);
  return (
    <section className="dsh-invest-executor-context-act-card dsh-invest-executor-context-act-card-compose" data-section="compose">
      <CardHead
        icon={<IconTerminal size={14} />}
        title={text(t, 'executor.actions.compose.title')}
        meta={`${text(t, 'executor.actions.compose.sub', { count: total })} · ${available}/${total} ${text(t, 'executor.actions.available')}`}
      />
      <div className="dsh-invest-executor-context-act-card-body">
      {groups.length === 0 ? (
        <p className="dsh-invest-executor-context-act-empty" data-empty="compose">
          {text(t, 'executor.actions.compose.empty')}
        </p>
      ) : (
        <div className="dsh-invest-executor-context-act-groups">
          {groups.map((group) => (
            <article key={group.id} className="dsh-invest-executor-context-act-group" data-compose-group={group.id}>
              <header className="dsh-invest-executor-context-act-group-head">
                <span className="dsh-invest-executor-context-act-group-index">
                  {group.id === 'compose' ? text(t, 'executor.actions.compose.compose') : group.label}
                </span>
                {modeLabel(t, group.mode) === undefined ? null : (
                  <span className="dsh-invest-executor-context-act-group-mode">{modeLabel(t, group.mode)}</span>
                )}
                <span className="dsh-invest-executor-context-act-group-count">
                  {group.available}/{group.total}
                </span>
              </header>
              <div className="dsh-invest-executor-context-act-rows">
                {group.rows.map((row) => {
                  const key = `${group.id}:${row.actionId}`;
                  const open = expanded.has(key);
                  return (
                    <div key={key} className="dsh-invest-executor-context-act-row-wrap">
                      <button
                        type="button"
                        className="dsh-invest-executor-context-act-row"
                        data-compose-action={row.name}
                        data-highlight={highlight === row.name}
                        aria-expanded={open}
                        onClick={() => toggle(key)}
                      >
                        <span className="dsh-invest-executor-context-act-name">{row.name}</span>
                        <span className="dsh-invest-executor-context-act-row-tags">
                          <Tag>{ownerLabel(t, row.owner)}</Tag>
                          <Tag tone={row.riskClass}>{riskLabel(t, row.riskClass)}</Tag>
                        </span>
                        <span className="dsh-invest-executor-context-act-row-state" data-available={row.available !== false}>
                          {row.available === false ? text(t, 'executor.actions.unavailable') : text(t, 'executor.actions.available')}
                        </span>
                      </button>
                      {!open ? null : (
                        <div className="dsh-invest-executor-context-act-detail" data-compose-detail>
                          <div className="dsh-invest-executor-context-act-field">
                            <span className="dsh-invest-executor-context-act-field-label">inputSchema</span>
                            <pre className="dsh-invest-executor-context-act-pre">{JSON.stringify(row.inputSchema, null, 2)}</pre>
                          </div>
                          {row.capabilities === undefined ? null : (
                            <div className="dsh-invest-executor-context-act-field">
                              <span className="dsh-invest-executor-context-act-field-label">{text(t, 'executor.actions.capabilities')}</span>
                              <pre className="dsh-invest-executor-context-act-pre">{JSON.stringify(row.capabilities, null, 2)}</pre>
                            </div>
                          )}
                          <div className="dsh-invest-executor-context-act-facts">
                            <div>
                              <span className="dsh-invest-executor-context-act-field-label">{text(t, 'executor.actions.target')}</span>
                              <code>{JSON.stringify(row.target)}</code>
                            </div>
                            {row.admission === undefined ? null : (
                              <div>
                                <span className="dsh-invest-executor-context-act-field-label">{text(t, 'executor.actions.admission')}</span>
                                <code>{row.admission}</code>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </article>
          ))}
        </div>
      )}
      </div>
    </section>
  );
}

function CatalogDetail({
  entry,
  t,
  onFilter,
}: {
  readonly entry: ActionCatalogEntry;
  readonly t: Translate;
  onFilter(name: string): void;
}): ReactElement {
  const params = useMemo(() => schemaParamsOf(entry.args), [entry.args]);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    if (entry.example === undefined) return;
    void navigator.clipboard?.writeText(JSON.stringify(entry.example, null, 2)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    }).catch(() => undefined);
  };
  return (
    <div className="dsh-invest-executor-context-act-catalog-detail" data-catalog-detail>
      <header className="dsh-invest-executor-context-act-catalog-head">
        <strong>{entry.title}</strong>
        <code>{entry.name}</code>
        <button type="button" className="dsh-invest-executor-context-act-text-button" data-catalog-filter onClick={() => onFilter(entry.name)}>
          {text(t, 'executor.actions.catalog.filterAction')}
        </button>
      </header>
      <dl className="dsh-invest-executor-context-act-facts dsh-invest-executor-context-act-definition">
        <div>
          <dt>{text(t, 'executor.actions.detail.side')}</dt>
          <dd>{sideLabel(t, entry.side)}</dd>
        </div>
        {classLabel(t, entry.class) === undefined ? null : (
          <div>
            <dt>{text(t, 'executor.actions.detail.class')}</dt>
            <dd>{classLabel(t, entry.class)}</dd>
          </div>
        )}
        <div>
          <dt>{text(t, 'executor.actions.detail.idempotency')}</dt>
          <dd>{text(t, `executor.actions.${entry.idempotency}`)}</dd>
        </div>
        {entry.timeoutMs === undefined ? null : (
          <div>
            <dt>{text(t, 'executor.actions.detail.timeout')}</dt>
            <dd>{entry.timeoutMs} ms</dd>
          </div>
        )}
        {entry.autoOpen === undefined ? null : (
          <div>
            <dt>{text(t, 'executor.actions.detail.autoOpen')}</dt>
            <dd>{entry.autoOpen}</dd>
          </div>
        )}
        {entry.displayAt === undefined ? null : (
          <div>
            <dt>{text(t, 'executor.actions.detail.displayAt')}</dt>
            <dd>{entry.displayAt}</dd>
          </div>
        )}
      </dl>
      <div className="dsh-invest-executor-context-act-params">
        <div className="dsh-invest-executor-context-act-param-head">
          <span className="dsh-invest-executor-context-act-field-label">{text(t, 'executor.actions.catalog.params')}</span>
          <button
            type="button"
            className="dsh-invest-executor-context-act-text-button"
            data-schema-toggle
            aria-expanded={jsonOpen}
            onClick={() => setJsonOpen((value) => !value)}
          >
            {text(t, jsonOpen ? 'executor.actions.catalog.hideJson' : 'executor.actions.catalog.showJson')}
          </button>
        </div>
        {params.length === 0 ? (
          <p className="dsh-invest-executor-context-act-note">{text(t, 'executor.actions.catalog.noParams')}</p>
        ) : (
          <div className="dsh-invest-executor-context-act-param-list">
            {params.map((param) => (
              <div key={param.name} className="dsh-invest-executor-context-act-param-row" data-catalog-param={param.name}>
                <span className="dsh-invest-executor-context-act-param-name">{param.name}</span>
                <span className="dsh-invest-executor-context-act-param-type">{param.type}</span>
                <span
                  className="dsh-invest-executor-context-act-param-req"
                  data-required={param.required}
                  title={param.required ? text(t, 'executor.actions.catalog.required') : undefined}
                >
                  {param.required ? '✓' : '·'}
                </span>
                <span className="dsh-invest-executor-context-act-param-desc">{param.description ?? ''}</span>
              </div>
            ))}
          </div>
        )}
        {jsonOpen ? <pre className="dsh-invest-executor-context-act-pre" data-catalog-schema>{JSON.stringify(entry.args, null, 2)}</pre> : null}
      </div>
      {entry.example === undefined ? null : (
        <div className="dsh-invest-executor-context-act-field">
          <div className="dsh-invest-executor-context-act-field-head">
            <span className="dsh-invest-executor-context-act-field-label">{text(t, 'executor.actions.detail.example')}</span>
            <button type="button" className="dsh-invest-executor-context-act-text-button" data-copy onClick={copy}>
              {copied ? text(t, 'executor.actions.detail.copied') : text(t, 'executor.actions.detail.copy')}
            </button>
          </div>
          <pre className="dsh-invest-executor-context-act-pre" data-catalog-example>{JSON.stringify(entry.example, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

function CatalogBook({
  actions,
  loading,
  status,
  error,
  t,
  query,
  side,
  selected,
  highlight,
  calls,
  sort,
  onQuery,
  onSide,
  onSelect,
  onRetry,
  onHover,
  onFilterAction,
  onSort,
}: {
  readonly actions: readonly ActionCatalogEntry[];
  readonly loading: boolean;
  readonly status: 'loading' | 'ready' | 'error';
  readonly error?: string;
  readonly t: Translate;
  readonly query: string;
  readonly side: 'all' | 'host' | 'client';
  readonly selected: string | null;
  readonly highlight: string | null;
  readonly calls: ReadonlyMap<string, number>;
  readonly sort: CatalogSort;
  onQuery(value: string): void;
  onSide(value: 'all' | 'host' | 'client'): void;
  onSelect(name: string | null): void;
  onRetry(): void;
  onHover(name: string | null): void;
  onFilterAction(name: string): void;
  onSort(value: CatalogSort): void;
}): ReactElement {
  const filtered = useMemo(() => filterCatalog(actions, query, side), [actions, query, side]);
  const sorted = useMemo(() => sortCatalog(filtered, sort, calls), [filtered, sort, calls]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const catalogKey = useCallback((index: number): string => sorted[index]?.name ?? String(index), [sorted]);
  const rowHeight = useCallback((): number => 40, []);
  const rowWindow = useSurfaceWindow(listRef, {
    count: sorted.length,
    getKey: catalogKey,
    estimateSize: rowHeight,
    overscan: 8,
    seed: 20,
    minCount: 0,
  });
  const activeFilter = query.trim() !== '' || side !== 'all';
  useEffect(() => { rowWindow.setActiveKey(null); }, [query, side, sort, actions]);
  return (
    <section className="dsh-invest-executor-context-act-card dsh-invest-executor-context-act-card-catalog" data-section="catalog" aria-busy={loading || undefined}>
      <CardHead
        icon={<IconList size={14} />}
        title={text(t, 'executor.actions.catalog.title')}
        meta={status === 'error' && actions.length === 0
          ? '—'
          : activeFilter
            ? `${filtered.length}/${actions.length}`
            : text(t, 'executor.actions.catalog.sub', { count: actions.length })}
      />
      <div className="dsh-invest-executor-context-act-card-body">
        <div className="dsh-invest-executor-context-act-tools">
          <input
            className="dsh-invest-executor-context-act-search"
            data-catalog-search
            value={query}
            placeholder={text(t, 'executor.actions.catalog.search')}
            aria-label={text(t, 'executor.actions.catalog.search')}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || query === '') return;
              event.preventDefault();
              event.stopPropagation();
              onQuery('');
            }}
          />
          {query === '' ? null : (
            <button type="button" className="dsh-invest-executor-context-act-text-button" data-catalog-clear onClick={() => onQuery('')}>
              {text(t, 'executor.actions.catalog.clear')}
            </button>
          )}
          <div className="dsh-invest-executor-context-act-filters" role="group">
            {(['all', 'host', 'client'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className="dsh-invest-executor-context-act-filter"
                data-side={value}
                aria-pressed={side === value}
                onClick={() => onSide(value)}
              >
                {text(t, `executor.actions.catalog.${value}`)}
                <span className="dsh-invest-executor-context-act-filter-count">
                  {value === 'all' ? actions.length : actions.filter((entry) => entry.side === value).length}
                </span>
              </button>
            ))}
          </div>
          <div className="dsh-invest-executor-context-act-filters" role="group">
            {(['name', 'calls', 'side'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className="dsh-invest-executor-context-act-filter"
                data-catalog-sort={value}
                aria-pressed={sort === value}
                onClick={() => onSort(value)}
              >
                {text(t, `executor.actions.catalog.sort.${value}`)}
              </button>
            ))}
          </div>
        </div>
        <div ref={listRef} className="dsh-invest-executor-context-act-index-scroll" data-catalog-scroll onKeyDown={rowWindow.onKeyDown}>
        {loading ? (
          <div data-catalog-loading>
            <span className="dsh-invest-executor-context-act-sr">{text(t, 'executor.actions.loading')}</span>
            <SkeletonRows rows={5} />
          </div>
        ) : error !== undefined && actions.length === 0 ? (
          <CardError message={error} label={text(t, 'executor.actions.catalog.unavailable')} t={t} onRetry={onRetry} />
        ) : actions.length === 0 ? (
          <p className="dsh-invest-executor-context-act-empty" data-empty="catalog">{text(t, 'executor.actions.catalog.empty')}</p>
        ) : filtered.length === 0 ? (
          <p className="dsh-invest-executor-context-act-empty" data-empty="catalog-filter">{text(t, 'executor.actions.catalog.noMatch')}</p>
        ) : (
          <>
            {rowWindow.topPad > 0 ? <div style={{ height: rowWindow.topPad }} aria-hidden="true" /> : null}
            <div className="dsh-invest-executor-context-act-index-list">
            {sorted.slice(rowWindow.from, rowWindow.to + 1).map((entry) => {
              const open = selected === entry.name;
              return (
                <div key={entry.name} ref={rowWindow.measure(entry.name)} className="dsh-invest-executor-context-act-catalog-item" data-vrow-key={entry.name}>
                  <button
                    type="button"
                    className="dsh-invest-executor-context-act-catalog-row"
                    data-catalog-row={entry.name}
                    data-highlight={highlight === entry.name}
                    aria-expanded={open}
                    tabIndex={rowWindow.tabIndexFor(entry.name)}
                    onFocus={() => rowWindow.setActiveKey(entry.name)}
                    onClick={() => onSelect(open ? null : entry.name)}
                    onMouseEnter={() => onHover(entry.name)}
                    onMouseLeave={() => onHover(null)}
                  >
                    <span className="dsh-invest-executor-context-act-catalog-mark" aria-hidden="true">{open ? <IconMinus size={12} /> : <IconPlus size={12} />}</span>
                    <span className="dsh-invest-executor-context-act-catalog-name">{entry.name}</span>
                    <span className="dsh-invest-executor-context-act-catalog-side">
                      {sideLabel(t, entry.side)}
                      {(calls.get(entry.name) ?? 0) > 0 ? ` ×${calls.get(entry.name)}` : ''}
                    </span>
                  </button>
                  {open ? <CatalogDetail entry={entry} t={t} onFilter={onFilterAction} /> : null}
                </div>
              );
            })}
            </div>
            {rowWindow.bottomPad > 0 ? <div style={{ height: rowWindow.bottomPad }} aria-hidden="true" /> : null}
          </>
        )}
        </div>
      </div>
    </section>
  );
}

function KpiCard({
  traces,
  previous,
  loading,
  error,
  t,
  onRetry,
  onPick,
}: {
  readonly traces: readonly ActionTrace[];
  readonly previous: readonly ActionTrace[];
  readonly loading: boolean;
  readonly error?: string;
  readonly t: Translate;
  onRetry(): void;
  onPick(filter: TraceFilter): void;
}): ReactElement {
  const total = traces.length;
  const ok = traces.filter((trace) => trace.outcome === 'ok').length;
  const avg = total === 0 ? null : Math.round(traces.reduce((sum, trace) => sum + trace.ms, 0) / total);
  const sorted = traces.map((trace) => trace.ms).sort((a, b) => a - b);
  const p95 = sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!;
  const prevTotal = previous.length;
  const prevOk = previous.filter((trace) => trace.outcome === 'ok').length;
  const prevAvg = prevTotal === 0 ? null : Math.round(previous.reduce((sum, trace) => sum + trace.ms, 0) / prevTotal);
  const prevSorted = previous.map((trace) => trace.ms).sort((a, b) => a - b);
  const prevP95 = prevSorted.length === 0 ? null : prevSorted[Math.min(prevSorted.length - 1, Math.floor(prevSorted.length * 0.95))]!;
  const deltaOf = (current: number | null, before: number | null, unit: '%' | 'pt'): string | undefined => {
    if (current === null || before === null || before === 0) return undefined;
    const delta = unit === 'pt' ? current - before : (current - before) / before * 100;
    if (!Number.isFinite(delta) || Math.abs(delta) < 0.5) return undefined;
    return `${delta > 0 ? '+' : ''}${Math.round(delta)}${unit}`;
  };
  const okPct = total === 0 ? null : Math.round(ok / total * 100);
  const prevOkPct = prevTotal === 0 ? null : Math.round(prevOk / prevTotal * 100);
  const cells: readonly {
    key: string;
    label: string;
    value: string;
    tip: string;
    delta?: string | undefined;
    filter?: TraceFilter;
  }[] = [
    {
      key: 'calls', label: text(t, 'executor.actions.kpi.calls'), value: String(total),
      tip: text(t, 'executor.actions.kpi.callsTip'),
      delta: deltaOf(total, prevTotal, '%'), filter: 'all',
    },
    {
      key: 'okRate', label: text(t, 'executor.actions.kpi.okRate'), value: okPct === null ? '—' : `${okPct}%`,
      tip: text(t, 'executor.actions.kpi.okRateTip'),
      delta: deltaOf(okPct, prevOkPct, 'pt'), filter: 'ok',
    },
    {
      key: 'avg', label: text(t, 'executor.actions.kpi.avg'), value: avg === null ? '—' : formatLatency(avg),
      tip: text(t, 'executor.actions.kpi.avgTip'), delta: deltaOf(avg, prevAvg, '%'),
    },
    {
      key: 'p95', label: text(t, 'executor.actions.kpi.p95'), value: p95 === null ? '—' : formatLatency(p95),
      tip: text(t, 'executor.actions.kpi.p95Tip'), delta: deltaOf(p95, prevP95, '%'),
    },
  ];
  return (
    <section className="dsh-invest-executor-context-act-card dsh-invest-executor-context-act-card-kpi" data-section="kpi">
      <CardHead icon={<IconChart size={14} />} title={text(t, 'executor.actions.kpi.title')} meta={previous.length === 0 ? undefined : text(t, 'executor.actions.kpi.delta')} />
      <div className="dsh-invest-executor-context-act-card-body">
        {loading ? <SkeletonKpi /> : error !== undefined ? (
          <CardError message={error} label={text(t, 'executor.actions.debug.tracesUnavailable')} t={t} onRetry={onRetry} />
        ) : (
        <div className="dsh-invest-executor-context-act-kpi-grid" aria-live="polite">
          {cells.map((cell) => {
            const content = (
              <>
                <span>{cell.label}</span>
                <b>{cell.value}</b>
                {cell.delta === undefined ? null : <small data-tone={cell.delta.startsWith('-') ? 'down' : 'up'}>{cell.delta}</small>}
              </>
            );
            return cell.filter === undefined ? (
              <div key={cell.key} className="dsh-invest-executor-context-act-kpi" data-kpi={cell.key} title={cell.tip}>
                {content}
              </div>
            ) : (
              <button
                key={cell.key}
                type="button"
                className="dsh-invest-executor-context-act-kpi dsh-invest-executor-context-act-kpi-pick"
                data-kpi={cell.key}
                title={cell.tip}
                onClick={() => onPick(cell.filter!)}
              >
                {content}
              </button>
            );
          })}
        </div>
        )}
      </div>
    </section>
  );
}

function StatsCard({
  groups,
  actions,
  traces,
  loading,
  error,
  t,
  onRetry,
}: {
  readonly groups: readonly ComposeActionGroup[];
  readonly actions: readonly ActionCatalogEntry[];
  readonly traces: readonly ActionTrace[];
  readonly loading: boolean;
  readonly error?: string;
  readonly t: Translate;
  onRetry(): void;
}): ReactElement {
  const catalog = useMemo(() => actionStatsOf(actions), [actions]);
  const calls = useMemo(() => traceStatsOf(traces), [traces]);
  const totalCompose = groups.reduce((sum, group) => sum + group.total, 0);
  const availableCompose = groups.reduce((sum, group) => sum + group.available, 0);
  const groupLabelOf = (group: ComposeActionGroup): string => group.id === 'compose'
    ? text(t, 'executor.actions.compose.compose')
    : group.label;
  const groupColors = useMemo(() => sliceColorsOf(groups.map((group) => group.id)), [groups]);
  const groupColorOf = (id: string): string => groupColors.get(id) ?? sliceColorOf(id);
  const readinessSegments: DonutSegment[] = groups.map((group) => ({
    key: group.id,
    label: groupLabelOf(group),
    value: group.total,
    color: groupColorOf(group.id),
  })).filter((segment) => segment.value > 0);
  const readinessRows: SliceRow[] = groups.map((group) => ({
    key: group.id,
    label: groupLabelOf(group),
    color: groupColorOf(group.id),
    pct: totalCompose === 0 ? 0 : Math.round(group.total / totalCompose * 100),
    value: `${group.available}/${group.total}`,
    sub: `${group.total === 0 ? 0 : Math.round(group.available / group.total * 100)}% ${text(t, 'executor.actions.stats.available')}`,
  }));
  const outcomeSegments: DonutSegment[] = [
    { key: 'ok', label: text(t, 'executor.actions.outcome.ok'), value: calls.ok, color: SLICE_COLORS[0]! },
    { key: 'rejected', label: text(t, 'executor.actions.outcome.rejected'), value: calls.rejected, color: SLICE_COLORS[1]! },
    { key: 'failed', label: text(t, 'executor.actions.outcome.failed'), value: calls.failed, color: SLICE_COLORS[4]! },
  ].filter((segment) => segment.value > 0);
  const outcomeRows: SliceRow[] = [
    { key: 'ok', label: text(t, 'executor.actions.outcome.ok'), color: SLICE_COLORS[0]!, value: calls.ok },
    { key: 'rejected', label: text(t, 'executor.actions.outcome.rejected'), color: SLICE_COLORS[1]!, value: calls.rejected },
    { key: 'failed', label: text(t, 'executor.actions.outcome.failed'), color: SLICE_COLORS[4]!, value: calls.failed },
  ].map((row) => ({ ...row, value: String(row.value), pct: calls.total === 0 ? 0 : Math.round(row.value / calls.total * 100), dim: row.value === 0 }));
  const compositionSegments: DonutSegment[] = [
    { key: 'host', label: text(t, 'executor.actions.side.host'), value: catalog.host, color: SLICE_COLORS[2]! },
    { key: 'client', label: text(t, 'executor.actions.side.client'), value: catalog.client, color: SLICE_COLORS[5]! },
  ].filter((segment) => segment.value > 0);
  const compositionRows: SliceRow[] = [
    { key: 'host', label: text(t, 'executor.actions.side.host'), color: SLICE_COLORS[2]!, value: catalog.host },
    { key: 'client', label: text(t, 'executor.actions.side.client'), color: SLICE_COLORS[5]!, value: catalog.client },
  ].map((row) => ({ ...row, value: String(row.value), pct: catalog.total === 0 ? 0 : Math.round(row.value / catalog.total * 100), dim: row.value === 0 }));
  return (
    <section className="dsh-invest-executor-context-act-card dsh-invest-executor-context-act-card-stats" data-section="stats" aria-busy={loading || undefined}>
      <CardHead
        icon={<IconChart size={14} />}
        title={text(t, 'executor.actions.stats.title')}
        meta={`${text(t, 'executor.actions.catalog.sub', { count: catalog.total })} · ${text(t, 'executor.actions.stats.calls', { count: calls.total })}`}
      />
      <div className="dsh-invest-executor-context-act-card-body">
        {loading ? <SkeletonPies /> : error !== undefined ? (
          <CardError message={error} label={text(t, 'executor.actions.debug.tracesUnavailable')} t={t} onRetry={onRetry} />
        ) : (
        <div className="dsh-invest-executor-context-act-pie-stack">
          <PieBlock
            title={text(t, 'executor.actions.stats.readiness')}
            label={text(t, 'executor.actions.stats.readiness')}
            segments={readinessSegments}
            rows={readinessRows}
            centerTop={`${availableCompose}/${totalCompose}`}
            centerSub={text(t, 'executor.actions.stats.available')}
            size={82}
            footer={groups.length === 0 ? <p className="dsh-invest-executor-context-act-note">{text(t, 'executor.actions.stats.noActions')}</p> : undefined}
          />
          <PieBlock
            title={text(t, 'executor.actions.stats.outcomes')}
            label={text(t, 'executor.actions.stats.outcomes')}
            segments={outcomeSegments}
            rows={outcomeRows}
            centerTop={String(calls.total)}
            centerSub={text(t, 'executor.actions.stats.callsShort')}
            size={82}
            footer={calls.total === 0 ? <p className="dsh-invest-executor-context-act-note">{text(t, 'executor.actions.stats.noCalls')}</p> : undefined}
          />
          <PieBlock
            title={text(t, 'executor.actions.stats.composition')}
            label={text(t, 'executor.actions.stats.composition')}
            segments={compositionSegments}
            rows={compositionRows}
            centerTop={String(catalog.total)}
            centerSub={text(t, 'executor.actions.stats.entries')}
            size={82}
            footer={catalog.classes.length === 0 ? undefined : (
              <div className="dsh-invest-executor-context-act-class-list">
                {catalog.classes.map((entry) => (
                  <span key={entry.key}>{text(t, `executor.actions.class.${entry.key}`)} {entry.count}</span>
                ))}
              </div>
            )}
          />
        </div>
        )}
      </div>
    </section>
  );
}

function LatencyCard({
  traces,
  sort,
  selected,
  loading,
  error,
  locale,
  t,
  onSort,
  onHoverAction,
  onPickAction,
  onRetry,
}: {
  readonly traces: readonly ActionTrace[];
  readonly sort: LatencySort;
  readonly selected: string | null;
  readonly loading: boolean;
  readonly error?: string;
  readonly locale: string;
  readonly t: Translate;
  onSort(value: LatencySort): void;
  onRetry(): void;
  onHoverAction(action: string | null): void;
  onPickAction(action: string | null): void;
}): ReactElement {
  const stats = useMemo(() => traceStatsOf(traces), [traces]);
  const [expanded, setExpanded] = useState(false);
  const slices = useMemo(() => latencySlicesOf(traces, expanded ? 24 : 6, sort), [traces, sort, expanded]);
  const buckets = useMemo(() => latencyBucketsOf(traces), [traces]);
  const maxCalls = buckets.reduce((max, bucket) => Math.max(max, bucket.calls), 1);
  const actionColors = useMemo(() => sliceColorsOf([...new Set(traces.map((trace) => trace.action)), 'other']), [traces]);
  const colorOf = (action: string): string => actionColors.get(action === '' ? 'other' : action) ?? sliceColorOf(action === '' ? 'other' : action);
  const totalMs = slices.reduce((sum, slice) => sum + slice.totalMs, 0);
  const segments: DonutSegment[] = slices.map((slice) => ({
    key: slice.action === '' ? 'other' : slice.action,
    label: slice.action === '' ? text(t, 'executor.actions.latency.other') : slice.action,
    value: slice.totalMs,
    color: colorOf(slice.action),
  }));
  const rows: SliceRow[] = slices.map((slice) => ({
    key: slice.action === '' ? 'other' : slice.action,
    label: slice.action === '' ? text(t, 'executor.actions.latency.other') : slice.action,
    color: colorOf(slice.action),
    pct: totalMs === 0 ? 0 : Math.round(slice.totalMs / totalMs * 100),
    value: formatLatency(slice.totalMs),
    sub: `${text(t, 'executor.actions.stats.calls', { count: slice.calls })} · ${text(t, 'executor.actions.stats.avg', { ms: slice.avgMs })}`,
  }));
  const sorts: readonly LatencySort[] = ['total', 'avg', 'count', 'name'];
  return (
    <section className="dsh-invest-executor-context-act-card dsh-invest-executor-context-act-card-latency" data-section="latency" data-expanded={expanded ? true : undefined} aria-busy={loading || undefined}>
      <CardHead
        icon={<IconChart size={14} />}
        title={text(t, 'executor.actions.stats.latency')}
        meta={text(t, 'executor.actions.stats.calls', { count: stats.total })}
      >
        <div className="dsh-invest-executor-context-act-filters" role="group">
          <button
            type="button"
            className="dsh-invest-executor-context-act-filter"
            data-latency-expand
            aria-pressed={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {text(t, expanded ? 'executor.actions.latency.collapse' : 'executor.actions.latency.expand')}
          </button>
          {sorts.map((value) => (
            <button
              key={value}
              type="button"
              className="dsh-invest-executor-context-act-filter"
              data-latency-sort={value}
              aria-pressed={sort === value}
              onClick={() => onSort(value)}
            >
              {text(t, `executor.actions.latency.sort.${value}`)}
            </button>
          ))}
        </div>
      </CardHead>
      <div className="dsh-invest-executor-context-act-card-body">
        {loading ? (
          <SkeletonPie />
        ) : error !== undefined ? (
          <CardError message={error} label={text(t, 'executor.actions.debug.tracesUnavailable')} t={t} onRetry={onRetry} />
        ) : stats.total === 0 ? (
          <p className="dsh-invest-executor-context-act-empty">{text(t, 'executor.actions.stats.noCalls')}</p>
        ) : (
          <PieBlock
            title={text(t, 'executor.actions.stats.latency')}
            label={text(t, 'executor.actions.stats.latency')}
            segments={segments}
            rows={rows}
            centerTop={formatLatency(totalMs)}
            centerSub={text(t, 'executor.actions.latency.total')}
            size={108}
            selectedKey={selected === null ? null : selected === '' ? 'other' : selected}
            footer={traces.length === 0 ? undefined : (
              <>
                <div className="dsh-invest-executor-context-act-latency-buckets" data-latency-buckets aria-hidden="true">
                  {buckets.map((bucket, index) => (
                    <i
                      key={index}
                      data-empty={bucket.calls === 0}
                      style={{ height: `${Math.max(6, Math.round(bucket.calls / maxCalls * 100))}%` }}
                      title={`${formatTime(bucket.start, locale)} · ${bucket.calls}`}
                    />
                  ))}
                </div>
                <div className="dsh-invest-executor-context-act-latency-span">
                  {formatTime(Math.min(...traces.map((trace) => trace.at)), locale)} – {formatTime(Math.max(...traces.map((trace) => trace.at)), locale)}
                </div>
              </>
            )}
            onHoverKey={(key) => onHoverAction(key === null || key === 'other' ? null : key)}
            onPickKey={(key) => onPickAction(key === 'other' ? null : key)}
          />
        )}
      </div>
    </section>
  );
}

function TrendCard({
  traces,
  locale,
  t,
}: {
  readonly traces: readonly ActionTrace[];
  readonly locale: string;
  readonly t: Translate;
}): ReactElement {
  const [count, setCount] = useState(16);
  const [hover, setHover] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const buckets = useMemo(() => latencyBucketsOf(traces, count), [traces, count]);
  const maxCalls = buckets.reduce((max, bucket) => Math.max(max, bucket.calls), 1);
  const active = picked ?? hover;
  const selected = active === null ? undefined : buckets[active];
  return (
    <section className="dsh-invest-executor-context-act-card dsh-invest-executor-context-act-card-trend" data-section="trend">
      <CardHead
        icon={<IconChart size={14} />}
        title={text(t, 'executor.actions.trend.title')}
        meta={text(t, 'executor.actions.stats.calls', { count: traces.length })}
      >
        <div className="dsh-invest-executor-context-act-filters" role="group">
          {[12, 24, 48].map((value) => (
            <button
              key={value}
              type="button"
              className="dsh-invest-executor-context-act-filter"
              data-trend-buckets={value}
              aria-pressed={count === value}
              onClick={() => { setCount(value); setPicked(null); setHover(null); }}
            >
              {value}
            </button>
          ))}
        </div>
      </CardHead>
      <div className="dsh-invest-executor-context-act-card-body">
        {traces.length === 0 ? (
          <p className="dsh-invest-executor-context-act-empty">{text(t, 'executor.actions.stats.noCalls')}</p>
        ) : (
          <>
            <div className="dsh-invest-executor-context-act-trend-chart" data-trend-chart>
              {buckets.map((bucket, index) => (
                <button
                  key={index}
                  type="button"
                  className="dsh-invest-executor-context-act-trend-bar"
                  data-empty={bucket.calls === 0}
                  data-active={active === index}
                  aria-label={`${formatTime(bucket.start, locale)} · ${bucket.calls}`}
                  aria-pressed={picked === index}
                  style={{ height: `${Math.max(4, Math.round(bucket.calls / maxCalls * 100))}%` }}
                  onMouseEnter={() => setHover(index)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(index)}
                  onBlur={() => setHover(null)}
                  onClick={() => setPicked((value) => value === index ? null : index)}
                />
              ))}
            </div>
            <div className="dsh-invest-executor-context-act-trend-axis">
              <span>{formatTime(buckets[0]!.start, locale)}</span>
              <span>{formatTime(buckets[Math.floor(buckets.length / 2)]!.start, locale)}</span>
              <span>{formatTime(buckets[buckets.length - 1]!.end, locale)}</span>
            </div>
            <div className="dsh-invest-executor-context-act-trend-detail" data-trend-detail>
              {selected === undefined ? (
                <span>{text(t, 'executor.actions.trend.title')}</span>
              ) : (
                <>
                  <time>{formatTime(selected.start, locale)} – {formatTime(selected.end, locale)}</time>
                  <span>{text(t, 'executor.actions.stats.calls', { count: selected.calls })}</span>
                  <span>{formatLatency(selected.totalMs)}</span>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function ActionEventsCard({
  link,
  traces,
  since,
  loading,
  filter,
  actionFilter,
  range,
  highlight,
  query,
  locale,
  error,
  t,
  onFilter,
  onQuery,
  onClearAction,
  onRetry,
  onHoverAction,
}: {
  readonly link: ExecutorSessionView['link'];
  readonly traces: readonly ActionTrace[];
  readonly since: number | undefined;
  readonly loading: boolean;
  readonly filter: TraceFilter;
  readonly actionFilter: string | null;
  readonly range: TraceRange;
  readonly highlight: string | null;
  readonly query: string;
  readonly locale: string;
  readonly error?: string;
  readonly t: Translate;
  onFilter(value: TraceFilter): void;
  onQuery(value: string): void;
  onClearAction(): void;
  onRetry(): void;
  onHoverAction(action: string | null): void;
}): ReactElement {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [copied, setCopied] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const scoped = actionFilter === null ? traces : traces.filter((entry) => entry.action === actionFilter);
  const searched = scoped.filter((entry) => traceMatchesQuery(entry, query));
  const filtered = filterTraces(searched, filter);
  const traceKey = useCallback((index: number): string => {
    const entry = filtered[index];
    return entry === undefined ? String(index) : `${entry.at}:${entry.action}:${index}`;
  }, [filtered]);
  const rowHeight = useCallback((): number => 40, []);
  const rowWindow = useSurfaceWindow(bodyRef, {
    count: filtered.length,
    getKey: traceKey,
    estimateSize: rowHeight,
    overscan: 8,
    seed: 20,
    minCount: 0,
  });
  useEffect(() => { rowWindow.setActiveKey(null); }, [filter, actionFilter, traces]);
  useEffect(() => {
    if (actionFilter === null) return;
    rowWindow.scrollToIndex(0);
    // 只在筛选变化时回顶；scrollToIndex 的身份随窗口尺寸变化，不能进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionFilter]);
  const toggle = (key: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const copyVisible = (): void => {
    const body = JSON.stringify(filtered.map((entry) => ({
      at: entry.at, action: entry.action, outcome: entry.outcome, ms: entry.ms, code: entry.code, payload: entry.payload,
    })), null, 2);
    void navigator.clipboard?.writeText(body).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    }).catch(() => undefined);
  };
  const exportVisible = (): void => {
    downloadJson('action-events.json', JSON.stringify(filtered.map((entry) => ({
      at: entry.at, action: entry.action, outcome: entry.outcome, ms: entry.ms, code: entry.code, payload: entry.payload,
    })), null, 2));
  };
  const filters = (
    <div className="dsh-invest-executor-context-act-filters" role="group">
      {(['all', 'ok', 'rejected', 'failed'] as const).map((value) => (
        <button
          key={value}
          type="button"
          className="dsh-invest-executor-context-act-filter"
          data-trace-filter={value}
          aria-pressed={filter === value}
          onClick={() => onFilter(value)}
        >
          {value === 'all' ? text(t, 'executor.actions.debug.all') : text(t, `executor.actions.outcome.${value}`)}
          <span className="dsh-invest-executor-context-act-filter-count">{filterTraces(scoped, value).length}</span>
        </button>
      ))}
      <button type="button" className="dsh-invest-executor-context-act-text-button" data-events-copy data-copied={copied || undefined} title={text(t, copied ? 'executor.actions.events.copied' : 'executor.actions.events.copy')} onClick={copyVisible}>
        {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
      </button>
      <button type="button" className="dsh-invest-executor-context-act-text-button" data-events-export title={text(t, 'executor.actions.events.export')} onClick={exportVisible}>
        <IconDownload size={12} />
      </button>
    </div>
  );
  if ((link.sessionIds?.length ?? 0) === 0) {
    return (
      <section className="dsh-invest-executor-context-act-card dsh-invest-executor-context-act-card-events" data-section="actions-events">
        <CardHead icon={<IconActivity size={14} />} title={text(t, 'executor.actions.events.actionTitle')}>
          {filters}
        </CardHead>
        <div className="dsh-invest-executor-context-act-card-body">
          <p className="dsh-invest-executor-context-act-empty" data-debug-unlinked>
            {text(t, 'executor.actions.debug.unlinked')}
          </p>
        </div>
      </section>
    );
  }
  return (
    <section className="dsh-invest-executor-context-act-card dsh-invest-executor-context-act-card-events" data-section="actions-events" data-debug-linked aria-busy={loading || undefined}>
      <CardHead
        icon={<IconActivity size={14} />}
        title={text(t, 'executor.actions.events.actionTitle')}
        meta={text(t, 'executor.actions.events.count', { count: filtered.length })}
      >
        {actionFilter === null ? null : (
          <button type="button" className="dsh-invest-executor-context-act-chip" data-action-filter-clear title={text(t, 'executor.actions.events.clear')} onClick={onClearAction}>
            {actionFilter} ×
          </button>
        )}
        {filters}
      </CardHead>
      <div ref={bodyRef} className="dsh-invest-executor-context-act-card-body">
        <div className="dsh-invest-executor-context-act-search-row">
          <input
            className="dsh-invest-executor-context-act-search"
            data-trace-search
            value={query}
            placeholder={text(t, 'executor.actions.events.search')}
            aria-label={text(t, 'executor.actions.events.search')}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || query === '') return;
              event.preventDefault();
              onQuery('');
            }}
          />
          {query === '' ? null : (
            <button type="button" className="dsh-invest-executor-context-act-text-button" data-trace-search-clear onClick={() => onQuery('')}>
              {text(t, 'executor.actions.catalog.clear')}
            </button>
          )}
        </div>
        {loading ? (
          <SkeletonRows rows={4} />
        ) : error !== undefined ? (
          <CardError message={error} label={text(t, 'executor.actions.debug.tracesUnavailable')} t={t} onRetry={onRetry} />
        ) : filtered.length === 0 ? (
          <p className="dsh-invest-executor-context-act-empty" data-empty="traces">
            {query !== ''
              ? text(t, 'executor.actions.events.noMatch')
              : actionFilter !== null
              ? text(t, 'executor.actions.events.actionEmpty', { action: actionFilter })
              : range !== 'all' && traces.length === 0
                ? text(t, 'executor.actions.events.rangeEmpty')
                : scoped.length > 0
                  ? text(t, 'executor.actions.debug.noMatch')
                  : since === undefined
                    ? text(t, 'executor.actions.debug.tracesUnavailable')
                    : text(t, 'executor.actions.debug.empty')}
          </p>
        ) : (
          <>
            <ol
              className="dsh-invest-executor-context-act-entries"
              onKeyDown={rowWindow.onKeyDown}
            >
              {rowWindow.topPad > 0 ? <li className="dsh-invest-executor-context-act-vpad" style={{ height: rowWindow.topPad }} aria-hidden="true" /> : null}
              {filtered.slice(rowWindow.from, rowWindow.to + 1).map((entry, offset) => {
                const index = rowWindow.from + offset;
                const key = `${entry.at}:${entry.action}:${index}`;
                const open = expanded.has(key);
                const day = formatDay(entry.at, locale === 'zh' ? 'zh' : 'en');
                const previous = index === 0 ? undefined : filtered[index - 1];
                const showDay = previous === undefined || formatDay(previous.at, locale === 'zh' ? 'zh' : 'en') !== day;
                return (
                  <li
                    key={key}
                    className="dsh-invest-executor-context-act-entry"
                    data-trace={entry.action}
                    data-outcome={entry.outcome}
                    data-highlight={highlight === entry.action}
                    ref={rowWindow.measure(key)}
                    data-vrow-key={key}
                    onMouseEnter={() => onHoverAction(entry.action)}
                    onMouseLeave={() => onHoverAction(null)}
                  >
                    {showDay ? <div className="dsh-invest-executor-context-act-day" data-day>{day}</div> : null}
                    <button
                      type="button"
                      className="dsh-invest-executor-context-act-entry-row"
                      data-trace-row
                      tabIndex={rowWindow.tabIndexFor(key)}
                      aria-expanded={open}
                      onFocus={() => rowWindow.setActiveKey(key)}
                      onClick={() => toggle(key)}
                    >
                      <time className="dsh-invest-executor-context-act-time">{formatTime(entry.at, locale)}</time>
                      <span className="dsh-invest-executor-context-act-stamp" data-outcome={entry.outcome}>
                        {outcomeLabel(t, entry.outcome)}
                      </span>
                      <span className="dsh-invest-executor-context-act-entry-action">
                        <span className="dsh-invest-executor-context-act-entry-name">{entry.action}</span>
                        {entry.payload === undefined ? null : (
                          <span className="dsh-invest-executor-context-act-entry-payload">{entry.payload}</span>
                        )}
                      </span>
                      {entry.code === undefined ? null : <code className="dsh-invest-executor-context-act-code">{entry.code}</code>}
                      <span className="dsh-invest-executor-context-act-ms">{entry.ms} ms</span>
                      {entry.meta ? <Tag>{text(t, 'executor.actions.meta')}</Tag> : null}
                    </button>
                    {!open ? null : (
                      <div className="dsh-invest-executor-context-act-entry-args" data-trace-args>
                        <span className="dsh-invest-executor-context-act-field-label">{text(t, 'executor.actions.debug.args')}</span>{' '}
                        <code>{entry.argKeys.length === 0 ? '—' : entry.argKeys.join(', ')}</code>
                        {entry.payload === undefined ? null : (
                          <pre className="dsh-invest-executor-context-act-pre" data-trace-payload>{entry.payload}</pre>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
              {rowWindow.bottomPad > 0 ? <li className="dsh-invest-executor-context-act-vpad" style={{ height: rowWindow.bottomPad }} aria-hidden="true" /> : null}
            </ol>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * 页签正文。
 * @param props - 会话视图、语言 hub、可注入的 fetch。
 * @returns 一张能力台账。
 */
export function ActionsTab({ view, hub, fetchImpl }: ActionsTabProps): ReactElement {
  useSyncExternalStore(hub.subscribe, hub.getSnapshot, hub.getSnapshot);
  const locale = hub.locale();
  const t: Translate = (key, params) => hub.t(key, params);
  const sessionId = view.link.sessionIds?.[0];
  const [catalog, setCatalog] = useState<LoadState<ActionCatalogData>>({ status: 'loading' });
  const [traces, setTraces] = useState<LoadState<{ readonly since: number; readonly traces: readonly ActionTrace[] }>>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [tick, setTick] = useState(0);
  const [viewState, updateViewState] = useActionsViewState(sessionId);
  const { query, side, catalogSort, selected, traceFilter, traceQuery, range, latencySort, actionFilter } = viewState;
  const setQuery = (value: string): void => updateViewState({ query: value });
  const setSide = (value: 'all' | 'host' | 'client'): void => updateViewState({ side: value });
  const setSelected = (value: string | null): void => updateViewState({ selected: value });
  const setTraceFilter = (value: TraceFilter): void => updateViewState({ traceFilter: value });
  const setTraceQuery = (value: string): void => updateViewState({ traceQuery: value });
  const setRange = (value: TraceRange): void => updateViewState({ range: value });
  const setLatencySort = (value: LatencySort): void => updateViewState({ latencySort: value });
  const setActionFilter = (value: string | null): void => updateViewState({ actionFilter: value });
  const [hoveredAction, setHoveredAction] = useState<string | null>(null);
  const read = fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);

  useEffect(() => {
    if (read === undefined) return undefined;
    const controller = new AbortController();
    setCatalog((prev) => (prev.data === undefined ? { status: 'loading' } : { status: 'ready', data: prev.data }));
    void fetchActionCatalog(read, sessionId, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) setCatalog({ status: 'ready', data: result.data });
      else {
        setCatalog((prev) => (prev.data === undefined
          ? { status: 'error', message: result.message }
          : { status: 'ready', data: prev.data, stale: true, message: result.message }));
      }
    });
    return () => controller.abort();
  }, [read, sessionId, reload]);

  useEffect(() => {
    if (read === undefined || sessionId === undefined) {
      setTraces({ status: 'ready' });
      return undefined;
    }
    const controller = new AbortController();
    setTraces((prev) => (prev.data === undefined ? { status: 'loading' } : { status: 'ready', data: prev.data }));
    void fetchActionTraces(read, sessionId, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) setTraces({ status: 'ready', data: result.data });
      else {
        setTraces((prev) => (prev.data === undefined
          ? { status: 'error', message: result.message }
          : { status: 'ready', data: prev.data, stale: true, message: result.message }));
      }
    });
    return () => controller.abort();
  }, [read, sessionId, reload, tick]);

  useEffect(() => {
    if (sessionId === undefined) return undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = (): void => {
      if (timer === undefined) return;
      clearInterval(timer);
      timer = undefined;
    };
    const start = (): void => {
      if (timer !== undefined) return;
      timer = setInterval(() => setTick((value) => value + 1), POLL_MS);
    };
    /* 页面在后台时不发这一拍;切回前台先补一次,不等下一个 5s。 */
    const sync = (wake: boolean): void => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        stop();
        return;
      }
      if (wake) setTick((value) => value + 1);
      start();
    };
    sync(false);
    const onChange = (): void => { sync(true); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onChange);
    return () => {
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onChange);
      stop();
    };
  }, [sessionId, reload]);

  const compose = useMemo(() => composeActionGroups(view), [view]);
  const actions = catalog.data?.actions ?? [];
  const visibleTraces = useMemo(() => tracesInRange(traces.data?.traces ?? [], range), [traces.data, range]);
  const previousTraces = useMemo(() => previousTracesOf(traces.data?.traces ?? [], range), [traces.data, range]);
  const callCounts = useMemo(() => callCountsOf(traces.data?.traces ?? []), [traces.data]);
  const catalogError = catalog.status === 'error' ? catalog.message : undefined;
  const traceError = traces.status === 'error' ? traces.message : undefined;
  const stale = catalog.stale === true || traces.stale === true;
  const retry = (): void => setReload((value) => value + 1);
  const dirty = query !== '' || side !== 'all' || selected !== null || traceFilter !== 'all'
    || traceQuery !== '' || range !== 'all' || latencySort !== 'total' || actionFilter !== null;
  const reset = (): void => updateViewState({
    query: '', side: 'all', selected: null, traceFilter: 'all', traceQuery: '',
    range: 'all', latencySort: 'total', actionFilter: null,
  });

  return (
    <section className="dsh-invest-executor-context dsh-invest-executor-context-actions" data-actions-tab={view.executorSessionId}>
      <div className="dsh-invest-executor-context-act-dashboard">
        <DashboardHead
          view={view}
          range={range}
          dirty={dirty}
          t={t}
          onRange={setRange}
          onReset={reset}
          onRefresh={() => setReload((value) => value + 1)}
        />
        {stale ? <p className="dsh-invest-executor-context-act-notice" data-stale>{text(t, 'executor.actions.stale')}</p> : null}
        <KpiCard
          traces={visibleTraces}
          previous={previousTraces}
          loading={traces.status === 'loading'}
          error={traceError}
          t={t}
          onRetry={retry}
          onPick={(filter) => { setTraceFilter(filter); setActionFilter(null); }}
        />
        <div className="dsh-invest-executor-context-act-masonry">
          <MasonrySlot span={2}>
            <ComposeCard groups={compose} highlight={hoveredAction} t={t} />
          </MasonrySlot>
          <MasonrySlot span={2}>
            <CatalogBook
              actions={actions}
              loading={catalog.status === 'loading'}
              status={catalog.status}
              error={catalogError}
              t={t}
              query={query}
              side={side}
              selected={selected}
              highlight={hoveredAction}
              calls={callCounts}
              sort={catalogSort}
              onQuery={setQuery}
              onSide={setSide}
              onSelect={setSelected}
              onRetry={retry}
              onHover={setHoveredAction}
              onSort={(value) => updateViewState({ catalogSort: value })}
              onFilterAction={(name) => {
                setActionFilter(name);
                setTraceFilter('all');
              }}
            />
          </MasonrySlot>
          <MasonrySlot span={1}>
            <StatsCard
              groups={compose}
              actions={actions}
              traces={visibleTraces}
              loading={traces.status === 'loading'}
              error={traceError}
              t={t}
              onRetry={retry}
            />
          </MasonrySlot>
          <MasonrySlot span={1}>
            <LatencyCard
              traces={visibleTraces}
              sort={latencySort}
              selected={actionFilter}
              loading={traces.status === 'loading'}
              error={traceError}
              locale={locale}
              t={t}
              onSort={setLatencySort}
              onHoverAction={setHoveredAction}
              onPickAction={(action) => {
                setActionFilter(actionFilter === action ? null : action);
                setTraceFilter('all');
              }}
              onRetry={retry}
            />
          </MasonrySlot>
          <MasonrySlot span={2}>
            <TrendCard traces={visibleTraces} locale={locale} t={t} />
          </MasonrySlot>
          <MasonrySlot span="all">
            <ActionEventsCard
              link={view.link}
              traces={visibleTraces}
              since={traces.data?.since}
              loading={traces.status === 'loading'}
              filter={traceFilter}
              actionFilter={actionFilter}
              range={range}
              highlight={hoveredAction}
              query={traceQuery}
              locale={locale}
              error={traceError}
              t={t}
              onFilter={setTraceFilter}
              onQuery={setTraceQuery}
              onClearAction={() => setActionFilter(null)}
              onRetry={retry}
              onHoverAction={setHoveredAction}
            />
          </MasonrySlot>
        </div>
      </div>
    </section>
  );
}
