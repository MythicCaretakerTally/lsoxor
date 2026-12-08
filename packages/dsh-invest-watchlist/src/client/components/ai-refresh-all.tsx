// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「刷新本组 AI 列」的确认 / 进度弹窗。
 *
 * 成本在确认页就先摊开(每列预计调用数),执行时逐列刷新、可中途停止;已完成的
 * 列保留结果。
 *
 * @module dsh-invest-watchlist/client/components/ai-refresh-all
 */

import { useState, type ReactElement } from 'react';
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import type { WatchlistAiColumn } from 'dsh-invest/client/service';
import { aiCallEstimate } from '../../shared/ai.ts';
import type { AiRefreshProgress } from '../ai-values.ts';
import type { Translate } from '../i18n.ts';

/** 弹窗 props。 */
export interface AiRefreshAllProps {
  readonly t: Translate;
  readonly columns: readonly WatchlistAiColumn[];
  readonly rowCount: number;
  readonly onClose: () => void;
  readonly onRun: (onProgress: (progress: AiRefreshProgress) => void) => Promise<{ refreshed: number; failed: number }>;
  readonly onCancelRun: () => void;
  readonly onDone: (result: { refreshed: number; failed: number }) => void;
}

/** 一次批量刷新。 */
export function AiRefreshAllDialog(props: AiRefreshAllProps): ReactElement {
  const { t } = props;
  const [phase, setPhase] = useState<'confirm' | 'running' | 'done' | 'error'>('confirm');
  const [progress, setProgress] = useState<AiRefreshProgress>({ done: 0, total: props.columns.length, calls: 0 });
  const [result, setResult] = useState<{ refreshed: number; failed: number } | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const total = props.columns.reduce((sum, column) => sum + aiCallEstimate(column, props.rowCount), 0);

  const start = async (): Promise<void> => {
    setPhase('running');
    setError(undefined);
    try {
      const outcome = await props.onRun(setProgress);
      setResult(outcome);
      setPhase('done');
      props.onDone(outcome);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setPhase('error');
    }
  };

  const footer = (
    <div className="dsh-invest-watchlist-dynamic-actions">
      <div className="dsh-invest-watchlist-dynamic-actions-copy">
        {phase === 'running' ? (
          <p className="dsh-invest-watchlist-dynamic-progress" role="status" data-testid="ai-refresh-progress">
            <span className="dsh-invest-watchlist-dynamic-spinner" aria-hidden="true" />
            {t('aiRefresh.progress', { done: progress.done, total: progress.total, calls: progress.calls })}
          </p>
        ) : null}
        {phase === 'done' && result !== undefined ? (
          <p className="dsh-invest-watchlist-dynamic-progress" role="status" data-testid="ai-refresh-done">
            {t('aiRefresh.finished', { refreshed: result.refreshed, failed: result.failed })}
          </p>
        ) : null}
        {error === undefined ? null : (
          <p className="dsh-invest-watchlist-dynamic-error" role="alert" data-testid="ai-refresh-error">{error}</p>
        )}
      </div>
      <div className="dsh-invest-watchlist-dynamic-actions-buttons">
        {phase === 'running' ? (
          <button type="button" className="dsh-invest-watchlist-button" onClick={props.onCancelRun}>
            {t('aiRefresh.stop')}
          </button>
        ) : (
          <button type="button" className="dsh-invest-watchlist-button" onClick={props.onClose}>
            {t('aiRefresh.close')}
          </button>
        )}
        {phase === 'confirm' ? (
          <button
            type="button"
            className="dsh-invest-watchlist-button is-primary"
            data-testid="ai-refresh-all-start"
            onClick={() => { void start(); }}
          >
            {t('aiRefresh.start')}
          </button>
        ) : null}
      </div>
    </div>
  );

  return (
    <Modal
      open
      title={t('aiRefresh.title')}
      closeLabel={t('surface.close')}
      onClose={phase === 'running' ? () => { /* 执行中不允许点遮罩关闭 */ } : props.onClose}
      className="dsh-invest-watchlist-ai-refresh-all"
      footer={footer}
    >
      <div data-testid="ai-refresh-all">
        {phase === 'confirm' ? (
          <>
            <p className="dsh-invest-watchlist-ai-refresh-hint">
              {t('aiRefresh.hint', { calls: total })}
            </p>
            <ul className="dsh-invest-watchlist-ai-refresh-list">
              {props.columns.map((column) => (
                <li key={column.id}>
                  <span>{column.name}</span>
                  <span className="dsh-invest-watchlist-ai-refresh-count">
                    {t('aiRefresh.calls', { n: aiCallEstimate(column, props.rowCount) })}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
