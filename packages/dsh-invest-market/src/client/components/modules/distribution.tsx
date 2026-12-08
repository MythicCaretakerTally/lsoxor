// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 全市场涨跌分布：13 档柱形。
 *
 * 分档是场景契约（`market:a-share-distribution`），这里只按 id 取色和画高度，
 * 不自己算边界。柱高按本帧最大档归一；窄栏隐藏柱顶数字，只留形状。
 *
 * @module dsh-invest-market/client/components/modules/distribution
 */

import type { ReactNode } from 'react';
import { formatCount } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { DistributionBucketId, DistributionPayload } from '../../market-data.ts';
import { EmptyState } from './shared.tsx';

/** 一档的方向：`up` / `down` / `flat`。 */
function toneOfBucket(id: DistributionBucketId): 'up' | 'down' | 'flat' {
  if (id.startsWith('up')) return 'up';
  if (id.startsWith('down')) return 'down';
  return 'flat';
}

/** 涨跌分布。 */
export function DistributionBoard(props: {
  readonly value: DistributionPayload;
  readonly t: Translate;
  readonly locale: string;
  readonly closed: boolean;
}): ReactNode {
  const { value, t, locale, closed } = props;
  const buckets = Array.isArray(value.buckets) ? value.buckets : [];
  const total = Number.isFinite(value.total) ? value.total : 0;
  if (total <= 0 || buckets.length === 0) return <EmptyState t={t} closed={closed} />;
  const peak = buckets.reduce((max, bucket) => Math.max(max, bucket.count), 0);
  return (
    <div
      className="dsh-invest-market-distribution"
      role="img"
      aria-label={t('distribution.aria', {
        up: formatCount(value.rising, locale),
        flat: formatCount(value.flat, locale),
        down: formatCount(value.falling, locale),
        total: formatCount(total, locale),
      })}
    >
      <div className="dsh-invest-market-distribution-figures">
        <span className="dsh-invest-market-distribution-figure is-down">
          <strong>{formatCount(value.falling, locale)}</strong>
          <span>{t('distribution.falling')}</span>
        </span>
        <span className="dsh-invest-market-distribution-total">
          {t('distribution.total', { count: formatCount(total, locale) })}
        </span>
        <span className="dsh-invest-market-distribution-figure is-up">
          <strong>{formatCount(value.rising, locale)}</strong>
          <span>{t('distribution.rising')}</span>
        </span>
      </div>
      <div className="dsh-invest-market-distribution-bars" aria-hidden="true">
        {buckets.map((bucket) => (
          <span key={bucket.id} className="dsh-invest-market-distribution-column">
            <span className="dsh-invest-market-distribution-count">
              {bucket.count > 0 ? formatCount(bucket.count, locale) : ''}
            </span>
            <span className="dsh-invest-market-distribution-track">
              <span
                className={`dsh-invest-market-distribution-bar is-${toneOfBucket(bucket.id)}`}
                style={{ height: peak === 0 ? '2px' : `${Math.max(2, (bucket.count / peak) * 100)}%` }}
              />
            </span>
          </span>
        ))}
      </div>
      <div className="dsh-invest-market-distribution-axis" aria-hidden="true">
        <span>{t('distribution.axis.down')}</span>
        <span>{t('distribution.axis.flat')}</span>
        <span>{t('distribution.axis.up')}</span>
      </div>
    </div>
  );
}
