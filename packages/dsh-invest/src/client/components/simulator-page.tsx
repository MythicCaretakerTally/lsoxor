// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 本地模拟执行器管理页：插件 → 市场 → 品种 → 执行器。
 *
 * 数据来自行情湖的 `listInstallations()`（venue × marketType 的安装状态），
 * 执行器 id 就在同一行（`paperExecutorId`）。数据源插件的展示名从核心的
 * `Shell.sources` 读面补：没装插件元数据时退回 venue id，页面仍然可用。
 *
 * 这里**不**提供高级维护/安装市场入口：安装只从具体品种的数据台账进入，
 * 避免在管理页对「装哪个市场」做第二次全局决策。
 *
 * @module dsh-invest/client/components/simulator-page
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, Search } from 'lucide-react';
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives';
import type { DownloadsApi, InstallationView, MarketView } from '../downloads-api.ts';
import type { ExecutorInfo } from '../trading-api.ts';
import { getShell } from '../shell.ts';
import type { SourcesClient } from '../sources-store.ts';
import type { Translate } from '../i18n.ts';
import { DEFAULT_LOCALE, resolveText, type LocaleId } from '../../shared/locale.ts';
import type { PluginSourceInfo } from '../../shared/sources.ts';

/** 管理页入参。 */
export interface SimulatorPageProps {
  readonly t: Translate;
  readonly api: DownloadsApi;
  /** 数据源目录读面；缺省时走 `getShell()?.sources`，再缺省退回 venue id。 */
  readonly sources?: SourcesClient;
  readonly onBack: () => void;
  /** 进入单个品种的数据台账。 */
  readonly onOpenData: (row: InstallationView) => void;
  /**
   * 插件声明的本地模拟执行器（`/executors`）。
   *
   * 安装行只覆盖「下过数据/建过意图」的市场；从没下过数据的执行器要从这里补成
   * `state: 'new'` 的空行，否则用户看不到它们。
   */
  readonly executors?: readonly ExecutorInfo[];
  /** 执行器清单还有下一页（cursor 分页）。 */
  readonly executorsHasNext?: boolean;
  /** 执行器清单正在读（首屏或下一页）。 */
  readonly executorsLoading?: boolean;
  /** 执行器清单读取失败；和数据页的 lake 错误分开显示。 */
  readonly executorsError?: string;
  /** 滚到底/点「加载更多」时取下页。 */
  readonly onLoadMoreExecutors?: () => void;
}

/** 状态筛选。 */
type StatusFilter = 'all' | 'ready' | 'needs' | 'never';

/** 一个安装行的一句话状态。 */
function statusOf(t: Translate, row: InstallationView): {
  readonly label: string;
  readonly tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
  readonly action: string;
  readonly primary: boolean;
} {
  if (row.state === 'installed') {
    return { label: t('simulator.state.ready'), tone: 'success', action: t('simulator.action.view'), primary: false };
  }
  if (row.state === 'installing') {
    return { label: t('simulator.state.installing'), tone: 'info', action: t('simulator.action.view'), primary: false };
  }
  if (row.state === 'paused') {
    return { label: t('simulator.state.paused'), tone: 'warning', action: t('simulator.action.continue'), primary: true };
  }
  if (row.state === 'failed') {
    return { label: t('simulator.state.failed'), tone: 'danger', action: t('simulator.action.retry'), primary: true };
  }
  if (row.state === 'new') {
    return { label: t('simulator.state.new'), tone: 'neutral', action: t('simulator.action.prepare'), primary: true };
  }
  return { label: t('simulator.state.needs'), tone: 'warning', action: t('simulator.action.prepare'), primary: true };
}

