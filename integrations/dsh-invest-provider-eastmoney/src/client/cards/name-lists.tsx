/**
 * 三张名单卡：风险警示、解禁日历、全市场龙虎榜。
 *
 * 三张卡都是「风险台账」:摘要行给总数与口径,每一行把名称/代码与一个要在
 * 扫读时抓住的信号放在一起 —— 风险警示看涨跌幅(顶到涨跌停时加一枚状态章),
 * 解禁日历看日期块、离解禁还有几天与占总股本比例,龙虎榜看净买入。
 *
 * 卡片外层的 `.dsh-invest-eastmoney-card` 不是装饰:主题变量与容器查询都以它
 * 为根,缺了它卡片会退到硬编码颜色、窄宽度也不会切列。
 *
 * @module dsh-invest-provider-eastmoney/client/cards/name-lists
 */

import type { ReactElement } from 'react';
import type { HomeCardDetailProps, HomeCardProps } from 'dsh-invest-home/client/service';
import {
  CardBody,
  DASH,
  formatAmount,
  formatPct,
  numberOf,
  rowsOf,
  stateBlock,
  textOf,
  toneClass,
  translator,
} from './common.tsx';
import { instrumentTargetOf, type InstrumentRowTarget } from '../../shared/descriptor.ts';
import { CARD_ROWS, CountLine, DETAIL_ROWS, ListTable, type ListRow } from './list-body.tsx';
import {
  DateTile,
  datePartsOf,
  daysBetween,
  LedgerSummary,
  limitMoveOf,
  shanghaiToday,
  Stamp,
} from './ledger.tsx';

/* ── 风险警示 ───────────────────────────────────────────── */

interface StRiskEntry {
  readonly ticker: string;
  readonly target: InstrumentRowTarget;
  readonly name: string;
  readonly price?: number;
  readonly changePct?: number;
}

/** 收窄 `eastmoney:st-risk` 的载荷；形状不对时 undefined（按空态画）。 */
function stRiskOf(value: unknown): { count: number; rows: readonly StRiskEntry[] } | undefined {
  const rawRows = rowsOf(value);
  if (rawRows === undefined) return undefined;
  const count = numberOf((value as { count?: unknown }).count) ?? rawRows.length;
  const rows: StRiskEntry[] = [];
  for (const raw of rawRows) {
    const ticker = textOf(raw['ticker']);
    const name = textOf(raw['name']);
    if (ticker === undefined || name === undefined) continue;
    const price = numberOf(raw['price']);
    const changePct = numberOf(raw['changePct']);
    rows.push({
      ticker,
      target: instrumentTargetOf(ticker),
      name,
      ...(price === undefined ? {} : { price }),
      ...(changePct === undefined ? {} : { changePct }),
    });
  }
  return { count, rows };
}

/** 详情仍用表格:完整名单要的是逐列比较,不是卡片里的扫读。 */
function stRiskDetailRows(rows: readonly StRiskEntry[]): ListRow[] {
  return rows.map((row) => ({
    key: row.ticker,
    ticker: row.ticker,
    target: row.target,
    title: row.name,
    ...(row.price === undefined ? {} : { meta: row.price.toFixed(2) }),
    cells: [row.changePct === undefined ? DASH : formatPct(row.changePct)],
    tones: [row.changePct === undefined ? '' : toneClass(row.changePct)],
  }));
}

