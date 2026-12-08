/**
 * 指数估值：PE-TTM / 十年分位 / PB / 股息率。
 *
 * 数据来自理杏仁（`lixinger:index-fundamental`，需要 Token），日频、1h 轮询 —— 估值
 * 不是行情，跟着交易时段每秒刷新没有意义。分位点用一条 0–100 的细条表示：低分位偏
 * 便宜（用 accent），高分位偏贵（用 warn），不必再写「便宜/贵」这种主观判断。
 *
 * @module dsh-invest-market/client/components/modules/valuation
 */

import type { ReactNode } from 'react';
import { formatCount, formatPct } from '../../format.ts';
import type { DictKey, Translate } from '../../i18n.ts';
import type { LocaleSource } from '../../i18n.ts';
import type { IndexFundamentalPayload } from '../../market-data.ts';
import type { MarketTabProps } from '../../types.ts';
import { useDataset, type DatasetState } from '../../use-dataset.ts';
import { SCENE_INDEX_VALUATION } from '../../../shared/scenes.ts';
import { Card, ConfiguredGate, Section, SectionBody, SkeletonRows, dataChip, maybeChip, retryActionOf, useLocale } from './shared.tsx';

/** 一个要展示的指数。 */
export interface ValuationSpec {
  /** 稳定 id（面板 key 与 aria 用）。 */
  readonly id: string;
  /** 标题的字典 key。 */
  readonly labelKey: DictKey;
  readonly market: 'cn' | 'hk' | 'us';
  /** 上游指数代码（A 股 6 位 / 港股大写 / 美股可带前导点）。 */
  readonly index: string;
}

/** 一条分位细条。 */
function PercentileBar({ value }: { readonly value: number }): ReactNode {
  const clamped = Math.max(0, Math.min(100, value));
  const tone = clamped <= 30 ? 'is-cheap' : clamped >= 70 ? 'is-rich' : '';
  return (
    <span className="dsh-invest-market-percentile" aria-hidden="true">
      <span className={`dsh-invest-market-percentile-fill ${tone}`} style={{ width: `${clamped}%` }} />
    </span>
  );
}

/** 一张估值卡的内容。 */
function ValuationBody(props: {
  readonly value: IndexFundamentalPayload;
  readonly t: Translate;
  readonly locale: string;
}): ReactNode {
  const { value, t, locale } = props;
  const rich = value.peTtm !== undefined || value.pb !== undefined || value.dividendYieldPercent !== undefined;
  const official = value.peTotal !== undefined || value.peCalculation !== undefined
    || value.dividendYieldTotalPercent !== undefined || value.dividendYieldCalculationPercent !== undefined;
  if (!rich && !official) {
    return (
      <p className="dsh-invest-market-valuation-empty">
        {t('valuation.emptyHint')}
      </p>
    );
  }
  return (
    <dl className="dsh-invest-market-valuation">
      {rich ? (
        <>
          <div className="dsh-invest-market-valuation-row">
            <dt>{t('valuation.peTtm')}</dt>
            <dd>
              {value.peTtm === undefined ? t('valuation.noValue') : value.peTtm.toFixed(2)}
              {value.peTtmPercentile10y === undefined ? null : (
                <span className="dsh-invest-market-valuation-pct">
                  {t('valuation.percentile10y')} {formatCount(value.peTtmPercentile10y, locale)}%
                </span>
              )}
            </dd>
            {value.peTtmPercentile10y === undefined ? null : <PercentileBar value={value.peTtmPercentile10y} />}
          </div>
          <div className="dsh-invest-market-valuation-row">
            <dt>{t('valuation.pb')}</dt>
            <dd>
              {value.pb === undefined ? t('valuation.noValue') : value.pb.toFixed(2)}
              {value.pbPercentile10y === undefined ? null : (
                <span className="dsh-invest-market-valuation-pct">
                  {t('valuation.percentile10y')} {formatCount(value.pbPercentile10y, locale)}%
                </span>
              )}
            </dd>
            {value.pbPercentile10y === undefined ? null : <PercentileBar value={value.pbPercentile10y} />}
          </div>
          <div className="dsh-invest-market-valuation-row">
            <dt>{t('valuation.dividend')}</dt>
            <dd>
              {value.dividendYieldPercent === undefined
                ? t('valuation.noValue')
                : formatPct(value.dividendYieldPercent)}
            </dd>
          </div>
        </>
      ) : null}
      {official ? (
        <>
          <div className="dsh-invest-market-valuation-row">
            <dt>{t('valuation.peTotal')}</dt>
            <dd>{value.peTotal === undefined ? t('valuation.noValue') : value.peTotal.toFixed(2)}</dd>
          </div>
          <div className="dsh-invest-market-valuation-row">
            <dt>{t('valuation.peCalc')}</dt>
            <dd>{value.peCalculation === undefined ? t('valuation.noValue') : value.peCalculation.toFixed(2)}</dd>
          </div>
          <div className="dsh-invest-market-valuation-row">
            <dt>{t('valuation.dividendTotal')}</dt>
            <dd>{value.dividendYieldTotalPercent === undefined ? t('valuation.noValue') : formatPct(value.dividendYieldTotalPercent)}</dd>
          </div>
          <div className="dsh-invest-market-valuation-row">
            <dt>{t('valuation.dividendCalc')}</dt>
            <dd>{value.dividendYieldCalculationPercent === undefined ? t('valuation.noValue') : formatPct(value.dividendYieldCalculationPercent)}</dd>
          </div>
        </>
      ) : null}
      {value.asOf === undefined ? null : (
        <div className="dsh-invest-market-valuation-asof">{t('valuation.asOf')} {value.asOf}</div>
      )}
    </dl>
  );
}

