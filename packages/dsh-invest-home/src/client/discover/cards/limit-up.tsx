// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 涨停聚焦卡与详情。
 *
 * 卡片是「总数 + 5 行」:涨停数是当日涨停池的规模(`count`,可能大于本次返回的行数),
 * 每行画名称 / 连板 / 首封时间 / 原因。详情画完整涨停池,并补上代码、价格与涨跌幅。
 * 可选字段缺失时显示占位符 —— 连板数/封板时间不是每只涨停股都有。
 *
 * @module dsh-invest-home/client/discover/cards/limit-up
 */

import type { ReactElement } from 'react';
import type { HomeCardProps } from '../../../shared/cards.ts';
import type { HomeCardDetailProps } from '../detail-props.ts';
import type { QuoteBatchState, UseQuoteBatch } from 'dsh-invest/client/service';
import { quoteOfRow, quoteTargetOf, rowTargetOf, type RowTarget } from './row-target.ts';
import {
  CardBody,
  DASH,
  formatPct,
  formatPrice,
  numberOf,
  rowsOf,
  stateBlock,
  textOf,
  toneClass,
  translator,
  type Translate,
} from './common.tsx';

/** 卡片最多画 5 行。 */
const CARD_ROWS = 5;

/** 详情最多画 100 行(与 dataset 的 limit 上限一致)。 */
const DETAIL_ROWS = 100;

/** 校验后的一行。 */
interface LimitUpRow {
  readonly ticker: string;
  readonly target: RowTarget;
  readonly name: string;
  readonly price: number;
  readonly changePct: number;
  readonly streak?: number;
  readonly time?: string;
  readonly reason?: string;
}

/** 校验后的载荷。 */
interface LimitUpView {
  readonly count: number;
  readonly rows: readonly LimitUpRow[];
}

/**
 * 把 `ready.value` 收窄成「总数 + 行」。
 * @param value - dataset 载荷。
 * @returns 可用载荷;形状不对时 undefined。
 */
function limitUpOf(value: unknown): LimitUpView | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const rawRows = rowsOf(value);
  if (rawRows === undefined) return undefined;
  const rows: LimitUpRow[] = [];
  for (const row of rawRows) {
    const ticker = textOf(row['ticker']);
    const name = textOf(row['name']);
    const price = numberOf(row['price']);
    const changePct = numberOf(row['changePct']);
    if (ticker === undefined || name === undefined) continue;
    if (price === undefined || changePct === undefined) continue;
    const streak = numberOf(row['streak']);
    const time = textOf(row['time']);
    const reason = textOf(row['reason']);
    rows.push({
      ticker,
      target: rowTargetOf(row, ticker),
      name,
      price,
      changePct,
      ...(streak === undefined ? {} : { streak }),
      ...(time === undefined ? {} : { time }),
      ...(reason === undefined ? {} : { reason }),
    });
  }
  // `count` 是池子的规模;缺它时退回本次行数,而不是显示 0。
  const count = numberOf((value as { count?: unknown }).count) ?? rows.length;
  return { count, rows };
}

/** 涨停总数。 */
function CountLine(props: { readonly count: number; readonly t: Translate }): ReactElement {
  return (
    <div className="dsh-invest-home-cards-count">
      <span className="dsh-invest-home-cards-count-label">{props.t('card.limitUp.count')}</span>
      <span className="dsh-invest-home-cards-count-value">{props.t('card.limitUp.countValue', { count: props.count })}</span>
    </div>
  );
}

/** 连板数;1 板就是首板(不是「1 连板」),缺失时占位。 */
function streakText(t: Translate, streak: number | undefined): string {
  if (streak === undefined) return DASH;
  if (streak <= 1) return t('card.limitUp.firstBoard');
  return t('card.limitUp.streakValue', { count: streak });
}

