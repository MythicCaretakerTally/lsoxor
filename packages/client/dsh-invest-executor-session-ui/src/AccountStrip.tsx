// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { AccountView } from 'dsh-invest-executor-api';
import type { ReactElement } from 'react';
import { LOCAL_TRANSLATE, type Translate } from './i18n.ts';
import { modeLabel } from './labels.ts';
import { venueColor } from './venue.ts';

export interface AccountStripProps {
  readonly t?: Translate;
  readonly accounts: readonly AccountView[];
  readonly label: string;
  readonly mode: 'single' | 'multiple';
  readonly selected: readonly string[];
  readonly onSelect?: (id: string) => void;
  readonly onToggle?: (id: string) => void;
  onAll?(): void;
}

/**
 * dock 顶部的一条账户卡片。
 *
 * 下单页是单选（一张卡就是票据的账户）；持仓/挂单页是多选（过滤列表），右上角有全选。
 * 卡片横向滚动，不换行，避免账户多时把 dock 顶高。
 */
export function AccountStrip({ t = LOCAL_TRANSLATE, accounts, label, mode, selected, onSelect, onToggle, onAll }: AccountStripProps): ReactElement {
  const single = mode === 'single';
  const allSelected = accounts.length > 0 && accounts.every((account) => selected.includes(account.accountId));
  return (
    <div className="dsh-invest-executor-session-dock-accounts" data-dock-accounts={mode}>
      <div className="dsh-invest-executor-session-dock-accounts-head">
        <span>{label}</span>
        {single ? null : (
          <button
            className="dsh-invest-executor-session-dock-accounts-all"
            type="button"
            data-dock-accounts-all
            aria-pressed={allSelected}
            onClick={onAll}
          >
            {t('executor.dock.selectAll')}
          </button>
        )}
      </div>
      <div className="dsh-invest-executor-session-dock-account-strip" role={single ? 'radiogroup' : 'group'} aria-label={label}>
        {accounts.length === 0 ? (
          <span className="dsh-invest-executor-session-dock-account-empty">{t('executor.account.empty')}</span>
        ) : accounts.map((account) => {
          const active = selected.includes(account.accountId);
          return (
            <button
              key={account.accountId}
              className="dsh-invest-executor-session-dock-account"
              type="button"
              data-dock-account={account.accountId}
              role={single ? 'radio' : undefined}
              aria-checked={single ? active : undefined}
              aria-pressed={single ? undefined : active}
              onClick={() => {
                if (single) onSelect?.(account.accountId);
                else onToggle?.(account.accountId);
              }}
            >
              <span
                className="dsh-invest-executor-session-venue"
                style={{ color: venueColor(account.venue) }}
                aria-hidden="true"
              >
                {(account.venue?.[0] ?? '?').toUpperCase()}
              </span>
              <span className="dsh-invest-executor-session-dock-account-copy">
                <b>{account.label}</b>
                <small>{modeLabel(t, account.mode)} · {account.equity === null ? t('executor.account.unreadEquity') : `${account.equity} ${account.currency ?? ''}`}</small>
              </span>
              <span className="dsh-invest-executor-session-dock-account-check" aria-hidden="true">{active ? '✓' : ''}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
