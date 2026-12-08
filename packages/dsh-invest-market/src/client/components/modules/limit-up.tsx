// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 涨停池：今日涨停的股票、连板数与封板时间。
 *
 * 一条涨停的信息比「涨幅榜」多三样：连板梯队（`streak`）、首次封板时间、
 * 以及东财给的原因/行业。所以它的两行是「名字 + 连板徽标」与
 * 「代码 · 时间 · 原因」，右侧一个涨停幅 —— 名次榜那套「名次 + 涨跌幅」两列在这里用不上。
 *
 * @module dsh-invest-market/client/components/modules/limit-up
 */

import { useMemo, type KeyboardEvent, type ReactNode } from 'react';
import { formatCount, formatPct, formatMarketTime } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { LimitUpPayload, LimitUpRow } from '../../market-data.ts';
import type { OpenInstrumentTarget } from '../../types.ts';
import { aShareStockTargetOf } from '../../instrument-target.ts';
import { EmptyState, listOf } from './shared.tsx';

/**
 * 连板徽标的文案：东财是数字（3 = 三连板，1 不画），同花顺是原文（`2天2板`）。
 * @param row - 一行。
 * @param t - 翻译。
 * @returns 文案；不该画时 undefined。
 */
function streakTextOf(row: LimitUpRow, t: Translate): string | undefined {
  if (typeof row.streak === 'string') return row.streak === '' ? undefined : row.streak;
  if (row.streak === undefined || row.streak < 2) return undefined;
  return t('limitUp.streak', { count: row.streak });
}

/** 一行涨停。 */
function LimitUpItem(props: {
  row: LimitUpRow;
  rank: number;
  t: Translate;
  onOpen?: () => void;
  openLabel?: string;
}): ReactNode {
  const { row, rank, t, onOpen } = props;
  const meta = [
    row.time === undefined ? undefined : formatMarketTime(row.time),
    row.reason ?? row.industry,
  ].filter((one): one is string => one !== undefined && one !== '');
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
          {streakTextOf(row, t) === undefined ? null : (
            <span className="dsh-invest-market-limit-up-streak">{streakTextOf(row, t)}</span>
          )}
        </span>
        <span className="dsh-invest-market-code">
          {[row.ticker, ...meta].join(' · ')}
        </span>
      </span>
      <span className={`dsh-invest-market-primary${(row.changePct ?? 0) >= 0 ? ' is-up' : ' is-down'}`}>
        {row.changePct === undefined ? '—' : formatPct(row.changePct)}
      </span>
    </li>
  );
}

/** 涨停池。 */
export function LimitUpBoard(props: {
  readonly value: LimitUpPayload;
  readonly t: Translate;
  readonly locale: string;
  readonly closed: boolean;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}): ReactNode {
  const { value, t, locale, closed } = props;
  const rows = useMemo(() => listOf(value.rows).map((row) => ({ ...row, target: aShareStockTargetOf(row) })), [value.rows]);
  if (rows.length === 0) return <EmptyState t={t} closed={closed} />;
  const count = typeof value.count === 'number' && Number.isFinite(value.count) && value.count >= rows.length
    ? value.count
    : rows.length;
  return (
    <div className="dsh-invest-market-limit-up">
      <p className="dsh-invest-market-limit-up-count">
        {t('limitUp.count', { count: formatCount(count, locale) })}
      </p>
      <ul className="dsh-invest-market-rows is-limit-up">
        {rows.map((row, index) => (
          <LimitUpItem
            key={row.ticker}
            row={row}
            rank={index + 1}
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
