// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 策略详情:第一行 Runs,下面是 GitHub 式文件区,右侧 About/Configuration。
 *
 * `strategy.md` 的读取分三态:没有读取接口(尚未落盘)、读取中、读取失败可重试。
 * 三态必须彼此可辨 —— 把「读不到」画成空白正文,会让人以为策略正文就是空的;
 * 把「还在读」也画成空白,则连「该不该等」都回答不了。
 *
 * Runs 表的工具条与列表页用同一套原语:每个按钮都真的做事,搜索/过滤/排序/
 * 日期范围/列设置/刷新/导出/更多都在标题行右侧;窄面板下只丢「之后才看」的列,
 * 导航列(Executor Session/状态/账户)不丢。
 *
 * @module dsh-invest/client/components/strategy-detail
 */

import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives';
import {
  ArrowUpDown, CalendarDays, ChevronDown, Columns3, Download, Ellipsis, FileText,
  Folder, FolderCog, RefreshCw, Search, SlidersHorizontal,
} from 'lucide-react';
import { accountIdOfExecutorSession, executionModeOf, instrumentLabelOf, riskLimitsOf, type ExecutorSessionStatus, type ExecutorSessionSummary, type StrategyFileEntry } from '../../shared/trading/index.ts';
import { pluralKey, type Translate } from '../i18n.ts';
import { getOpenSession } from '../navigation.ts';
import { latestExecutorSessionOf, type StrategyView } from '../trading-workspace.ts';
import type { TradingApi } from '../trading-api.ts';
import { durationOf, formatDate, formatMoney, formatPct, formatSignedMoney, pnlTone, sourceLabel } from '../trading-format.ts';
import { StatusPill } from './status-pill.tsx';
import { csvField, RANGES, rangeSince, STATUSES, useDismiss, type RangeId } from './table-kit.ts';


/** 缺失数据的占位符。 */
const MISSING = '—';

/**
 * 可隐藏的 Executor Session 列。
 *
 * 名字与状态不在里面:藏掉它们等于把表格变成「看不出这是哪条 Executor Session」的数字块。
 * 顺序与表头一致。
 */
const RUN_COLUMNS = ['type', 'accounts', 'risk', 'started', 'duration', 'pnl', 'orders', 'trades', 'session'] as const;

/** Executor Session 列 id。 */
type ExecutorSessionColumn = typeof RUN_COLUMNS[number];

/** 列设置里的文案:直接复用表头,少一份会漂移的翻译。 */
const RUN_COLUMN_LABELS: Readonly<Record<ExecutorSessionColumn, string>> = {
  type: 'trading.sessions.type',
  accounts: 'trading.sessions.account',
  risk: 'trading.strategies.risk',
  started: 'trading.sessions.started',
  duration: 'trading.sessions.duration',
  pnl: 'trading.metric.pnl',
  orders: 'trading.sessions.orders',
  trades: 'trading.sessions.trades',
  session: 'trading.sessions.session',
};

/** 策略文件表的读取状态;`fallback` 是旧 host 没有目录路由时的已知两项。 */
type FilesState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'fallback' }
  | { readonly kind: 'ready'; readonly path: string; readonly files: readonly StrategyFileEntry[] }
  | { readonly kind: 'error'; readonly message: string };

/** 文件表的一行(宿主条目与旧 host 兜底行共用同一套渲染)。 */
interface FileRow {
  readonly key: string;
  readonly name: string;
  readonly kind: 'file' | 'directory';
  readonly size: string;
  readonly updatedAt: number;
  /** 只给测试定位用;真实目录里只有 strategy.md 需要它。 */
  readonly sizeTestId?: string;
}

/** `strategy.md` 的读取状态。 */
type DocumentState =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly path: string; readonly markdown: string }
  | { readonly kind: 'error'; readonly message: string };

/** 文件卡的两个页签。 */
const DOC_TABS = ['document', 'signal'] as const;
type DocTab = typeof DOC_TABS[number];

/** `signal.pine` 的读取状态;`missing` 是「还没有脚本」,不是失败。 */
type SignalState =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'ready'; readonly path: string; readonly script: string; readonly config: { readonly timeframe: string; readonly plot: string } }
  | { readonly kind: 'error'; readonly message: string };

