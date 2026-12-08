// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 风险 / 事件类卡片的共用排版:摘要行、日期块、状态章与行情数字。
 *
 * 五张卡(风险警示、重点监控、严重异动、新股申购、解禁日历)的阅读单位都是
 * 「一条记录 + 一个要在扫读时抓住的信号」,所以共用同一套行结构;差异只在于
 * 哪一格是主信号(涨跌幅 / 剩余天数 / 累计偏离 / 发行价 / 解禁占比)。日期块与
 * 状态章是这套排版的记忆点:它们把「什么时候、还剩多久」放在名称左边/同一行,
 * 而不是塞进一段灰色副标题。
 *
 * @module dsh-invest-provider-eastmoney/client/cards/ledger
 */

import type { ReactElement, ReactNode } from 'react';

/** 状态章的语气;颜色只承载状态,不做装饰。 */
export type StampTone = 'up' | 'down' | 'warn' | 'accent' | 'neutral';

/** 摘要行:总数 + 一句口径(例如统计日、解禁窗口)。 */
export function LedgerSummary(props: {
  readonly count: string;
  readonly hint?: string;
  /** 靠右的第二条口径;窄卡可被 CSS 收起。 */
  readonly end?: string;
}): ReactElement {
  return (
    <div className="dsh-invest-eastmoney-ledger-summary">
      <span className="dsh-invest-eastmoney-ledger-count">{props.count}</span>
      {props.hint === undefined ? null : (
        <span className="dsh-invest-eastmoney-ledger-hint" title={props.hint}>{props.hint}</span>
      )}
      {props.end === undefined ? null : (
        <span className="dsh-invest-eastmoney-ledger-end">{props.end}</span>
      )}
    </div>
  );
}

/** 一枚状态章:涨停 / 剩 3 天 / 今日申购 / 明日解禁。 */
export function Stamp(props: {
  readonly tone?: StampTone;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <span className="dsh-invest-eastmoney-ledger-stamp" data-tone={props.tone ?? 'neutral'}>
      {props.children}
    </span>
  );
}

/** `YYYY-MM-DD` → 月/日;不认识的形状返回 undefined。 */
export function datePartsOf(date: string): { readonly month: string; readonly day: string } | undefined {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) return undefined;
  return { month: match[1] ?? '', day: match[2] ?? '' };
}

/**
 * 北京时间的今天(`YYYY-MM-DD`)。
 *
 * 卡片里的「剩几天 / 今日申购」按 A 股交易日口径算,不能跟着浏览器本地时区走;
 * UTC+8 没有夏令时,固定偏移即可。
 * @returns 北京时间的日期。
 */
export function shanghaiToday(): string {
  return new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * `to - from` 的天数(两个 `YYYY-MM-DD`);任一不合法返回 undefined。
 * @param from - 起始日。
 * @param to - 结束日。
 * @returns 相差天数。
 */
export function daysBetween(from: string, to: string): number | undefined {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return undefined;
  return Math.round((end - start) / 86_400_000);
}

/** 日期块:月在上、日在下;读屏读完整日期。 */
export function DateTile(props: { readonly date: string }): ReactElement {
  const parts = datePartsOf(props.date);
  if (parts === undefined) {
    return <span className="dsh-invest-eastmoney-ledger-date">{props.date}</span>;
  }
  return (
    <span className="dsh-invest-eastmoney-ledger-tile" aria-label={props.date}>
      <span className="dsh-invest-eastmoney-visually-hidden">{props.date}</span>
      <span className="dsh-invest-eastmoney-ledger-tile-month" aria-hidden="true">{parts.month}</span>
      <span className="dsh-invest-eastmoney-ledger-tile-day" aria-hidden="true">{parts.day}</span>
    </span>
  );
}

/**
 * ST 名单的涨跌停幅度:主板 5%、创业板/科创板 20%、北交所 30%。
 *
 * 风险警示板里只放 ST,所以主板按 ST 的 5% 算;认不出板块时退回 5%。
 * @param ticker - 6 位代码。
 * @returns 涨跌停幅度(百分数)。
 */
export function limitPctOf(ticker: string): number {
  if (/^(300|301|688|689)/.test(ticker)) return 20;
  if (/^(4|8|92)/.test(ticker)) return 30;
  return 5;
}

/**
 * 这一行是不是已经顶到涨跌停。
 *
 * 价格最小变动会让涨幅落在 4.98 / 5.02 这类值上,所以留 0.05 的余量。
 * @param ticker - 6 位代码。
 * @param changePct - 涨跌幅(百分数)。
 * @returns 涨停为 1、跌停为 -1、普通行情为 0。
 */
export function limitMoveOf(ticker: string, changePct: number | undefined): -1 | 0 | 1 {
  if (changePct === undefined) return 0;
  const limit = limitPctOf(ticker);
  if (changePct >= limit - 0.05) return 1;
  if (changePct <= -(limit - 0.05)) return -1;
  return 0;
}