/** 风险警示的一行:名称/代码/价 + 涨跌幅,顶到涨跌停时加状态章。 */
function StRiskLine(props: {
  readonly row: StRiskEntry;
  readonly locale?: string;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const t = translator(props.locale);
  const { row } = props;
  const move = limitMoveOf(row.ticker, row.changePct);
  const meta = row.price === undefined ? row.ticker : `${row.ticker} · ${row.price.toFixed(2)}`;
  return (
    <button
      type="button"
      className="dsh-invest-eastmoney-ledger-row"
      data-card-interactive="true"
      data-ticker={row.ticker}
      onClick={() => { props.openInstrument(row.target, undefined, row.name); }}
    >
      <span className="dsh-invest-eastmoney-ledger-identity">
        <span className="dsh-invest-eastmoney-ledger-name-line">
          <span className="dsh-invest-eastmoney-ledger-name" title={row.name}>{row.name}</span>
        </span>
        <span className="dsh-invest-eastmoney-ledger-meta">{meta}</span>
      </span>
      <span className="dsh-invest-eastmoney-ledger-tail">
        {move === 1 ? <Stamp tone="up">{t('stRisk.limitUp')}</Stamp> : null}
        {move === -1 ? <Stamp tone="down">{t('stRisk.limitDown')}</Stamp> : null}
        <span className={`dsh-invest-eastmoney-ledger-value ${row.changePct === undefined ? '' : toneClass(row.changePct)}`}>
          {row.changePct === undefined ? DASH : formatPct(row.changePct)}
        </span>
      </span>
    </button>
  );
}

export function StRiskCard(props: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-eastmoney-card" data-eastmoney-card="st-risk">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const view = stRiskOf(value);
          if (view === undefined || view.rows.length === 0) return stateBlock(t, 'state.empty');
          return (
            <>
              <LedgerSummary count={t('stRisk.unit', { count: view.count })} hint={t('stRisk.scope')} />
              <div className="dsh-invest-eastmoney-ledger-list">
                {view.rows.slice(0, CARD_ROWS).map((row) => (
                  <StRiskLine
                    key={row.ticker}
                    row={row}
                    locale={props.locale}
                    openInstrument={props.openInstrument}
                  />
                ))}
              </div>
            </>
          );
        }}
      />
    </div>
  );
}

export function StRiskDetail(props: HomeCardDetailProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-eastmoney-detail" data-eastmoney-detail="st-risk">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const view = stRiskOf(value);
          if (view === undefined || view.rows.length === 0) return stateBlock(t, 'state.empty');
          return (
            <>
              <CountLine t={t} label={t('stRisk.count')} count={view.count} />
              <ListTable
                rows={stRiskDetailRows(view.rows).slice(0, DETAIL_ROWS)}
                table="st-risk"
                headers={[t('stRisk.name'), t('stRisk.change')]}
                openInstrument={props.openInstrument}
              />
            </>
          );
        }}
      />
    </div>
  );
}

/* ── 解禁日历 ───────────────────────────────────────────── */

interface LockupEntry {
  readonly ticker: string;
  readonly target: InstrumentRowTarget;
  readonly name: string;
  readonly date: string;
  readonly type?: string;
  readonly shares?: number;
  readonly ratioPct?: number;
}

function lockupOf(
  value: unknown,
): { from: string; to: string; count: number; rows: readonly LockupEntry[] } | undefined {
  const rawRows = rowsOf(value);
  if (rawRows === undefined) return undefined;
  const count = numberOf((value as { count?: unknown }).count) ?? rawRows.length;
  const from = textOf((value as { from?: unknown }).from) ?? '';
  const to = textOf((value as { to?: unknown }).to) ?? '';
  const rows: LockupEntry[] = [];
  for (const raw of rawRows) {
    const ticker = textOf(raw['ticker']);
    const name = textOf(raw['name']);
    const date = textOf(raw['date']);
    if (ticker === undefined || name === undefined || date === undefined) continue;
    const shares = numberOf(raw['shares']);
    const ratioPct = numberOf(raw['ratioPct']);
    const type = textOf(raw['type']);
    rows.push({
      ticker,
      target: instrumentTargetOf(ticker),
      name,
      date,
      ...(type === undefined ? {} : { type }),
      ...(shares === undefined ? {} : { shares }),
      ...(ratioPct === undefined ? {} : { ratioPct }),
    });
  }
  return { from, to, count, rows };
}

/** 解禁状态章:只给 7 天内的批次,把「还剩多久」放在名称同一行。 */
function lockupStampOf(t: ReturnType<typeof translator>, date: string): { tone: 'warn' | 'neutral'; text: string } | undefined {
  const days = daysBetween(shanghaiToday(), date);
  if (days === undefined || days < 0 || days > 7) return undefined;
  if (days === 0) return { tone: 'warn', text: t('lockup.today') };
  if (days === 1) return { tone: 'warn', text: t('lockup.tomorrow') };
  return { tone: days <= 3 ? 'warn' : 'neutral', text: t('lockup.soon', { count: days }) };
}

