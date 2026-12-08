// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 个股/ETF 的「所属板块」tab。数据来自 `eastmoney:stock-sectors`（`slist spt=3`）。
 *
 * @module dsh-invest-market/client/detail-tabs/sectors
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { DetailTabFrame } from './frame.tsx';
import { useDetailLocale } from './locale.ts';
import { useDetailDataset } from './use-detail-dataset.ts';
import { SCENE_STOCK_SECTORS } from '../../shared/instrument-scenes.ts';
import type { DetailTabDeps } from './types.ts';
import { aShareParamsOf } from '../instrument-link.ts';
import type { StockSectorsPayload } from '../market-data.ts';

/**
 * 渲染 tab。
 * @param props - 详情 context 与数据依赖。
 * @returns React 节点。
 */
/** 有 ref 后的主体（hooks 只在有效标的上挂载）。 */
function SectorsBody(props: {
  ctx: DetailContext;
  deps: DetailTabDeps;
  stock: { venue: string; ticker: string };
  t: ReturnType<typeof useDetailLocale>['t'];
}): ReactNode {
  const { t } = props;
  const state = useDetailDataset<StockSectorsPayload>(
    props.deps.data,
    
    { id: SCENE_STOCK_SECTORS, params: { venue: props.stock.venue, ticker: props.stock.ticker }, scene: true },
  );
  return (
    <DetailTabFrame
      state={state}
      t={t}
      testId="market-sectors"
      emptyHint={t('sectors.emptyHint')}
      errorHint={t('sectors.errorHint')}
    >
      {state.status === 'ready' && state.value.sectors.length > 0 ? (
        <ul className="dsh-invest-market-detail-list">
          {state.value.sectors.map((sector) => (
            <li key={sector.code}>
              <button
                type="button"
                className="dsh-invest-market-board-row"
                aria-label={t('sectors.open', { name: sector.name })}
                onClick={() => { props.ctx.openSymbol({ venue: 'eastmoney.board', ticker: sector.code }); }}
              >
                <span className="dsh-invest-market-board-name">{sector.name}</span>
                <span className="dsh-invest-market-board-code">{sector.code}</span>
                <span className={`dsh-invest-market-change ${(sector.changePct ?? 0) >= 0 ? 'is-up' : 'is-down'}`}>
                  {sector.changePct === undefined ? '—' : `${sector.changePct.toFixed(2)}%`}
                </span>
              </button>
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
export function SectorsTab(props: { ctx: DetailContext; deps: DetailTabDeps }): ReactNode {
  const { t } = useDetailLocale(props.deps.localeSource);
  const ref = aShareParamsOf(props.ctx.target);
  if (ref === undefined) {
    return <p className="dsh-invest-market-empty">{t('sectors.notStock')}</p>;
  }
  return <SectorsBody ctx={props.ctx} deps={props.deps} stock={ref} t={t} />;
}
