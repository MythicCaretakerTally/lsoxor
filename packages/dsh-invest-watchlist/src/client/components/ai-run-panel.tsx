/**
 * AI 列的运行详情:概览、每个指标的最近一次运行、当前失败行与运行历史。
 *
 * 两个入口共用同一块面板:表头/列的右键菜单(弹层)与表格设置 › 列 ›
 * 「运行状态」(设置里的二级页)。面板只读宿主快照与 `/ai/runs`,刷新入口仍走
 * 上层,避免把写动作藏进一个展示组件。
 *
 * @module dsh-invest-watchlist/client/components/ai-run-panel
 */

import { createElement, useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { ChevronLeft, RotateCw, X } from 'lucide-react';
import type { WatchlistAiColumn } from 'dsh-invest/client/service';
import type { AiRun } from '../../shared/ai.ts';
import type { AiGroupSnapshot } from '../../shared/ai.ts';
import type { AiColumnState } from '../ai-columns.ts';
import type { AiApi } from '../ai.ts';
import type { Translate } from '../i18n.ts';

/** 面板 props。 */
export interface AiRunPanelProps {
  readonly t: Translate;
  readonly column: WatchlistAiColumn;
  readonly state: AiColumnState | undefined;
  readonly snapshot: AiGroupSnapshot | undefined;
  readonly api: AiApi | undefined;
  readonly groupId: string | undefined;
  /** membership id → 标的显示名;失败行与单行历史用它。 */
  readonly lookup: (membershipId: string) => { readonly ticker: string; readonly name?: string } | undefined;
  /** 设置里的二级页返回;弹层里省略。 */
  readonly onBack?: () => void;
  /** 弹层里的关闭;设置里省略。 */
  readonly onClose?: () => void;
  readonly onRefresh: (columnId: string) => Promise<{ ok: boolean; error?: string }>;
  readonly onRefreshCell?: (columnId: string, membershipId: string) => Promise<{ ok: boolean; error?: string }>;
}

type Status = 'ok' | 'partial' | 'error' | 'idle' | 'refreshing';
type StatusKey = 'aiRun.status.ok' | 'aiRun.status.partial' | 'aiRun.status.error' | 'aiRun.status.idle' | 'aiRun.status.refreshing';

function statusOf(state: AiColumnState | undefined): Status {
  return state?.status ?? 'idle';
}

function statusKey(status: Status): StatusKey {
  return `aiRun.status.${status}` as StatusKey;
}

function timeText(at: number | undefined): string {
  if (at === undefined || at <= 0) return '—';
  return new Date(at).toLocaleString(undefined, {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

function durationText(run: AiRun | undefined): string {
  if (run === undefined) return '—';
  const ms = Math.max(0, run.finishedAt - run.startedAt);
  return ms < 1000 ? `${String(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function tokensOf(run: AiRun | undefined): number {
  return run === undefined ? 0 : (run.usage?.inputTokens ?? 0) + (run.usage?.outputTokens ?? 0);
}

function runTrigger(run: AiRun, lookup: AiRunPanelProps['lookup'], t: Translate): string {
  if (run.membershipId === undefined) return t('aiRun.triggerColumn');
  const member = lookup(run.membershipId);
  return member === undefined
    ? t('aiRun.triggerCell')
    : `${t('aiRun.triggerCell')} · ${member.ticker}`;
}

/**
 * 运行详情面板。
 * @param props - 列、快照、API 与刷新入口。
 * @returns 面板。
 */
export function AiRunPanel(props: AiRunPanelProps): ReactElement {
  const { t, column, state, snapshot, api, groupId } = props;
  const [history, setHistory] = useState<AiRun[] | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    if (api === undefined || groupId === undefined) return;
    setLoading(true);
    setError(undefined);
    const result = await api.runs(groupId, column.id, 30);
    setLoading(false);
    if (result.ok) setHistory(result.runs);
    else setError(result.message);
  }, [api, column.id, groupId]);

  useEffect(() => {
    setHistory(undefined);
    setError(undefined);
    void load();
  }, [load]);

  const latestRuns = useMemo(
    () => (snapshot?.runs ?? []).filter((run) => run.columnId === column.id),
    [snapshot, column.id],
  );
  const failedValues = useMemo(
    () => (snapshot?.values ?? []).filter((value) => value.columnId === column.id && value.status === 'error'),
    [snapshot, column.id],
  );
  const stale = snapshot?.stale.includes(column.id) === true;
  const status = statusOf(state);
  const failedRows = new Set(failedValues.map((value) => value.membershipId));
  const totalTokens = state?.usage === undefined
    ? 0
    : state.usage.inputTokens + state.usage.outputTokens;

  const refresh = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await props.onRefresh(column.id);
      if (!result.ok) setError(result.error ?? t('aiColumn.refreshFailed'));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const retry = async (membershipId: string): Promise<void> => {
    if (props.onRefreshCell === undefined || busy) return;
    setBusy(true);
    try {
      const result = await props.onRefreshCell(column.id, membershipId);
      if (!result.ok) setError(result.error ?? t('aiColumn.refreshFailed'));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const summary = createElement('div', { className: 'dsh-invest-watchlist-airun-summary' },
    createElement('div', { className: 'is-wide' },
      createElement('span', null, t('aiRun.status')),
      createElement('strong', {
        className: `dsh-invest-watchlist-airun-status is-${status}`,
        'data-testid': 'airun-status',
      }, createElement('i', { 'aria-hidden': 'true' }), t(statusKey(status)))),
    createElement('div', null,
      createElement('span', null, t('aiRun.lastRun')),
      createElement('strong', null, timeText(state?.computedAt))),
    createElement('div', null,
      createElement('span', null, t('aiRun.calls')),
      createElement('strong', null, String(state?.calls ?? 0))),
    createElement('div', null,
      createElement('span', null, t('aiRun.tokens')),
      createElement('strong', null, String(totalTokens))),
    createElement('div', null,
      createElement('span', null, t('aiRun.failedRows')),
      createElement('strong', { className: failedRows.size > 0 ? 'is-bad' : '' }, String(failedRows.size))),
    createElement('div', { className: 'is-wide' },
      createElement('span', null, t('aiRun.dataState')),
      createElement('strong', null, stale ? t('aiRun.stale') : t('aiRun.fresh'))));

  const metricRows = column.metrics.map((metric, index) => {
    const run = latestRuns.find((one) => one.metricIndex === index);
    const failed = run?.failed ?? 0;
    return createElement('div', {
      key: metric.id,
      className: 'dsh-invest-watchlist-airun-metric',
      'data-testid': `airun-metric-${String(index)}`,
    },
    createElement('div', { className: 'dsh-invest-watchlist-airun-metric-head' },
      createElement('strong', null, metric.label ?? column.name),
      createElement('span', { className: `dsh-invest-watchlist-airun-status is-${run?.status ?? 'idle'}` },
        t(statusKey((run?.status ?? 'idle') as Status)))),
    createElement('div', { className: 'dsh-invest-watchlist-airun-metric-grid' },
      createElement('span', null, `${t('aiRun.calls')} ${String(run?.calls ?? 0)}`),
      createElement('span', null, `${t('aiRun.tokens')} ${String(tokensOf(run))}`),
      createElement('span', null, `${t('aiRun.rows')} ${String(run?.rows ?? 0)}`),
      createElement('span', null, `${t('aiRun.failedRows')} ${String(failed)}`),
      createElement('span', null, `${t('aiRun.duration')} ${durationText(run)}`)),
    run?.error === undefined ? null : createElement('p', { className: 'is-bad' }, `${t('aiRun.errorLabel')} ${run.error}`),
    run?.degraded === undefined ? null : createElement('p', { className: 'is-warn' }, `${t('aiRun.degradedLabel')} ${run.degraded}`));
  });

  const failureRows = failedValues.slice(0, 20).map((value, index) => {
    const member = props.lookup(value.membershipId);
    const label = member === undefined ? value.membershipId : `${member.ticker}${member.name === undefined ? '' : ` ${member.name}`}`;
    return createElement('div', {
      key: `${value.membershipId}-${String(value.metricIndex)}-${String(index)}`,
      className: 'dsh-invest-watchlist-airun-failure',
    },
    createElement('span', null, label),
    createElement('span', { className: 'is-bad' }, value.error ?? 'error'),
    props.onRefreshCell === undefined
      ? null
      : createElement('button', {
        type: 'button',
        className: 'dsh-invest-watchlist-icon-button',
        'aria-label': `${t('aiRun.retry')} ${label}`,
        disabled: busy,
        onClick: () => { void retry(value.membershipId); },
      }, createElement(RotateCw, { size: 13, strokeWidth: 1.8, 'aria-hidden': 'true' })));
  });

  const historyRows = (history ?? []).map((run) => createElement('div', {
    key: String(run.id ?? `${run.metricIndex}-${run.startedAt}-${run.membershipId ?? ''}`),
    className: 'dsh-invest-watchlist-airun-run',
    'data-testid': 'airun-history-row',
  },
  createElement('span', { className: 'is-time' }, timeText(run.finishedAt)),
  createElement('span', null, runTrigger(run, props.lookup, t)),
  createElement('span', { className: `dsh-invest-watchlist-airun-status is-${run.status}` },
    t(statusKey(run.status))),
  createElement('span', null, `${String(run.rows ?? 0)} ${t('aiRun.rowsShort')}`),
  createElement('span', null, `${String(run.calls)} ${t('aiRun.callsShort')}`),
  createElement('span', null, String(tokensOf(run))),
  run.error === undefined ? null : createElement('span', { className: 'is-bad is-wide' }, run.error)));

  return createElement('div', {
    className: 'dsh-invest-watchlist-airun',
    'data-testid': 'ai-run-panel',
  },
  createElement('div', { className: 'dsh-invest-watchlist-airun-head' },
    props.onBack === undefined
      ? null
      : createElement('button', {
        type: 'button',
        className: 'dsh-invest-watchlist-icon-button',
        'aria-label': t('aiRun.back'),
        title: t('aiRun.back'),
        onClick: props.onBack,
      }, createElement(ChevronLeft, { size: 16, strokeWidth: 1.8, 'aria-hidden': 'true' })),
    createElement('div', { className: 'dsh-invest-watchlist-airun-title' },
      createElement('h3', null, t('aiRun.title')),
      createElement('p', null, `${column.name} · ${t('aiRun.metricCount', { n: column.metrics.length })}`)),
    createElement('div', { className: 'dsh-invest-watchlist-airun-actions' },
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-watchlist-settings-reset',
        'data-testid': 'airun-refresh',
        disabled: busy || state?.status === 'refreshing',
        onClick: () => { void refresh(); },
      }, `${t('aiRun.refreshColumn')}${busy ? '…' : ''}`),
      props.onClose === undefined
        ? null
        : createElement('button', {
          type: 'button',
          className: 'dsh-invest-watchlist-icon-button',
          'aria-label': t('aiRun.close'),
          onClick: props.onClose,
        }, createElement(X, { size: 15, strokeWidth: 1.8, 'aria-hidden': 'true' })))),
  summary,
  createElement('section', { className: 'dsh-invest-watchlist-airun-section' },
    createElement('h4', null, t('aiRun.metrics')),
    ...metricRows),
  createElement('section', { className: 'dsh-invest-watchlist-airun-section' },
    createElement('h4', null, t('aiRun.currentErrors')),
    failureRows.length === 0
      ? createElement('p', { className: 'dsh-invest-watchlist-settings-hint' }, t('aiRun.noErrors'))
      : createElement('div', { className: 'dsh-invest-watchlist-airun-failures' }, ...failureRows)),
  createElement('section', { className: 'dsh-invest-watchlist-airun-section' },
    createElement('h4', null, t('aiRun.history')),
    error === undefined ? null : createElement('p', { className: 'dsh-invest-watchlist-settings-hint is-error' }, error),
    loading
      ? createElement('p', { className: 'dsh-invest-watchlist-settings-hint' }, t('aiRun.loading'))
      : historyRows.length === 0
        ? createElement('p', { className: 'dsh-invest-watchlist-settings-hint' }, t('aiRun.empty'))
        : createElement('div', { className: 'dsh-invest-watchlist-airun-history' }, ...historyRows)));
}