function LockupLine(props: {
  readonly row: LockupEntry;
  readonly locale?: string;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const t = translator(props.locale);
  const { row } = props;
  const stamp = lockupStampOf(t, row.date);
  const meta = [row.ticker, row.type].filter((one): one is string => one !== undefined).join(' · ');
  return (
    <button
      type="button"
      className="dsh-invest-eastmoney-ledger-row is-dated"
      data-card-interactive="true"
      data-ticker={row.ticker}
      onClick={() => { props.openInstrument(row.target, undefined, row.name); }}
    >
      <DateTile date={row.date} />
      <span className="dsh-invest-eastmoney-ledger-identity">
        <span className="dsh-invest-eastmoney-ledger-name-line">
          <span className="dsh-invest-eastmoney-ledger-name" title={row.name}>{row.name}</span>
          {stamp === undefined ? null : <Stamp tone={stamp.tone}>{stamp.text}</Stamp>}
        </span>
        <span className="dsh-invest-eastmoney-ledger-meta" title={meta}>{meta}</span>
      </span>
      <span className="dsh-invest-eastmoney-ledger-metric">
        <span className="dsh-invest-eastmoney-ledger-value">
          {row.ratioPct === undefined ? DASH : `${row.ratioPct.toFixed(2)}%`}
        </span>
        <span className="dsh-invest-eastmoney-ledger-caption">
          {row.shares === undefined ? '' : t('lockup.sharesShort', { amount: formatAmount(row.shares, props.locale) })}
        </span>
      </span>
    </button>
  );
}

export function LockupCard(props: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-eastmoney-card" data-eastmoney-card="lockup">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const view = lockupOf(value);
          if (view === undefined || view.rows.length === 0) return stateBlock(t, 'state.empty');
          const hint = view.from === '' || view.to === ''
            ? undefined
            : t('lockup.window', { from: view.from.slice(5), to: view.to.slice(5) });
          return (
            <>
              <LedgerSummary
                count={t('lockup.unit', { count: view.count })}
                {...(hint === undefined ? {} : { hint })}
              />
              <div className="dsh-invest-eastmoney-ledger-list">
                {view.rows.slice(0, CARD_ROWS).map((row) => (
                  <LockupLine
                    key={`${row.ticker}:${row.date}:${row.type ?? ''}`}
                    row={row}
                    locale={props.locale}
                    openInstrument={props.openInstrument}
                  />
                ))}
              </div>
            </>
          );
        }}
      />
    </div>
  );
}

export function LockupDetail(props: HomeCardDetailProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-eastmoney-detail" data-eastmoney-detail="lockup">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const view = lockupOf(value);
          if (view === undefined || view.rows.length === 0) return stateBlock(t, 'state.empty');
          const rows: ListRow[] = view.rows.map((row) => {
            const parts = datePartsOf(row.date);
            return {
              key: `${row.ticker}:${row.date}:${row.type ?? ''}`,
              ticker: row.ticker,
              target: row.target,
              title: row.name,
              ...(row.type === undefined ? {} : { meta: row.type }),
              cells: [
                parts === undefined ? row.date : `${parts.month}-${parts.day}`,
                row.shares === undefined ? DASH : formatAmount(row.shares, props.locale),
                row.ratioPct === undefined ? DASH : `${row.ratioPct.toFixed(2)}%`,
              ],
            };
          });
          return (
            <>
              <CountLine t={t} label={t('lockup.count')} count={view.count} />
              <ListTable
                rows={rows.slice(0, DETAIL_ROWS)}
                table="lockup"
                headers={[t('lockup.name'), t('lockup.date'), t('lockup.shares'), t('lockup.ratio')]}
                openInstrument={props.openInstrument}
              />
            </>
          );
        }}
      />
    </div>
  );
}

/* ── 全市场龙虎榜 ───────────────────────────────────────── */

interface LhbEntry {
  readonly ticker: string;
  readonly target: InstrumentRowTarget;
  readonly name: string;
  readonly reason: string;
  readonly netBuy: number;
  readonly changePct?: number;
}

