// free signals: https://194-242-56-10.sslip.io/m/gh
import type { ApprovalView, InboxView, ReconcileView } from 'dsh-invest-executor-api';
import type { ReactElement } from 'react';
import { ActionCard, type ActionCardDensity } from './ActionCard.tsx';
import { ApprovalThread } from './ApprovalThread.tsx';
import { ReconcileThread } from './ReconcileThread.tsx';
import { LOCAL_TRANSLATE, type Translate } from './i18n.ts';

export type ActionThreadItem =
  | { readonly kind: 'action'; readonly action: InboxView }
  | { readonly kind: 'approval'; readonly approval: ApprovalView }
  | { readonly kind: 'reconcile'; readonly reconcile: ReconcileView };

export function collapseThread(items: readonly ActionThreadItem[]): readonly ActionThreadItem[] {
  const out: ActionThreadItem[] = [];
  const approvalIndex = new Map<string, number>();
  for (const item of items) {
    if (item.kind !== 'approval') {
      out.push(item);
      continue;
    }
    const index = approvalIndex.get(item.approval.actionId);
    if (index === undefined) {
      approvalIndex.set(item.approval.actionId, out.length);
      out.push(item);
    } else {
      out[index] = item;
    }
  }
  return out;
}

export interface ActionThreadProps {
  readonly t?: Translate;
  readonly items: readonly ActionThreadItem[];
  readonly density?: ActionCardDensity;
}

export function ActionThread({ t = LOCAL_TRANSLATE, items, density }: ActionThreadProps): ReactElement {
  return (
    <div className="dsh-invest-executor-action-thread" data-action-thread>
      {collapseThread(items).map((item, index) => {
        if (item.kind === 'action') return <ActionCard key={`a-${item.action.actionId}-${index}`} t={t} action={item.action} density={density} />;
        if (item.kind === 'approval') return <ApprovalThread key={`p-${item.approval.actionId}-${index}`} t={t} view={item.approval} density={density} />;
        return <ReconcileThread key={`r-${item.reconcile.executorId}-${index}`} t={t} view={item.reconcile} />;
      })}
    </div>
  );
}
