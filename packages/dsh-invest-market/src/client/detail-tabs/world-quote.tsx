// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 全球指数的报价 tab：订阅 `market:world-indices` 场景，K 线由详情模板提供。
 *
 * 与 `sina-global` 的 7 资产不同，这个数据集是行情页「全球」区的九个指数
 * （恒生/国企/日经/富时/DAX/CAC/道指/纳指/标普）。九个指数现在都有 K 线
 * （腾讯六个 + 东财 `eastmoney.index.world` 四个），走 `market:index` 模板；
 * `hasChart` 仍保留，给将来某个只有报价的指数兜底，不留一片空白。
 *
 * @module dsh-invest-market/client/detail-tabs/world-quote
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { DetailTabFrame } from './frame.tsx';
import { useDetailLocale } from './locale.ts';
import { useDetailDataset } from './use-detail-dataset.ts';
import type { DetailTabDeps } from './types.ts';
import { worldIndexIdOf } from '../instrument-link.ts';
import { SCENE_WORLD_INDICES } from '../../shared/board-scenes.ts';
import { DayRange } from './global-quote.tsx';
import type { OverseasPayload, OverseasQuote } from '../market-data.ts';

/** 数字统一到两位小数；缺失给破折号，不补 0。 */
function value(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('en-US', { maximumFractionDigits: digits });
}

/** 有指数 id 后的主体。 */
function WorldBody(props: {
  readonly deps: DetailTabDeps;
  readonly id: string;
  readonly hasChart: boolean;
  readonly t: (key: string) => string;
}): ReactNode {
  const { deps, id, hasChart, t } = props;
  const state = useDetailDataset<OverseasPayload>(
    deps.data,
    
    { id: SCENE_WORLD_INDICES, params: {}, scene: true },
  );
  const quote: OverseasQuote | undefined = state.status === 'ready'
    ? state.value.quotes.find((one) => one.id === id)
    : undefined;
  return (
    <DetailTabFrame
      state={state}
      t={t}
      testId="market-world-quote"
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
          <p className="dsh-invest-market-hint">
            {hasChart ? t('globalQuote.worldSource') : t('globalQuote.worldNoChart')}
          </p>
        </div>
      )}
    </DetailTabFrame>
  );
}

/**
 * 渲染全球指数报价 tab。
 * @param props - 详情 context 与数据依赖。
 * @returns React 节点。
 */
export function WorldQuoteTab(props: { ctx: DetailContext; deps: DetailTabDeps }): ReactNode {
  const { t } = useDetailLocale(props.deps.localeSource);
  const id = worldIndexIdOf(props.ctx.target);
  if (id === undefined) return <p className="dsh-invest-market-empty">{t('globalQuote.notGlobal')}</p>;
  return <WorldBody deps={props.deps} id={id} hasChart={props.ctx.template === 'market:index'} t={t} />;
}
