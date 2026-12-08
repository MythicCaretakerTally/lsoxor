// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 指数「相关 ETF」tab：订阅 `lixinger:tracking-fund`（理杏仁的跟踪基金反向表，
 * 上游已过滤出场内 ETF）。这里只认 dataset id，不认识理杏仁的协议。
 *
 * @module dsh-invest-market/client/detail-tabs/related-etfs
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { DetailTabFrame } from './frame.tsx';
import { useDetailLocale } from './locale.ts';
import { useDetailDataset } from './use-detail-dataset.ts';
import { SCENE_TRACKING_FUND } from '../../shared/instrument-scenes.ts';
import type { DetailTabDeps } from './types.ts';
import { indexCodeOfInstrument } from '../instrument-link.ts';
import type { RelatedEtfsPayload } from '../market-data.ts';

/** 有指数代码后的主体。 */
function RelatedBody(props: {
  ctx: DetailContext;
  deps: DetailTabDeps;
  index: string;
  t: ReturnType<typeof useDetailLocale>['t'];
}): ReactNode {
  const { t, index } = props;
  const state = useDetailDataset<RelatedEtfsPayload>(
    props.deps.data,
    
    { id: SCENE_TRACKING_FUND, params: { index }, scene: true },
  );
  const rows = state.status === 'ready' ? state.value.rows : [];
  return (
    <DetailTabFrame
      state={state}
      t={t}
      testId="market-related-etfs"
      emptyHint={t('relatedEtfs.emptyHint')}
      errorHint={t('relatedEtfs.errorHint')}
    >
      {state.status === 'ready' && rows.length === 0 ? (
        <p className="dsh-invest-market-empty">
          <strong className="dsh-invest-market-empty-title">{t('state.empty')}</strong>
          <span className="dsh-invest-market-empty-detail">{t('relatedEtfs.emptyHint')}</span>
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul className="dsh-invest-market-detail-list">
          {rows.map((row) => {
            const venue = row.market === 'sz' ? 'eastmoney.sz.etf' : 'eastmoney.sh.etf';
            return (
              <li key={row.code}>
                <button
                  type="button"
                  className="dsh-invest-market-board-row"
                  aria-label={t('relatedEtfs.open', { name: row.shortName ?? row.name })}
                  onClick={() => {
                    props.ctx.openSymbol({ venue, ticker: row.code });
                  }}
                >
                  <span className="dsh-invest-market-board-name">{row.shortName ?? row.name}</span>
                  <span className="dsh-invest-market-board-code">{row.code}</span>
                </button>
              </li>
            );
          })}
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
export function RelatedEtfsTab(props: { ctx: DetailContext; deps: DetailTabDeps }): ReactNode {
  const { t } = useDetailLocale(props.deps.localeSource);
  const index = indexCodeOfInstrument(props.ctx.target);
  if (index === undefined) {
    return <p className="dsh-invest-market-empty">{t('relatedEtfs.notIndex')}</p>;
  }
  return <RelatedBody ctx={props.ctx} deps={props.deps} index={index} t={t} />;
}
