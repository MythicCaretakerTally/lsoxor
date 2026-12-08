// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 全球资产的 quote-only tab：只读 `sina:global` 的一条快照，不画 K 线。
 *
 * 这类标的没有 K 线可画，所以这里的版式要把**报价本身**读清楚：四个关键数字
 * 一组，日内高低区间一条（低 → 高，最新价落在区间里），再看今开/最高/最低。
 * 最后一句说明为什么没有图，免得那一大片空白被当成没加载出来。
 *
 * @module dsh-invest-market/client/detail-tabs/global-quote
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { DetailTabFrame } from './frame.tsx';
import { useDetailLocale } from './locale.ts';
import { useDetailDataset } from './use-detail-dataset.ts';
import type { DetailTabDeps } from './types.ts';
import { globalIdOf } from '../instrument-link.ts';
import { SCENE_GLOBAL } from '../../shared/scenes.ts';
import type { GlobalPayload, GlobalQuote } from '../market-data.ts';

/** 数字统一到两位小数；缺失给破折号，不补 0。 */
function value(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('en-US', { maximumFractionDigits: digits });
}

/** 日内区间条：低点在左、高点在右，最新价处画一条竖线。 */
export function DayRange(props: {
  quote: Pick<GlobalQuote, 'low' | 'high' | 'price' | 'previousClose'>;
  t: (key: string) => string;
}): ReactNode | null {
  const { quote, t } = props;
  const low = quote.low;
  const high = quote.high;
  if (low === null || high === null || !Number.isFinite(low) || !Number.isFinite(high) || high <= low) {
    return null;
  }
  const clamped = Math.min(high, Math.max(low, quote.price));
  const position = ((clamped - low) / (high - low)) * 100;
  const amplitude = quote.previousClose !== null && quote.previousClose > 0
    ? ((high - low) / quote.previousClose) * 100
    : undefined;
  return (
    <div className="dsh-invest-market-range">
      <div className="dsh-invest-market-range-head">
        <span>{t('globalQuote.range')}</span>
        {amplitude === undefined ? null : (
          <span>{t('globalQuote.amplitude')} {amplitude.toFixed(2)}%</span>
        )}
      </div>
      <div
        className="dsh-invest-market-range-track"
        role="img"
        aria-label={`${t('globalQuote.range')}: ${value(low)} - ${value(high)}`}
      >
        <span className="dsh-invest-market-range-marker" style={{ left: `${position}%` }} />
      </div>
      <div className="dsh-invest-market-range-labels">
        <span>{t('globalQuote.low')} {value(low)}</span>
        <span>{t('globalQuote.high')} {value(high)}</span>
      </div>
    </div>
  );
}

/** 有 id 后的主体。 */
function GlobalBody(props: {
  deps: DetailTabDeps;
  id: string;
  t: ReturnType<typeof useDetailLocale>['t'];
}): ReactNode {
  const { t, id } = props;
  const state = useDetailDataset<GlobalPayload>(
    props.deps.data,
    
    { id: SCENE_GLOBAL, params: {}, scene: true },
  );
  const quote = state.status === 'ready'
    ? state.value.quotes.find((one) => one.id === id)
    : undefined;
  return (
    <DetailTabFrame
      state={state}
      t={t}
      testId="market-global-quote"
      emptyHint={t('globalQuote.emptyHint')}
      errorHint={t('globalQuote.errorHint')}
    >
      {quote === undefined ? (
        <p className="dsh-invest-market-empty">
          <strong className="dsh-invest-market-empty-title">{t('state.empty')}</strong>
          <span className="dsh-invest-market-empty-detail">{t('globalQuote.emptyHint')}</span>
        </p>
      ) : (
        <div className="dsh-invest-market-quote">
          <dl className="dsh-invest-market-facts is-quote">
            <div><dt>{t('globalQuote.last')}</dt><dd>{value(quote.price)}</dd></div>
            <div><dt>{t('globalQuote.change')}</dt><dd>{value(quote.change)}</dd></div>
            <div><dt>{t('globalQuote.pct')}</dt><dd>{value(quote.changePct)}%</dd></div>
            <div><dt>{t('globalQuote.prevClose')}</dt><dd>{value(quote.previousClose)}</dd></div>
          </dl>
          <DayRange quote={quote} t={t} />
          {quote.open === null && quote.high === null && quote.low === null ? null : (
            <dl className="dsh-invest-market-facts is-quote">
              <div><dt>{t('globalQuote.open')}</dt><dd>{value(quote.open)}</dd></div>
              <div><dt>{t('globalQuote.high')}</dt><dd>{value(quote.high)}</dd></div>
              <div><dt>{t('globalQuote.low')}</dt><dd>{value(quote.low)}</dd></div>
            </dl>
          )}
          <p className="dsh-invest-market-hint">{t('globalQuote.noChart')}</p>
        </div>
      )}
    </DetailTabFrame>
  );
}

/**
 * 渲染 tab。
 * @param props - 详情 context 与数据依赖。
 * @returns React 节点。
 */
export function GlobalQuoteTab(props: { ctx: DetailContext; deps: DetailTabDeps }): ReactNode {
  const { t } = useDetailLocale(props.deps.localeSource);
  const id = globalIdOf(props.ctx.target);
  if (id === undefined) {
    return <p className="dsh-invest-market-empty">{t('globalQuote.notGlobal')}</p>;
  }
  return <GlobalBody deps={props.deps} id={id} t={t} />;
}
