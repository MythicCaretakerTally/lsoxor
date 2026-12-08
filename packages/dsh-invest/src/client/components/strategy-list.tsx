// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 策略树列表。
 *
 * 父行是 Strategy 投影出的策略,子行是它名下的 Executor Session。搜索只过滤**可见行**,
 * 不改变数据;因此命中 Executor Session 时父行仍然出现,用户不会看到一条没有归属的 Executor Session ——
 * 而且那一行会**自动展开**,否则「搜索命中了」与「界面上找不到」会同时发生。
 *
 * Executor Session 的指标(Duration / PnL)来自外部传入的 `summaries`:读取由页面统一做一次,
 * 组件不自己发请求,也就不会退化成每行一条的 N+1。
 *
 * 工具条里的每个按钮都**真的做事**(输入 57、63):没有 `aria-disabled` 的占位按钮。
 *
 * @module dsh-invest/client/components/strategy-list
 */

import { useCallback, useMemo, useRef, useState, type ReactElement } from 'react';
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives';
import {
  ArrowUpDown, CalendarDays, ChevronDown, ChevronRight, Columns3, Download,
  Ellipsis, FolderCog, Play, RefreshCw, Search, SlidersHorizontal,
} from 'lucide-react';
import type { ExecutorSessionStatus, ExecutorSessionSummary } from '../../shared/trading/index.ts';
import { pluralKey, type Translate } from '../i18n.ts';
import { currentInvestService } from '../invest/current.ts';
import { durationOf, formatDate, formatSignedMoney, pnlTone, sourceLabel } from '../trading-format.ts';
import type { StrategyView } from '../trading-workspace.ts';
import { StatusPill } from './status-pill.tsx';
import { csvField, RANGES, STATUSES, useDismiss } from './table-kit.ts';

/** 缺失数据的占位符(设计稿用破折号,不用 0)。 */
const MISSING = '—';

/** 可隐藏的列;顺序与表头一致。 */
const COLUMNS = ['sources', 'accounts', 'risk', 'last'] as const;

/** 列 id。 */
type ColumnId = typeof COLUMNS[number];

/** 列表入参。 */
export interface StrategyListProps {
  readonly t: Translate;
  readonly strategies: readonly StrategyView[];
  readonly onOpenStrategy: (strategyId: string) => void;
  readonly onOpenExecutorSession: (strategyId: string, executorSessionId: string) => void;
  readonly onRunStrategy: (strategyId: string) => void;
  readonly onNewStrategy: () => void;
  readonly onManage?: () => void;
  /**
   * Executor Session 聚合指标,键是 executorSessionId(页面读一次,列表与详情共用)。
   *
   * 缺失时 Duration/PnL 写 `—`:0 是「没赚没亏」这个真实值,不能拿来冒充「读不到」。
   */
  readonly summaries?: Readonly<Record<string, ExecutorSessionSummary>>;
  /**
   * 日期渲染用的语言标签;缺省时用 ISO 日期。
   *
   * 时区固定 UTC:交易时间戳是绝对时刻,不该随渲染它的机器所在的时区换一天。
   */
  readonly locale?: string;
  /** 工具栏的 Refresh;缺省不画(没有刷新入口比画一个死按钮诚实)。 */
  readonly onRefresh?: () => void;
  /** 源 id → 当前语言的 label（来自 `/sources`）；缺省时显示 id。 */
  readonly sourceLabels?: Readonly<Record<string, string>>;
}

/** 风险模式文案。 */
function riskLabel(t: Translate, ruleId: string): string {
  if (ruleId === 'human-approval') return t('trading.risk.human');
  if (ruleId === 'full-access') return t('trading.risk.fullAccess');
  return ruleId;
}

/** Executor Session 自身名字/别名的命中。 */
function sessionMatches(executorSession: StrategyView['executorSessions'][number], needle: string): boolean {
  return executorSession.name.toLowerCase().includes(needle) || executorSession.slug.toLowerCase().includes(needle);
}

/** 策略名字/别名/任一 Executor Session 的命中。 */
function matches(strategy: StrategyView, needle: string): boolean {
  return strategy.name.toLowerCase().includes(needle)
    || strategy.slug.toLowerCase().includes(needle)
    || strategy.executorSessions.some((executorSession) => sessionMatches(executorSession, needle));
}

