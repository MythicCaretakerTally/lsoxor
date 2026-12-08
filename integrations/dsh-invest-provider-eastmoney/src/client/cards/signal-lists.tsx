// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 四张信号名单卡：重点监控、严重异常波动、新股申购、人气榜。
 *
 * 重点监控 / 异动 / 新股是「时间敏感」的三张:每一行先给什么时候(监控期截止、
 * 统计窗口、申购日),再给那个必须在扫读时抓住的信号(剩几天 / 累计偏离 / 发行价)。
 * 人气榜搬去热榜面后改用「名次徽标 + 涨跌幅」的同一套台账;详情仍是完整表格。
 *
 * @module dsh-invest-provider-eastmoney/client/cards/signal-lists
 */

import type { ReactElement } from 'react';
import type { HomeCardDetailProps, HomeCardProps } from 'dsh-invest-home/client/service';
import {
  ANOMALY_DATASET,
  IPO_DATASET,
  MONITOR_DATASET,
} from '../../shared/datasets.ts';
import { instrumentTargetOf, type InstrumentRowTarget } from '../../shared/descriptor.ts';
import {
  CardBody,
  DASH,
  formatPct,
  numberOf,
  rowsOf,
  stateBlock,
  textOf,
  toneClass,
  translator,
  type Translate,
} from './common.tsx';
import { CARD_ROWS, CountLine, DETAIL_ROWS, ListTable, type ListRow } from './list-body.tsx';
import {
  DateTile,
  daysBetween,
  LedgerSummary,
  shanghaiToday,
  Stamp,
} from './ledger.tsx';

/** 一张卡的数据面（详情表格用）。 */
interface ListSection {
  readonly countLabel: string;
  readonly count: number;
  /** 卡片顶部额外的一行（统计日/交易日）；不是所有卡都有。 */
  readonly note?: { readonly label: string; readonly value: string };
  readonly rows: readonly ListRow[];
}

/** 一张卡的规格（详情表格用）。 */
interface CardSpec {
  readonly table: string;
  readonly headers: (t: Translate) => readonly string[];
  readonly read: (value: unknown, locale: string | undefined) => ListSection | undefined;
}

/** 收窄成「张数 + 行」，缺 count 时退回行数。 */
function listOf(value: unknown): { count: number; rows: readonly Record<string, unknown>[] } | undefined {
  const rows = rowsOf(value);
  if (rows === undefined) return undefined;
  return { rows, count: numberOf((value as { count?: unknown }).count) ?? rows.length };
}

/* ── 解析（卡片） ────────────────────────────────────────────────── */

interface MonitorEntry {
  readonly ticker: string;
  readonly target: InstrumentRowTarget;
  readonly name: string;
  readonly from: string;
  readonly to: string;
}

function monitorOf(value: unknown): { count: number; rows: readonly MonitorEntry[] } | undefined {
  const list = listOf(value);
  if (list === undefined) return undefined;
  const rows: MonitorEntry[] = [];
  for (const raw of list.rows) {
    const ticker = textOf(raw['ticker']);
    const name = textOf(raw['name']);
    const from = textOf(raw['from']);
    const to = textOf(raw['to']);
    if (ticker === undefined || name === undefined || from === undefined || to === undefined) continue;
    rows.push({ ticker, target: instrumentTargetOf(ticker), name, from, to });
  }
  return { count: list.count, rows };
}

interface AnomalyEntry {
  readonly ticker: string;
  readonly target: InstrumentRowTarget;
  readonly name: string;
  readonly changePct?: number;
  readonly deviation?: number;
  readonly days?: number;
  readonly ruleText?: string;
}

function anomalyOf(value: unknown): { date?: string; count: number; rows: readonly AnomalyEntry[] } | undefined {
  const list = listOf(value);
  if (list === undefined) return undefined;
  const rows: AnomalyEntry[] = [];
  for (const raw of list.rows) {
    const ticker = textOf(raw['ticker']);
    const name = textOf(raw['name']);
    if (ticker === undefined || name === undefined) continue;
    const deviation = numberOf(raw['deviation']);
    const days = numberOf(raw['days']);
    const changePct = numberOf(raw['changePct']);
    const ruleText = textOf(raw['ruleText']);
    rows.push({
      ticker,
      target: instrumentTargetOf(ticker),
      name,
      ...(changePct === undefined ? {} : { changePct }),
      ...(deviation === undefined ? {} : { deviation }),
      ...(days === undefined ? {} : { days }),
      ...(ruleText === undefined ? {} : { ruleText }),
    });
  }
  const date = textOf((value as { date?: unknown }).date);
  return { ...(date === undefined ? {} : { date }), count: list.count, rows };
}

