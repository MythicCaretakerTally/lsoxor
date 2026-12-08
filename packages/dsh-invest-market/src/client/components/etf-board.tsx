// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * ETF 行情板：一张带涨跌宽度条与榜单切换的场内基金行情表。
 *
 * 为什么不复用通用的 `Card` + `Row`：那一套是「一格里一列名次」的形状，三张榜单
 * 并排时在 640px 的面板里会被容器查询压成一列，三个 10 行列表竖着叠出两千多像素，
 * 而且每行右侧的涨跌药丸与成交额各占一行，横向对不齐。
 *
 * 这里的形状是**一张行情板**：
 *  · 顶部是这张板的读数（前 10 合计成交额 / 涨跌分布 / 领涨领跌）；
 *  · 窄栏只画当前榜单，用分段控件切换，一次只看 10 行；
 *  · 宽栏（≥940px）自动铺成三列，恢复「三张榜并排比较」的读法；
 *  · 每行是同一套四列网格（名次 / 基金 / 涨跌 / 成交额），表头与数字列共用列宽，
 *    所以数字是对齐的，不是各自右浮动。
 *
 * @module dsh-invest-market/client/components/etf-board
 */

import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { formatAmount, formatEtfPrice, formatPct, toneOf, type Tone } from '../format.ts';
import type { Translate } from '../i18n.ts';
import type { DatasetState } from '../use-dataset.ts';
import type { EtfQuoteRow, EtfQuotesPayload } from '../market-data.ts';
import {
  Chip,
  EmptyState,
  SectionBody,
  SkeletonRows,
  dataChip,
  listOf,
  retryActionOf,
  toneClass,
} from './modules/shared.tsx';

/** 三张榜单的稳定 id。 */
export type EtfLaneId = 'amount' | 'gainers' | 'losers';

/** 一张榜单的输入。 */
export interface EtfLaneSpec {
  readonly id: EtfLaneId;
  /** 行容器上的 `data-module`（e2e 与模块样式用它定位）。 */
  readonly module: string;
  readonly title: string;
  readonly state: DatasetState<EtfQuotesPayload>;
}

/** 榜单的方向：成交额是中性，涨跌幅榜带方向。 */
function laneTone(id: EtfLaneId): Tone {
  return id === 'gainers' ? 'up' : id === 'losers' ? 'down' : 'flat';
}

/** 已就绪的榜单行；其它状态按空处理。 */
function rowsOf(state: DatasetState<EtfQuotesPayload>): readonly EtfQuoteRow[] {
  return state.status === 'ready' ? listOf(state.value.rows) : [];
}

/** 一行。 */
function EtfRow(props: {
  readonly row: EtfQuoteRow;
  readonly rank: number;
  readonly locale: string;
  readonly t: Translate;
  readonly onOpen?: (row: EtfQuoteRow) => void;
}): ReactNode {
  const { row, rank, locale, t, onOpen } = props;
  const tone = toneOf(row.changePct);
  const clickable = onOpen !== undefined;
  return (
    <li
      className={`dsh-invest-market-etf-row${clickable ? ' is-clickable' : ''}`}
      data-rank={rank === 1 ? '1' : undefined}
      {...(clickable
        ? {
          role: 'button',
          tabIndex: 0,
          'aria-label': t('instrument.open', { name: row.name }),
          onClick: () => { onOpen(row); },
          onKeyDown: (event: KeyboardEvent<HTMLLIElement>) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            onOpen(row);
          },
        }
        : {})}
    >
      <span className="dsh-invest-market-etf-rank" aria-hidden="true">{String(rank).padStart(2, '0')}</span>
      <span className="dsh-invest-market-etf-fund">
        <span className="dsh-invest-market-etf-name" title={row.name}>{row.name}</span>
        <span className="dsh-invest-market-etf-meta">
          <span className="dsh-invest-market-code">{row.code}</span>
          <span className="dsh-invest-market-etf-price">{formatEtfPrice(row.price, locale)}</span>
        </span>
      </span>
      <span className={`dsh-invest-market-etf-change ${toneClass(tone)}`}>{formatPct(row.changePct)}</span>
      <span className="dsh-invest-market-etf-amount">
        {row.amount === undefined ? '' : formatAmount(row.amount, locale)}
      </span>
    </li>
  );
}

