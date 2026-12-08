/**
 * 涨跌家数：红绿对峙的一条。
 *
 * @module dsh-invest-market/client/components/modules/breadth
 */

import type { ReactNode } from 'react';
import { formatCount } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { MarketBreadth } from '../../market-data.ts';
import { EmptyState } from './shared.tsx';

/**
 * 涨跌家数：红绿对峙的一条。
 *
 * 数字分列两端、比例居中说清「涨的多还是跌的多」，下面的条是同一件事的形状。
 * 不画成两行数字加一条进度条 —— 那样读者得自己做除法。
 */
export function BreadthBody(props: {
  value: MarketBreadth;
  t: Translate;
  locale: string;
  closed: boolean;
}): ReactNode {
  const { value, t, locale, closed } = props;
  const rising = Number.isFinite(value.rising) ? value.rising : 0;
  const falling = Number.isFinite(value.falling) ? value.falling : 0;
  const flat = Number.isFinite(value.flat) ? value.flat : 0;
  const total = rising + falling + flat;
  if (total <= 0) return <EmptyState t={t} closed={closed} />;
  const width = (count: number): string => `${(count / total) * 100}%`;
  const ratio = falling > 0 ? (rising / falling).toFixed(2) : '—';
  return (
    <div
      className="dsh-invest-market-breadth"
      role="img"
      aria-label={`${t('breadth.label')}: ${t('breadth.rising')} ${formatCount(rising, locale)}, ${t('breadth.falling')} ${formatCount(falling, locale)}, ${t('breadth.flat')} ${formatCount(flat, locale)}`}
    >
      <div className="dsh-invest-market-breadth-figures">
        <span className="dsh-invest-market-breadth-figure is-up">
          <strong>{formatCount(rising, locale)}</strong>
          <span>{t('breadth.rising')}</span>
        </span>
        <span className="dsh-invest-market-breadth-figure is-down">
          <strong>{formatCount(falling, locale)}</strong>
          <span>{t('breadth.falling')}</span>
        </span>
      </div>
      <div className="dsh-invest-market-breadth-track" aria-hidden="true">
        <span className="dsh-invest-market-breadth-seg is-up" style={{ width: width(rising) }} />
        <span className="dsh-invest-market-breadth-seg is-flat" style={{ width: width(flat) }} />
        <span className="dsh-invest-market-breadth-seg is-down" style={{ width: width(falling) }} />
      </div>
      <div className="dsh-invest-market-breadth-foot">
        <span>{t('breadth.flat')} {formatCount(flat, locale)}</span>
        <span>{t('breadth.ratio', { ratio })} · {t('breadth.total', { count: formatCount(total, locale) })}</span>
      </div>
    </div>
  );
}

