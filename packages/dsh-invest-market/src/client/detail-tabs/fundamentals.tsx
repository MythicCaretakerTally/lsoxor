// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 个股「基本面」tab：估值与 10 年分位 + 财务 / 分红 / 股本变动。
 *
 * 东财 F10 只给「主要财务指标」的绝对值；这个 tab 补的是「贵不贵」——PE-TTM/PB/PS-TTM
 * 在近 10 年里的位置。它只对个股出现（ETF/指数由各自的 tab 回答）。
 *
 * 财务与分红两段走**场景**（`instrument:financials` / `instrument:dividend`）：理杏仁是
 * 主源、TuShare 是兜底，选源在核心，这里只认一个契约。
 *
 * @module dsh-invest-market/client/detail-tabs/fundamentals
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { DetailTabFrame } from './frame.tsx';
import { useDetailLocale } from './locale.ts';
import { useDetailDataset } from './use-detail-dataset.ts';
import type { DetailTabDeps } from './types.ts';
import { lixingerCompanyOf } from '../instrument-link.ts';
import { formatAmount } from '../format.ts';
import type {
  LixingerCompanyFundamentalPayload,
  LixingerEquityPayload,
  LixingerEquityRow,
} from '../market-data.ts';
import {
  SCENE_COMPANY_EQUITY,
  SCENE_COMPANY_FUNDAMENTAL,
  SCENE_DIVIDEND,
  SCENE_FINANCIALS,
  type DividendPayload,
  type DividendRow,
  type FinancialPeriod,
  type FinancialsPayload,
} from '../../shared/instrument-scenes.ts';
import type { Translate } from '../i18n.ts';

/** 百分数；缺值就是「—」，不补 0。 */
function pct(value: number | undefined): string {
  return value === undefined ? '—' : `${value.toFixed(2)}%`;
}

/**
 * 年报指标表：最近 5 期。
 *
 * 与上面的估值分开订阅：估值是「贵不贵」（日频），这里是「赚不赚」（年报）。
 * 财务面失败不该把估值那一块也变成错误态，所以两段各自持有自己的状态。
 */
