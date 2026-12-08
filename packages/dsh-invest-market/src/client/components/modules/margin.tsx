// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 两融卡：某交易日的融资余额排行（融券余额有就一起画）。
 *
 * 交易所不披露融券金额时那一列留空（`—`），不写 0 —— 0 会被读成「融券为零」。
 *
 * @module dsh-invest-market/client/components/modules/margin
 */

import { useMemo, type KeyboardEvent, type ReactNode } from 'react';
import { formatAmount, formatCount } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { MarginPayload, MarginRow } from '../../../shared/margin-scene.ts';
import type { OpenInstrumentTarget } from '../../types.ts';
import { aShareStockTargetOf } from '../../instrument-target.ts';
import { EmptyState, listOf } from './shared.tsx';

/** 一行。 */
function MarginItem(props: {
  readonly row: MarginRow;
  readonly rank: number;
  readonly locale: string;
  readonly t: Translate;
  readonly onOpen?: () => void;
  readonly openLabel?: string;
}): ReactNode {
  const { row, rank, locale, t, onOpen } = props;
  const short = row.shortBalance === undefined ? '—' : formatAmount(row.shortBalance, locale);
  return (
    <li
      className={`dsh-invest-market-limit-up-row${onOpen === undefined ? '' : ' is-clickable'}`}
      {...(onOpen === undefined
        ? {}
        : {
          role: 'button',
          tabIndex: 0,
          'aria-label': props.openLabel,
          onClick: onOpen,
          onKeyDown: (event: KeyboardEvent<HTMLLIElement>) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            onOpen();
          },
        })}
    >
      <span className="dsh-invest-market-rank">{rank}</span>
      <span className="dsh-invest-market-identity">
        <span className="dsh-invest-market-limit-up-head">
          <span className="dsh-invest-market-name">{row.name}</span>
        </span>
        <span className="dsh-invest-market-code">
          {[row.ticker, t('margin.short', { value: short })].join(' · ')}
        </span>
      </span>
      <span className="dsh-invest-market-primary">{formatAmount(row.marginBalance, locale)}</span>
    </li>
  );
}

/** 两融卡。 */
export function MarginBoard(props: {
  readonly value: MarginPayload;
  readonly t: Translate;
  readonly locale: string;
  readonly closed: boolean;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}): ReactNode {
  const { value, t, locale, closed } = props;
  const rows = useMemo(() => listOf(value.rows).map((row) => ({ ...row, target: aShareStockTargetOf(row) })), [value.rows]);
  if (rows.length === 0) return <EmptyState t={t} closed={closed} />;
  return (
    <div className="dsh-invest-market-limit-up">
      <p className="dsh-invest-market-limit-up-count">
        {t('margin.count', { count: formatCount(rows.length, locale) })}
        {` · ${value.date}`}
      </p>
      <ul className="dsh-invest-market-rows is-limit-up">
        {rows.map((row, index) => (
          <MarginItem
            key={row.ticker}
            row={row}
            rank={index + 1}
            locale={locale}
            t={t}
            {...(props.onOpenInstrument === undefined || row.target === undefined
              ? {}
              : {
                openLabel: t('instrument.open', { name: row.name }),
                onOpen: () => { props.onOpenInstrument?.(row.target!); },
              })}
          />
        ))}
      </ul>
    </div>
  );
}