/** 表头：与行共用同一套列宽，数字列才能对齐。 */
function LaneColumns({ t }: { t: Translate }): ReactNode {
  return (
    <div className="dsh-invest-market-etf-columns" aria-hidden="true">
      <span />
      <span>{t('etf.column.fund')}</span>
      <span>{t('etf.column.change')}</span>
      <span>{t('etf.column.turnover')}</span>
    </div>
  );
}

/** 一张榜单（表头 + 行 / 数据态）。 */
function Lane(props: {
  readonly lane: EtfLaneSpec;
  readonly active: boolean;
  readonly locale: string;
  readonly t: Translate;
  readonly onOpen?: (row: EtfQuoteRow) => void;
}): ReactNode {
  const { lane, active, locale, t, onOpen } = props;
  const tone = laneTone(lane.id);
  const chip = dataChip(t, lane.state, locale);
  const retry = retryActionOf(t, lane.state);
  return (
    <section
      className="dsh-invest-market-etf-lane"
      data-lane={lane.id}
      data-module={lane.module}
      data-active={active ? 'true' : 'false'}
      aria-label={lane.title}
    >
      <header className="dsh-invest-market-etf-lane-head">
        <span className={`dsh-invest-market-etf-lane-mark ${toneClass(tone)}`} aria-hidden="true" />
        <h4 className="dsh-invest-market-etf-lane-title">{lane.title}</h4>
        <span className="dsh-invest-market-etf-lane-tools">
          {chip === undefined ? null : <Chip spec={chip} />}
          {retry === undefined ? null : (
            <button type="button" className="dsh-invest-market-chip is-action" onClick={retry.onClick}>
              {retry.label}
            </button>
          )}
        </span>
      </header>
      <LaneColumns t={t} />
      <SectionBody
        state={lane.state}
        t={t}
        closed={false}
        skeleton={<SkeletonRows rows={6} />}
      >
        {(value) => {
          const rows = listOf(value.rows);
          if (rows.length === 0) return <EmptyState t={t} closed={false} />;
          return (
            <ol className="dsh-invest-market-etf-rows">
              {rows.map((row, index) => (
                <EtfRow
                  key={row.code}
                  row={row}
                  rank={index + 1}
                  locale={locale}
                  t={t}
                  {...(onOpen === undefined ? {} : { onOpen })}
                />
              ))}
            </ol>
          );
        }}
      </SectionBody>
    </section>
  );
}

