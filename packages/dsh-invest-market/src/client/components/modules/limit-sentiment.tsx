// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 涨跌停情绪：涨停 / 跌停 / 炸板 / 最高连板 + 连板梯队。
 *
 * 口径直接来自东财四池（`eastmoney:limit-pools`）：计数与晋级率由 provider 在
 * 全量行上算，这里只负责画。涨停池的「连板梯队」是打板情绪的横截面 —— 一个
 * 6 板的空间板与 50 个首板是两种完全不同的市场，只看涨停总数看不出来。
 *
 * @module dsh-invest-market/client/components/modules/limit-sentiment
 */

import type { ReactNode } from 'react';
import { formatCount } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { LimitPoolsPayload } from '../../market-data.ts';
import { EmptyState } from './shared.tsx';

/** 一排里最多画几个梯队：更多板数并进最后一格，不把图压成细线。 */
const LADDER_BUCKETS = 7;

/** 一个梯队格子。 */
interface Rung {
  readonly streak: number;
  readonly count: number;
}

/** 把 `{ '2': 9 }` 折成升序格子；7 板以上并成一格。 */
function rungsOf(ladder: Readonly<Record<string, number>>): readonly Rung[] {
  const merged = new Map<number, number>();
  for (const [key, count] of Object.entries(ladder)) {
    const streak = Number(key);
    if (!Number.isInteger(streak) || streak < 1 || !Number.isFinite(count) || count <= 0) continue;
    const bucket = Math.min(streak, LADDER_BUCKETS);
    merged.set(bucket, (merged.get(bucket) ?? 0) + count);
  }
  return [...merged.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([streak, count]) => ({ streak, count }));
}

/** 不带正号的百分数（比率不是涨跌，不该出现 + 号）。 */
function ratioText(value: number | undefined): string {
  return value === undefined ? '—' : `${value.toFixed(1)}%`;
}

/** 涨跌停情绪面板。 */
export function LimitSentimentBoard(props: {
  readonly value: LimitPoolsPayload;
  readonly t: Translate;
  readonly locale: string;
  readonly closed: boolean;
}): ReactNode {
  const { value, t, locale, closed } = props;
  const up = Number.isFinite(value.limitUp?.count) ? value.limitUp.count : 0;
  const down = Number.isFinite(value.limitDown?.count) ? value.limitDown.count : 0;
  const broken = Number.isFinite(value.broken?.count) ? value.broken.count : 0;
  const yesterday = Number.isFinite(value.yesterday?.count) ? value.yesterday.count : 0;
  const sentiment = value.sentiment;
  const total = up + down + broken;
  if (total === 0 && yesterday === 0) return <EmptyState t={t} closed={closed} />;

  const rungs = rungsOf(sentiment?.ladder ?? {});
  const peak = rungs.reduce((max, rung) => Math.max(max, rung.count), 0);
  const width = (count: number): string => `${total === 0 ? 0 : (count / total) * 100}%`;

  return (
    <div
      className="dsh-invest-market-sentiment"
      role="group"
      aria-label={t('sentiment.aria', {
        up: formatCount(up, locale),
        down: formatCount(down, locale),
        broken: formatCount(broken, locale),
      })}
    >
      <div className="dsh-invest-market-sentiment-figures">
        <span className="dsh-invest-market-sentiment-figure is-up">
          <strong>{formatCount(up, locale)}</strong>
          <span>{t('sentiment.limitUp')}</span>
        </span>
        <span className="dsh-invest-market-sentiment-figure is-down">
          <strong>{formatCount(down, locale)}</strong>
          <span>{t('sentiment.limitDown')}</span>
        </span>
        <span className="dsh-invest-market-sentiment-figure is-warn">
          <strong>{ratioText(sentiment?.breakRatePct)}</strong>
          <span>{t('sentiment.breakRate')}</span>
        </span>
        <span className="dsh-invest-market-sentiment-figure">
          <strong>{sentiment?.maxStreak === undefined ? '—' : formatCount(sentiment.maxStreak, locale)}</strong>
          <span>{t('sentiment.maxStreak')}</span>
        </span>
      </div>

      <div className="dsh-invest-market-sentiment-track" aria-hidden="true">
        <span className="dsh-invest-market-sentiment-seg is-up" style={{ width: width(up) }} />
        <span className="dsh-invest-market-sentiment-seg is-warn" style={{ width: width(broken) }} />
        <span className="dsh-invest-market-sentiment-seg is-down" style={{ width: width(down) }} />
      </div>

      {rungs.length === 0 ? null : (
        <div className="dsh-invest-market-sentiment-ladder">
          <span className="dsh-invest-market-sentiment-ladder-label">{t('sentiment.ladder')}</span>
          <div className="dsh-invest-market-sentiment-rungs">
            {rungs.map((rung) => (
              <span key={rung.streak} className="dsh-invest-market-sentiment-rung">
                <span className="dsh-invest-market-sentiment-rung-count">{formatCount(rung.count, locale)}</span>
                <span className="dsh-invest-market-sentiment-rung-bar-track">
                  <span
                    className="dsh-invest-market-sentiment-rung-bar"
                    style={{ height: peak === 0 ? '6%' : `${Math.max(8, (rung.count / peak) * 100)}%` }}
                  />
                </span>
                <span className="dsh-invest-market-sentiment-rung-label">
                  {rung.streak === 1
                    ? t('sentiment.rung.first')
                    : rung.streak >= LADDER_BUCKETS
                      ? t('sentiment.rung.over', { n: String(LADDER_BUCKETS) })
                      : t('sentiment.rung.n', { n: String(rung.streak) })}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="dsh-invest-market-sentiment-foot">
        <span>{t('sentiment.brokenCount', { count: formatCount(broken, locale) })}</span>
      </div>
    </div>
  );
}
