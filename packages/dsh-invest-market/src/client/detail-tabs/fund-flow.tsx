// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 个股/ETF 的「资金流」tab（`eastmoney:stock-fund-flow`）。
 *
 * @module dsh-invest-market/client/detail-tabs/fund-flow
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { DetailTabFrame } from './frame.tsx';
import { useDetailLocale } from './locale.ts';
import { useDetailDataset } from './use-detail-dataset.ts';
import { SCENE_STOCK_FUND_FLOW } from '../../shared/instrument-scenes.ts';
import type { DetailTabDeps } from './types.ts';
import { aShareParamsOf } from '../instrument-link.ts';
import type { FundFlowPayload } from '../market-data.ts';

/** 金额 → 亿/万（中文界面也读得懂，避免 9 位数字）。 */
function money(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 100_000_000) return `${(value / 100_000_000).toFixed(2)}亿`;
  if (abs >= 10_000) return `${(value / 10_000).toFixed(0)}万`;
  return String(value);
}

/** 有 ref 后的主体。 */
function FundFlowBody(props: {
  ctx: DetailContext;
  deps: DetailTabDeps;
  stock: { venue: string; ticker: string };
  t: ReturnType<typeof useDetailLocale>['t'];
}): ReactNode {
  const { t } = props;
  const state = useDetailDataset<FundFlowPayload>(
    props.deps.data,
    
    { id: SCENE_STOCK_FUND_FLOW, params: { venue: props.stock.venue, ticker: props.stock.ticker, days: 20 }, scene: true },
  );
  return (
    <DetailTabFrame
      state={state}
      t={t}
      testId="market-fund-flow"
      emptyHint={t('fundFlow.emptyHint')}
      errorHint={t('fundFlow.errorHint')}
    >
      {state.status === 'ready' && state.value.points.length === 0 ? (
        <p className="dsh-invest-market-empty">
          <strong className="dsh-invest-market-empty-title">{t('state.empty')}</strong>
          <span className="dsh-invest-market-empty-detail">{t('fundFlow.emptyHint')}</span>
        </p>
      ) : null}
      {state.status === 'ready' && state.value.points.length > 0 ? (
        <div className="dsh-invest-market-fund-flow">
          {state.value.summary === undefined ? null : (
            <div className="dsh-invest-market-fund-flow-summary">
              <span>{t('fundFlow.latest')}</span>
              <strong className={state.value.summary.mainNet >= 0 ? 'is-up' : 'is-down'}>
                {money(state.value.summary.mainNet)}
              </strong>
              <span className={state.value.summary.mainPct >= 0 ? 'is-up' : 'is-down'}>
                {state.value.summary.mainPct.toFixed(2)}%
              </span>
            </div>
          )}
          <table className="dsh-invest-market-data-table">
            <thead>
              <tr>
                <th>{t('fundFlow.date')}</th>
                <th>{t('fundFlow.main')}</th>
                <th>{t('fundFlow.pct')}</th>
                <th>{t('fundFlow.super')}</th>
                <th>{t('fundFlow.large')}</th>
              </tr>
            </thead>
            <tbody>
              {state.value.points.slice().reverse().map((point) => (
                <tr key={point.date}>
                  <td>{point.date}</td>
                  <td className={point.mainNet >= 0 ? 'is-up' : 'is-down'}>{money(point.mainNet)}</td>
                  <td className={point.mainPct >= 0 ? 'is-up' : 'is-down'}>{point.mainPct.toFixed(2)}%</td>
                  <td>{point.superLargeNet === undefined ? '—' : money(point.superLargeNet)}</td>
                  <td>{point.largeNet === undefined ? '—' : money(point.largeNet)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </DetailTabFrame>
  );
}

/**
 * 渲染 tab。
 * @param props - 详情 context 与数据依赖。
 * @returns React 节点。
 */
export function FundFlowTab(props: { ctx: DetailContext; deps: DetailTabDeps }): ReactNode {
  const { t } = useDetailLocale(props.deps.localeSource);
  const stock = aShareParamsOf(props.ctx.target);
  if (stock === undefined) {
    return <p className="dsh-invest-market-empty">{t('fundFlow.notStock')}</p>;
  }
  return <FundFlowBody ctx={props.ctx} deps={props.deps} stock={stock} t={t} />;
}
