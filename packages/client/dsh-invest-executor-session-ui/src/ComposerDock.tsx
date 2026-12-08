// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { AccountView, ExecutorView } from 'dsh-invest-executor-api';
import { useId, type ComponentType, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { AccountStrip } from './AccountStrip.tsx';
import { ExecutorPicker } from './ExecutorPicker.tsx';
import { LOCAL_TRANSLATE, type Translate } from './i18n.ts';
import type { DockTab, SessionUiAction, SessionUiState } from './state.ts';

export interface ComposerDockProps {
  readonly t?: Translate;
  /** 折叠/展开图标由核心注入(lucide);展示包不绑定图标库。 */
  readonly foldIcon?: ComponentType<{ readonly size?: number }>;
  readonly executors: readonly ExecutorView[];
  readonly accounts?: readonly AccountView[];
  readonly ui: SessionUiState;
  readonly pendingApproval: boolean;
  onUi(action: SessionUiAction): void;
  onToggleExecutor(id: string): void;
  onAllExecutors(): void;
  onClearExecutors(): void;
  onSelectOrderAccount?(accountId: string): void;
  onSetPositionAccounts?(ids: readonly string[]): void;
  onSetOrderAccounts?(ids: readonly string[]): void;
  readonly children?: ReactNode;
}

const TABS: readonly { readonly tab: DockTab; readonly label: string }[] = [
  { tab: 'order', label: 'executor.dock.order' },
  { tab: 'positions', label: 'executor.dock.positions' },
  { tab: 'orders', label: 'executor.dock.orders' },
];

export function ComposerDock(props: ComposerDockProps): ReactElement {
  const { t = LOCAL_TRANSLATE, foldIcon: FoldIcon, executors, accounts = [], ui, pendingApproval, onUi, children } = props;
  const bodyId = useId();
  const accountIds = accounts.map((account) => account.accountId);
  const positionAccounts = ui.positionAccountIds ?? accountIds;
  const orderAccounts = ui.orderAccountIds ?? accountIds;
  const soleExecutor = ui.selectedExecutorIds.length === 1
    ? executors.find((executor) => executor.executorId === ui.selectedExecutorIds[0])
    : undefined;
  const orderAccountId = soleExecutor?.accountId;
  const strip = accounts.length === 0 ? null : ui.dockTab === 'order' ? (
    <AccountStrip
      t={t}
      accounts={accounts}
      mode="single"
      label={t('executor.dock.accountOrder')}
      selected={orderAccountId === undefined ? [] : [orderAccountId]}
      {...(props.onSelectOrderAccount === undefined ? {} : { onSelect: props.onSelectOrderAccount })}
    />
  ) : ui.dockTab === 'positions' ? (
    <AccountStrip
      t={t}
      accounts={accounts}
      mode="multiple"
      label={t('executor.dock.accountPositions')}
      selected={positionAccounts}
      onToggle={(id) => {
        const next = positionAccounts.includes(id)
          ? positionAccounts.filter((entry) => entry !== id)
          : [...positionAccounts, id];
        props.onSetPositionAccounts?.(next);
      }}
      onAll={() => props.onSetPositionAccounts?.(accountIds)}
    />
  ) : (
    <AccountStrip
      t={t}
      accounts={accounts}
      mode="multiple"
      label={t('executor.dock.accountOrders')}
      selected={orderAccounts}
      onToggle={(id) => {
        const next = orderAccounts.includes(id)
          ? orderAccounts.filter((entry) => entry !== id)
          : [...orderAccounts, id];
        props.onSetOrderAccounts?.(next);
      }}
      onAll={() => props.onSetOrderAccounts?.(accountIds)}
    />
  );
  const tabId = (tab: DockTab): string => `${bodyId}-tab-${tab}`;
  function barClick(event: MouseEvent<HTMLDivElement>): void {
    const target = event.target as Element;
    if (target.closest('button, input, label, [data-dock-interactive]') !== null) return;
    onUi({ type: 'toggle-collapse' });
  }
  return (
    <section className="dsh-invest-executor-session-dock" data-dock data-dock-active={ui.dockTab} data-collapsed={ui.collapsed} aria-label={t('executor.dock.panel')}>
      <div
        className="dsh-invest-executor-session-dock-body"
        id={bodyId}
        data-dock-body
        role="tabpanel"
        aria-labelledby={tabId(ui.dockTab)}
        inert={ui.collapsed}
      >
        <div className="dsh-invest-executor-session-dock-inner">{children}</div>
      </div>
      {strip}
      <div className="dsh-invest-executor-session-dock-bar" data-dock-bar onClick={barClick}>
        <button
          className="dsh-invest-executor-session-dock-fold"
          type="button"
          data-dock-fold
          aria-expanded={!ui.collapsed}
          aria-controls={bodyId}
          aria-label={ui.collapsed ? t('executor.dock.expand') : t('executor.dock.collapse')}
          title={ui.collapsed ? t('executor.dock.expand') : t('executor.dock.collapse')}
          onClick={() => onUi({ type: 'toggle-collapse' })}
        >
          <span className="dsh-invest-executor-session-dock-chevron" aria-hidden="true">
            {FoldIcon === undefined ? null : <FoldIcon size={14} />}
          </span>
        </button>
        <div className="dsh-invest-executor-session-dock-tabs" role="tablist" aria-label={t('executor.dock.tabs')}>
          {TABS.map((entry) => (
            <button
              key={entry.tab}
              type="button"
              role="tab"
              id={tabId(entry.tab)}
              aria-selected={ui.dockTab === entry.tab}
              aria-controls={bodyId}
              data-dock-tab={entry.tab}
              onClick={() => onUi({ type: 'select-tab', tab: entry.tab })}
            >
              <span>{t(entry.label)}</span>
              {entry.tab === 'order' && pendingApproval
                ? <span className="dsh-invest-executor-session-dock-dot" data-dock-alert aria-hidden="true" />
                : null}
            </button>
          ))}
        </div>
        <span className="dsh-invest-executor-session-dock-executor" data-dock-interactive>
          <ExecutorPicker
            t={t}
            executors={executors}
            accounts={accounts}
            selected={ui.selectedExecutorIds}
            selectionCleared={ui.selectionCleared}
            onToggle={props.onToggleExecutor}
            onAll={props.onAllExecutors}
            onClear={props.onClearExecutors}
          />
        </span>
      </div>
    </section>
  );
}
