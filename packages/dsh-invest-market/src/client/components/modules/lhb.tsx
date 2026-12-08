// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 龙虎榜：上榜原因 + 净买入（没有净买额时退回成交额）。
 *
 * 三家的字段不同（东财给净买额，上交所只给成交额，TuShare 给净额与涨跌幅），
 * 场景把「能不能给」变成可缺字段：缺的那一列留空，**不写 0** —— 0 会被读成
 * 「净买额为零」，而那是另一个结论。
 *
 * @module dsh-invest-market/client/components/modules/lhb
 */

import { useMemo, type KeyboardEvent, type ReactNode } from 'react';
import { formatAmount, formatCount } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { LhbPayload, LhbRow } from '../../market-data.ts';
import type { OpenInstrumentTarget } from '../../types.ts';
import { aShareStockTargetOf } from '../../instrument-target.ts';
import { EmptyState, listOf } from './shared.tsx';

/** 一行的右侧数字：净买额优先，其次成交额。 */
function figureOf(row: LhbRow, locale: string): { text: string; tone: 'up' | 'down' | '' } {
  if (row.netBuy !== undefined) {
    const tone = row.netBuy > 0 ? 'up' : row.netBuy < 0 ? 'down' : '';
    const sign = row.netBuy > 0 ? '+' : '';
    return { text: `${sign}${formatAmount(row.netBuy, locale)}`, tone };
  }
  if (row.amount !== undefined) return { text: formatAmount(row.amount, locale), tone: '' };
  return { text: '—', tone: '' };
}

/** 一行。 */
function LhbItem(props: {
  readonly row: LhbRow;
  readonly rank: number;
  readonly t: Translate;
  readonly locale: string;
  readonly onOpen?: () => void;
  readonly openLabel?: string;
}): ReactNode {
  const { row, rank, t, onOpen } = props;
  const figure = figureOf(row, props.locale);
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
          {[row.ticker, row.reason].filter((one): one is string => one !== undefined && one !== '').join(' · ')}
        </span>
      </span>
      <span className={`dsh-invest-market-primary${figure.tone === '' ? '' : ` is-${figure.tone}`}`}>
        {figure.text}
      </span>
    </li>
  );
}

/** 龙虎榜。 */
export function LhbBoard(props: {
  readonly value: LhbPayload;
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
        {t('lhb.count', { count: formatCount(rows.length, locale) })}
        {value.date === undefined ? '' : ` · ${value.date}`}
      </p>
      <ul className="dsh-invest-market-rows is-limit-up">
        {rows.map((row, index) => (
          <LhbItem
            key={`${row.ticker}:${index}`}
            row={row}
            rank={index + 1}
            t={t}
            locale={locale}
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
