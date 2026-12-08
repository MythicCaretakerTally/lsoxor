/**
 * Executor Session 的管理面。
 *
 * 只做「建 Executor Session」;策略的创建与编辑在策略列表/向导里,运行中的下单/审批
 * 属于执行会话页。
 *
 * @module dsh-invest/client/components/strategy-manage
 */

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { ArrowLeft, ChevronDown, Plus, RefreshCw } from 'lucide-react';
import { Button, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives';
import { DEFAULT_CLOCK_EVERY_MS } from 'dsh-invest-executor-session-format';
import type { ExecutorSessionCreateInput, ExecutorSessionSummaryView } from 'dsh-invest-executor-api';
import { riskLimitsOf } from '../../shared/trading/index.ts';
import { DEFAULT_LOCALE, resolveText } from '../../shared/locale.ts';
import { pluralKey, type Translate } from '../i18n.ts';
import { getSessionId, getShell } from '../shell.ts';
import { createExecutorSession, listExecutorSessions } from '../executor-session-api.ts';
import { executorInfoOf, newExecutorSessionId, paperSessionAccounts, sessionAccountOf } from '../executor-session-create.ts';
import { formatDate } from '../trading-format.ts';
import type { ExecutorInfo, TradingApi, TradingState } from '../trading-api.ts';
import { StatusPill } from './status-pill.tsx';

/** 新建执行会话时的执行目标:交易账户或本地模拟盘,两者互斥。 */
type SessionTarget = 'account' | 'paper';

/** 一个下拉选项;`label` 已经是当前语言的文案。 */
interface SelectOption {
  readonly value: string;
  readonly label: string;
}

/** 入参。 */
export interface StrategyManageProps {
  readonly t: Translate;
  readonly api?: TradingApi;
  readonly onOpenExecutorSession: (executorSessionId: string, strategyId: string) => void;
  /** 返回策略列表;缺省时不画返回按钮。 */
  readonly onBack?: () => void;
  /** 打开创建向导;缺省时不画「新建策略」。 */
  readonly onNewStrategy?: () => void;
  /** 测试注入；缺省走 `/executor-sessions`。 */
  readonly createSession?: (input: ExecutorSessionCreateInput) => Promise<{ readonly executorSessionId: string }>;
  /** 测试注入；缺省读 `/executor-sessions`。 */
  readonly listSessions?: () => Promise<readonly ExecutorSessionSummaryView[]>;
}

/**
 * 表单里的下拉:原生 select 透明覆盖整块,外观由外层画。
 *
 * 宿主的 `Menu` 要求调用方持有开合状态,而这里的取值在提交前只有一份受控值;
 * 原生 select 保留键盘选择与表单语义,视觉上不出现系统按钮。
 */
function SelectField({
  testId, label, value, options, placeholder, disabled, onChange,
}: {
  readonly testId: string;
  readonly label: string;
  readonly value: string;
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly onChange: (value: string) => void;
}): ReactElement {
  const selected = options.find((option) => option.value === value);
  return (
    <label className="dsh-invest-manage-field">
      <span className="dsh-invest-manage-field-label">{label}</span>
      <span className="dsh-invest-manage-select" data-empty={selected === undefined ? 'true' : undefined}>
        <span className="dsh-invest-manage-select-value">{selected?.label ?? placeholder ?? label}</span>
        <ChevronDown size={11} aria-hidden="true" />
        <select
          data-testid={testId}
          aria-label={label}
          title={selected?.label ?? placeholder ?? label}
          value={value}
          disabled={disabled === true}
          onChange={(event) => { onChange(event.target.value); }}
        >
          {placeholder === undefined ? null : <option value="">{placeholder}</option>}
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </span>
    </label>
  );
}

/**
 * 管理工作区。
 * @param props - 见 {@link StrategyManageProps}。
 * @returns 页面。
 */
export function StrategyManage({
  t, api, onOpenExecutorSession, onBack, onNewStrategy, createSession: createSessionProp, listSessions: listSessionsProp,
}: StrategyManageProps): ReactElement {
  const client = api ?? getShell()?.trading;
  const createSession = createSessionProp ?? createExecutorSession;
  const listSessions = listSessionsProp ?? listExecutorSessions;
  const [state, setState] = useState<TradingState | undefined>(undefined);
  const [sessions, setSessions] = useState<readonly ExecutorSessionSummaryView[]>([]);
  const [error, setError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [accountId, setAccountId] = useState('');
  const [runStrategy, setExecutorSessionStrategy] = useState('');
  const [sessionRisk, setExecutorSessionRisk] = useState('full-access');
  const [sessionTarget, setSessionTarget] = useState<SessionTarget>('account');
  /*
   * paper 没有全局账户：这里的「paper」是给这条 Executor Session 选的执行后端 + 起始资金，
   * host 创建 Executor Session 时会生成该 Executor Session 自己的隐藏账户。
   */
  const [paperExecutors, setPaperExecutors] = useState<readonly ExecutorInfo[]>([]);
  const [paperExecutorIds, setPaperExecutorIds] = useState<readonly string[]>([]);
  const [paperCash, setPaperCash] = useState('10000');
  const [paperLeverage, setPaperLeverage] = useState('');
  const locale = t.locale ?? DEFAULT_LOCALE;

  const load = useCallback(async (): Promise<void> => {
    if (client === undefined) { setError(t('trading.unavailable')); return; }
    try {
      const [next, running] = await Promise.all([
        client.readState(),
        listSessions().catch(() => [] as const),
      ]);
      setState(next);
      setSessions(running);
      let papers: readonly ExecutorInfo[] = [];
      if (typeof client.listExecutors === 'function') {
        const executors = await client.listExecutors().catch(() => []);
        papers = executors.filter((item) => item.modes.includes('paper'));
        setPaperExecutors(papers);
      }
      const tradableAccounts = next.accounts.items.filter((account) => account.mode !== 'live');
      setAccountId((current) => tradableAccounts.some((account) => account.id === current)
        ? current
        : tradableAccounts[0]?.id ?? '');
      setExecutorSessionStrategy((current) => next.strategies.items.some((strategy) => strategy.id === current) ? current : next.strategies.items[0]?.id ?? '');
      // 当前目标不可用就换到可用的一侧;两侧都没有时留在账户侧,由空态说明。
      setSessionTarget((current) => {
        if (current === 'account' && tradableAccounts.length > 0) return 'account';
        if (current === 'paper' && papers.length > 0) return 'paper';
        if (tradableAccounts.length > 0) return 'account';
        return papers.length > 0 ? 'paper' : 'account';
      });
      setError(undefined);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }, [client, t, listSessions]);

  useEffect(() => { void load(); }, [load]);

  async function perform(task: () => Promise<unknown>, ok: string, reload = true): Promise<void> {
    if (client === undefined) return;
    setBusy(true);
    setNotice(undefined);
    try {
      await task();
      setNotice(t(ok));
      if (reload) await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  function onCreateExecutorSession(event: FormEvent): void {
    event.preventDefault();
    const selected = sessionTarget === 'paper'
      ? paperExecutors.filter((item) => paperExecutorIds.includes(item.id))
      : [];
    const targetAccount = sessionTarget === 'account'
      ? state?.accounts.items.find((account) => account.id === accountId && account.mode !== 'live')
      : undefined;
    if (selected.length === 0 && targetAccount === undefined) { setError(t('trading.manage.noTarget')); return; }
    const strategy = state?.strategies.items.find((item) => item.id === runStrategy);
    if (strategy === undefined) { setError(t('trading.error.strategyNotFound')); return; }
    void perform(async () => {
      const executorSessionId = newExecutorSessionId();
      const accounts = selected.length === 0
        ? [sessionAccountOf(targetAccount!, await executorInfoOf(client!, targetAccount!.executorId))]
        : paperSessionAccounts(executorSessionId, selected, Number(paperCash), paperLeverage);
      const riskMode = sessionRisk.trim() === '' ? (strategy.riskRuleId ?? 'full-access') : sessionRisk;
      const agentSessionId = getSessionId();
      const created = await createSession({
        sessionId: executorSessionId,
        by: 'human',
        accounts,
        strategyId: runStrategy,
        scheduler: { kind: 'every', everyMs: DEFAULT_CLOCK_EVERY_MS },
        riskMode,
        policies: { risk: { version: 1, value: { mode: riskMode, limits: riskLimitsOf(strategy.riskRuleConfig) } } },
        ...(agentSessionId === undefined || agentSessionId === '' ? {} : { agentSessionId }),
      });
      onOpenExecutorSession(created.executorSessionId, runStrategy);
      return created;
    }, 'trading.session.created', false);
  }

  const strategies = state?.strategies.items ?? [];
  const accounts = useMemo(
    () => (state?.accounts.items ?? []).filter((account) => account.mode !== 'live'),
    [state?.accounts.items],
  );
  const strategyNames = useMemo(
    () => new Map(strategies.map((strategy) => [strategy.id, strategy.name])),
    [strategies],
  );
  const strategyOptions = useMemo<readonly SelectOption[]>(
    () => strategies.map((strategy) => ({ value: strategy.id, label: strategy.name })),
    [strategies],
  );
  const accountOptions = useMemo<readonly SelectOption[]>(
    () => accounts.map((account) => ({ value: account.id, label: account.label })),
    [accounts],
  );
  const riskOptions: readonly SelectOption[] = [
    { value: 'full-access', label: t('trading.risk.fullAccess') },
    { value: 'human-approval', label: t('trading.risk.human') },
  ];
  const paperSelected = paperExecutors.filter((item) => paperExecutorIds.includes(item.id));
  const paperHasPerp = paperSelected.some((item) => item.supportsLeverage ?? item.market === 'perp');
  const targetReady = sessionTarget === 'paper' ? paperSelected.length > 0 : accountId !== '';
  const cashReady = sessionTarget !== 'paper' || Number(paperCash) > 0;
  const sessionReady = runStrategy !== '' && targetReady && cashReady;
  /* 第一份状态到位之前,不把空的 counts 和空态写成事实。 */
  const ready = state !== undefined;
  const summaryText = ready
    ? t(pluralKey('trading.sessions.count', sessions.length), { count: sessions.length })
    : (error === undefined ? t('trading.loading') : '');

  return (
    <div className="dsh-invest-root dsh-invest-trade-root dsh-invest-manage-page" data-testid="manage-page">
      <header className="dsh-invest-manage-head">
        <div className="dsh-invest-manage-heading">
          <div className="dsh-invest-manage-title-row">
            {onBack === undefined ? null : (
              <Button
                variant="outline"
                size="sm"
                icon={<ArrowLeft size={12} aria-hidden="true" />}
                data-testid="manage-back"
                onClick={onBack}
              >
                {t('trading.workspace.backToStrategies')}
              </Button>
            )}
            <h2 className="dsh-invest-manage-title">{t('trading.workspace.manage')}</h2>
          </div>
          {summaryText === '' ? null : <p className="dsh-invest-manage-summary">{summaryText}</p>}
        </div>
        <div className="dsh-invest-manage-head-actions">
          <Button
            variant="ghost"
            size="sm"
            icon={<RefreshCw size={12} aria-hidden="true" />}
            data-testid="manage-refresh"
            disabled={busy || client === undefined}
            onClick={() => { void load(); }}
          >
            {t('trading.refresh')}
          </Button>
          {onNewStrategy === undefined ? null : (
            <Button
              variant="primary"
              size="sm"
              icon={<Plus size={12} aria-hidden="true" />}
              data-testid="manage-new-strategy"
              disabled={busy}
              onClick={onNewStrategy}
            >
              {t('trading.workspace.newStrategy')}
            </Button>
          )}
        </div>
      </header>

      {error === undefined ? null : <p className="dsh-invest-trade-error" role="alert">{error}</p>}
      {notice === undefined ? null : <p className="dsh-invest-trade-notice" role="status">{notice}</p>}

      <div className="dsh-invest-manage-grid">
        <section className="dsh-invest-manage-card" aria-label={t('trading.sessions')}>
          <header className="dsh-invest-manage-card-head">
            <h3>{t('trading.sessions')}</h3>
            {ready ? <span className="dsh-invest-manage-count">{sessions.length}</span> : null}
          </header>

          <ul className="dsh-invest-manage-list is-scroll">
            {sessions.map((executorSession) => {
              const status = executorSession.status ?? 'created';
              const strategyId = executorSession.strategyId;
              return (
                <li key={executorSession.executorSessionId} className="dsh-invest-manage-item dsh-invest-trade-session">
                  <div className="dsh-invest-manage-item-main">
                    <span className="dsh-invest-manage-item-name">
                      <span className="dsh-invest-manage-item-name-text">{executorSession.title ?? executorSession.executorSessionId}</span>
                    </span>
                    <span className="dsh-invest-manage-item-meta">
                      {strategyId === undefined ? '—' : strategyNames.get(strategyId) ?? strategyId}
                      {' · '}
                      {formatDate(executorSession.createdAt, t.locale)}
                    </span>
                  </div>
                  <StatusPill status={status} label={t(`trading.session.status.${status}`)} />
                  <div className="dsh-invest-manage-item-actions">
                    <Button
                      variant="outline"
                      size="sm"
                      data-testid={`manage-session-open-${executorSession.executorSessionId}`}
                      disabled={busy || strategyId === undefined}
                      onClick={() => { if (strategyId !== undefined) onOpenExecutorSession(executorSession.executorSessionId, strategyId); }}
                    >
                      {t('trading.session.open')}
                    </Button>
                  </div>
                </li>
              );
            })}
            {ready || error !== undefined ? null : <li className="dsh-invest-manage-empty">{t('trading.loading')}</li>}
            {ready && sessions.length === 0 ? <li className="dsh-invest-manage-empty">{t('trading.sessions.empty')}</li> : null}
          </ul>
          <div className="dsh-invest-manage-create">
            <div className="dsh-invest-manage-create-head">
              <span className="dsh-invest-manage-create-title">{t('trading.manage.newSession')}</span>
            </div>
            <form className="dsh-invest-manage-form" onSubmit={onCreateExecutorSession}>
              <SelectField
                testId="session-strategy"
                label={t('trading.session.strategy')}
                value={runStrategy}
                options={strategyOptions}
                placeholder={t('trading.session.strategy')}
                disabled={busy}
                onChange={(value) => { setExecutorSessionStrategy(value); }}
              />
              <SelectField
                testId="session-risk"
                label={t('trading.session.riskRuleId')}
                value={sessionRisk}
                options={riskOptions}
                disabled={busy}
                onChange={(value) => { setExecutorSessionRisk(value); }}
              />
              <div className="dsh-invest-manage-field is-wide">
                <span className="dsh-invest-manage-field-label">{t('trading.manage.target')}</span>
                <SegmentedControl
                  id="manage-target"
                  className="dsh-invest-manage-segments"
                  label={t('trading.manage.target')}
                  value={sessionTarget}
                  disabled={busy}
                  options={[
                    { value: 'account', label: t('trading.session.account') },
                    {
                      value: 'paper',
                      label: t('trading.session.paperExecutor'),
                      ...(paperExecutors.length === 0 ? { disabled: true, title: t('trading.manage.noTarget') } : {}),
                    },
                  ]}
                  onChange={(next) => { setSessionTarget(next); }}
                />
              </div>
              {sessionTarget === 'account' ? (
                <>
                  <SelectField
                    testId="session-account"
                    label={t('trading.session.account')}
                    value={accountId}
                    options={accountOptions}
                    placeholder={t('trading.account.select')}
                    disabled={busy || accounts.length === 0}
                    onChange={(value) => { setAccountId(value); setPaperExecutorIds([]); }}
                  />
                  {accounts.length === 0 ? <p className="dsh-invest-manage-hint">{t('trading.manage.noAccount')}</p> : null}
                </>
              ) : (
                <>
                  <div className="dsh-invest-manage-field is-wide">
                    <span className="dsh-invest-manage-field-label">
                      {t('trading.session.paperExecutor')}
                      <span className="dsh-invest-manage-hint-inline">{t('trading.session.multi')}</span>
                    </span>
                    <div className="dsh-invest-manage-paper-list" data-testid="session-paper-executor" role="group" aria-label={t('trading.session.paperExecutor')}>
                      {paperExecutors.map((item) => {
                        const active = paperExecutorIds.includes(item.id);
                        const label = item.label === undefined ? item.venue ?? item.id : resolveText(item.label, locale);
                        return (
                          <label key={item.id} className="dsh-invest-manage-paper-option" data-active={String(active)}>
                            <input
                              type="checkbox"
                              data-testid={`session-paper-executor-${item.id}`}
                              checked={active}
                              disabled={busy}
                              onChange={(event) => {
                                setPaperExecutorIds((current) => event.target.checked
                                  ? [...current, item.id]
                                  : current.filter((id) => id !== item.id));
                              }}
                            />
                            <span className="dsh-invest-manage-paper-copy">
                              <strong>{label}</strong>
                              {label === item.id ? null : <small>{item.id}</small>}
                            </span>
                          </label>
                        );
                      })}
                      {paperExecutors.length === 0 ? <p className="dsh-invest-manage-hint">{t('trading.manage.noTarget')}</p> : null}
                    </div>
                  </div>
                  {paperSelected.length === 0 ? null : (
                    <>
                      <label className="dsh-invest-manage-field">
                        <span className="dsh-invest-manage-field-label">{t('trading.session.paperCash')}</span>
                        <input
                          data-testid="session-paper-cash"
                          aria-label={t('trading.session.paperCash')}
                          value={paperCash}
                          inputMode="decimal"
                          disabled={busy}
                          onChange={(event) => { setPaperCash(event.target.value); }}
                        />
                      </label>
                      {paperHasPerp ? (
                        <label className="dsh-invest-manage-field">
                          <span className="dsh-invest-manage-field-label">{t('trading.session.paperLeverage')}</span>
                          <input
                            data-testid="session-paper-leverage"
                            aria-label={t('trading.session.paperLeverage')}
                            value={paperLeverage}
                            inputMode="numeric"
                            placeholder="1"
                            disabled={busy}
                            onChange={(event) => { setPaperLeverage(event.target.value); }}
                          />
                        </label>
                      ) : null}
                    </>
                  )}
                </>
              )}
              <div className="dsh-invest-manage-form-actions">
                <Button variant="primary" size="sm" type="submit" data-testid="session-create" disabled={busy || !sessionReady}>
                  {t('trading.session.create')}
                </Button>
              </div>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