/** 详情入参。 */
export interface StrategyDetailProps {
  readonly t: Translate;
  readonly strategy: StrategyView;
  readonly onOpenExecutorSession: (executorSessionId: string) => void;
  /** 会话页直接压整页；没有页面栈时仍走 onOpenExecutorSession。 */
  readonly onOpenJsonlExecutorSession?: (executorSessionId: string, title?: string) => void;
  readonly onRunStrategy: () => void;
  readonly onBack: () => void;
  readonly api?: TradingApi;
  /**
   * Executor Session 聚合指标,键是 executorSessionId。
   *
   * 刻意是可选的外部入参而不是在本组件里读:`TradingState` 不含聚合,详情页只负责
   * 「有就画、没有就写 —」。上层(Task 4 的页面)负责何时去读。
   */
  readonly summaries?: Readonly<Record<string, ExecutorSessionSummary>>;
  /** 策略的会话行；由工作区页从状态/推送里取来。缺省按空清单。 */
  readonly sessions?: readonly ExecutorSessionSummaryView[];
  /** 日期渲染用的语言标签;缺省时用 ISO 日期。 */
  readonly locale?: string;
  /** 刷新入口;缺省时不画 Auto/Refresh,而不是画一个点了没反应的按钮。 */
  readonly onRefresh?: () => void;
  /** 「更多」里的管理工作区入口;缺省时不画「更多」。 */
  readonly onManage?: () => void;
  /** 源 id → 当前语言的 label（来自 `/sources`）；缺省时显示 id。 */
  readonly sourceLabels?: Readonly<Record<string, string>>;
}

/** 风险模式文案。 */
function riskLabel(t: Translate, ruleId: string): string {
  if (ruleId === 'human-approval') return t('trading.risk.human');
  if (ruleId === 'full-access') return t('trading.risk.fullAccess');
  return ruleId;
}

/**
 * 文件大小:字节数 → 人话。
 *
 * `FileStore` 不暴露 mtime,策略目录也没有 host 端清单;这里只对**已经读到的**
 * 正文报字节数,没读到就画 `—`,不用估算值填空。
 */