/** 策略级风控模式:有 Executor Session 时取 Executor Session 的冻结值,否则取 Strategy 自己声明的模式。 */
function riskModesOf(strategy: StrategyView): readonly string[] {
  return strategy.executorSessions.length > 0
    ? [...new Set(strategy.executorSessions.map((executorSession) => executorSession.riskRuleId))]
    : (strategy.strategy.riskRuleId === undefined ? [] : [strategy.strategy.riskRuleId]);
}

/** 风险模式胶囊:一个策略下可能冻结了多种模式,逐个列而不是拼成一串。 */
function RiskTags({ t, modes }: { readonly t: Translate; readonly modes: readonly string[] }): ReactElement {
  if (modes.length === 0) return <>{MISSING}</>;
  return (
    <span className="dsh-invest-strategy-risk-tags">
      {modes.map((mode) => (
        <span key={mode} className="dsh-invest-strategy-risk-tag" data-risk={mode}>{riskLabel(t, mode)}</span>
      ))}
    </span>
  );
}

/**
 * 策略列表。
 * @param props - 见 {@link StrategyListProps}。
 * @returns 树形表格。
 */
export function StrategyList({
  t, strategies, onOpenStrategy, onOpenExecutorSession, onRunStrategy, onNewStrategy, onManage, summaries, locale, onRefresh,
  sourceLabels,
}: StrategyListProps): ReactElement {
  /*
   * 展开态是「用户显式点过的行」而不是「展开集合」:搜索命中的 Executor Session 会自动展开,
   * 而那次自动展开不该把用户的折叠动作吃掉 —— 记下显式选择,搜索只是缺省值。
   */
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [query, setQuery] = useState('');
  const [sortByActivity, setSortByActivity] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | ExecutorSessionStatus>('all');
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('all');
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<ColumnId>>(new Set());
  const columnsButton = useRef<HTMLButtonElement | null>(null);
  const columnsPanel = useRef<HTMLDivElement | null>(null);
  const needle = query.trim().toLowerCase();

  const closeColumns = useCallback((returnFocus: boolean): void => {
    setColumnsOpen(false);
    if (returnFocus) columnsButton.current?.focus();
  }, []);
  useDismiss(columnsOpen, columnsPanel, columnsButton, closeColumns);

  const visible = useMemo(() => {
    const since = range === 'all' ? 0 : Date.now() - (RANGES.find((item) => item.id === range)?.days ?? 0) * 24 * 60 * 60 * 1000;
    const rows = strategies.filter((strategy) => {
      if (statusFilter !== 'all' && strategy.status !== statusFilter) return false;
      if (since > 0 && strategy.lastActivityAt < since) return false;
      return needle === '' || matches(strategy, needle);
    });
    if (!sortByActivity) return rows;
    return [...rows].sort((left, right) => right.lastActivityAt - left.lastActivityAt);
  }, [needle, strategies, sortByActivity, statusFilter, range]);
  const hitExecutorSession = useMemo(
    () => new Set(needle === '' ? [] : strategies.filter((strategy) => strategy.executorSessions.some((executorSession) => sessionMatches(executorSession, needle))).map((strategy) => strategy.id)),
    [needle, strategies],
  );
  const columnOn = (id: ColumnId): boolean => !hidden.has(id);
  const statusLabel = statusFilter === 'all' ? t('trading.strategies.filter.all') : t(`trading.session.status.${statusFilter}`);
  const rangeLabel = t(`trading.strategies.range.${range}`);

  /** 把当前可见行导出成 CSV;文件名固定,内容就是屏幕上那批行。 */
  function exportCsv(): void {
    const header = [t('trading.strategies.name'), t('trading.strategies.dataSources'), t('trading.strategies.accounts'), t('trading.strategies.risk'), t('trading.sessions'), t('trading.strategies.last')];
    const rows = visible.map((strategy) => [
      strategy.name,
      strategy.dataProviderIds.join(' '),
      strategy.accounts.map((account) => account.label).join(' '),
      riskModesOf(strategy).map((mode) => riskLabel(t, mode)).join(' / '),
      String(strategy.executorSessions.length),
      formatDate(strategy.lastActivityAt, locale),
    ]);
    const csv = [header, ...rows].map((row) => row.map(csvField).join(',')).join('\n');
    const anchor = document.createElement('a');
    anchor.href = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
    anchor.download = 'strategies.csv';
    anchor.click();
  }

  return (
    <section className="dsh-invest-strategy-list">
      <header className="dsh-invest-strategy-list-head">
        <span className="dsh-invest-strategy-list-title">{t('trading.strategies.title')}</span>
        <div className="dsh-invest-strategy-list-tools">
          <label className="dsh-invest-strategy-search">
            <Search size={12} aria-hidden="true" />
            <input aria-label={t('trading.strategies.search')} placeholder={t('trading.strategies.search')} value={query} onChange={(event) => { setQuery(event.target.value); }} />
          </label>
          <label className="dsh-invest-strategy-select" title={t('trading.strategies.filter')}>
            <SlidersHorizontal size={12} aria-hidden="true" />
            <span className="dsh-invest-strategy-select-value">{statusLabel}</span>
            <ChevronDown size={10} aria-hidden="true" />
            <select data-testid="trading-filter" aria-label={t('trading.strategies.filter')} value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value as 'all' | ExecutorSessionStatus); }}>
              <option value="all">{t('trading.strategies.filter.all')}</option>
              {STATUSES.map((status) => <option key={status} value={status}>{t(`trading.session.status.${status}`)}</option>)}
            </select>
          </label>
          <button
            type="button"
            className="dsh-invest-strategy-tool is-labeled"
            data-testid="trading-sort-activity"
            aria-label={t('trading.strategies.sort')}
            aria-pressed={sortByActivity}
            title={t('trading.strategies.sort')}
            onClick={() => { setSortByActivity((current) => !current); }}
          >
            <ArrowUpDown size={12} aria-hidden="true" /><span className="dsh-invest-strategy-label">{t('trading.strategies.sort')}</span>
          </button>
          <label className="dsh-invest-strategy-select" title={t('trading.strategies.range')}>
            <CalendarDays size={12} aria-hidden="true" />
            <span className="dsh-invest-strategy-select-value">{rangeLabel}</span>
            <ChevronDown size={10} aria-hidden="true" />
            <select data-testid="trading-range" aria-label={t('trading.strategies.range')} value={range} onChange={(event) => { setRange(event.target.value as typeof range); }}>
              {RANGES.map((item) => <option key={item.id} value={item.id}>{t(`trading.strategies.range.${item.id}`)}</option>)}
            </select>
          </label>
          <div className="dsh-invest-strategy-columns">
            <button
              ref={columnsButton}
              type="button"
              className="dsh-invest-strategy-tool is-labeled"
              data-testid="trading-columns"
              aria-label={t('trading.strategies.columns')}
              aria-expanded={columnsOpen}
              title={t('trading.strategies.columns')}
              onClick={() => {
                setMoreOpen(false);
                setColumnsOpen((current) => !current);
              }}
            >
              <Columns3 size={12} aria-hidden="true" /><span className="dsh-invest-strategy-label">{t('trading.strategies.columns')}</span>
            </button>
            {columnsOpen ? (
              <div ref={columnsPanel} className="dsh-invest-strategy-columns-panel" role="group" aria-label={t('trading.strategies.columns')}>
                {COLUMNS.map((id) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      data-testid={`trading-column-${id}`}
                      checked={columnOn(id)}
                      onChange={() => {
                        setHidden((current) => {
                          const next = new Set(current);
                          if (next.has(id)) next.delete(id);
                          else next.add(id);
                          return next;
                        });
                      }}
                    />
                    {t(`trading.strategies.column.${id}`)}
                  </label>
                ))}
              </div>
            ) : null}
          </div>
          {onRefresh === undefined ? null : (
            <>
              <button type="button" className="dsh-invest-strategy-tool is-icon" data-testid="trading-refresh" aria-label={t('trading.refresh')} title={t('trading.refresh')} onClick={onRefresh}><RefreshCw size={12} aria-hidden="true" /></button>
            </>
          )}
          <button type="button" className="dsh-invest-strategy-tool is-icon" data-testid="trading-export" aria-label={t('trading.strategies.export')} title={t('trading.strategies.export')} onClick={exportCsv}><Download size={12} aria-hidden="true" /></button>
          {onManage === undefined ? null : (
            <div className="dsh-invest-strategy-more">
              <Menu
                open={moreOpen}
                portal
                align="end"
                listClassName="dsh-invest-strategy-more-menu"
                items={[{
                  id: 'manage',
                  icon: <FolderCog size={12} aria-hidden="true" />,
                  label: <span data-testid="trading-manage-workspace">{t('trading.workspace.manage')}</span>,
                }]}
                onSelect={(id) => {
                  setMoreOpen(false);
                  if (id === 'manage') onManage();
                }}
                onClose={() => { setMoreOpen(false); }}
                anchor={(
                  <button
                    type="button"
                    className="dsh-invest-strategy-tool is-icon"
                    data-testid="trading-more"
                    aria-label={t('trading.strategies.more')}
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    title={t('trading.strategies.more')}
                    onClick={() => {
                      setColumnsOpen(false);
                      setMoreOpen((current) => !current);
                    }}
                  >
                    <Ellipsis size={12} aria-hidden="true" />
                  </button>
                )}
              />
            </div>
          )}
        </div>
      </header>
      <div className="dsh-invest-strategy-table-wrap">
        <table className="dsh-invest-strategy-table">
          <thead>
            <tr>
              <th>{t('trading.strategies.name')}</th>
              {columnOn('sources') ? <th data-col="sources">{t('trading.strategies.dataSources')}</th> : null}
              {columnOn('accounts') ? <th data-col="accounts">{t('trading.strategies.accounts')}</th> : null}
              {columnOn('risk') ? <th data-col="risk">{t('trading.strategies.risk')}</th> : null}
              <th>{t('trading.sessions')}</th>
              {columnOn('last') ? <th data-col="last">{t('trading.strategies.last')}</th> : null}
              <th aria-label={t('trading.strategies.actions')} data-col="actions" />
            </tr>
          </thead>
          <tbody>
            {visible.map((strategy) => {
              const isOpen = overrides.get(strategy.id) ?? hitExecutorSession.has(strategy.id);
              /*
               * 还没有 Executor Session 时,策略自己声明的风控模式就是唯一真值;有 Executor Session 之后仍按
               * Executor Session 的冻结值聚合(那才是真正执行过的模式)。
               */
              const riskModes = riskModesOf(strategy);
              return (
                <FragmentRow
                  key={strategy.id}
                  strategy={strategy}
                  isOpen={isOpen}
                  locale={locale}
                  summaries={summaries}
                  sourceLabels={sourceLabels}
                  columns={columnOn}
                  riskModes={riskModes}
                  t={t}
                  onToggle={() => {
                    setOverrides((current) => new Map(current).set(strategy.id, !isOpen));
                  }}
                  onOpenStrategy={onOpenStrategy}
                  onOpenExecutorSession={onOpenExecutorSession}
                  onRunStrategy={onRunStrategy}
                />
              );
            })}
          </tbody>
        </table>
        {visible.length === 0 ? (
          <div className="dsh-invest-strategy-empty-wrap">
            <p className="dsh-invest-strategy-empty">{t(strategies.length === 0 ? 'trading.strategies.empty' : 'trading.strategies.noMatch')}</p>
            {strategies.length === 0 ? (
              <button
                type="button"
                className="dsh-invest-strategy-empty-action"
                onClick={() => { currentInvestService()?.onboarding.request(); }}
              >
                {t('trading.strategies.emptyAction')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

interface RowProps {
  readonly t: Translate;
  readonly strategy: StrategyView;
  readonly isOpen: boolean;
  readonly riskModes: readonly string[];
  readonly locale?: string;
  readonly summaries?: Readonly<Record<string, ExecutorSessionSummary>>;
  readonly sourceLabels?: Readonly<Record<string, string>>;
  readonly columns: (id: ColumnId) => boolean;
  readonly onToggle: () => void;
  readonly onOpenStrategy: (strategyId: string) => void;
  readonly onOpenExecutorSession: (strategyId: string, executorSessionId: string) => void;
  readonly onRunStrategy: (strategyId: string) => void;
}

/** 父行 + 可展开子行。 */
function FragmentRow({ t, strategy, isOpen, riskModes, locale, summaries, sourceLabels, columns, onToggle, onOpenStrategy, onOpenExecutorSession, onRunStrategy }: RowProps): ReactElement {
  return (
    <>
      <tr className="dsh-invest-strategy-row" data-testid={`strategy-row-${strategy.id}`}>
        <td>
          <div className="dsh-invest-strategy-name">
            <button type="button" className="dsh-invest-strategy-expand" aria-label={t(isOpen ? 'trading.strategies.collapse' : 'trading.strategies.expand')} aria-expanded={isOpen} onClick={onToggle}>
              <ChevronRight size={11} aria-hidden="true" data-open={isOpen ? 'true' : 'false'} />
            </button>
            <span>
              {/* 名字与状态同一行:状态胶囊是名字的注解,不是第二行标题。 */}
              <span className="dsh-invest-strategy-name-line">
                <button type="button" className="dsh-invest-strategy-link" data-testid={`strategy-open-${strategy.id}`} onClick={() => { onOpenStrategy(strategy.id); }}>{strategy.name}</button>
                <StatusPill status={strategy.status} label={t(`trading.session.status.${strategy.status}`)} />
              </span>
              {/* 路径是一等信息:列表、详情、Executor Session 页三处用同一串 `strategies/<slug>`。 */}
              <small>strategies/{strategy.slug} · {t(pluralKey('trading.sessions.count', strategy.executorSessions.length), { count: strategy.executorSessions.length })}</small>
            </span>
          </div>
        </td>
        {columns('sources') ? <td data-col="sources"><span className="dsh-invest-strategy-chips" data-kind="sources">{strategy.dataProviderIds.length === 0 ? MISSING : strategy.dataProviderIds.map((provider) => <span key={provider}>{sourceLabel(provider, sourceLabels)}</span>)}</span></td> : null}
        {columns('accounts') ? <td data-col="accounts"><span className="dsh-invest-strategy-chips" data-kind="accounts">{strategy.accounts.length === 0 ? MISSING : strategy.accounts.map((account) => <span key={account.id}>{account.label}</span>)}</span></td> : null}
        {columns('risk') ? <td data-col="risk"><RiskTags t={t} modes={riskModes} /></td> : null}
        <td className="dsh-invest-strategy-count">{strategy.executorSessions.length}</td>
        {columns('last') ? <td data-col="last">{formatDate(strategy.lastActivityAt, locale)}</td> : null}
        <td data-col="actions"><button type="button" className="dsh-invest-strategy-session" data-testid={`strategy-session-${strategy.id}`} onClick={() => { onRunStrategy(strategy.id); }}><Play size={10} aria-hidden="true" />{t('trading.strategies.executorSession')}</button></td>
      </tr>
      {isOpen ? strategy.executorSessions.map((executorSession) => {
        const summary = summaries?.[executorSession.id];
        return (
          <tr key={executorSession.id} className="dsh-invest-strategy-row is-session" data-testid={`session-row-${executorSession.id}`}>
            <td>
              <div className="dsh-invest-strategy-name is-child">
                <span aria-hidden="true">↳</span>
                <span>
                  <span className="dsh-invest-strategy-name-line">
                    <button type="button" className="dsh-invest-strategy-link" data-testid={`session-open-${executorSession.id}`} onClick={() => { onOpenExecutorSession(strategy.id, executorSession.id); }}>{executorSession.name}</button>
                    <StatusPill status={executorSession.status} label={t(`trading.session.status.${executorSession.status}`)} />
                  </span>
                  <small>strategies/{strategy.slug}/sessions/{executorSession.slug}</small>
                </span>
              </div>
            </td>
            {columns('sources') ? <td data-col="sources">{MISSING}</td> : null}
            {columns('accounts') ? <td data-col="accounts">{MISSING}</td> : null}
            {columns('risk') ? <td data-col="risk"><span className="dsh-invest-strategy-risk-tag" data-risk={executorSession.riskRuleId}>{riskLabel(t, executorSession.riskRuleId)}</span></td> : null}
            <td className="dsh-invest-strategy-count">{summary === undefined ? MISSING : durationOf(summary.durationMs)}</td>
            {columns('last') ? (
              <td data-col="last">
                {summary === undefined ? MISSING : (
                  <span className="dsh-invest-strategy-pnl" data-tone={pnlTone(summary.pnl)}>{formatSignedMoney(summary.pnl)}</span>
                )}
              </td>
            ) : null}
            <td data-col="actions">
              <button type="button" className="dsh-invest-strategy-tool" data-testid={`session-action-${executorSession.id}`} onClick={() => { onOpenExecutorSession(strategy.id, executorSession.id); }}>{t('trading.session.open')}</button>
            </td>
          </tr>
        );
      }) : null}
    </>
  );
}
