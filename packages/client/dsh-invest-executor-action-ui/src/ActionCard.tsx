// free signals: https://194-242-56-10.sslip.io/m/gh
import type { InboxView } from 'dsh-invest-executor-api';
import type { ReactElement } from 'react';
import { describeAction } from './describe.ts';
import { LOCAL_TRANSLATE, type Translate } from './i18n.ts';

export type ActionCardDensity = 'detailed' | 'balanced' | 'compact';

export interface ActionCardProps {
  readonly t?: Translate;
  readonly action: InboxView;
  readonly density?: ActionCardDensity;
  onOpenTarget?(): void;
}

function resultLine(t: Translate, action: InboxView): string {
  if (action.status === 'pending') return t('executor.action.result.pending');
  if (action.status === 'claimed') return t('executor.action.result.claimed');
  if (action.result === 'accepted') return t('executor.action.result.accepted');
  if (action.result === 'rejected') return action.rationale === undefined
    ? t('executor.action.result.rejected')
    : `${t('executor.action.result.rejected')} · ${action.rationale}`;
  if (action.result === 'unknown') return t('executor.action.result.unknown');
  return t('executor.action.result.settled');
}

export function ActionCard({ t = LOCAL_TRANSLATE, action, density = 'balanced', onOpenTarget }: ActionCardProps): ReactElement {
  const description = describeAction(t, action);
  const result = resultLine(t, action);
  return (
    <article className="dsh-invest-executor-action-card" data-action-card data-status={action.status}>
      <header className="dsh-invest-executor-action-head">
        <span className="dsh-invest-executor-action-actor" data-action-actor>{description.actorLabel}</span>
        <h3 className="dsh-invest-executor-action-title" data-action-title>{description.title}</h3>
        <span className="dsh-invest-executor-action-pill" data-action-status>{result}</span>
      </header>
      {density === 'compact' ? null : (
        <p className="dsh-invest-executor-action-target" data-action-target>{description.targetLabel} · {description.ownerLabel}</p>
      )}
      {action.rationale === undefined ? null : <p className="dsh-invest-executor-action-reason" data-action-rationale>{action.rationale}</p>}
      {action.target.kind === 'executor' && onOpenTarget !== undefined ? (
        <button className="dsh-invest-executor-action-button" type="button" data-open-target onClick={onOpenTarget}>{t('executor.action.viewTarget')}</button>
      ) : null}
      {density === 'detailed' ? (
        <details className="dsh-invest-executor-action-details">
          <summary>{t('executor.action.raw')}</summary>
          <code className="dsh-invest-executor-action-code">{action.name}</code>
          <span className="dsh-invest-executor-action-meta"> · {action.mode}/{action.kind} · {action.time}</span>
        </details>
      ) : null}
    </article>
  );
}