function FinancialsSection(props: {
  deps: DetailTabDeps;
  market: 'cn' | 'hk' | 'us';
  ticker: string;
  t: Translate;
  locale: string;
}): ReactNode {
  const { t, market, ticker, locale } = props;
  const state = useDetailDataset<FinancialsPayload>(
    props.deps.data,
    
    { id: SCENE_FINANCIALS, params: { market, ticker }, scene: true },
  );
  const rows: readonly FinancialPeriod[] = state.status === 'ready' && Array.isArray(state.value.rows)
    ? state.value.rows
    : [];
  if (rows.length === 0) return null;
  return (
    <section className="dsh-invest-market-fundamentals-financials">
      <h4 className="dsh-invest-market-section-title">{t('fundamentals.financials')}</h4>
      <table className="dsh-invest-market-data-table">
        <thead>
          <tr>
            <th scope="col">{t('fundamentals.period')}</th>
            <th scope="col">{t('fundamentals.revenue')}</th>
            <th scope="col">{t('fundamentals.netProfit')}</th>
            <th scope="col">{t('fundamentals.roe')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.period}>
              <td>{row.period}</td>
              <td>{row.revenue === undefined ? '—' : formatAmount(row.revenue, locale)}</td>
              <td>{row.netProfit === undefined ? '—' : formatAmount(row.netProfit, locale)}</td>
              <td>{pct(row.roePercent)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * 分红表：最近 5 次。
 *
 * 港股有些记录只有一句说明（「末期息HKD 5.30」）而没有结构化字段，这时优先显示
 * 原文；两样都没有的行不画。
 */
function DividendsSection(props: {
  deps: DetailTabDeps;
  market: 'cn' | 'hk' | 'us';
  ticker: string;
  t: Translate;
  locale: string;
}): ReactNode {
  const { t, market, ticker, locale } = props;
  const state = useDetailDataset<DividendPayload>(
    props.deps.data,
    
    { id: SCENE_DIVIDEND, params: { market, ticker }, scene: true },
  );
  const rows: readonly DividendRow[] = state.status === 'ready' && Array.isArray(state.value.rows)
    ? state.value.rows.slice(0, 5)
    : [];
  if (rows.length === 0) return null;
  return (
    <section className="dsh-invest-market-fundamentals-dividends">
      <h4 className="dsh-invest-market-section-title">{t('fundamentals.dividends')}</h4>
      <table className="dsh-invest-market-data-table">
        <thead>
          <tr>
            <th scope="col">{t('fundamentals.period')}</th>
            <th scope="col">{t('fundamentals.perShare')}</th>
            <th scope="col">{t('fundamentals.exDate')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.date}>
              <td>{row.date}</td>
              <td>
                {row.dividendPerShare === undefined
                  ? (row.content ?? '—')
                  : row.dividendPerShare.toFixed(3)}
              </td>
              <td>{row.exDate ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * 股本变动：最近 3 次。
 *
 * A 股拆流通/限售，港股/美股只有总股本 —— 只画有的列，不要用 0 占位。
 */
function EquitySection(props: {
  deps: DetailTabDeps;
  market: 'cn' | 'hk' | 'us';
  ticker: string;
  t: Translate;
  locale: string;
}): ReactNode {
  const { t, market, ticker, locale } = props;
  const state = useDetailDataset<LixingerEquityPayload>(
    props.deps.data,
    
    { id: SCENE_COMPANY_EQUITY, params: { market, ticker }, scene: true },
  );
  const rows: readonly LixingerEquityRow[] = state.status === 'ready' && Array.isArray(state.value.rows)
    ? state.value.rows.slice(0, 3)
    : [];
  if (rows.length === 0) return null;
  return (
    <section className="dsh-invest-market-fundamentals-equity">
      <h4 className="dsh-invest-market-section-title">{t('fundamentals.equity')}</h4>
      <table className="dsh-invest-market-data-table">
        <thead>
          <tr>
            <th scope="col">{t('fundamentals.period')}</th>
            <th scope="col">{t('fundamentals.totalShares')}</th>
            <th scope="col">{t('fundamentals.changeReason')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.date}>
              <td>{row.date}</td>
              <td>{row.totalShares === undefined ? '—' : formatAmount(row.totalShares, locale)}</td>
              <td>{row.changeReason ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** 有代码后的主体。 */
function FundamentalsBody(props: {
  deps: DetailTabDeps;
  market: 'cn' | 'hk' | 'us';
  ticker: string;
  t: Translate;
  locale: string;
}): ReactNode {
  const { t, market, ticker, locale } = props;
  const state = useDetailDataset<LixingerCompanyFundamentalPayload>(
    props.deps.data,
    
    { id: SCENE_COMPANY_FUNDAMENTAL, params: { market, ticker }, scene: true },
  );
  return (
    <DetailTabFrame
      state={state}
      t={t}
      testId="market-fundamentals"
      emptyHint={t('fundamentals.emptyHint')}
      errorHint={t('fundamentals.errorHint')}
    >
      {state.status === 'ready' ? (
        <dl className="dsh-invest-market-facts">
          <div><dt>{t('fundamentals.peTtm')}</dt><dd>{state.value.peTtm?.toFixed(2) ?? '—'}</dd></div>
          <div><dt>{t('fundamentals.pePercentile')}</dt><dd>{pct(state.value.peTtmPercentile10y)}</dd></div>
          <div><dt>{t('fundamentals.pb')}</dt><dd>{state.value.pb?.toFixed(2) ?? '—'}</dd></div>
          <div><dt>{t('fundamentals.pbPercentile')}</dt><dd>{pct(state.value.pbPercentile10y)}</dd></div>
          <div><dt>{t('fundamentals.ps')}</dt><dd>{state.value.psTtm?.toFixed(2) ?? '—'}</dd></div>
          <div><dt>{t('fundamentals.dividend')}</dt><dd>{pct(state.value.dividendYieldPercent)}</dd></div>
          {state.value.marketCap === undefined
            ? null
            : <div><dt>{t('fundamentals.marketCap')}</dt><dd>{formatAmount(state.value.marketCap, locale)}</dd></div>}
          {state.value.asOf === undefined
            ? null
            : <div><dt>{t('fundamentals.asOf')}</dt><dd>{state.value.asOf}</dd></div>}
        </dl>
      ) : null}
      <FinancialsSection deps={props.deps} market={market} ticker={ticker} t={t} locale={locale} />
      <DividendsSection deps={props.deps} market={market} ticker={ticker} t={t} locale={locale} />
      <EquitySection deps={props.deps} market={market} ticker={ticker} t={t} locale={locale} />
    </DetailTabFrame>
  );
}

/**
 * 渲染 tab。
 * @param props - 详情 context 与数据依赖。
 * @returns React 节点。
 */
export function FundamentalsTab(props: { ctx: DetailContext; deps: DetailTabDeps }): ReactNode {
  const { t, locale } = useDetailLocale(props.deps.localeSource);
  const ref = lixingerCompanyOf(props.ctx.target);
  if (ref === undefined) {
    return <p className="dsh-invest-market-empty">{t('fundamentals.notStock')}</p>;
  }
  return (
    <FundamentalsBody
      deps={props.deps}
      market={ref.market}
      ticker={ref.ticker}
      t={t}
      locale={locale}
    />
  );
}