function sizeText(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return MISSING;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 策略详情。
 * @param props - 见 {@link StrategyDetailProps}。
 * @returns 详情页面。
 */
export function StrategyDetail({
  t, strategy, onOpenExecutorSession, onOpenJsonlExecutorSession, api, summaries, sessions, locale, onRefresh, onManage, sourceLabels,
}: StrategyDetailProps): ReactElement {
  const [strategyDocument, setStrategyDocument] = useState<DocumentState>(
    () => api?.readStrategyDocument === undefined ? { kind: 'unavailable' } : { kind: 'loading' },
  );
  const [attempt, setAttempt] = useState(0);
  const [files, setFiles] = useState<FilesState>(
    () => api?.readStrategyFiles === undefined ? { kind: 'fallback' } : { kind: 'loading' },
  );
  const [filesAttempt, setFilesAttempt] = useState(0);
  const [docTab, setDocTab] = useState<DocTab>('document');
  const [signal, setSignal] = useState<SignalState>(
    () => api?.readStrategySignal === undefined ? { kind: 'unavailable' } : { kind: 'loading' },
  );
  const [signalAttempt, setSignalAttempt] = useState(0);
  const [jsonlSessions, setJsonlSessions] = useState<readonly ExecutorSessionSummaryView[]>([]);
  const [sessionQuery, setExecutorSessionQuery] = useState('');
  const [sessionStatus, setExecutorSessionStatus] = useState<'all' | ExecutorSessionStatus>('all');
  const [sessionRange, setExecutorSessionRange] = useState<RangeId>('all');
  const [sessionSort, setExecutorSessionSort] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<ExecutorSessionColumn>>(new Set());
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const columnsButton = useRef<HTMLButtonElement | null>(null);
  const columnsPanel = useRef<HTMLDivElement | null>(null);

  const closeColumns = useCallback((returnFocus: boolean): void => {
    setColumnsOpen(false);
    if (returnFocus) columnsButton.current?.focus();
  }, []);
  useDismiss(columnsOpen, columnsPanel, columnsButton, closeColumns);

  useEffect(() => {
    const reader = api?.readStrategyDocument;
    if (reader === undefined) {
      setStrategyDocument({ kind: 'unavailable' });
      return undefined;
    }
    let cancelled = false;
    // 重试时先把上一次的错误收起来:否则用户点了重试,看到的还是那条旧错误。
    setStrategyDocument((current) => current.kind === 'loading' ? current : { kind: 'loading' });
    void reader.call(api, strategy.id).then((next) => {
      if (!cancelled) setStrategyDocument({ kind: 'ready', path: next.path, markdown: next.markdown });
    }).catch((caught: unknown) => {
      if (!cancelled) setStrategyDocument({ kind: 'error', message: caught instanceof Error ? caught.message : String(caught) });
    });
    return () => { cancelled = true; };
  }, [api, strategy.id, attempt]);

  /*
   * 文件清单单独一条请求:旧 host 没有 `/strategies/:id/files` 时退回已知两项,
   * 而不是把整张表伪装成目录列表。失败只让这张卡说话,不影响 Runs/About。
   */
  useEffect(() => {
    const reader = api?.readStrategyFiles;
    if (reader === undefined) {
      setFiles({ kind: 'fallback' });
      return undefined;
    }
    let cancelled = false;
    setFiles((current) => current.kind === 'loading' ? current : { kind: 'loading' });
    void reader.call(api, strategy.id).then((next) => {
      if (!cancelled) setFiles({ kind: 'ready', path: next.path, files: next.files });
    }).catch((caught: unknown) => {
      if (!cancelled) setFiles({ kind: 'error', message: caught instanceof Error ? caught.message : String(caught) });
    });
    return () => { cancelled = true; };
  }, [api, strategy.id, filesAttempt]);

  /*
   * 信号脚本与 strategy.md 各读各的:一份读不到不该把另一个页签也变成错误。
   * 「还没有 signal.pine」是正常状态(configured:false),不是失败。
   */
  useEffect(() => {
    const reader = api?.readStrategySignal;
    if (reader === undefined) {
      setSignal({ kind: 'unavailable' });
      return undefined;
    }
    let cancelled = false;
    setSignal((current) => current.kind === 'loading' ? current : { kind: 'loading' });
    void reader.call(api, strategy.id).then((next) => {
      if (cancelled) return;
      setSignal(next.configured
        ? { kind: 'ready', path: next.path, script: next.script, config: next.config }
        : { kind: 'missing' });
    }).catch((caught: unknown) => {
      if (!cancelled) setSignal({ kind: 'error', message: caught instanceof Error ? caught.message : String(caught) });
    });
    return () => { cancelled = true; };
  }, [api, strategy.id, signalAttempt]);

  /*
   * 会话行由工作区页下发（`/trading/state` + dataset 推送）。详情页不再自己读
   * `/executor-sessions`：同一条数据读两次，两份还可能错开一拍。
   */
  useEffect(() => { setJsonlSessions(sessions ?? []); }, [sessions]);

  /** 页签键盘行为与其它 tablist 一致:左右箭头循环,Home/End 到头。 */
  const moveDocTab = (event: KeyboardEvent<HTMLButtonElement>, current: DocTab): void => {
    const index = DOC_TABS.indexOf(current);
    const last = DOC_TABS.length - 1;
    let target: number | undefined;
    if (event.key === 'ArrowRight') target = index === last ? 0 : index + 1;
    else if (event.key === 'ArrowLeft') target = index === 0 ? last : index - 1;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = last;
    if (target === undefined) return;
    event.preventDefault();
    setDocTab(DOC_TABS[target]!);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus();
  };

  /*
   * Runs 表就是执行会话表：数据来自会话日志。
   * 映射成旧表的行形状，保留搜索/状态/时间范围/列开关等交互。
   */
  const executorSessions = jsonlSessions.map((row) => ({
    id: row.executorSessionId,
    slug: row.executorSessionId,
    name: row.title ?? row.executorSessionId,
    strategyId: strategy.id,
    execution: { kind: row.mode ?? 'paper' as const, accounts: [] },
    sessionId: row.sessionIds?.[0] ?? '',
    status: (row.status ?? 'created') as ExecutorSessionStatus,
    ...(row.startedAt === undefined ? {} : { startedAt: row.startedAt }),
    riskRuleId: row.riskRuleId ?? '',
    createdAt: row.createdAt,
  })) as unknown as readonly import('../trading-workspace.ts').StrategyView['executorSessions'][number][];
  /*
   * 详情页的 Runs 表是页面主体,所以工具条也要真的能筛:名字/别名搜索、状态过滤、
   * 创建时间范围、按创建时间排序。列开关只动可选列。
   */
  const visibleExecutorSessions = useMemo(() => {
    const needle = sessionQuery.trim().toLowerCase();
    const since = rangeSince(sessionRange);
    const rows = executorSessions.filter((executorSession) => (sessionStatus === 'all' || executorSession.status === sessionStatus)
      && (since === 0 || executorSession.createdAt >= since)
      && (needle === '' || executorSession.name.toLowerCase().includes(needle) || executorSession.slug.toLowerCase().includes(needle)));
    return sessionSort ? [...rows].sort((left, right) => right.createdAt - left.createdAt) : rows;
  }, [executorSessions, sessionQuery, sessionStatus, sessionRange, sessionSort]);
  const columnOn = (id: ExecutorSessionColumn): boolean => !hidden.has(id);
  const shownColumns = RUN_COLUMNS.filter((id) => columnOn(id));
  const columnCount = 2 + shownColumns.length;
  /*
   * 策略级状态 = 最新那条 Executor Session 的状态,不是 `executorSessions[0]`(数组顺序不是时间顺序),
   * 也不是「只要有一个在跑就算运行中」:先停止旧 Executor Session 再新建一个,策略就是「待启动」;
   * 最新那条中断了,也不该被更早那个还在跑的 Executor Session 盖过去。
   */
  const latestExecutorSession = latestExecutorSessionOf(executorSessions);
  const status: ExecutorSessionStatus = latestExecutorSession?.status ?? 'created';
  const sessionModes = [...new Set(executorSessions.map((executorSession) => executorSession.riskRuleId))];
  const accountModes = [...new Set(strategy.accounts.map((account) => account.defaultRiskRuleId))];
  // 策略自身声明的模式优先于 Executor Session/账户的推导值;没有 Executor Session 时它就是唯一答案。
  const modes = strategy.strategy.riskRuleId === undefined
    ? (sessionModes.length === 0 ? accountModes : sessionModes)
    : [strategy.strategy.riskRuleId];
  const risk = modes.length === 0 ? MISSING : modes.map((mode) => riskLabel(t, mode)).join(' / ');
  const description = strategy.strategy.description;
  const tags = strategy.strategy.tags ?? [];
  const limits = riskLimitsOf(strategy.strategy.riskRuleConfig);
  const allowlist = limits?.symbolAllowlist ?? [];
  const lastExecutorSessionAt = latestExecutorSession?.createdAt ?? 0;
  /*
   * 三态共用一张表:ready 用宿主清单,fallback 用已知两项(旧 host),loading/error
   * 各占一行 —— 空白行会让「没有文件」和「还没读到」长得一样。
   */
  const fileRows: readonly FileRow[] = files.kind === 'ready'
    ? files.files.map((entry) => ({
      key: entry.name,
      name: entry.name,
      kind: entry.kind,
      size: entry.kind === 'directory'
        ? t(pluralKey('trading.sessions.count', entry.entries ?? 0), { count: entry.entries ?? 0 })
        : sizeText(entry.size),
      updatedAt: entry.updatedAt,
      ...(entry.name === 'strategy.md' ? { sizeTestId: 'strategy-md-size' } : {}),
    }))
    : files.kind === 'fallback'
      ? [
        { key: 'sessions', name: 'sessions/', kind: 'directory' as const, size: t(pluralKey('trading.sessions.count', executorSessions.length), { count: executorSessions.length }), updatedAt: lastExecutorSessionAt },
        {
          key: 'strategy.md', name: 'strategy.md', kind: 'file' as const,
          // 只有正文真的读到了才有字节数;读取中/失败画 —。
          size: strategyDocument.kind === 'ready' ? sizeText(new TextEncoder().encode(strategyDocument.markdown).byteLength) : MISSING,
          updatedAt: strategy.strategy.updatedAt,
          sizeTestId: 'strategy-md-size',
        },
      ]
      : [];
  const repoPath = files.kind === 'ready' ? files.path : `strategies/${strategy.slug}`;
  /** 卡片头右侧显示的路径跟随当前页签:两个文件各有各的路径。 */
  const activePath = docTab === 'document'
    ? (strategyDocument.kind === 'ready' ? strategyDocument.path : undefined)
    : (signal.kind === 'ready' ? signal.path : undefined);
  /*
   * About 的「Updated」是**文件**的最后修改时间,不是 Strategy 实体的 updatedAt:
   * 改了 strategy.md 正文但没动配置时,前者才会变。旧 host 没有目录清单时退回实体时间。
   */
  const strategyUpdatedAt = files.kind === 'ready'
    ? (files.files.find((entry) => entry.name === 'strategy.md')?.updatedAt ?? 0)
    : strategy.strategy.updatedAt;
  const mark = strategy.name.slice(0, 1).toUpperCase();
  const statusLabel = sessionStatus === 'all' ? t('trading.strategies.filter.all') : t(`trading.session.status.${sessionStatus}`);
  const rangeLabel = t(`trading.strategies.range.${sessionRange}`);

  /** 把当前可见的 Executor Session 导出成 CSV;内容就是屏幕上这批行。 */
  function exportCsv(): void {
    const header = [
      t('trading.sessions.name'),
      t('trading.session.status'),
      ...shownColumns.map((id) => t(RUN_COLUMN_LABELS[id])),
    ];
    const rows = visibleExecutorSessions.map((executorSession) => {
      const summary = summaries?.[executorSession.id];
      const account = strategy.accounts.find((item) => item.id === accountIdOfExecutorSession(executorSession));
      const all: Readonly<Record<ExecutorSessionColumn, string>> = {
        type: t(`trading.mode.${executionModeOf(executorSession)}`),
        accounts: account?.label ?? (executorSession.execution.kind === 'paper' ? t('trading.mode.paper') : MISSING),
        risk: riskLabel(t, executorSession.riskRuleId),
        started: executorSession.startedAt === undefined ? MISSING : formatDate(executorSession.startedAt, locale),
        duration: summary === undefined ? MISSING : durationOf(summary.durationMs),
        pnl: summary === undefined ? MISSING : `${formatSignedMoney(summary.pnl)} ${formatPct(summary.pnlPct)}`,
        orders: summary === undefined ? MISSING : String(summary.orders),
        trades: summary === undefined ? MISSING : String(summary.trades),
        session: executorSession.sessionId === '' ? MISSING : t('trading.agent.attached'),
      };
      return [executorSession.name, t(`trading.session.status.${executorSession.status}`), ...shownColumns.map((id) => all[id])];
    });
    const csv = [header, ...rows].map((row) => row.map(csvField).join(',')).join('\n');
    const anchor = document.createElement('a');
    anchor.href = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
    anchor.download = 'executorSessions.csv';
    anchor.click();
  }

  return (
    <div className="dsh-invest-strategy-detail">
      <section className="dsh-invest-strategy-sessions-card">
        <header className="dsh-invest-strategy-list-head">
          <span className="dsh-invest-strategy-list-title">
            {t('trading.sessions')} <span className="dsh-invest-strategy-card-count">{executorSessions.length}</span>
          </span>
          <div className="dsh-invest-strategy-list-tools">
            <label className="dsh-invest-strategy-search">
              <Search size={12} aria-hidden="true" />
              <input data-testid="detail-session-search" aria-label={t('trading.sessions.search')} placeholder={t('trading.sessions.search')} value={sessionQuery} onChange={(event) => { setExecutorSessionQuery(event.target.value); }} />
            </label>
            <label className="dsh-invest-strategy-select" title={t('trading.strategies.filter')}>
              <SlidersHorizontal size={12} aria-hidden="true" />
              <span className="dsh-invest-strategy-select-value">{statusLabel}</span>
              <ChevronDown size={10} aria-hidden="true" />
              <select data-testid="detail-session-filter" aria-label={t('trading.strategies.filter')} value={sessionStatus} onChange={(event) => { setExecutorSessionStatus(event.target.value as 'all' | ExecutorSessionStatus); }}>
                <option value="all">{t('trading.strategies.filter.all')}</option>
                {STATUSES.map((item) => <option key={item} value={item}>{t(`trading.session.status.${item}`)}</option>)}
              </select>
            </label>
            <button
              type="button"
              className="dsh-invest-strategy-tool is-labeled"
              data-testid="detail-session-sort"
              aria-label={t('trading.sessions.sort')}
              aria-pressed={sessionSort}
              title={t('trading.sessions.sort')}
              onClick={() => { setExecutorSessionSort((current) => !current); }}
            >
              <ArrowUpDown size={12} aria-hidden="true" /><span className="dsh-invest-strategy-label">{t('trading.sessions.sort')}</span>
            </button>
            <label className="dsh-invest-strategy-select" title={t('trading.strategies.range')}>
              <CalendarDays size={12} aria-hidden="true" />
              <span className="dsh-invest-strategy-select-value">{rangeLabel}</span>
              <ChevronDown size={10} aria-hidden="true" />
              <select data-testid="detail-session-range" aria-label={t('trading.strategies.range')} value={sessionRange} onChange={(event) => { setExecutorSessionRange(event.target.value as RangeId); }}>
                {RANGES.map((item) => <option key={item.id} value={item.id}>{t(`trading.strategies.range.${item.id}`)}</option>)}
              </select>
            </label>
            <div className="dsh-invest-strategy-columns">
              <button
                ref={columnsButton}
                type="button"
                className="dsh-invest-strategy-tool is-labeled"
                data-testid="detail-columns"
                aria-label={t('trading.strategies.columns')}
                aria-expanded={columnsOpen}
                title={t('trading.strategies.columns')}
                onClick={() => { setMoreOpen(false); setColumnsOpen((current) => !current); }}
              >
                <Columns3 size={12} aria-hidden="true" /><span className="dsh-invest-strategy-label">{t('trading.strategies.columns')}</span>
              </button>
              {columnsOpen ? (
                <div ref={columnsPanel} className="dsh-invest-strategy-columns-panel" role="group" aria-label={t('trading.strategies.columns')}>
                  {RUN_COLUMNS.map((id) => (
                    <label key={id}>
                      <input
                        type="checkbox"
                        data-testid={`detail-column-${id}`}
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
                      {t(RUN_COLUMN_LABELS[id])}
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
            {onRefresh === undefined ? null : (
              <>
                <button type="button" className="dsh-invest-strategy-tool is-icon" data-testid="detail-refresh" aria-label={t('trading.refresh')} title={t('trading.refresh')} onClick={onRefresh}><RefreshCw size={12} aria-hidden="true" /></button>
              </>
            )}
            <button type="button" className="dsh-invest-strategy-tool is-icon" data-testid="detail-export" aria-label={t('trading.strategies.export')} title={t('trading.strategies.export')} onClick={exportCsv}><Download size={12} aria-hidden="true" /></button>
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
                    label: <span data-testid="detail-manage-workspace">{t('trading.workspace.manage')}</span>,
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
                      data-testid="detail-more"
                      aria-label={t('trading.strategies.more')}
                      aria-haspopup="menu"
                      aria-expanded={moreOpen}
                      title={t('trading.strategies.more')}
                      onClick={() => { setColumnsOpen(false); setMoreOpen((current) => !current); }}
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
                <th data-col="name">{t('trading.sessions.name')}</th>
                <th data-col="status">{t('trading.session.status')}</th>
                {columnOn('type') ? <th data-col="type">{t('trading.sessions.type')}</th> : null}
                {columnOn('accounts') ? <th data-col="accounts">{t('trading.sessions.account')}</th> : null}
                {columnOn('risk') ? <th data-col="risk">{t('trading.strategies.risk')}</th> : null}
                {columnOn('started') ? <th data-col="started">{t('trading.sessions.started')}</th> : null}
                {columnOn('duration') ? <th data-col="duration">{t('trading.sessions.duration')}</th> : null}
                {columnOn('pnl') ? <th data-col="pnl">{t('trading.metric.pnl')}</th> : null}
                {columnOn('orders') ? <th data-col="orders">{t('trading.sessions.orders')}</th> : null}
                {columnOn('trades') ? <th data-col="trades">{t('trading.sessions.trades')}</th> : null}
                {columnOn('session') ? <th data-col="session">{t('trading.sessions.session')}</th> : null}
              </tr>
            </thead>
            <tbody>
              {visibleExecutorSessions.length === 0 ? (
                <tr><td colSpan={columnCount} className="dsh-invest-strategy-empty">{t(executorSessions.length === 0 ? 'trading.sessions.newEmpty' : 'trading.sessions.noMatch')}</td></tr>
              ) : visibleExecutorSessions.map((executorSession) => {
                const summary = summaries?.[executorSession.id];
                const account = strategy.accounts.find((item) => item.id === accountIdOfExecutorSession(executorSession));
                return (
                  <tr
                    key={executorSession.id}
                    className="dsh-invest-strategy-row is-clickable"
                    data-testid={`detail-session-row-${executorSession.id}`}
                    onClick={() => { (onOpenJsonlExecutorSession ?? ((id: string) => { onOpenExecutorSession(id); }))(executorSession.id, executorSession.name); }}
                  >
                    <td data-col="name">
                      <button
                        type="button"
                        className="dsh-invest-strategy-link"
                        data-testid={`detail-session-${executorSession.id}`}
                        onClick={(event) => { event.stopPropagation(); (onOpenJsonlExecutorSession ?? ((id: string) => { onOpenExecutorSession(id); }))(executorSession.id, executorSession.name); }}
                      >
                        {executorSession.name}
                      </button>
                    </td>
                    <td data-col="status"><StatusPill status={executorSession.status} label={t(`trading.session.status.${executorSession.status}`)} /></td>
                    {columnOn('type') ? <td data-col="type">{t(`trading.mode.${executionModeOf(executorSession)}`)}</td> : null}
                    {columnOn('accounts') ? <td data-col="accounts">{account?.label ?? (executorSession.execution.kind === 'paper' ? t('trading.mode.paper') : MISSING)}</td> : null}
                    {columnOn('risk') ? <td data-col="risk">{executorSession.riskRuleId === '' ? MISSING : riskLabel(t, executorSession.riskRuleId)}</td> : null}
                    {columnOn('started') ? <td data-col="started">{executorSession.startedAt === undefined ? MISSING : formatDate(executorSession.startedAt, locale)}</td> : null}
                    {columnOn('duration') ? <td data-col="duration">{summary === undefined ? MISSING : durationOf(summary.durationMs)}</td> : null}
                    {columnOn('pnl') ? (
                      <td data-col="pnl">
                        {summary === undefined ? MISSING : (
                          <span className="dsh-invest-strategy-pnl" data-tone={pnlTone(summary.pnl)}>
                            {formatSignedMoney(summary.pnl)}
                            <span className="dsh-invest-strategy-pnl-pct">{formatPct(summary.pnlPct)}</span>
                          </span>
                        )}
                      </td>
                    ) : null}
                    {columnOn('orders') ? <td data-col="orders">{summary === undefined ? MISSING : summary.orders}</td> : null}
                    {columnOn('trades') ? <td data-col="trades">{summary === undefined ? MISSING : summary.trades}</td> : null}
                    {columnOn('session') ? (
                      <td data-col="session">
                        {executorSession.sessionId === '' ? MISSING : (
                          <button
                            type="button"
                            className="dsh-invest-strategy-link"
                            data-testid={`detail-session-agent-${executorSession.id}`}
                            title={t('trading.agent.otherHint')}
                            onClick={(event) => { event.stopPropagation(); getOpenSession()?.(executorSession.sessionId); }}
                          >
                            {t('trading.agent.attached')}
                          </button>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="dsh-invest-strategy-github">
        <div className="dsh-invest-strategy-files">
          <section className="dsh-invest-strategy-card dsh-invest-strategy-flush-card dsh-invest-strategy-files-card">
            <div className="dsh-invest-strategy-repo-bar">
              <Folder size={11} aria-hidden="true" />
              <span>{repoPath}</span>
              <span className="dsh-invest-strategy-tag">main</span>
            </div>
            <div className="dsh-invest-strategy-table-wrap">
              <table className="dsh-invest-strategy-file-table">
                <thead>
                  <tr>
                    <th data-col="name">{t('trading.files.name')}</th>
                    <th data-col="size">{t('trading.files.size')}</th>
                    <th data-col="updated">{t('trading.files.updated')}</th>
                  </tr>
                </thead>
                <tbody>
                  {files.kind === 'loading' ? (
                    <tr><td colSpan={3} className="dsh-invest-strategy-pending" role="status">{t('trading.files.loading')}</td></tr>
                  ) : files.kind === 'error' ? (
                    <tr>
                      <td colSpan={3}>
                        <span className="dsh-invest-strategy-unavailable" role="alert">{t('trading.files.error', { message: files.message })}</span>
                        <button type="button" className="dsh-invest-strategy-retry" data-testid="strategy-files-retry" onClick={() => { setFilesAttempt((value) => value + 1); }}>{t('trading.files.retry')}</button>
                      </td>
                    </tr>
                  ) : fileRows.length === 0 ? (
                    <tr><td colSpan={3} className="dsh-invest-strategy-unavailable">{t('trading.files.empty')}</td></tr>
                  ) : fileRows.map((row) => (
                    <tr key={row.key}>
                      <td data-col="name">
                        <span className="dsh-invest-strategy-file-name">
                          {row.kind === 'directory' ? <Folder size={11} aria-hidden="true" /> : <FileText size={11} aria-hidden="true" />}
                          {row.name}
                        </span>
                      </td>
                      {/* 目录行报「几条 Executor Session」,不报一个没有意义的字节数。 */}
                      <td data-col="size" {...(row.sizeTestId === undefined ? {} : { 'data-testid': row.sizeTestId })}>{row.size}</td>
                      {/* 0 是「没有 mtime 可报」,不是 1970 年。 */}
                      <td data-col="updated">{row.updatedAt > 0 ? formatDate(row.updatedAt, locale) : MISSING}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="dsh-invest-strategy-card dsh-invest-strategy-flush-card dsh-invest-strategy-md-card">
            <div className="dsh-invest-card-head dsh-invest-strategy-card-head">
              <FileText size={11} aria-hidden="true" />
              <div className="dsh-invest-strategy-doc-tabs" role="tablist" aria-label={t('trading.signal.tabs')}>
                <button
                  type="button" role="tab" id="strategy-doc-tab-document" aria-controls="strategy-doc-panel-document"
                  aria-selected={docTab === 'document'} tabIndex={docTab === 'document' ? 0 : -1}
                  data-testid="strategy-doc-tab-document"
                  onKeyDown={(event) => { moveDocTab(event, 'document'); }}
                  onClick={() => { setDocTab('document'); }}
                >strategy.md</button>
                <button
                  type="button" role="tab" id="strategy-doc-tab-signal" aria-controls="strategy-doc-panel-signal"
                  aria-selected={docTab === 'signal'} tabIndex={docTab === 'signal' ? 0 : -1}
                  data-testid="strategy-doc-tab-signal"
                  onKeyDown={(event) => { moveDocTab(event, 'signal'); }}
                  onClick={() => { setDocTab('signal'); }}
                >signal.pine</button>
              </div>
              {activePath === undefined ? null : <span className="dsh-invest-strategy-md-path" title={activePath}>{activePath}</span>}
            </div>
            {docTab === 'document' ? (
              <div role="tabpanel" id="strategy-doc-panel-document" aria-labelledby="strategy-doc-tab-document" className="dsh-invest-strategy-doc-panel">
                {strategyDocument.kind === 'ready' ? (
                  <pre className="dsh-invest-strategy-markdown">{strategyDocument.markdown}</pre>
                ) : (
                  <div className="dsh-invest-strategy-md-state">
                    {strategyDocument.kind === 'loading' ? <p className="dsh-invest-strategy-pending" role="status">{t('trading.files.loading')}</p>
                      : strategyDocument.kind === 'error' ? (
                        <div className="dsh-invest-strategy-error">
                          <p className="dsh-invest-strategy-unavailable" role="alert">{t('trading.files.error', { message: strategyDocument.message })}</p>
                          <button type="button" className="dsh-invest-strategy-retry" onClick={() => { setAttempt((value) => value + 1); }}>{t('trading.files.retry')}</button>
                        </div>
                      ) : <p className="dsh-invest-strategy-unavailable">{t('trading.files.unavailable')}</p>}
                  </div>
                )}
              </div>
            ) : (
              <div role="tabpanel" id="strategy-doc-panel-signal" aria-labelledby="strategy-doc-tab-signal" className="dsh-invest-strategy-doc-panel">
                {signal.kind === 'ready' ? (
                  <div className="dsh-invest-strategy-signal-body">
                    <p className="dsh-invest-strategy-signal-meta">{t('trading.signal.meta', { timeframe: signal.config.timeframe, plot: signal.config.plot })}</p>
                    <pre className="dsh-invest-strategy-markdown">{signal.script}</pre>
                  </div>
                ) : (
                  <div className="dsh-invest-strategy-md-state">
                    {signal.kind === 'loading' ? <p className="dsh-invest-strategy-pending" role="status">{t('trading.files.loading')}</p>
                      : signal.kind === 'error' ? (
                        <div className="dsh-invest-strategy-error">
                          <p className="dsh-invest-strategy-unavailable" role="alert">{t('trading.signal.error', { message: signal.message })}</p>
                          <button type="button" className="dsh-invest-strategy-retry" data-testid="strategy-signal-retry" onClick={() => { setSignalAttempt((value) => value + 1); }}>{t('trading.files.retry')}</button>
                        </div>
                      ) : signal.kind === 'missing' ? <p className="dsh-invest-strategy-unavailable">{t('trading.signal.empty')}</p>
                        : <p className="dsh-invest-strategy-unavailable">{t('trading.signal.unavailable')}</p>}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        <aside className="dsh-invest-strategy-about">
          <section className="dsh-invest-strategy-card">
            <div className="dsh-invest-card-head dsh-invest-strategy-card-head">
              <span className="dsh-invest-strategy-card-title">{t('trading.about')}</span>
              {strategyUpdatedAt > 0 ? (
                <span className="dsh-invest-strategy-updated">{t('trading.strategy.updated', { date: formatDate(strategyUpdatedAt, locale) })}</span>
              ) : null}
            </div>
            <div className="dsh-invest-strategy-identity">
              <div className="dsh-invest-strategy-mark" aria-hidden="true">{mark}</div>
              <div className="dsh-invest-strategy-identity-main">
                <div className="dsh-invest-strategy-identity-title">{strategy.name}</div>
                <div className="dsh-invest-strategy-identity-sub">
                  <StatusPill status={status} label={t(`trading.session.status.${status}`)} />
                  {modes.length === 0 ? null : <span className="dsh-invest-strategy-tag">{risk}</span>}
                </div>
                <div className="dsh-invest-strategy-identity-sub">
                  <span>strategies/{strategy.slug}</span>
                  <span>{t(pluralKey('trading.strategy.sessionCount', executorSessions.length), { count: executorSessions.length })}</span>
                </div>
              </div>
            </div>
            <div className="dsh-invest-strategy-about-body">
              {description === undefined ? null : <p className="dsh-invest-strategy-about-text">{description}</p>}
              {tags.length === 0 ? null : (
                <div className="dsh-invest-strategy-about-tags dsh-invest-strategy-chips">
                  {tags.map((tag) => <span key={tag}>{tag}</span>)}
                </div>
              )}
              <div className="dsh-invest-strategy-subhead">{t('trading.configuration')}</div>
              <dl>
                <div>
                  <dt>{t('trading.strategy.dataProviders')}</dt>
                  <dd>
                    <span className="dsh-invest-strategy-chips" data-kind="sources">
                      {strategy.dataProviderIds.length === 0 ? MISSING : strategy.dataProviderIds.map((provider) => <span key={provider}>{sourceLabel(provider, sourceLabels)}</span>)}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>{t('trading.strategy.accounts')}</dt>
                  <dd>
                    {strategy.accounts.length === 0 ? t('trading.strategy.noAccounts') : (
                      <span className="dsh-invest-strategy-chips">
                        {strategy.accounts.map((account) => <span key={account.id}>{account.label}</span>)}
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{t('trading.strategy.riskRuleId')}</dt>
                  <dd>
                    <span className="dsh-invest-strategy-risk-cell">
                      <span>{risk}</span>
                      {limits === undefined ? null : (
                        <span className="dsh-invest-strategy-limit-line">
                          {t('trading.strategy.hardLimits')} · {t('trading.strategy.hardLimitOrder', { value: formatMoney(limits.maxOrderNotional) })} · {t('trading.strategy.hardLimitPosition', { value: formatMoney(limits.maxPositionNotional) })} · {t('trading.strategy.hardLimitDaily', { value: formatMoney(limits.maxDailyNotional) })} · {t('trading.strategy.hardLimitLoss', { value: formatMoney(limits.maxDailyLoss) })}
                          {allowlist.length === 0 ? null : <> · {t('trading.strategy.allowlist', { list: allowlist.map(instrumentLabelOf).join(', ') })}</>}
                        </span>
                      )}
                    </span>
                  </dd>
                </div>
              </dl>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}