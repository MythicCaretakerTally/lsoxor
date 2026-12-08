/**
 * 指数详情页的报价 facts：今开 / 最高 / 最低 / 昨收 / 成交额。
 *
 * 指数没有 depth section（不是可交易标的），核心的 facts 行会是空的；这里从
 * `market:a-share-indices` 场景补上同样的五格，让指数页与个股页读起来一致。只在
 * `index` 模板、且标的是沪深指数时出现。
 *
 * @module dsh-invest-market/client/detail-tabs/index-facts
 */

import type { ReactNode } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { formatAmount, formatPrice } from '../format.ts';
import { indexCodeOfInstrument } from '../instrument-link.ts';
import { SCENE_A_SHARE_INDICES } from '../../shared/scenes.ts';
import type { LocaleSource } from '../i18n.ts';
import { useLocale } from '../components/modules/shared.tsx';
import type { IndexQuotesPayload } from '../market-data.ts';
import { useDataset } from '../use-dataset.ts';

/**
 * 指数 facts 组件（由 `registerFact` 的 render 返回元素，钩子在这里面跑）。
 * @param props - 详情 context 与数据面。
 * @returns facts 格子；不是指数或数据未到时 null。
 */
export function IndexFacts(props: {
  readonly ctx: DetailContext;
  readonly data: InvestDataApi;
  readonly localeSource: LocaleSource;
}): ReactNode {
  const { ctx, data, localeSource } = props;
  const code = ctx.template === 'index' ? indexCodeOfInstrument(ctx.target) : undefined;
  const { t, locale } = useLocale(localeSource);
  const state = useDataset<IndexQuotesPayload>(data, SCENE_A_SHARE_INDICES, undefined, 0, {
    enabled: code !== undefined,
    scene: true,
  });
  if (code === undefined || state.status !== 'ready') return null;
  const quote = state.value.quotes.find((one) => one.ticker.endsWith(code));
  if (quote === undefined) return null;
  const facts = [
    { key: 'open', label: t('globalQuote.open'), value: formatPrice(quote.open, locale) },
    { key: 'high', label: t('globalQuote.high'), value: formatPrice(quote.high, locale) },
    { key: 'low', label: t('globalQuote.low'), value: formatPrice(quote.low, locale) },
    { key: 'prevClose', label: t('globalQuote.prevClose'), value: formatPrice(quote.previousClose, locale) },
    { key: 'amount', label: t('globalQuote.amount'), value: formatAmount(quote.amount, locale) },
  ];
  return (
    <>
      {facts.map((fact) => (
        <div className="dsh-invest-instrument-fact" key={fact.key}>
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </>
  );
}
