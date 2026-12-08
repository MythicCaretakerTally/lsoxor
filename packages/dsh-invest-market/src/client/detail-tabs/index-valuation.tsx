// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指数「估值」tab：一个场景（`market:index-valuation`）承载官方与富字段两个来源。
 *
 * 权重不在这里重复画——成分股 tab 已有权重列；这个 tab 只回答「贵不贵」。
 * 候选顺序由宿主的场景账本决定（理杏仁/TuShare 富字段 → 中证官方兜底）：
 * 富字段（PB/PS/10 年分位/市值）与官方专有字段（市盈率1/2、股息率1/2）谁有画谁，
 * 缺席就是这一版数据没有这一格，不补 0、不按来源换渲染器。
 *
 * @module dsh-invest-market/client/detail-tabs/index-valuation
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { DetailTabFrame } from './frame.tsx';
import { useDetailLocale } from './locale.ts';
import { useDataset } from '../use-dataset.ts';
import { SCENE_INDEX_VALUATION } from '../../shared/scenes.ts';
import type { DetailTabDeps } from './types.ts';
import { indexCodeOfInstrument } from '../instrument-link.ts';
import { formatAmount } from '../format.ts';
import type { IndexFundamentalPayload } from '../market-data.ts';
import type { Translate } from '../i18n.ts';

/** 百分数；缺值就是「—」，不补 0。 */
function pct(value: number | undefined): string {
  return value === undefined ? '—' : `${value.toFixed(2)}%`;
}

/** 一格估值。 */
function Row(props: { readonly label: string; readonly value: string }): ReactNode {
  return <div><dt>{props.label}</dt><dd>{props.value}</dd></div>;
}

/**
 * 估值事实：富字段与官方字段都按「有没有」画。
 * @param props - 载荷、翻译与语言。
 * @returns 事实列表；一格都没有时给空提示。
 */
function Facts(props: { readonly value: IndexFundamentalPayload; readonly t: Translate; readonly locale: string }): ReactNode {
  const { value, t, locale } = props;
  const rich = value.peTtm !== undefined || value.pb !== undefined || value.dividendYieldPercent !== undefined;
  const official = value.peTotal !== undefined || value.peCalculation !== undefined
    || value.dividendYieldTotalPercent !== undefined || value.dividendYieldCalculationPercent !== undefined;
  if (!rich && !official) {
    return <p className="dsh-invest-market-valuation-empty">{t('valuation.emptyHint')}</p>;
  }
  return (
    <dl className="dsh-invest-market-facts">
      {rich ? (
        <>
          <Row label={t('valuation.peTtm')} value={value.peTtm === undefined ? '—' : value.peTtm.toFixed(2)} />
          <Row label={t('valuation.pePercentile')} value={pct(value.peTtmPercentile10y)} />
          <Row label={t('valuation.pb')} value={value.pb === undefined ? '—' : value.pb.toFixed(2)} />
          <Row label={t('valuation.pbPercentile')} value={pct(value.pbPercentile10y)} />
          <Row label={t('valuation.dividend')} value={pct(value.dividendYieldPercent)} />
          <Row label={t('valuation.dividendPercentile')} value={pct(value.dividendYieldPercentile10y)} />
          {value.marketCap === undefined ? null : (
            <Row label={t('valuation.marketCap')} value={formatAmount(value.marketCap, locale)} />
          )}
        </>
      ) : null}
      {official ? (
        <>
          <Row label={t('valuation.peTotal')} value={value.peTotal === undefined ? '—' : value.peTotal.toFixed(2)} />
          <Row label={t('valuation.peCalc')} value={value.peCalculation === undefined ? '—' : value.peCalculation.toFixed(2)} />
          <Row label={t('valuation.dividendTotal')} value={pct(value.dividendYieldTotalPercent)} />
          <Row label={t('valuation.dividendCalc')} value={pct(value.dividendYieldCalculationPercent)} />
        </>
      ) : null}
      {value.asOf === undefined ? null : <Row label={t('valuation.asOf')} value={value.asOf} />}
    </dl>
  );
}

/** 有代码后的主体。 */
function ValuationBody(props: {
  readonly deps: DetailTabDeps;
  readonly index: string;
  readonly t: Translate;
  readonly locale: string;
}): ReactNode {
  const { t, index, locale, deps } = props;
  const state = useDataset<IndexFundamentalPayload>(
    deps.data,
    SCENE_INDEX_VALUATION,
    { market: 'cn', index },
    0,
    
    { scene: true },
  );
  return (
    <DetailTabFrame
      state={state}
      t={t}
      testId="market-index-valuation"
      emptyHint={t('valuation.emptyHint')}
      errorHint={t('valuation.errorHint')}
    >
      {state.status === 'ready' ? <Facts value={state.value} t={t} locale={locale} /> : null}
    </DetailTabFrame>
  );
}

/**
 * 渲染 tab。
 * @param props - 详情 context 与数据依赖。
 * @returns React 节点。
 */
export function IndexValuationTab(props: { ctx: DetailContext; deps: DetailTabDeps }): ReactNode {
  const { t, locale } = useDetailLocale(props.deps.localeSource);
  const index = indexCodeOfInstrument(props.ctx.target);
  if (index === undefined) {
    return <p className="dsh-invest-market-empty">{t('valuation.notIndex')}</p>;
  }
  return <ValuationBody deps={props.deps} index={index} t={t} locale={locale} />;
}
