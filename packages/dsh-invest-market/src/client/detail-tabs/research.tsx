// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 个股「研报」tab（`eastmoney:stock-research`）。
 *
 * @module dsh-invest-market/client/detail-tabs/research
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { DetailTabFrame } from './frame.tsx';
import { useDetailLocale } from './locale.ts';
import { useDetailDataset } from './use-detail-dataset.ts';
import { SCENE_STOCK_RESEARCH } from '../../shared/instrument-scenes.ts';
import type { DetailTabDeps } from './types.ts';
import { aShareParamsOf } from '../instrument-link.ts';
import type { StockResearchPayload } from '../market-data.ts';

/** 有 ref 后的主体。 */
function ResearchBody(props: {
  deps: DetailTabDeps;
  stock: { venue: string; ticker: string };
  t: ReturnType<typeof useDetailLocale>['t'];
}): ReactNode {
  const { t } = props;
  const state = useDetailDataset<StockResearchPayload>(
    props.deps.data,
    
    { id: SCENE_STOCK_RESEARCH, params: { venue: props.stock.venue, ticker: props.stock.ticker, limit: 20 }, scene: true },
  );
  const empty = state.status === 'ready' && state.value.items.length === 0;
  return (
    <DetailTabFrame
      state={state}
      t={t}
      testId="market-research"
      emptyHint={t('research.emptyHint')}
      errorHint={t('research.errorHint')}
    >
      {empty ? (
        <p className="dsh-invest-market-empty">
          <strong className="dsh-invest-market-empty-title">{t('state.empty')}</strong>
          <span className="dsh-invest-market-empty-detail">{t('research.emptyHint')}</span>
        </p>
      ) : null}
      {state.status === 'ready' && state.value.items.length > 0 ? (
        <ul className="dsh-invest-market-detail-list">
          {state.value.items.map((item) => (
            <li key={item.id} className="dsh-invest-market-research-row">
              <a
                className="dsh-invest-market-research-title"
                href={item.url ?? '#'}
                target="_blank"
                rel="noreferrer noopener"
              >
                {item.title}
              </a>
              <span className="dsh-invest-market-research-meta">
                {item.org} · {item.publishedAt}
                {item.rating === undefined ? '' : ` · ${item.rating}`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </DetailTabFrame>
  );
}

/**
 * 渲染 tab。
 * @param props - 详情 context 与数据依赖。
 * @returns React 节点。
 */
export function ResearchTab(props: { ctx: DetailContext; deps: DetailTabDeps }): ReactNode {
  const { t } = useDetailLocale(props.deps.localeSource);
  const stock = aShareParamsOf(props.ctx.target);
  if (stock === undefined) {
    return <p className="dsh-invest-market-empty">{t('research.notStock')}</p>;
  }
  return <ResearchBody deps={props.deps} stock={stock} t={t} />;
}
