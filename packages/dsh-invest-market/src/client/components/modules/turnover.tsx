// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 两市成交额：日频序列（最新交易日 / 上一交易日）。
 *
 * @module dsh-invest-market/client/components/modules/turnover
 */

import type { ReactNode } from 'react';
import { formatAmount, formatDay, formatPct, toneOf } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { TurnoverPayload } from '../../market-data.ts';
import { EmptyState, listOf, toneClass } from './shared.tsx';

/**
 * 两市成交额：日频序列（最新交易日 / 上一交易日）。
 *
 * 载荷是逐日总额，不是盘中累计，所以这里不写“今日累计 / 同一分钟”。盘中最新的
 * 那根日线是本日累计到此刻的部分值，涨跌幅因此偏低 —— 这句口径写在下面，不让
 * 用户把“部分对全天”当成同比。
 */
export function TurnoverBody(props: {
  value: TurnoverPayload;
  t: Translate;
  locale: string;
  closed: boolean;
}): ReactNode {
  const { value, t, locale, closed } = props;
  // 失败开放：混装的旧 provider 没有 `points`，按空态画，不让整页崩在 `.at()`。
  const points = listOf(value.points).filter((one) => one !== null && typeof one === 'object');
  const latest = points.at(-1);
  if (latest === undefined) return <EmptyState t={t} closed={closed} />;
  const previous = points.at(-2);
  const changePct = previous !== undefined && previous.amount > 0
    ? (latest.amount - previous.amount) / previous.amount * 100
    : null;
  const maxSeries = points.reduce((max, one) => Math.max(max, one.amount), 0);
  return (
    <div className="dsh-invest-market-turnover">
      <div className="dsh-invest-market-turnover-main">
        <span className="dsh-invest-market-turnover-amount">{formatAmount(latest.amount, locale)}</span>
        {changePct === null ? null : (
          <span
            className={`dsh-invest-market-turnover-change ${toneClass(toneOf(changePct))}`}
            title={t('turnover.change')}
          >
            {formatPct(changePct)}
          </span>
        )}
      </div>
      <div className="dsh-invest-market-turnover-meta">
        <span>{t('turnover.latestDay', { date: latest.date })}</span>
        <span>{t('turnover.previousDay')} <strong>{previous === undefined ? '—' : formatAmount(previous.amount, locale)}</strong></span>
      </div>
      <div className="dsh-invest-market-turnover-series" aria-hidden="true">
        {points.map((one, index) => (
          <span key={one.date} className="dsh-invest-market-turnover-bar-wrap">
            <span
              className={`dsh-invest-market-turnover-bar${index === points.length - 1 ? ' is-latest' : ''}`}
              style={{ height: maxSeries > 0 ? `${Math.max(6, (one.amount / maxSeries) * 100)}%` : '6%' }}
            />
            <span className="dsh-invest-market-turnover-bar-label">{formatDay(one.date)}</span>
          </span>
        ))}
      </div>
      <p className="dsh-invest-market-hint">{t('turnover.caveat')}</p>
    </div>
  );
}

