// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * ETF 详情页的报价带：基金身份 + 当日区间 + 净值与折溢价。
 *
 * 为什么自己画而不直接复用核心的报价块：ETF 的用户最先问的是
 * 「这只基金今天走得怎样、相对净值是溢价还是折价」。核心的报价块只有价格、涨跌与
 * 盘口 facts；ETF 的盘口由腾讯 detail 切面提供，而该切面只认 0/3/6 开头的 A 股，
 * 5/1 开头的场内基金拿不到 facts，页面就只剩一个大价格。
 *
 * 这里补的是**已经有数据源的那部分**：ETF 榜单里同一行的今开 / 昨收 / 成交额
 * （东财 `eastmoney:etf-quotes`，页面上已经订阅过，按 dataset key 去重），以及
 * 理杏仁的基金资料与最新净值（有 Token 才有；没有就整段不画，不摆失败提示）。
 *
 * @module dsh-invest-market/client/components/etf-detail-hero
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { useDataset } from '../use-dataset.ts';
import { SCENE_FUND_NET_VALUE, SCENE_FUND_PROFILE } from '../../shared/instrument-scenes.ts';
import { ETF_AMOUNT_PARAMS } from '../dataset-params.ts';
import { etfHoldingsOf } from '../instrument-link.ts';
import type { LocaleSource } from '../i18n.ts';
import type { MarketTabProps } from '../types.ts';
import type {
  FundNetValuePayload,
  FundProfilePayload,
} from '../market-data.ts';
import { SCENE_ETF_RANKING, type RankingPayload } from '../../shared/board-scenes.ts';
import { formatAmount, formatEtfPrice, formatPct, toneOf } from '../format.ts';
import { exchangeLabel, fundTypeLabel } from '../etf-labels.ts';
import { listOf, toneClass, useLocale } from './modules/shared.tsx';

/** 场内 ETF 的交易所代码。 */
type Exchange = 'sh' | 'sz';

/** 6 位代码 → 交易所（5 开头沪市，1 开头深市；与 `etfInstrumentOf` 同一判据）。 */
function exchangeOf(code: string): Exchange | undefined {
  if (!/^\d{6}$/.test(code)) return undefined;
  return code.startsWith('5') ? 'sh' : code.startsWith('1') ? 'sz' : undefined;
}