/** 品种（交易规则）的展示名。未知市场类型保留原值，不猜。 */
function marketTypeLabel(t: Translate, marketType: string): string {
  switch (marketType) {
    case 'spot': return t('simulator.marketType.spot');
    case 'linear-usdt': return t('simulator.marketType.linear');
    case 'inverse-btc': return t('simulator.marketType.inverse');
    case 'perp': return t('simulator.marketType.perp');
    case 'future': return t('simulator.marketType.future');
    case 'option': return t('simulator.marketType.option');
    case 'stock': return t('simulator.marketType.stock');
    default: return marketType;
  }
}

/** 一个插件的分组：单级折叠，插件行下面直接是品种行。 */
interface PluginGroup {
  readonly plugin: string;
  readonly rows: readonly InstallationView[];
}

/** 一个市场的稳定键；venue 与 marketType 的 id 不含 `::`。 */
function marketKeyOf(row: InstallationView): string {
  return `${row.venue}::${row.marketType}`;
}

/**
 * 本地模拟执行器管理页。
 * @param props - 见 {@link SimulatorPageProps}。
 * @returns 页面。
 */
export function SimulatorPage({ t, api, sources: sourcesFace, onBack, onOpenData, executors, executorsHasNext, executorsLoading, executorsError, onLoadMoreExecutors }: SimulatorPageProps): ReactElement {
  const [rows, setRows] = useState<readonly InstallationView[]>([]);
  const [readOnly, setReadOnly] = useState(false);
  const [sources, setSources] = useState<readonly PluginSourceInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  // 市场名录（标的规模 / kinds / timeframes 的唯一来源）与未建索引时的实时标的数。
  const [marketInfo, setMarketInfo] = useState<ReadonlyMap<string, MarketView>>(new Map());
  const [liveSymbols, setLiveSymbols] = useState<ReadonlyMap<string, number>>(new Map());
  /** 列表底部的「加载更多」哨兵：进入视口就取下一页。 */
  const moreRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (executorsHasNext !== true || executorsLoading === true || onLoadMoreExecutors === undefined) return undefined;
    const node = moreRef.current;
    if (node === null || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onLoadMoreExecutors();
    }, { rootMargin: '320px' });
    observer.observe(node);
    return () => { observer.disconnect(); };
  }, [executorsHasNext, executorsLoading, onLoadMoreExecutors]);

  /*
   * 合并「从未下载过的执行器」：/executors 里声明为 paper、但安装行里还没有执行器 id 的，
   * 补成 state='new' 的空行（0 标的、0 覆盖），让用户能看到并点进补齐。
   */
  /*
   * 执行器完整列表（/executors 的 paper 部分）是主表；安装行只是其中「有湖数据」的
   * 那部分的状态。没有安装行的执行器补成 state='new' 空行；反过来，有安装行但
   * /executors 里没有对应执行器的市场（如 Binance COIN-M）不在这里出现 —— 它没有
   * 下载能力，不该冒充一个可模拟执行器。
   */
  const allRows = useMemo<readonly InstallationView[]>(() => {
    const complete = (executors ?? []).filter((executor) => executor.id.startsWith('paper:'));
    if (complete.length === 0) return rows;
    const byExecutor = new Map(rows.map((row) => [row.paperExecutorId, row]));
    const byLake = new Map(rows.map((row) => [`${row.venue}:${row.marketType}`, row]));
    const used = new Set(rows.map((row) => row.id));
    const merged: InstallationView[] = [];
    for (const executor of complete) {
      const own = byExecutor.get(executor.id);
      if (own !== undefined) {
        merged.push(own);
        continue;
      }
      const venue = executor.venue;
      const marketType = executor.marketType;
      if (venue === undefined || marketType === undefined) continue;
      /*
       * 同一份湖安装状态可以服务多个执行器（全周期与 1d 变体）：借用它的覆盖面，
       * 但行 id 用 executor id，避免两行同键、也避免把借来的 paperExecutorId 当成自己的。
       */
      const lakeKey = `${venue}:${marketType}`;
      const borrowed = byLake.get(lakeKey);
      const id = used.has(lakeKey) ? executor.id : lakeKey;
      used.add(id);
      if (borrowed !== undefined) {
        merged.push({ ...borrowed, id, paperExecutorId: executor.id });
        continue;
      }
      merged.push({
        id,
        venue,
        marketType,
        state: 'new',
        coveragePct: 0,
        symbolsTotal: 0,
        symbolsDone: 0,
        seriesTotal: 0,
        seriesDone: 0,
        bytes: 0,
        intentCount: 0,
        paperExecutorId: executor.id,
        updatedAt: 0,
      });
    }
    return merged;
  }, [rows, executors]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void api.listInstallations().then((list) => {
      if (cancelled) return;
      setRows(list.installations);
      setReadOnly(list.readOnly);
      setError(undefined);
    }).catch((caught: unknown) => {
      if (!cancelled) setError(caught instanceof Error ? caught.message : String(caught));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [api]);

  useEffect(() => {
    const face = sourcesFace ?? getShell()?.sources;
    if (face === undefined) return undefined;
    let cancelled = false;
    void face.list().then((value) => {
      if (!cancelled) setSources(value);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [sourcesFace]);

  useEffect(() => {
    let cancelled = false;
    void api.listMarkets().then((list) => {
      if (!cancelled) setMarketInfo(new Map(list.markets.map((market) => [`${market.venue}:${market.marketType}`, market])));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [api]);

  useEffect(() => {
    const missing = allRows
      .map((row) => ({ key: `${row.venue}:${row.marketType}`, venue: row.venue, marketType: row.marketType }))
      .filter(({ key }) => {
        const market = marketInfo.get(key);
        return market !== undefined && market.symbolsIndexed !== true;
      });
    if (missing.length === 0) return undefined;
    let cancelled = false;
    for (const target of missing) {
      void api.listSymbols({ venue: target.venue, marketType: target.marketType, limit: 1 }).then((page) => {
        if (!cancelled && page.total > 0) {
          setLiveSymbols((prev) => new Map(prev).set(target.key, page.total));
        }
      }).catch(() => undefined);
    }
    return () => { cancelled = true; };
  }, [allRows, marketInfo, api]);

  const locale: LocaleId = t.locale ?? DEFAULT_LOCALE;
  const sourceOf = useCallback((row: InstallationView): PluginSourceInfo | undefined =>
    sources.find((source) => source.venue?.id === row.venue) ?? sources.find((source) => source.id === row.venue), [sources]);
  const pluginLabel = useCallback((row: InstallationView): string => {
    const source = sourceOf(row);
    if (source === undefined) return row.venue;
    const plugin = source.plugin;
    if (plugin === undefined || plugin === '') return resolveText(source.label, locale);
    // `dsh-invest-provider-eastmoney` → eastmoney；插件包名才是「插件」这一层。
    return plugin.replace(/^dsh-invest-provider-/, '') || resolveText(source.label, locale);
  }, [locale, sourceOf]);
  const marketLabel = useCallback((row: InstallationView): string => {
    const source = sourceOf(row);
    return source === undefined ? row.venue : resolveText(source.label, locale);
  }, [locale, sourceOf]);

  const summary = useMemo(() => {
    // 「可模拟执行器」= 有本地模拟执行器的行；安装状态只决定数据是否就绪，不该把执行器藏掉。
    const ready = allRows.filter((row) => row.paperExecutorId !== '').length;
    return {
      total: allRows.length,
      ready,
      needs: allRows.length - ready,
      plugins: new Set(allRows.map((row) => pluginLabel(row))).size,
      markets: new Set(allRows.map((row) => `${pluginLabel(row)}::${marketLabel(row)}`)).size,
      products: allRows.length,
      symbols: allRows.reduce((sum, row) => sum + row.symbolsTotal, 0),
    };
  }, [allRows, pluginLabel, marketLabel]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return allRows.filter((row) => {
      if (filter === 'ready' && row.state !== 'installed') return false;
      if (filter === 'needs' && row.state === 'installed') return false;
      if (filter === 'never' && row.state !== 'new') return false;
      if (needle === '') return true;
      return [pluginLabel(row), marketLabel(row), marketTypeLabel(t, row.marketType), row.paperExecutorId]
        .some((value) => value.toLowerCase().includes(needle));
    });
  }, [allRows, query, filter, pluginLabel, marketLabel, t]);

  const groups = useMemo<readonly PluginGroup[]>(() => {
    const byPlugin = new Map<string, InstallationView[]>();
    for (const row of visible) {
      const plugin = pluginLabel(row);
      const list = byPlugin.get(plugin) ?? [];
      list.push(row);
      byPlugin.set(plugin, list);
    }
    return [...byPlugin.entries()].map(([plugin, rows]) => ({ plugin, rows }));
  }, [visible, pluginLabel]);

  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (plugin: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(plugin)) next.delete(plugin); else next.add(plugin);
      return next;
    });
  };

  const readyPct = summary.total === 0 ? 0 : Math.round((summary.ready / summary.total) * 100);

  return (
    <section className="dsh-invest-simulator-page" data-testid="simulator-page" aria-label={t('simulator.title')}>
      <header className="dsh-invest-simulator-head">
        <Button size="sm" variant="outline" data-action="back" icon={<ArrowLeft size={12} aria-hidden="true" />} onClick={onBack}>{t('simulator.back')}</Button>
        <h2>{t('simulator.title')}</h2>
      </header>
      {readOnly ? <p className="dsh-invest-simulator-readonly" role="status">{t('simulator.readOnly')}</p> : null}

      <div className="dsh-invest-simulator-summary">
        <div className="dsh-invest-simulator-summary-main">
          <strong>{summary.ready}<small> / {summary.total}</small></strong>
          <span>{t('simulator.summary.ready')}</span>
        </div>
        <div className="dsh-invest-simulator-bar"><i style={{ width: `${readyPct}%` }} /></div>
        <div className="dsh-invest-simulator-stats">
          <div><span>{t('simulator.summary.needs')}</span><b>{summary.needs}</b></div>
          <div><span>{t('simulator.summary.plugins')}</span><b>{summary.plugins}</b></div>
          <div><span>{t('simulator.summary.markets')}</span><b>{summary.markets}</b></div>
          <div><span>{t('simulator.summary.products')}</span><b>{summary.products}</b></div>
          <div><span>{t('simulator.summary.symbols')}</span><b>{summary.symbols.toLocaleString()}</b></div>
        </div>
      </div>

      <div className="dsh-invest-simulator-toolbar">
        <label className="dsh-invest-simulator-search">
          <Search size={12} aria-hidden="true" />
          <input type="search" value={query} placeholder={t('simulator.search')} aria-label={t('simulator.search')} onChange={(event) => { setQuery(event.target.value); }} />
        </label>
        <select className="dsh-invest-simulator-filter" aria-label={t('simulator.filter.all')} value={filter} onChange={(event) => { setFilter(event.target.value as StatusFilter); }}>
          <option value="all">{t('simulator.filter.all')}</option>
          <option value="ready">{t('simulator.filter.ready')}</option>
          <option value="needs">{t('simulator.filter.needs')}</option>
          <option value="never">{t('simulator.filter.never')}</option>
        </select>
      </div>

      {error === undefined ? null : <div className="dsh-invest-downloads-error" role="alert"><p>{error}</p></div>}
      {executorsError === undefined ? null : <div className="dsh-invest-downloads-error" role="alert"><p>{executorsError}</p></div>}
      {loading ? <p className="dsh-invest-downloads-placeholder">{t('simulator.loading')}</p> : null}

      {!loading && rows.length === 0 && error === undefined ? (
        <div className="dsh-invest-downloads-empty">
          <p className="dsh-invest-downloads-empty-title">{t('simulator.empty')}</p>
        </div>
      ) : null}

      {!loading && rows.length > 0 ? (
        <div className="dsh-invest-simulator-table-wrap">
          <table className="dsh-invest-simulator-table">
            <thead>
              <tr>
                <th>{t('simulator.table.product')}</th>
                <th>{t('simulator.table.symbols')}</th>
                <th>{t('simulator.table.coverage')}</th>
                <th>{t('simulator.table.state')}</th>
                <th aria-label={t('simulator.table.state')} />
              </tr>
            </thead>
            <tbody>
              {groups.length === 0 ? (
                <tr><td colSpan={5} className="dsh-invest-simulator-nomatch">{t('simulator.noMatch')}</td></tr>
              ) : null}
              {groups.map((group) => {
                const expanded = !collapsed.has(group.plugin);
                const groupReady = group.rows.filter((row) => row.paperExecutorId !== '').length;
                const marketCount = new Set(group.rows.map((row) => marketLabel(row))).size;
                return [
                  <tr key={`plugin:${group.plugin}`} className="dsh-invest-simulator-group" data-level="plugin" data-expanded={expanded}>
                    <td colSpan={5}>
                      <button type="button" className="dsh-invest-simulator-group-toggle" aria-expanded={expanded} onClick={() => { toggle(group.plugin); }}>
                        {expanded ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
                        <b>{group.plugin}</b>
                        <small>
                          {t('simulator.group.markets', { count: marketCount })} · {t('simulator.group.products', { count: group.rows.length })} · {t('simulator.group.ready', { count: groupReady })}
                          <span className="dsh-invest-simulator-group-rows">{t('simulator.group.rows', { count: group.rows.length })}</span>
                        </small>
                      </button>
                    </td>
                  </tr>,
                  ...(expanded ? group.rows.map((row) => {
                    const status = statusOf(t, row);
                    return (
                      <tr key={row.id} className="dsh-invest-simulator-row" data-installation={row.id} data-state={row.state} data-executor={row.paperExecutorId}>
                        <td>
                          <div className="dsh-invest-simulator-product">
                            <b>{marketTypeLabel(t, row.marketType)}</b>
                            <small>{marketLabel(row)} · {row.paperExecutorId}</small>
                          </div>
                        </td>
                        {(() => {
                          const key = `${row.venue}:${row.marketType}`;
                          const market = marketInfo.get(key);
                          const live = liveSymbols.get(key);
                          const symbols = market === undefined ? undefined : (market.symbols > 0 ? market.symbols : (live !== undefined && live > 0 ? live : undefined));
                          const kinds = market?.kinds.length ?? 0;
                          const tfs = market?.timeframes.length ?? 0;
                          const expected = symbols === undefined ? 0 : symbols * kinds * tfs;
                          const coverage = expected > 0 ? Math.round((row.seriesDone / expected) * 100) : row.coveragePct;
                          return [
                            <td key="symbols" className="dsh-invest-simulator-symbols">{symbols === undefined ? '—' : `${symbols.toLocaleString()} ${t('simulator.summary.symbols')}`}</td>,
                            <td key="coverage">
                              <div className="dsh-invest-simulator-coverage">
                                <span><i style={{ width: `${coverage}%` }} /></span>
                                <b>{coverage}%</b>
                              </div>
                            </td>,
                          ];
                        })()}
                        <td><Tag tone={status.tone}>{status.label}</Tag></td>
                        <td>
                          <Button size="sm" variant={status.primary ? 'primary' : 'outline'} data-action="open-data" onClick={() => { onOpenData(row); }}>{status.action}</Button>
                        </td>
                      </tr>
                    );
                  }) : []),
                ];
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {executorsHasNext === true || executorsLoading === true ? (
        <button
          ref={moreRef}
          type="button"
          className="dsh-invest-simulator-more"
          data-testid="simulator-more"
          disabled={executorsLoading === true}
          onClick={onLoadMoreExecutors}
        >
          {executorsLoading === true ? t('simulator.loading') : t('downloads.symbol.more')}
        </button>
      ) : null}
    </section>
  );
}