interface IpoEntry {
  readonly ticker: string;
  readonly target: InstrumentRowTarget;
  readonly name: string;
  readonly board?: string;
  readonly applyDate: string;
  readonly issuePrice?: number;
  readonly winRatePct?: number;
}

function ipoOf(value: unknown): { from?: string; count: number; rows: readonly IpoEntry[] } | undefined {
  const list = listOf(value);
  if (list === undefined) return undefined;
  const rows: IpoEntry[] = [];
  for (const raw of list.rows) {
    const ticker = textOf(raw['ticker']);
    const name = textOf(raw['name']);
    const applyDate = textOf(raw['applyDate']);
    if (ticker === undefined || name === undefined || applyDate === undefined) continue;
    const board = textOf(raw['board']);
    const issuePrice = numberOf(raw['issuePrice']);
    const winRatePct = numberOf(raw['winRatePct']);
    rows.push({
      ticker,
      target: instrumentTargetOf(ticker),
      name,
      applyDate,
      ...(board === undefined ? {} : { board }),
      ...(issuePrice === undefined ? {} : { issuePrice }),
      ...(winRatePct === undefined ? {} : { winRatePct }),
    });
  }
  const from = textOf((value as { from?: unknown }).from);
  return { ...(from === undefined ? {} : { from }), count: list.count, rows };
}

/* ── 详情表格的规格 ─────────────────────────────────────────────── */

const SPECS: Readonly<Record<string, CardSpec>> = {
  ['monitor']: {
    table: 'monitor',
    headers: (t) => [t('monitor.name'), t('monitor.window')],
    read: (value, locale) => {
      const view = monitorOf(value);
      if (view === undefined) return undefined;
      const rows: ListRow[] = view.rows.map((row) => ({
        key: `${row.ticker}:${row.from}`,
        ticker: row.ticker,
        target: instrumentTargetOf(row.ticker),
        title: row.name,
        cells: [`${row.from.slice(5)}~${row.to.slice(5)}`],
      }));
      return { countLabel: translator(locale)('monitor.count'), count: view.count, rows };
    },
  },
  ['anomaly']: {
    table: 'anomaly',
    headers: (t) => [t('anomaly.name'), t('anomaly.deviation'), t('anomaly.change')],
    read: (value, locale) => {
      const view = anomalyOf(value);
      if (view === undefined) return undefined;
      const rows: ListRow[] = view.rows.map((row) => ({
        key: row.ticker,
        ticker: row.ticker,
        target: instrumentTargetOf(row.ticker),
        title: row.name,
        ...(row.ruleText === undefined ? {} : { meta: row.ruleText }),
        cells: [
          row.deviation === undefined
            ? DASH
            : `${row.days === undefined ? '' : `${String(row.days)}日`}${formatPct(row.deviation)}`,
          row.changePct === undefined ? DASH : formatPct(row.changePct),
        ],
        tones: ['', row.changePct === undefined ? '' : toneClass(row.changePct)],
      }));
      return {
        countLabel: translator(locale)('anomaly.count'),
        count: view.count,
        ...(view.date === undefined ? {} : { note: { label: translator(locale)('anomaly.date'), value: view.date } }),
        rows,
      };
    },
  },
  ['ipo-calendar']: {
    table: 'ipo',
    headers: (t) => [t('ipo.name'), t('ipo.applyDate'), t('ipo.price')],
    read: (value, locale) => {
      const view = ipoOf(value);
      if (view === undefined) return undefined;
      const rows: ListRow[] = view.rows.map((row) => ({
        key: row.ticker,
        ticker: row.ticker,
        target: instrumentTargetOf(row.ticker),
        title: row.name,
        ...(row.board === undefined && row.winRatePct === undefined
          ? {}
          : {
            meta: [row.board, row.winRatePct === undefined ? undefined : `中签率 ${row.winRatePct.toFixed(4)}%`]
              .filter((one): one is string => one !== undefined).join(' · '),
          }),
        cells: [row.applyDate.slice(5), row.issuePrice === undefined ? DASH : row.issuePrice.toFixed(2)],
      }));
      return { countLabel: translator(locale)('ipo.count'), count: view.count, rows };
    },
  },
};

