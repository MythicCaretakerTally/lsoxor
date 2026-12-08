/**
 * 暗盘资金卡与详情。
 *
 * 卡片画 6 行主力净流入榜（名称+代码 / 涨跌幅 / 主力净流入 / 主力净占比），行点击
 * 进标的详情，整卡点击交给首页外框（本组件不为整卡挂 onClick），底部的「查看更多」
 * 是同一个详情入口。卡片与详情共用一张表：表头与数据行用 subgrid 共享列宽，所以
 * 列是对齐的；详情多出排名与价格，代码仍压在名称下面，不单占一列。
 *
 * 载荷来自 `eastmoney:capital-flow`，解析规则只在 `flowsOf` 一处：缺任一必需数值
 * 字段的行丢掉，而不是用 0 顶替 —— 那会把「没有这一格」画成「净流入是 0」。
 *
 * @module dsh-invest-home/client/discover/cards/capital-flow
 */

import type { ReactElement } from 'react';
import type { HomeCardProps } from '../../../shared/cards.ts';
import type { HomeCardDetailProps } from '../detail-props.ts';
import { rowTargetOf, type RowTarget } from './row-target.ts';
import {
  CardBody,
  formatPct,
  formatPrice,
  formatSignedAmount,
  numberOf,
  rowsOf,
  stateBlock,
  textOf,
  toneClass,
  translator,
} from './common.tsx';

/** 卡片最多画 6 行;再多留给详情。 */
const CARD_ROWS = 6;

/** 详情最多画 100 行(与 dataset 的 limit 上限一致)。 */
const DETAIL_ROWS = 100;

/** 校验后的一行。 */
interface FlowRow {
  readonly ticker: string;
  readonly target: RowTarget;
  readonly name: string;
  readonly price: number;
  readonly changePct: number;
  readonly mainNet: number;
  readonly mainPct: number;
  /** 这一行用的是主力口径还是全单净额口径；表头按它选标签。 */
  readonly basis: 'main' | 'net';
}

/**
 * 把 `ready.value` 收窄成资金榜行。
 * @param value - dataset 载荷。
 * @returns 可用行;形状不对时 undefined。
 */
function flowsOf(value: unknown): readonly FlowRow[] | undefined {
  const rows = rowsOf(value);
  if (rows === undefined) return undefined;
  const parsed: FlowRow[] = [];
  for (const row of rows) {
    const ticker = textOf(row['ticker']);
    const name = textOf(row['name']);
    const price = numberOf(row['price']);
    const changePct = numberOf(row['changePct']);
    if (ticker === undefined || name === undefined) continue;
    if (price === undefined || changePct === undefined) continue;
    const mainNet = numberOf(row['mainNet']);
    const mainPct = numberOf(row['mainPct']);
    const netAmount = numberOf(row['netAmount']);
    const netPct = numberOf(row['netPct']);
    if (mainNet !== undefined && mainPct !== undefined) {
      parsed.push({ ticker, target: rowTargetOf(row, ticker), name, price, changePct, mainNet, mainPct, basis: 'main' });
    } else if (netAmount !== undefined && netPct !== undefined) {
      parsed.push({ ticker, target: rowTargetOf(row, ticker), name, price, changePct, mainNet: netAmount, mainPct: netPct, basis: 'net' });
    }
  }
  return parsed;
}

