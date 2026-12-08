// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 昨日涨停表现：昨日涨停股今天的平均/中位涨跌幅与晋级、涨跌平分布。
 *
 * 载荷由 `market:a-share-limit-up-review` 在涨停四池的全量昨日段上算，这里只画；
 * 缺失的均值/中位数不补 0。
 *
 * @module dsh-invest-market/client/components/modules/limit-review
 */

import type { ReactNode } from 'react';
import { formatCount, formatPct, toneOf } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { LimitUpReviewPayload } from '../../market-data.ts';
import { EmptyState, toneClass } from './shared.tsx';

/** 不带正号的百分数（晋级率不是涨跌）。 */
function rateText(value: number | undefined): string {
  return value === undefined ? '—' : `${value.toFixed(1)}%`;
}

/** 昨日涨停表现。 */
export function LimitReviewBoard(props: {
  readonly value: LimitUpReviewPayload;
  readonly t: Translate;
  readonly locale: string;
  readonly closed: boolean;
}): ReactNode {
  const { value, t, locale, closed } = props;
  const count = Number.isFinite(value.count) ? value.count : 0;
  const promoted = Number.isFinite(value.promoted) ? value.promoted : 0;
  const up = Number.isFinite(value.up) ? value.up : 0;
  const down = Number.isFinite(value.down) ? value.down : 0;
  const flat = Number.isFinite(value.flat) ? value.flat : 0;
  const total = up + down + flat;
  if (count === 0 && total === 0) return <EmptyState t={t} closed={closed} />;
  const width = (part: number): string => `${total === 0 ? 0 : (part / total) * 100}%`;
  return (
    <div
      className="dsh-invest-market-limit-review"
      role="group"
      aria-label={t('limitReview.aria', {
        count: formatCount(count, locale),
        promoted: formatCount(promoted, locale),
        avg: value.avgChangePct === undefined ? '—' : formatPct(value.avgChangePct),
      })}
    >
      <div className="dsh-invest-market-limit-review-figures">
        <span className={`dsh-invest-market-limit-review-figure ${toneClass(toneOf(value.avgChangePct))}`}>
          <strong>{value.avgChangePct === undefined ? '—' : formatPct(value.avgChangePct)}</strong>
          <span>{t('limitReview.avg')}</span>
        </span>
        <span className={`dsh-invest-market-limit-review-figure ${toneClass(toneOf(value.medianChangePct))}`}>
          <strong>{value.medianChangePct === undefined ? '—' : formatPct(value.medianChangePct)}</strong>
          <span>{t('limitReview.median')}</span>
        </span>
        <span className="dsh-invest-market-limit-review-figure is-neutral">
          <strong>{rateText(value.promotionPct)}</strong>
          <span>{t('limitReview.promotion')}</span>
        </span>
      </div>
      <div className="dsh-invest-market-limit-review-track" aria-hidden="true">
        <span className="dsh-invest-market-limit-review-seg is-up" style={{ width: width(up) }} />
        <span className="dsh-invest-market-limit-review-seg is-flat" style={{ width: width(flat) }} />
        <span className="dsh-invest-market-limit-review-seg is-down" style={{ width: width(down) }} />
      </div>
      <div className="dsh-invest-market-limit-review-foot">
        <span>{t('limitReview.yesterday', { count: formatCount(count, locale) })}</span>
        <span>{t('limitReview.promoted', { count: formatCount(promoted, locale) })}</span>
        <span>{t('limitReview.breadth', {
          up: formatCount(up, locale),
          down: formatCount(down, locale),
          flat: formatCount(flat, locale),
        })}</span>
      </div>
    </div>
  );
}