/**
 * 指数估值：一组卡片，每张一个指数。
 * @param props - 标题、卡片（指数 + 数据态）与语言。
 * @returns 分区内容。
 */
export function ValuationSection(props: {
  readonly title: string;
  readonly cards: ReadonlyArray<{ readonly spec: ValuationSpec; readonly state: DatasetState<IndexFundamentalPayload> }>;
  readonly t: Translate;
  readonly locale: string;
}): ReactNode {
  const { title, cards, t, locale } = props;
  return (
    <div className="dsh-invest-market-valuations" aria-label={title}>
      {cards.map(({ spec, state }) => (
        <Card
          key={spec.id}
          module={`valuation-${spec.id}`}
          title={t(spec.labelKey)}
          t={t}
          chips={maybeChip(dataChip(t, state, locale))}
          retry={retryActionOf(t, state)?.onClick}
        >
          <SectionBody state={state} t={t} closed={false} skeleton={<SkeletonRows rows={3} />}>
            {(value) => <ValuationBody value={value} t={t} locale={locale} />}
          </SectionBody>
        </Card>
      ))}
    </div>
  );
}


/**
 * 报价页追加的一对估值卡（港股/美股各两个指数）。
 *
 * 自己订阅、自己收数据态：没配理杏仁 Token 时两条都会失败，整段隐藏，而不是在报价
 * 页下面摆「数据源暂时不可用」；有 Token 时先进 loading 再出数。固定两个槽位是为了
 * 让 hooks 数量稳定（页面配置不会在运行期变长）。
 * @param props - 两个指数、数据面、缓存、刷新 nonce 与语言面。
 * @returns 分区，或 null。
 */
export function IndexValuationPair(props: {
  readonly specs: readonly [ValuationSpec, ValuationSpec];
  readonly data: MarketTabProps['data'];
  readonly nonce: number;
  readonly localeSource: LocaleSource;
}): ReactNode {
  const { specs, data, nonce, localeSource } = props;
  const first = useDataset<IndexFundamentalPayload>(
    data, SCENE_INDEX_VALUATION, { market: specs[0].market, index: specs[0].index }, nonce, { scene: true },
  );
  const second = useDataset<IndexFundamentalPayload>(
    data, SCENE_INDEX_VALUATION, { market: specs[1].market, index: specs[1].index }, nonce, { scene: true },
  );
  const { t, locale } = useLocale(localeSource);
  return (
    <ConfiguredGate states={[first, second]}>
      <Section kind="valuation" title={t('section.valuation')}>
        <ValuationSection
          title={t('section.valuation')}
          cards={[
            { spec: specs[0], state: first },
            { spec: specs[1], state: second },
          ]}
          t={t}
          locale={locale}
        />
      </Section>
    </ConfiguredGate>
  );
}
