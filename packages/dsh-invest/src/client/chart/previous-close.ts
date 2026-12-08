// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分时用的「上一场收盘」：1d history 里最后一根「当地日期早于当前场」的收盘。
 *
 * 客户端纯读取，不缓存；调用方（host provider / 分时动作）自己决定缓存粒度。
 *
 * @module dsh-invest/client/chart/previous-close
 */

import { localDateOf } from '../../shared/invest/intraday.ts';
import { sessionAt } from '../../shared/venue-session.ts';
import type { VenueClock } from '../../shared/venue-clock.ts';
import { withSessionHeader } from '../session.ts';
import { barsHistory } from '../history/bars-store.ts';
import { historyKeyOf, historyTimeframeMs } from '../history/types.ts';

const ROUTE = '/dsh-invest';

/** 上一个交易日的收盘；拿不到时 undefined。 */
export async function readPreviousCloseOf(
  venue: string,
  ticker: string,
  clock: VenueClock | undefined,
  options: { readonly market?: string; readonly type?: string; readonly now?: number; readonly signal?: AbortSignal } = {},
): Promise<number | undefined> {
  if (clock === undefined) return undefined;
  const now = options.now ?? Date.now();
  const session = sessionAt(clock, now);
  if (session === undefined) return undefined;
  // 独立会话轴：这里的行只有 close，混进实际的日线会污染 open/high/low。
  const identity = { venue, ticker, timeframe: 'D', session: 'previous-close' };
  const key = historyKeyOf(identity);
  if (key !== undefined) {
    const store = barsHistory();
    const record = store.record(key) ?? await store.read(key);
    const newest = record?.bars.at(-1);
    // 日线已收盘就不变；只有「最新一根已经是两天前」时才重新问一次，避免把上周的
    // 收盘当成上一场。
    if (record !== undefined && newest !== undefined && now - newest.time <= 2 * historyTimeframeMs('D')) {
      const previous = previousOf(record.bars, clock.timezone, session.date);
      if (previous !== undefined) return previous;
    }
  }
  const params = new URLSearchParams({ venue, ticker, timeframe: '1d', limit: '3' });
  if (options.market !== undefined && options.market !== '') params.set('market', options.market);
  if (options.type !== undefined && options.type !== '') params.set('type', options.type);
  const response = await fetch(`${ROUTE}/router/history?${params.toString()}`, {
    headers: withSessionHeader(),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  if (!response.ok) return undefined;
  const body = await response.json().catch(() => undefined) as { ok?: unknown; data?: { bars?: unknown } } | undefined;
  if (body?.ok !== true || !Array.isArray(body.data?.bars)) return undefined;
  const rows = (body.data.bars as { time?: unknown; close?: unknown }[]).flatMap((row) => (
    typeof row.time === 'number' && typeof row.close === 'number'
      ? [{ time: row.time, open: row.close, high: row.close, low: row.close, close: row.close, volume: 0 }]
      : []
  ));
  if (rows.length > 0) {
    await barsHistory().merge(identity, rows, { closedOnly: true, coveredFrom: rows[0]!.time });
  }
  return previousOf(rows, clock.timezone, session.date);
}

/** 当地日期早于当前场的最后一根日线收盘。 */
function previousOf(
  bars: readonly { readonly time: number; readonly close: number }[],
  timezone: string,
  date: string,
): number | undefined {
  let previous: number | undefined;
  for (const bar of bars) {
    if (localDateOf(bar.time, timezone) < date) previous = bar.close;
  }
  return previous;
}
