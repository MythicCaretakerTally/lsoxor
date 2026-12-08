/**
 * 热门股票卡与详情。
 *
 * 卡片画 8–10 行(排名 / 名称+代码 / 价格 / 涨跌幅 / 成交额),行点击进标的详情,
 * 整卡点击交给首页外框(本组件不为整卡挂 onClick)。详情是同一份 dataset 的完整
 * 列表;代码在详情里也压在名称下面 —— 它和名称是同一件事,单占一列只会在宽面板里
 * 留下一段空白,还让「名称 → 代码 → 价格」的扫读多拐一次弯。
 *
 * 载荷来自 `eastmoney:hot-stocks`,解析规则只在 `stocksOf` 一处:缺任一必需数值
 * 字段的行丢掉,而不是用 0 顶替 —— 那会把「没有这一格」画成「价格是 0」。
 *
 * @module dsh-invest-home/client/discover/cards/hot-stocks
 */

import type { ReactElement } from 'react';
import type { HomeCardProps } from '../../../shared/cards.ts';
import type { HomeCardDetailProps } from '../detail-props.ts';
import type { QuoteBatchState, UseQuoteBatch } from 'dsh-invest/client/service';
import { quoteOfRow, quoteTargetOf, rowTargetOf, type RowTarget } from './row-target.ts';
import {
  CardBody,
  formatAmount,
  formatPct,
  formatPrice,
  numberOf,
  rowsOf,
  stateBlock,
  textOf,
  toneClass,
  translator,
} from './common.tsx';

/** 卡片最多画 10 行;再多留给详情。 */
const CARD_ROWS = 10;

/** 详情最多画 100 行(与 dataset 的 limit 上限一致)。 */
const DETAIL_ROWS = 100;

/** 校验后的一行。 */
interface StockRow {
  readonly ticker: string;
  readonly target: RowTarget;
  readonly name: string;
  readonly price: number;
  readonly changePct: number;
  readonly turnover: number;
}

/**
 * 把 `ready.value` 收窄成行;不是 `{rows}` 时返回 undefined。
 * @param value - dataset 载荷。
 * @returns 可用行;形状不对时 undefined。
 */
function stocksOf(value: unknown): readonly StockRow[] | undefined {
  const rows = rowsOf(value);
  if (rows === undefined) return undefined;
  const parsed: StockRow[] = [];
  for (const row of rows) {
    const ticker = textOf(row['ticker']);
    const name = textOf(row['name']);
    const price = numberOf(row['price']);
    const changePct = numberOf(row['changePct']);
    const turnover = numberOf(row['turnover']);
    if (ticker === undefined || name === undefined) continue;
    if (price === undefined || changePct === undefined || turnover === undefined) continue;
    parsed.push({ ticker, target: rowTargetOf(row, ticker), name, price, changePct, turnover });
  }
  return parsed;
}