/* ── 重点监控 ───────────────────────────────────────────── */

/** 监控状态的文案与语气:未开始、最后一天、剩 N 天。 */
function monitorStatusOf(
  t: Translate,
  from: string,
  to: string,
): { readonly text: string; readonly tone: 'warn' | 'neutral' } | undefined {
  const today = shanghaiToday();
  const startsIn = daysBetween(today, from);
  if (startsIn !== undefined && startsIn > 7) return undefined;
  if (startsIn !== undefined && startsIn > 0) {
    return { text: t('monitor.upcoming'), tone: 'neutral' };
  }
  const days = daysBetween(today, to);
  if (days === undefined) return undefined;
  if (days < 0) return { text: t('monitor.ended'), tone: 'neutral' };
  // 只给一周内的窗口加倒计时:更远的日子不构成「现在要看」的信号。
  if (days > 7) return undefined;
  if (days === 0) return { text: t('monitor.lastDay'), tone: 'warn' };
  return { text: t('monitor.remaining', { count: days }), tone: 'warn' };
}

function MonitorLine(props: {
  readonly row: MonitorEntry;
  readonly locale?: string;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const t = translator(props.locale);
  const { row } = props;
  const status = monitorStatusOf(t, row.from, row.to);
  const meta = `${row.ticker} · ${row.from.slice(5)}~${row.to.slice(5)}`;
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
      {status === undefined ? null : (
        <span className="dsh-invest-eastmoney-ledger-tail">
          <Stamp tone={status.tone}>{status.text}</Stamp>
        </span>
      )}
    </button>
  );
}