/** 一列资金榜。 */
function FlowTable(props: {
  readonly rows: readonly FlowRow[];
  readonly locale?: string;
  readonly detail: boolean;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const t = translator(props.locale);
  const detail = props.detail;
  const basis = props.rows[0]?.basis ?? 'main';
  const rowClass = detail
    ? 'dsh-invest-home-cards-row-capital-flow-detail'
    : 'dsh-invest-home-cards-row-capital-flow';
  return (
    <div className="dsh-invest-home-cards-table" data-table={detail ? 'capital-flow-detail' : 'capital-flow'}>
      <div className={`dsh-invest-home-cards-head ${rowClass}`}>
        {detail ? <span className="dsh-invest-home-cards-rank">{t('card.stocks.rank')}</span> : null}
        <span>{t('card.stocks.name')}</span>
        {detail ? <span className="dsh-invest-home-cards-num">{t('card.stocks.price')}</span> : null}
        <span className="dsh-invest-home-cards-num">{t('card.stocks.change')}</span>
        <span className="dsh-invest-home-cards-num">{basis === 'main' ? t('card.flow.mainNet') : t('card.flow.netAmount')}</span>
        <span className="dsh-invest-home-cards-num">{basis === 'main' ? t('card.flow.mainPct') : t('card.flow.netPct')}</span>
      </div>
      {props.rows.map((row, index) => (
        <button
          key={row.ticker}
          type="button"
          className={`dsh-invest-home-cards-row ${rowClass}`}
          data-card-interactive="true"
          data-capital-flow-ticker={row.ticker}
          data-rank={index + 1}
          onClick={() => { props.openInstrument(row.target, undefined, row.name); }}
        >
          {detail ? <span className="dsh-invest-home-cards-rank">{index + 1}</span> : null}
          <span className="dsh-invest-home-cards-name" title={row.name}>
            {row.name}
            <span className="dsh-invest-home-cards-ticker">{row.ticker}</span>
          </span>
          {detail ? <span className="dsh-invest-home-cards-num">{formatPrice(row.price)}</span> : null}
          <span className={`dsh-invest-home-cards-num dsh-invest-home-cards-pct ${toneClass(row.changePct)}`}>{formatPct(row.changePct)}</span>
          <span className={`dsh-invest-home-cards-num ${toneClass(row.mainNet)}`}>
            {formatSignedAmount(row.mainNet, props.locale)}
          </span>
          <span className={`dsh-invest-home-cards-num ${toneClass(row.mainPct)}`}>{formatPct(row.mainPct)}</span>
        </button>
      ))}
    </div>
  );
}

/** 卡片 body:主力净流入表 + 「查看更多」;整卡点击仍走首页外框。 */
export function CapitalFlowCard(props: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-cards-card" data-home-card="capital-flow">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const all = flowsOf(value);
          if (all === undefined || all.length === 0) return stateBlock(t, 'card.empty');
          const rows = all.slice(0, CARD_ROWS);
          const inflow = rows.reduce((sum, row) => sum + Math.max(0, row.mainNet), 0);
          const outflow = rows.reduce((sum, row) => sum + Math.min(0, row.mainNet), 0);
          return (
            <>
              <div className="dsh-invest-home-cards-flow-summary">
                <span className="dsh-invest-home-cards-up">
                  {t('card.flow.summary.in', { amount: formatSignedAmount(inflow, props.locale) })}
                </span>
                <span className="dsh-invest-home-cards-down">
                  {t('card.flow.summary.out', { amount: formatSignedAmount(outflow, props.locale) })}
                </span>
              </div>
              <FlowTable
                rows={rows}
                locale={props.locale}
                detail={false}
                openInstrument={props.openInstrument}
              />
              {/* 没有更多行就不给入口:点开一页同长的列表不是入口。 */}
              {all.length > rows.length ? (
                <button
                  type="button"
                  className="dsh-invest-home-cards-flow-more"
                  data-card-interactive="true"
                  data-capital-flow-more="true"
                  onClick={props.open}
                >
                  {t('card.flow.more')}
                  <span className="dsh-invest-home-cards-flow-more-arrow" aria-hidden="true">›</span>
                </button>
              ) : null}
            </>
          );
        }}
      />
    </div>
  );
}

/** 详情 body;`DetailStack` 已经画了返回按钮与标题。 */
export function CapitalFlowDetail(props: HomeCardDetailProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-cards-detail" data-home-card-detail="capital-flow">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const rows = flowsOf(value);
          if (rows === undefined || rows.length === 0) return stateBlock(t, 'card.empty');
          return (
            <>
              <p className="dsh-invest-home-cards-caption">{t('card.detail.capitalFlow')}</p>
              <FlowTable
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