/** 一列股票。 */
function StocksTable(props: {
  readonly rows: readonly StockRow[];
  readonly locale?: string;
  readonly detail: boolean;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const t = translator(props.locale);
  const detail = props.detail;
  return (
    <div className="dsh-invest-home-cards-table" data-table={detail ? 'stocks-detail' : 'stocks'}>
      <div className={`dsh-invest-home-cards-head ${detail ? 'dsh-invest-home-cards-row-stocks-detail' : 'dsh-invest-home-cards-row-stocks'}`}>
        <span className="dsh-invest-home-cards-rank">{t('card.stocks.rank')}</span>
        <span>{t('card.stocks.name')}</span>
        <span className="dsh-invest-home-cards-num">{t('card.stocks.price')}</span>
        <span className="dsh-invest-home-cards-num">{t('card.stocks.change')}</span>
        <span className={`dsh-invest-home-cards-num ${detail ? '' : 'dsh-invest-home-cards-hide-narrow'}`}>{t('card.stocks.turnover')}</span>
      </div>
      {props.rows.map((row, index) => (
        <button
          key={row.ticker}
          type="button"
          className={`dsh-invest-home-cards-row ${detail ? 'dsh-invest-home-cards-row-stocks-detail' : 'dsh-invest-home-cards-row-stocks'}`}
          data-card-interactive="true"
          data-stock-ticker={row.ticker}
          data-rank={index + 1}
          onClick={() => { props.openInstrument(row.target, undefined, row.name); }}
        >
          <span className="dsh-invest-home-cards-rank">{index + 1}</span>
          <span className="dsh-invest-home-cards-name" title={row.name}>
            {row.name}
            <span className="dsh-invest-home-cards-ticker">{row.ticker}</span>
          </span>
          <span className="dsh-invest-home-cards-num">{formatPrice(row.price)}</span>
          <span className={`dsh-invest-home-cards-num dsh-invest-home-cards-pct ${toneClass(row.changePct)}`}>{formatPct(row.changePct)}</span>
          <span className={`dsh-invest-home-cards-num ${detail ? '' : 'dsh-invest-home-cards-hide-narrow'}`}>
            {formatAmount(row.turnover, props.locale)}
          </span>
        </button>
      ))}
    </div>
  );
}

/** 行渲染:有实时 quote 就用它覆盖 dataset 自带的价格/涨跌。 */
function StockRows(props: {
  readonly rows: readonly StockRow[];
  readonly locale?: string;
  readonly quotes?: QuoteBatchState;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  return (
    <div className="dsh-invest-home-cards-stock-list">
      {props.rows.map((row, index) => {
        const quote = quoteOfRow(props.quotes, row.target);
        const price = quote?.price ?? row.price;
        const changePct = quote?.pct ?? row.changePct;
        return (
          <button
            key={row.ticker}
            type="button"
            className="dsh-invest-home-cards-stock-row"
            data-card-interactive="true"
            data-stock-ticker={row.ticker}
            data-rank={index + 1}
            onClick={() => { props.openInstrument(row.target, undefined, row.name); }}
          >
            <span className="dsh-invest-home-cards-stock-rank">{index + 1}</span>
            <span className="dsh-invest-home-cards-stock-id">
              <span className="dsh-invest-home-cards-stock-name" title={row.name}>{row.name}</span>
              <span className="dsh-invest-home-cards-stock-meta">
                {row.ticker} · {formatAmount(row.turnover, props.locale)}
              </span>
            </span>
            <span className="dsh-invest-home-cards-stock-price">{formatPrice(price)}</span>
            <span className={`dsh-invest-home-cards-stock-pct ${toneClass(changePct)}`}>
              {formatPct(changePct)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 带页面级组合订阅的行;同页其它卡要同一只票时由 NeedBus 合并。 */
function StocksWithQuotes({
  rows, locale, active, useQuoteBatch, openInstrument,
}: {
  readonly rows: readonly StockRow[];
  readonly locale?: string;
  readonly active: boolean;
  readonly useQuoteBatch: UseQuoteBatch;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const quotes = useQuoteBatch(
    rows.flatMap((row) => {
      const target = quoteTargetOf(row.target);
      return target === undefined ? [] : [target];
    }),
    { refreshSec: 5, active },
  );
  return (
    <StockRows
      rows={rows}
      {...(locale === undefined ? {} : { locale })}
      quotes={quotes}
      openInstrument={openInstrument}
    />
  );
}

/** 卡片 body:排名 / 名称+代码 / 价格 / 涨跌幅,单列宽度也放得下。 */
export function HotStocksCard({ useQuoteBatch, ...props }: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-cards-card" data-home-card="hot-stocks">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const all = stocksOf(value);
          if (all === undefined || all.length === 0) return stateBlock(t, 'card.empty');
          const rows = all.slice(0, CARD_ROWS);
          const up = rows.filter((row) => row.changePct > 0).length;
          const down = rows.filter((row) => row.changePct < 0).length;
          const turnover = rows.reduce((sum, row) => sum + row.turnover, 0);
          return (
            <>
              <div className="dsh-invest-home-cards-stock-summary">
                <span className="dsh-invest-home-cards-stock-summary-count">
                  {t('card.stocks.summary.count', { count: rows.length })}
                </span>
                <span className="dsh-invest-home-cards-up">{t('card.stocks.summary.up', { count: up })}</span>
                <span className="dsh-invest-home-cards-down">{t('card.stocks.summary.down', { count: down })}</span>
                <span className="dsh-invest-home-cards-stock-summary-turnover">
                  {t('card.stocks.summary.turnover', { amount: formatAmount(turnover, props.locale) })}
                </span>
              </div>
              {useQuoteBatch === undefined
                ? (
                  <StockRows
                    rows={rows}
                    {...(props.locale === undefined ? {} : { locale: props.locale })}
                    openInstrument={props.openInstrument}
                  />
                )
                : (
                  <StocksWithQuotes
                    rows={rows}
                    active={props.active}
                    useQuoteBatch={useQuoteBatch}
                    {...(props.locale === undefined ? {} : { locale: props.locale })}
                    openInstrument={props.openInstrument}
                  />
                )}
            </>
          );
        }}
      />
    </div>
  );
}

/** 详情 body;`DetailStack` 已经画了返回按钮与标题。 */
export function HotStocksDetail(props: HomeCardDetailProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-cards-detail" data-home-card-detail="hot-stocks">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const rows = stocksOf(value);
          if (rows === undefined || rows.length === 0) return stateBlock(t, 'card.empty');
          return (
            <>
              <p className="dsh-invest-home-cards-caption">{t('card.detail.stocks')}</p>
              <StocksTable
                rows={rows.slice(0, DETAIL_ROWS)}
                locale={props.locale}
                detail
                openInstrument={props.openInstrument}
              />
            </>
          );
        }}
      />
    </div>
  );
}