/** 顶部读数：前 10 合计成交额、涨跌分布、领涨领跌。 */
function BoardSummary(props: {
  readonly lanes: readonly EtfLaneSpec[];
  readonly locale: string;
  readonly t: Translate;
}): ReactNode {
  const { lanes, locale, t } = props;
  const laneState = (id: EtfLaneId): DatasetState<EtfQuotesPayload> | undefined =>
    lanes.find((lane) => lane.id === id)?.state;
  const amountState = laneState('amount');
  const gainersState = laneState('gainers');
  const losersState = laneState('losers');
  const amountRows = amountState === undefined ? [] : rowsOf(amountState);
  const gainers = gainersState === undefined ? [] : rowsOf(gainersState);
  const losers = losersState === undefined ? [] : rowsOf(losersState);
  const leader = gainers[0];
  const laggard = losers[0];
  const total = amountRows.reduce((sum, row) => sum + (row.amount ?? 0), 0);
  let up = 0;
  let down = 0;
  let flat = 0;
  for (const row of amountRows) {
    const tone = toneOf(row.changePct);
    if (tone === 'up') up += 1;
    else if (tone === 'down') down += 1;
    else flat += 1;
  }
  const counted = up + down + flat;
  if (counted === 0 && leader === undefined && laggard === undefined) return null;
  const cells = (counted > 0 ? 2 : 0) + (leader === undefined && laggard === undefined ? 0 : 1);
  return (
    <div
      className="dsh-invest-market-etf-summary"
      data-cells={String(cells)}
      aria-label={t('etf.summary.label')}
    >
      {counted > 0 ? (
        <div className="dsh-invest-market-etf-summary-cell">
          <span className="dsh-invest-market-etf-summary-label">{t('etf.summary.turnover')}</span>
          <strong className="dsh-invest-market-etf-summary-value">{formatAmount(total, locale)}</strong>
          <span className="dsh-invest-market-etf-summary-caption">
            {t('etf.summary.turnoverHint', { count: counted })}
          </span>
        </div>
      ) : null}
      {counted > 0 ? (
        <div className="dsh-invest-market-etf-summary-cell">
          <span className="dsh-invest-market-etf-summary-label">{t('etf.summary.breadth')}</span>
          <span className="dsh-invest-market-etf-summary-counts">
            <strong className="is-up">{t('etf.summary.up', { count: up })}</strong>
            <strong className="is-down">{t('etf.summary.down', { count: down })}</strong>
            {flat === 0 ? null : <span className="is-flat">{t('etf.summary.flat', { count: flat })}</span>}
          </span>
          <span className="dsh-invest-market-etf-breadth" aria-hidden="true">
            <span className="is-up" style={{ flexGrow: up }} />
            <span className="is-flat" style={{ flexGrow: flat }} />
            <span className="is-down" style={{ flexGrow: down }} />
          </span>
        </div>
      ) : null}
      {leader === undefined && laggard === undefined ? null : (
        <div className="dsh-invest-market-etf-summary-cell is-movers">
          <span className="dsh-invest-market-etf-summary-label">{t('etf.summary.movers')}</span>
          {leader === undefined ? null : (
            <span className={`dsh-invest-market-etf-mover ${toneClass(toneOf(leader.changePct))}`}>
              <span className="dsh-invest-market-etf-mover-tag">{t('etf.summary.leader')}</span>
              <span className="dsh-invest-market-etf-mover-name" title={leader.name}>{leader.name}</span>
              <strong>{formatPct(leader.changePct)}</strong>
            </span>
          )}
          {laggard === undefined ? null : (
            <span className={`dsh-invest-market-etf-mover ${toneClass(toneOf(laggard.changePct))}`}>
              <span className="dsh-invest-market-etf-mover-tag">{t('etf.summary.laggard')}</span>
              <span className="dsh-invest-market-etf-mover-name" title={laggard.name}>{laggard.name}</span>
              <strong>{formatPct(laggard.changePct)}</strong>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * ETF 行情板。
 * @param props - 三张榜单、语言面与打开动作。
 * @returns 行情板。
 */
export function EtfBoard(props: {
  readonly lanes: readonly EtfLaneSpec[];
  readonly locale: string;
  readonly t: Translate;
  readonly onOpen?: (row: EtfQuoteRow) => void;
}): ReactNode {
  const { lanes, locale, t, onOpen } = props;
  const [activeId, setActiveId] = useState<EtfLaneId | undefined>(undefined);
  if (lanes.length === 0) return null;
  const active = lanes.find((lane) => lane.id === activeId) ?? lanes[0]!;
  return (
    <div className="dsh-invest-market-etf-board">
      <BoardSummary lanes={lanes} locale={locale} t={t} />
      {lanes.length < 2 ? null : (
        <div
          className="dsh-invest-market-segments dsh-invest-market-etf-switch"
          role="group"
          aria-label={t('etf.board.view')}
        >
          {lanes.map((lane) => (
            <button
              key={lane.id}
              type="button"
              className="dsh-invest-market-segment"
              aria-pressed={lane.id === active.id ? 'true' : 'false'}
              onClick={() => { setActiveId(lane.id); }}
            >
              {lane.title}
            </button>
          ))}
        </div>
      )}
      <div className="dsh-invest-market-etf-lanes" data-lanes={String(lanes.length)}>
        {lanes.map((lane) => (
          <Lane
            key={lane.id}
            lane={lane}
            active={lane.id === active.id}
            locale={locale}
            t={t}
            {...(onOpen === undefined ? {} : { onOpen })}
          />
        ))}
      </div>
    </div>
  );
}
