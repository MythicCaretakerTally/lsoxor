// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 策略白名单的结构化编辑器。
 *
 * 白名单按 venue / market / ticker 三个字段收集，不收 `VENUE:TICKER` 这类拼好的串：
 * 比较与落盘都只认结构化身份，字符串只用于展示。
 *
 * @module dsh-invest/client/components/symbol-allowlist-editor
 */

import { useState, type ReactElement } from 'react';
import { instrumentKeyOf, type OrderInstrumentRef } from '../../shared/trading/index.ts';
import type { Translate } from '../i18n.ts';

export interface SymbolAllowlistEditorProps {
  readonly t: Translate;
  readonly value: readonly OrderInstrumentRef[];
  readonly onChange: (next: readonly OrderInstrumentRef[]) => void;
  /** 输入框的 testid 前缀：`-venue` / `-ticker` / `-market` / `-add` / `-items`。 */
  readonly testId: string;
  readonly disabled?: boolean;
}

/**
 * 一间白名单编辑器：已选项是 chips，下面一行录新项。
 * @param props - 当前值、变更回调与 testid。
 * @returns 编辑器。
 */
export function SymbolAllowlistEditor({
  t, value, onChange, testId, disabled = false,
}: SymbolAllowlistEditorProps): ReactElement {
  const [venue, setVenue] = useState('');
  const [ticker, setTicker] = useState('');
  const [market, setMarket] = useState('');

  const add = (): void => {
    const nextVenue = venue.trim();
    const nextTicker = ticker.trim();
    if (nextVenue === '' || nextTicker === '') return;
    const nextMarket = market.trim();
    const entry: OrderInstrumentRef = {
      venue: nextVenue,
      ticker: nextTicker,
      ...(nextMarket === '' ? {} : { market: nextMarket }),
    };
    if (value.some((one) => instrumentKeyOf(one) === instrumentKeyOf(entry))) return;
    onChange([...value, entry]);
    setVenue('');
    setTicker('');
    setMarket('');
  };

  return (
    <div className="dsh-invest-allowlist" data-testid={testId}>
      {value.length === 0 ? (
        <p className="dsh-invest-allowlist-empty">{t('trading.allowlist.empty')}</p>
      ) : (
        <ul className="dsh-invest-session-chips" data-testid={`${testId}-items`}>
          {value.map((entry) => (
            <li className="dsh-invest-session-chip" key={instrumentKeyOf(entry)}>
              {entry.venue} · {entry.ticker}{entry.market === undefined ? '' : ` · ${entry.market}`}
              <button
                type="button"
                disabled={disabled}
                aria-label={t('trading.allowlist.remove', { label: entry.ticker })}
                onClick={() => { onChange(value.filter((one) => instrumentKeyOf(one) !== instrumentKeyOf(entry))); }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="dsh-invest-allowlist-add">
        <input
          data-testid={`${testId}-venue`}
          autoComplete="off"
          aria-label={t('trading.allowlist.venue')}
          placeholder={t('trading.allowlist.venue')}
          disabled={disabled}
          value={venue}
          onChange={(event) => { setVenue(event.target.value); }}
        />
        <input
          data-testid={`${testId}-ticker`}
          autoComplete="off"
          aria-label={t('trading.allowlist.ticker')}
          placeholder={t('trading.allowlist.ticker')}
          disabled={disabled}
          value={ticker}
          onChange={(event) => { setTicker(event.target.value); }}
        />
        <input
          data-testid={`${testId}-market`}
          autoComplete="off"
          aria-label={t('trading.allowlist.market')}
          placeholder={t('trading.allowlist.market')}
          disabled={disabled}
          value={market}
          onChange={(event) => { setMarket(event.target.value); }}
        />
        <button
          type="button"
          data-testid={`${testId}-add`}
          disabled={disabled || venue.trim() === '' || ticker.trim() === ''}
          onClick={add}
        >
          {t('trading.allowlist.add')}
        </button>
      </div>
    </div>
  );
}