/** 带符号的涨跌额；ETF 的价格刻度常见 3 位小数。 */
function changeText(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(3)}`;
}

/** 数字保留指定小数位（去掉末尾多余的 0）。 */
function trimmed(value: number, digits: number): string {
  return value.toFixed(digits).replace(/\.?0+$/, '');
}

/** 一段区间里的位置（0..1）。 */
function positionOf(value: number, low: number, high: number): number {
  if (!(high > low)) return 0.5;
  return Math.max(0, Math.min(1, (value - low) / (high - low)));
}

/** 净值、折溢价。 */
function NavInfo(props: {
  readonly code: string | undefined;
  readonly price: number | undefined;
  readonly data: MarketTabProps['data'];
  readonly locale: string;
  readonly t: ReturnType<typeof useLocale>['t'];
}): ReactNode {
  const { code, price, data, locale, t } = props;
  const enabled = code !== undefined;
  const key = code ?? '';
  const profile = useDataset<FundProfilePayload>(data, SCENE_FUND_PROFILE, { ticker: key }, 0, { enabled, scene: true });
  const nav = useDataset<FundNetValuePayload>(data, SCENE_FUND_NET_VALUE, { ticker: key, days: 1 }, 0, { enabled, scene: true });
  const latest = nav.status === 'ready' ? listOf(nav.value.rows).at(-1) : undefined;
  const fund = profile.status === 'ready' ? profile.value : undefined;
  const type = fundTypeLabel(t, fund?.fundType);
  const premium = latest !== undefined && price !== undefined && latest.netValue > 0
    ? ((price - latest.netValue) / latest.netValue) * 100
    : undefined;
  if (latest === undefined && type === undefined) return null;
  return (
    <>
      {type === undefined ? null : <span className="dsh-invest-market-etf-tag">{type}</span>}
      {latest === undefined ? null : (
        <span className="dsh-invest-market-etf-hero-nav">
          <span className="dsh-invest-market-etf-hero-nav-label">{t('etf.detail.nav')}</span>
          <strong className="dsh-invest-market-etf-hero-nav-value">
            {latest.netValue.toLocaleString(locale === 'en' ? 'en-US' : 'zh-CN', { maximumFractionDigits: 4 })}
          </strong>
          {premium === undefined ? null : (
            <em
              className={`dsh-invest-market-etf-hero-nav-premium ${premium >= 0 ? 'is-up' : 'is-down'}`}
              title={t('etf.detail.premiumHint')}
            >
              {t(premium >= 0 ? 'etf.detail.premium' : 'etf.detail.discount', { pct: Math.abs(premium).toFixed(2) })}
            </em>
          )}
        </span>
      )}
    </>
  );
}

/**
 * ETF 报价带。
 * @param props - 详情 context、插件 facts、数据面与语言面。
 * @returns 报价带。
 */
export function EtfDetailHero(props: {
  readonly ctx: DetailContext;
  readonly facts?: ReactNode;
  readonly data: MarketTabProps['data'];
  readonly localeSource: LocaleSource;
}): ReactNode {
  const { ctx, facts, data, localeSource } = props;
  const { t, locale } = useLocale(localeSource);
  const holding = etfHoldingsOf(ctx.target);
  const code = holding?.ticker;
  const exchange = code === undefined ? undefined : exchangeOf(code);
  const amount = useDataset<RankingPayload>(
    data,
    SCENE_ETF_RANKING,
    ETF_AMOUNT_PARAMS,
    0,
    { enabled: code !== undefined, scene: true },
  );
  const row = amount.status !== 'ready' || code === undefined
    ? undefined
    : listOf(amount.value.rows).find((one) => one.code === code);

  const price = row?.price ?? ctx.quoteHint?.price;
  const changePct = row?.changePct ?? ctx.quoteHint?.changePct;
  const change = row?.change;
  const tone = toneOf(changePct);
  const low = row?.low;
  const high = row?.high;
  const range = low !== undefined && high !== undefined && price !== undefined && high > low
    ? { low, high, price }
    : undefined;
  const prevClose = price !== undefined && change !== undefined ? price - change : undefined;
  const amplitude = range !== undefined && prevClose !== undefined && prevClose > 0
    ? ((range.high - range.low) / prevClose) * 100
    : undefined;

  const dayFacts = [
    row?.open === undefined ? undefined : { key: 'open', label: t('etf.detail.open'), value: formatEtfPrice(row.open, locale) },
    prevClose === undefined ? undefined : { key: 'prevClose', label: t('etf.detail.prevClose'), value: formatEtfPrice(prevClose, locale) },
    amplitude === undefined ? undefined : { key: 'amplitude', label: t('etf.detail.amplitude'), value: `${amplitude.toFixed(2)}%` },
    row?.amount === undefined ? undefined : { key: 'amount', label: t('etf.detail.turnover'), value: formatAmount(row.amount, locale) },
  ].filter((one): one is { key: string; label: string; value: string } => one !== undefined);

  const hasFacts = dayFacts.length > 0 || (facts !== undefined && facts !== null && facts !== false);
  return (
    <div className="dsh-invest-market-etf-hero">
      <div className="dsh-invest-market-etf-hero-top">
        <div className={`dsh-invest-instrument-price ${toneClass(tone)}`}>
          <strong>{price === undefined ? '—' : formatEtfPrice(price, locale)}</strong>
          <span>{changePct === undefined ? '—' : formatPct(changePct)}</span>
          {change === undefined ? null : (
            <em className="dsh-invest-market-etf-hero-change">{changeText(change)}</em>
          )}
        </div>
        <div className="dsh-invest-market-etf-hero-tags">
          {exchange === undefined ? null : (
            <span className="dsh-invest-market-etf-tag">{exchangeLabel(t, exchange)}</span>
          )}
          <span className="dsh-invest-market-etf-tag">{t('etf.detail.kind')}</span>
          <NavInfo code={code} price={price} data={data} locale={locale} t={t} />
        </div>
      </div>
      {range === undefined ? null : (
        <div
          className={`dsh-invest-market-etf-range ${toneClass(tone)}`}
          role="img"
          aria-label={t('etf.detail.rangeLabel', {
            low: formatEtfPrice(range.low, locale),
            high: formatEtfPrice(range.high, locale),
            price: formatEtfPrice(range.price, locale),
          })}
        >
          <span className="dsh-invest-market-etf-range-label">{t('etf.detail.range')}</span>
          <span className="dsh-invest-market-etf-range-track" aria-hidden="true">
            <span
              className="dsh-invest-market-etf-range-fill"
              style={{ width: `${positionOf(range.price, range.low, range.high) * 100}%` }}
            />
            <span
              className="dsh-invest-market-etf-range-dot"
              style={{ left: `${positionOf(range.price, range.low, range.high) * 100}%` }}
            />
          </span>
          <span className="dsh-invest-market-etf-range-ends" aria-hidden="true">
            <span>{formatEtfPrice(range.low, locale)}</span>
            <span>{formatEtfPrice(range.high, locale)}</span>
          </span>
        </div>
      )}
      {hasFacts ? (
        <dl className="dsh-invest-instrument-facts dsh-invest-market-etf-hero-facts">
          {dayFacts.map((fact) => (
            <div className="dsh-invest-instrument-fact" key={fact.key}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
          {facts}
        </dl>
      ) : null}
    </div>
  );
}
