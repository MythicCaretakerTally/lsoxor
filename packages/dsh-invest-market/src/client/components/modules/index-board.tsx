/**
 * A 股指数卡：名字 + 涨跌 / 报价 / 分时面积图。
 *
 * 分时（`eastmoney:trends`）与报价（`market:a-share-indices` 场景）是两条来源：
 * 缺分时只少一条曲线，报价照常显示 —— 所以这里收的是「已经降级过的 trend」和
 * 一个 `trendPending`，把「还没定论」与「确定没有」分开。
 *
 * @module dsh-invest-market/client/components/modules/index-board
 */

import type { ReactNode } from 'react';
import { formatAmount, formatPct, formatPrice, formatSigned, toneOf } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { IndexId, IndexQuote, TrendsPayload } from '../../market-data.ts';
import { Sparkline } from '../sparkline.tsx';
import { listOf, toneClass } from './shared.tsx';

/** 四个 A 股指数的展示顺序。 */
export const INDEX_IDS: readonly IndexId[] = ['sse', 'szse', 'chinext', 'star50'];

/** 一个指数卡：名字 + 涨跌 / 报价 / 分时面积图。 */
export function IndexTile(props: {
  id: IndexId;
  quote: IndexQuote | undefined;
  trend: { readonly points: readonly number[]; readonly averages: readonly number[]; readonly previousClose: number } | undefined;
  unavailable: boolean;
  /** 分时那条 dataset 还没有定论（加载中）：占位而不是断言「不可用」。 */
  trendPending: boolean;
  t: Translate;
  locale: string;
  /** 有报价且没有声明不可用时才给；点了打开指数详情。 */
  onOpen?: (quote: IndexQuote) => void;
}): ReactNode {
  const { id, quote, trend, unavailable, trendPending, t, locale, onOpen } = props;
  const missing = quote === undefined || unavailable;
  const tone = toneOf(quote?.changePct);
  const open = onOpen === undefined || quote === undefined || missing ? undefined : () => { onOpen(quote); };
  const className = `dsh-invest-market-index${missing ? ' is-unavailable' : ''}${open === undefined ? '' : ' is-clickable'}`;
  const detail = quote === undefined
    ? undefined
    : t('index.ohlc', {
      open: formatPrice(quote.open, locale),
      high: formatPrice(quote.high, locale),
      low: formatPrice(quote.low, locale),
      prevClose: formatPrice(quote.previousClose, locale),
    });
  const content = (
    <>
      <span className="dsh-invest-market-index-head">
        <span className="dsh-invest-market-index-name">{t(`index.${id}`)}</span>
        <span className={`dsh-invest-market-index-pct ${toneClass(tone)}`}>
          {quote === undefined ? '—' : formatPct(quote.changePct)}
        </span>
      </span>
      <span className={`dsh-invest-market-index-price ${toneClass(tone)}`}>
        {quote === undefined ? '—' : formatPrice(quote.price, locale)}
      </span>
      <span className="dsh-invest-market-index-meta">
        {quote === undefined ? (
          <span className="dsh-invest-market-index-change">—</span>
        ) : (
          <>
            <span className={`dsh-invest-market-index-change ${toneClass(tone)}`}>
              {formatSigned(quote.change, locale)}
            </span>
            <span className="dsh-invest-market-index-amount" title={t('index.amount')}>
              {formatAmount(quote.amount, locale)}
            </span>
          </>
        )}
      </span>
      <span className="dsh-invest-market-index-spark">
        {missing ? (
          <span className="dsh-invest-market-index-spark-empty">{t('state.unavailable')}</span>
        ) : trend !== undefined ? (
          <Sparkline
            points={trend.points}
            averages={trend.averages}
            baseline={trend.previousClose}
            label={t('chart.aria', { name: t(`index.${id}`) })}
            tone={tone}
            area
          />
        ) : trendPending ? (
          <span className="dsh-invest-market-index-spark-pending" aria-hidden="true" />
        ) : (
          <span className="dsh-invest-market-index-spark-empty">{t('trends.unavailable')}</span>
        )}
      </span>
    </>
  );
  if (open === undefined) {
    return (
      <div className={className} title={detail ?? (missing ? t('state.unavailable') : undefined)}>
        {content}
      </div>
    );
  }
  return (
    <button
      type="button"
      className={className}
      aria-label={t('instrument.open', { name: t(`index.${id}`) })}
      title={detail}
      onClick={open}
    >
      {content}
    </button>
  );
}

/** 四个指数（分时数据来自另一条 dataset，缺了只是少一条曲线）。 */
export function IndexBoard(props: {
  quotes: readonly IndexQuote[];
  unavailable: readonly IndexId[];
  trends: TrendsPayload | undefined;
  trendsLoading: boolean;
  t: Translate;
  locale: string;
  onOpen?: (id: IndexId, quote: IndexQuote) => void;
}): ReactNode {
  const { quotes, unavailable, trends, trendsLoading, t, locale } = props;
  const series = listOf(trends?.series);
  return (
    <div className="dsh-invest-market-indices">
      {INDEX_IDS.map((id) => {
        const trend = series.find((one) => one.id === id);
        const points = listOf(trend?.points);
        return (
          <IndexTile
            key={id}
            id={id}
            quote={quotes.find((one) => one.id === id)}
            trend={points.length < 2 || trend === undefined
              ? undefined
              : {
                points: points.map((one) => one.price),
                averages: points.map((one) => one.averagePrice),
                previousClose: trend.previousClose,
              }}
            unavailable={unavailable.includes(id)}
            trendPending={trendsLoading}
            t={t}
            locale={locale}
            {...(props.onOpen === undefined
              ? {}
              : { onOpen: (quote: IndexQuote) => { props.onOpen?.(id, quote); } })}
          />
        );
      })}
    </div>
  );
}

