// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * ETF「持仓」tab：订阅 `instrument:etf-holdings`，A 股/美股的 source 由场景选。
 *
 * 与指数成分股共用同一份名单版式（`constituent-list.tsx`）：A 股持仓当前页
 * 叠腾讯批量报价（现价/涨跌幅），美股持仓暂时没有批量报价源，只画权重。
 * A 股持仓用腾讯身份打开，美股持仓用 FMP 身份打开 —— 后者需要 FMP Key，
 * 没有 Key 时详情页会自己说明。
 *
 * @module dsh-invest-market/client/detail-tabs/etf-holdings
 */

import { useMemo, type ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { DetailTabFrame } from './frame.tsx';
import { useDetailLocale } from './locale.ts';
import { useDetailDataset } from './use-detail-dataset.ts';
import {
  ConstituentList,
  marketLabelOfConstituent,
  openConstituent,
  type ConstituentListRow,
} from './constituent-list.tsx';
import { useConstituentQuotes } from './constituent-quotes.tsx';
import type { DetailTabDeps } from './types.ts';
import { etfHoldingsOf, tickerOfConstituent } from '../instrument-link.ts';
import type { EtfHoldingsPayload } from '../market-data.ts';
import { SCENE_ETF_HOLDINGS, type ConstituentRow } from '../../shared/instrument-scenes.ts';

/** FMP 的 ticker 形状（与 provider 的校验一致）。 */
const FMP_TICKER = /^[A-Z0-9.^-]{1,16}$/;

/** 一份持仓 → 列表行。 */
function listRowsOf(
  rows: readonly ConstituentRow[],
  fmp: boolean,
  t: ReturnType<typeof useDetailLocale>['t'],
): ConstituentListRow[] {
  return rows.map((row, at) => {
    if (fmp) {
      const symbol = row.code.trim().toUpperCase();
      return {
        id: `${row.code}:${at}`,
        name: row.name,
        code: row.code,
        market: t('constituents.us'),
        weightPercent: row.weightPercent,
        ...(FMP_TICKER.test(symbol) ? { venue: 'fmp', ticker: symbol } : {}),
      };
    }
    const ticker = tickerOfConstituent(row);
    return {
      id: `${row.code}:${at}`,
      name: row.name,
      code: row.code,
      market: marketLabelOfConstituent(row, t),
      weightPercent: row.weightPercent,
      ...(ticker === undefined ? {} : { venue: 'tencent', ticker }),
    };
  });
}

/** 有 ref 后的主体。 */
function EtfHoldingsBody(props: {
  ctx: DetailContext;
  deps: DetailTabDeps;
  holding: NonNullable<ReturnType<typeof etfHoldingsOf>>;
  t: ReturnType<typeof useDetailLocale>['t'];
  locale: string;
}): ReactNode {
  const { t, holding, locale } = props;
  const fmp = holding.market === 'us';
  const state = useDetailDataset<EtfHoldingsPayload>(
    props.deps.data,
    
    {
      id: SCENE_ETF_HOLDINGS,
      params: {
        market: holding.market,
        ...(holding.venue === undefined ? {} : { venue: holding.venue }),
        ticker: holding.ticker,
      },
      scene: true,
    },
  );
  const { quotes, onSymbolsChange, feed } = useConstituentQuotes(props.deps.data, props.ctx.warm !== true);
  const rows = state.status === 'ready' ? state.value.rows : [];
  const listRows = useMemo(() => listRowsOf(rows, fmp, t), [rows, fmp, t]);
  return (
    <DetailTabFrame
      state={state}
      t={t}
      testId="market-etf-holdings"
      emptyHint={t('etfHoldings.emptyHint')}
      errorHint={t('etfHoldings.errorHint')}
    >
      {state.status === 'ready' && rows.length === 0 ? (
        <p className="dsh-invest-market-empty">
          <strong className="dsh-invest-market-empty-title">{t('state.empty')}</strong>
          <span className="dsh-invest-market-empty-detail">{t('etfHoldings.emptyHint')}</span>
        </p>
      ) : null}
      {rows.length > 0 ? (
        <div className="dsh-invest-market-constituents">
          <div className="dsh-invest-market-constituent-head">
            <span className="dsh-invest-market-constituent-index">{holding.ticker}</span>
            <span className="dsh-invest-market-constituent-count">
              {t('etfHoldings.count', { count: rows.length })}
              {state.status === 'ready' && state.value.asOf !== undefined ? ` · ${state.value.asOf}` : ''}
            </span>
          </div>
          <ConstituentList
            key={`${holding.market}:${holding.ticker}`}
            rows={listRows}
            t={t}
            locale={locale}
            {...(fmp ? {} : { quotes, onSymbolsChange })}
            onOpen={(row) => { openConstituent(props.ctx, props.deps, row); }}
          />
          {fmp ? null : feed}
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
export function EtfHoldingsTab(props: { ctx: DetailContext; deps: DetailTabDeps }): ReactNode {
  const { t, locale } = useDetailLocale(props.deps.localeSource);
  const ref = etfHoldingsOf(props.ctx.target);
  if (ref === undefined) {
    return <p className="dsh-invest-market-empty">{t('etfHoldings.notEtf')}</p>;
  }
  return <EtfHoldingsBody ctx={props.ctx} deps={props.deps} holding={ref} t={t} locale={locale} />;
}