function MonitorCard(props: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-eastmoney-card" data-eastmoney-card="monitor">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const view = monitorOf(value);
          if (view === undefined || view.rows.length === 0) return stateBlock(t, 'state.empty');
          return (
            <>
              <LedgerSummary
                count={t('monitor.unit', { count: view.count })}
                hint={t('monitor.scope')}
              />
              <div className="dsh-invest-eastmoney-ledger-list">
                {view.rows.slice(0, CARD_ROWS).map((row) => (
                  <MonitorLine
                    key={`${row.ticker}:${row.from}`}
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

/* ── 严重异动 ───────────────────────────────────────────── */

function AnomalyLine(props: {
  readonly row: AnomalyEntry;
  readonly locale?: string;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const t = translator(props.locale);
  const { row } = props;
  const meta = row.ruleText === undefined ? row.ticker : `${row.ticker} · ${row.ruleText}`;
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
        <span className="dsh-invest-eastmoney-ledger-metric-line">
          {row.days === undefined ? null : (
            <span className="dsh-invest-eastmoney-ledger-window">{t('anomaly.dayWindow', { days: row.days })}</span>
          )}
          <span className={`dsh-invest-eastmoney-ledger-value ${row.deviation === undefined ? '' : toneClass(row.deviation)}`}>
            {row.deviation === undefined ? DASH : formatPct(row.deviation)}
          </span>
        </span>
        <span className="dsh-invest-eastmoney-ledger-caption">
          {row.changePct === undefined ? '' : t('anomaly.today', { pct: formatPct(row.changePct) })}
        </span>
      </span>
    </button>
  );
}

function AnomalyCard(props: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-eastmoney-card" data-eastmoney-card="anomaly">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const view = anomalyOf(value);
          if (view === undefined || view.rows.length === 0) return stateBlock(t, 'state.empty');
          const hint = view.date === undefined ? undefined : `${t('anomaly.date')} ${view.date}`;
          return (
            <>
              <LedgerSummary
                count={t('anomaly.unit', { count: view.count })}
                {...(hint === undefined ? {} : { hint })}
              />
              <div className="dsh-invest-eastmoney-ledger-list">
                {view.rows.slice(0, CARD_ROWS).map((row) => (
                  <AnomalyLine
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

/* ── 新股申购 ───────────────────────────────────────────── */

/** 申购状态:今日 / 待申购 / 已申购。 */
function ipoStatusOf(t: Translate, applyDate: string): { readonly text: string; readonly tone: 'accent' | 'neutral' } {
  const today = shanghaiToday();
  if (applyDate === today) return { text: t('ipo.status.today'), tone: 'accent' };
  return applyDate > today
    ? { text: t('ipo.status.upcoming'), tone: 'neutral' }
    : { text: t('ipo.status.done'), tone: 'neutral' };
}

function IpoLine(props: {
  readonly row: IpoEntry;
  readonly locale?: string;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const t = translator(props.locale);
  const { row } = props;
  const status = ipoStatusOf(t, row.applyDate);
  const meta = [
    row.ticker,
    row.board,
    row.winRatePct === undefined ? undefined : t('ipo.winRate', { rate: `${row.winRatePct.toFixed(4)}%` }),
  ].filter((one): one is string => one !== undefined).join(' · ');
  return (
    <button
      type="button"
      className="dsh-invest-eastmoney-ledger-row is-dated"
      data-card-interactive="true"
      data-ticker={row.ticker}
      onClick={() => { props.openInstrument(row.target, undefined, row.name); }}
    >
      <DateTile date={row.applyDate} />
      <span className="dsh-invest-eastmoney-ledger-identity">
        <span className="dsh-invest-eastmoney-ledger-name-line">
          <span className="dsh-invest-eastmoney-ledger-name" title={row.name}>{row.name}</span>
          <Stamp tone={status.tone}>{status.text}</Stamp>
        </span>
        <span className="dsh-invest-eastmoney-ledger-meta" title={meta}>{meta}</span>
      </span>
      <span className="dsh-invest-eastmoney-ledger-metric">
        <span className="dsh-invest-eastmoney-ledger-value">
          {row.issuePrice === undefined ? DASH : row.issuePrice.toFixed(2)}
        </span>
        <span className="dsh-invest-eastmoney-ledger-caption">{t('ipo.issuePrice')}</span>
      </span>
    </button>
  );
}

function IpoCard(props: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-eastmoney-card" data-eastmoney-card="ipo">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const view = ipoOf(value);
          if (view === undefined || view.rows.length === 0) return stateBlock(t, 'state.empty');
          const hint = view.from === undefined ? undefined : t('ipo.from', { date: view.from.slice(5) });
          return (
            <>
              <LedgerSummary
                count={t('ipo.unit', { count: view.count })}
                {...(hint === undefined ? {} : { hint })}
              />
              <div className="dsh-invest-eastmoney-ledger-list">
                {view.rows.slice(0, CARD_ROWS).map((row) => (
                  <IpoLine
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

/* ── 人气榜（旧表格，详情用） ───────────────────────────── */

/** 详情用的表格主体。 */
function SignalBody(props: {
  readonly id: string;
  readonly locale?: string;
  readonly data: HomeCardProps['data'];
  readonly limit: number;
  readonly headers?: readonly string[];
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const spec = SPECS[props.id];
  const t = translator(props.locale);
  if (spec === undefined) return stateBlock(t, 'state.empty');
  return (
    <CardBody
      locale={props.locale}
      data={props.data}
      ready={(value) => {
        const section = spec.read(value, props.locale);
        if (section === undefined || section.rows.length === 0) return stateBlock(t, 'state.empty');
        return (
          <>
            {section.note === undefined ? null : (
              <div className="dsh-invest-eastmoney-count">
                <span className="dsh-invest-eastmoney-count-label">{section.note.label}</span>
                <span className="dsh-invest-eastmoney-count-value">{section.note.value}</span>
              </div>
            )}
            <CountLine t={t} label={section.countLabel} count={section.count} />
            <ListTable
              rows={section.rows.slice(0, props.limit)}
              table={spec.table}
              {...(props.headers === undefined ? {} : { headers: props.headers })}
              openInstrument={props.openInstrument}
            />
          </>
        );
      }}
    />
  );
}

/** 卡片：按 dataset id 分派到对应的台账。 */
export function SignalCard(props: HomeCardProps): ReactElement {
  // `card.local` 是外框已解析出的语义槽位；`id` 是拼出来的，不该再拆。
  const local = props.local ?? props.card.local;
  if (local === 'monitor') return <MonitorCard {...props} />;
  if (local === 'anomaly') return <AnomalyCard {...props} />;
  return <IpoCard {...props} />;
}

/** 详情（同 id，画满并带表头）。 */
export function SignalDetail(props: HomeCardDetailProps): ReactElement {
  const local = props.card.local;
  const spec = SPECS[local];
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-eastmoney-detail" data-eastmoney-detail={props.card.id}>
      <SignalBody id={local} locale={props.locale} data={props.data} limit={DETAIL_ROWS}
        {...(spec === undefined ? {} : { headers: spec.headers(t) })}
        openInstrument={props.openInstrument} />
    </div>
  );
}
