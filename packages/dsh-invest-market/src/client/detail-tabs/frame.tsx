// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情 tab 的统一四态外壳：loading / empty / error（+ retry）/ ready。
 *
 * 所有 tab 共用这一份，避免每个 tab 各写一套「空白、转圈、错误」——那正是
 * 最容易漏掉某一态的地方。
 *
 * @module dsh-invest-market/client/detail-tabs/frame
 */

import type { ReactNode } from 'react';
import type { Translate } from '../i18n.ts';
import type { DatasetState } from '../use-dataset.ts';

/** 外壳入参。 */
export interface DetailTabFrameProps {
  readonly state: DatasetState<unknown>;
  readonly t: Translate;
  /** 覆盖 `state.retry`（来自多来源 hooks 的重置语义）。 */
  readonly onRetry?: () => void;
  readonly emptyHint?: string;
  readonly errorHint?: string;
  readonly skeletonRows?: number;
  readonly testId?: string;
  readonly children: ReactNode;
}

/** 骨架行。 */
function Skeleton({ rows }: { rows: number }): ReactNode {
  return (
    <div className="dsh-invest-market-skeleton-rows" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <span key={index} className="dsh-invest-market-skeleton-row" />
      ))}
    </div>
  );
}

/**
 * 渲染一个 tab 的状态外壳。
 * @param props - 状态、翻译、重试与子内容。
 * @returns React 节点。
 */
export function DetailTabFrame(props: DetailTabFrameProps): ReactNode {
  const { state, t, onRetry, emptyHint, errorHint, skeletonRows = 5, testId, children } = props;
  const retry = onRetry ?? state.retry;

  if (state.status === 'loading') {
    return (
      <div
        className="dsh-invest-market-detail-tab"
        data-testid={testId}
        aria-busy="true"
        aria-label={t('state.loading')}
      >
        <span className="dsh-invest-market-sr-only">{t('state.loading')}</span>
        <Skeleton rows={skeletonRows} />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="dsh-invest-market-detail-tab" data-testid={testId}>
        <div className="dsh-invest-market-notice" role="alert" title={state.message}>
          <span className="dsh-invest-market-notice-text">{t('state.error')}</span>
          <span className="dsh-invest-market-notice-detail">{errorHint ?? t('state.error')}</span>
          <button type="button" className="dsh-invest-market-text-button" onClick={retry}>
            {t('state.retry')}
          </button>
        </div>
      </div>
    );
  }
  if (state.status === 'unconfigured') {
    // 场景的全部候选都没配好（典型是 Token 缺失）。这不是「源坏了」，也不该重试到
    // 弹窗风暴：说清要配置，配置补上后下一帧会自己到。
    return (
      <div className="dsh-invest-market-detail-tab" data-testid={testId}>
        <p className="dsh-invest-market-empty">
          <strong className="dsh-invest-market-empty-title">{t('state.unconfigured')}</strong>
          <span className="dsh-invest-market-empty-detail">{t('state.unconfiguredHint')}</span>
        </p>
      </div>
    );
  }
  if (state.status === 'empty') {
    return (
      <div className="dsh-invest-market-detail-tab" data-testid={testId}>
        <p className="dsh-invest-market-empty">
          <strong className="dsh-invest-market-empty-title">{t('state.empty')}</strong>
          <span className="dsh-invest-market-empty-detail">{emptyHint ?? t('state.emptyHint')}</span>
        </p>
      </div>
    );
  }
  return (
    <div className="dsh-invest-market-detail-tab" data-testid={testId}>
      {children}
    </div>
  );
}