/** 卡片里的一列(5 行):先给梯队,再给逐只的首封与原因。 */
function LimitUpTable(props: {
  readonly rows: readonly LimitUpRow[];
  readonly t: Translate;
  readonly quotes?: QuoteBatchState;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const { t } = props;
  const ladder = new Map<number, number>();
  for (const row of props.rows) {
    const step = row.streak === undefined || row.streak < 1 ? 1 : row.streak;
    ladder.set(step, (ladder.get(step) ?? 0) + 1);
  }
  const steps = [...ladder.entries()].sort((left, right) => right[0] - left[0]);
  return (
    <>
      <div className="dsh-invest-home-cards-limitup-ladder" data-limit-up-ladder>
        {steps.map(([step, count]) => (
          <span key={step} className="dsh-invest-home-cards-limitup-chip" data-streak={step}>
            <span className="dsh-invest-home-cards-limitup-chip-label">
              {step <= 1 ? t('card.limitUp.firstBoard') : t('card.limitUp.streakValue', { count: step })}
            </span>
            <span className="dsh-invest-home-cards-limitup-chip-count">{count}</span>
          </span>
        ))}
      </div>
      <div className="dsh-invest-home-cards-limitup-list">
        {props.rows.map((row, index) => {
          const quote = quoteOfRow(props.quotes, row.target);
          const price = quote?.price ?? row.price;
          const changePct = quote?.pct ?? row.changePct;
          return (
            <button
              key={row.ticker}
              type="button"
              className="dsh-invest-home-cards-limitup-row"
              data-card-interactive="true"
              data-limit-up-ticker={row.ticker}
              data-rank={index + 1}
              onClick={() => { props.openInstrument(row.target, undefined, row.name); }}
            >
              <span className="dsh-invest-home-cards-limitup-name" title={row.name}>
                <span>{row.name}</span>
                <span className="dsh-invest-home-cards-limitup-meta">
                  {formatPrice(price)} · {formatPct(changePct)}
                </span>
              </span>
              <span className="dsh-invest-home-cards-limitup-streak">{streakText(t, row.streak)}</span>
              <span className="dsh-invest-home-cards-limitup-time">{row.time ?? DASH}</span>
              <span className="dsh-invest-home-cards-limitup-reason" title={row.reason ?? DASH}>{row.reason ?? DASH}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

/** 带页面级组合订阅的行；同页其它卡要同一只票时由 NeedBus 合并。 */
function LimitUpWithQuotes({
  rows, t, active, useQuoteBatch, openInstrument,
}: {
  readonly rows: readonly LimitUpRow[];
  readonly t: Translate;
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
    <LimitUpTable
      rows={rows}
      t={t}
      quotes={quotes}
      openInstrument={openInstrument}
    />
  );
}

/** 详情里的一列(完整池子)。 */
function LimitUpDetailTable(props: {
  readonly rows: readonly LimitUpRow[];
  readonly t: Translate;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const { t } = props;
  return (
    <div className="dsh-invest-home-cards-table" data-table="limit-up-detail">
      <div className="dsh-invest-home-cards-head dsh-invest-home-cards-row-limit-up-detail">
        <span>{t('card.limitUp.name')}</span>
        <span className="dsh-invest-home-cards-num">{t('card.limitUp.price')}</span>
        <span className="dsh-invest-home-cards-num">{t('card.limitUp.change')}</span>
        <span className="dsh-invest-home-cards-num">{t('card.limitUp.streak')}</span>
        <span className="dsh-invest-home-cards-num">{t('card.limitUp.time')}</span>
        <span>{t('card.limitUp.reason')}</span>
      </div>
      {props.rows.map((row, index) => (
        <button
          key={row.ticker}
          type="button"
          className="dsh-invest-home-cards-row dsh-invest-home-cards-row-limit-up-detail"
          data-card-interactive="true"
          data-limit-up-ticker={row.ticker}
          data-rank={index + 1}
          onClick={() => { props.openInstrument(row.target, undefined, row.name); }}
        >
          <span className="dsh-invest-home-cards-name" title={row.name}>
            {row.name}
            <span className="dsh-invest-home-cards-ticker">{row.ticker}</span>
          </span>
          <span className="dsh-invest-home-cards-num">{formatPrice(row.price)}</span>
          <span className={`dsh-invest-home-cards-num dsh-invest-home-cards-pct ${toneClass(row.changePct)}`}>{formatPct(row.changePct)}</span>
          <span className={`dsh-invest-home-cards-num dsh-invest-home-cards-streak${row.streak !== undefined && row.streak > 1 ? '' : ' is-single'}`}>
            {streakText(t, row.streak)}
          </span>
          <span className="dsh-invest-home-cards-num">{row.time ?? DASH}</span>
          <span className="dsh-invest-home-cards-reason" title={row.reason ?? DASH}>{row.reason ?? DASH}</span>
        </button>
      ))}
    </div>
  );
}

/** 卡片 body。 */
export function LimitUpCard({ useQuoteBatch, ...props }: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-cards-card" data-home-card="limit-up">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const payload = limitUpOf(value);
          if (payload === undefined || payload.rows.length === 0) return stateBlock(t, 'card.empty');
          const rows = payload.rows.slice(0, CARD_ROWS);
          return (
            <>
              <CountLine count={payload.count} t={t} />
              {useQuoteBatch === undefined
                ? <LimitUpTable rows={rows} t={t} openInstrument={props.openInstrument} />
                : (
                  <LimitUpWithQuotes
                    rows={rows}
                    t={t}
                    active={props.active}
                    useQuoteBatch={useQuoteBatch}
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

/** 详情 body。 */
export function LimitUpDetail(props: HomeCardDetailProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-cards-detail" data-home-card-detail="limit-up">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const payload = limitUpOf(value);
          if (payload === undefined || payload.rows.length === 0) return stateBlock(t, 'card.empty');
          return (
            <>
              <p className="dsh-invest-home-cards-caption">{t('card.detail.limitUp')}</p>
              <CountLine count={payload.count} t={t} />
              <LimitUpDetailTable
                rows={payload.rows.slice(0, DETAIL_ROWS)}
                t={t}
                openInstrument={props.openInstrument}
              />
            </>
          );
        }}
      />
    </div>
  );
}