function lhbOf(value: unknown): { date: string; count: number; rows: readonly LhbEntry[] } | undefined {
  const rawRows = rowsOf(value);
  if (rawRows === undefined) return undefined;
  const count = numberOf((value as { count?: unknown }).count) ?? rawRows.length;
  const date = textOf((value as { date?: unknown }).date) ?? '';
  const rows: LhbEntry[] = [];
  for (const raw of rawRows) {
    const ticker = textOf(raw['ticker']);
    const name = textOf(raw['name']);
    const reason = textOf(raw['reason']);
    const netBuy = numberOf(raw['netBuy']);
    if (ticker === undefined || name === undefined || reason === undefined || netBuy === undefined) continue;
    const changePct = numberOf(raw['changePct']);
    rows.push({
      ticker,
      target: instrumentTargetOf(ticker),
      name,
      reason,
      netBuy,
      ...(changePct === undefined ? {} : { changePct }),
    });
  }
  return { date, count, rows };
}

/** 龙虎榜的一行:净买入是主信号,当日涨跌幅在下面一行。 */
function LhbLine(props: {
  readonly row: LhbEntry;
  readonly locale?: string;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const t = translator(props.locale);
  const { row } = props;
  const meta = `${row.ticker} · ${row.reason}`;
  return (
    <button
      type="button"
      className="dsh-invest-eastmoney-ledger-row"
      data-card-interactive="true"
      data-ticker={row.ticker}
      onClick={() => { props.openInstrument(row.target, undefined, row.name); }}
    >
      <span className="dsh-invest-eastmoney-ledger-identity">
        <span className="dsh-invest-eastmoney-ledger-name-line">
          <span className="dsh-invest-eastmoney-ledger-name" title={row.name}>{row.name}</span>
        </span>
        <span className="dsh-invest-eastmoney-ledger-meta" title={meta}>{meta}</span>
      </span>
      <span className="dsh-invest-eastmoney-ledger-metric">
        <span className={`dsh-invest-eastmoney-ledger-value ${toneClass(row.netBuy)}`}>
          {formatAmount(row.netBuy, props.locale)}
        </span>
        <span className="dsh-invest-eastmoney-ledger-caption">
          {row.changePct === undefined ? '' : t('lhb.today', { pct: formatPct(row.changePct) })}
        </span>
      </span>
    </button>
  );
}

export function LhbCard(props: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-eastmoney-card" data-eastmoney-card="lhb">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const view = lhbOf(value);
          if (view === undefined || view.rows.length === 0) return stateBlock(t, 'state.empty');
          const hint = view.date === '' ? undefined : t('lhb.session', { date: view.date });
          return (
            <>
              <LedgerSummary
                count={t('lhb.unit', { count: view.count })}
                {...(hint === undefined ? {} : { hint })}
              />
              <div className="dsh-invest-eastmoney-ledger-list">
                {view.rows.slice(0, CARD_ROWS).map((row) => (
                  <LhbLine
                    key={`${row.ticker}:${row.reason}`}
                    row={row}
                    locale={props.locale}
                    openInstrument={props.openInstrument}
                  />
                ))}
              </div>
            </>
          );
        }}
      />
    </div>
  );
}

export function LhbDetail(props: HomeCardDetailProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-eastmoney-detail" data-eastmoney-detail="lhb">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const view = lhbOf(value);
          if (view === undefined || view.rows.length === 0) return stateBlock(t, 'state.empty');
          const rows: ListRow[] = view.rows.map((row) => ({
            key: `${row.ticker}:${row.reason}`,
            ticker: row.ticker,
            target: row.target,
            title: row.name,
            meta: row.reason,
            cells: [
              formatAmount(row.netBuy, props.locale),
              row.changePct === undefined ? DASH : formatPct(row.changePct),
            ],
            tones: [toneClass(row.netBuy), row.changePct === undefined ? '' : toneClass(row.changePct)],
          }));
          return (
            <>
              <div className="dsh-invest-eastmoney-count">
                <span className="dsh-invest-eastmoney-count-label">{t('lhb.date')}</span>
                <span className="dsh-invest-eastmoney-count-value">{view.date}</span>
              </div>
              <CountLine t={t} label={t('lhb.count')} count={view.count} />
              <ListTable
                rows={rows.slice(0, DETAIL_ROWS)}
                table="lhb"
                headers={[t('lhb.name'), t('lhb.netBuy'), t('lhb.change')]}
                openInstrument={props.openInstrument}
              />
            </>
          );
        }}
      />
    </div>
  );
}
