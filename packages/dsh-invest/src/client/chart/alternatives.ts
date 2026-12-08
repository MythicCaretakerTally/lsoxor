// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「换一个数据源」的候选：同市场、同名的其它源。
 *
 * 换源是**用户点一下**才发生的事 —— 跨源前复权口径不同，静默换会让同一张图在
 * 同一个标签下换价（见「同口径才回退」）。
 * 这里只负责问宿主要候选并做形状再证；索引不可用/网络失败一律当作「没有候选」。
 *
 * @module dsh-invest/client/chart/alternatives
 */

import { withSessionHeader } from '../session.ts';

/** 一个可切换的目标源。 */
export interface SourceAlternative {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

/** 一次换源建议。 */
export interface SourceAlternatives {
  readonly name?: string;
  readonly candidates: readonly SourceAlternative[];
}

/** 路由前缀（与 host 半同一个；本文件不 import 宿主代码）。 */
const ROUTE_PREFIX = '/dsh-invest';

/** 最小响应面（测试注入替身）。 */
export interface AlternativeResponseLike {
  readonly ok: boolean;
  json(): Promise<unknown>;
}

/** 最小请求面。 */
export type AlternativesFetchLike = (
  input: string,
  init?: { readonly headers?: Record<string, string> },
) => Promise<AlternativeResponseLike>;

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** 当前标的的结构化身份（`VENUE[:MARKET]:TICKER` 拆开后的那份）。 */
export interface SourceAlternativeTarget {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly type?: string;
}

/**
 * 问宿主「这只票还有哪些源能画」。
 *
 * 标的分字段传：市场轴走 `market`，不再拼成 `VENUE:MARKET:TICKER` 让宿主重拆。
 * @param target - 当前标的的结构化身份。
 * @param timeframe - 当前周期（Vela 写法）；源不支持的周期会被宿主挡掉。
 * @param doFetch - fetch 替身（测试）。
 * @returns 候选；失败/没有候选时 `candidates` 为空。
 */
export async function fetchSourceAlternatives(
  target: SourceAlternativeTarget,
  timeframe: string,
  doFetch: AlternativesFetchLike = (input, init) => globalThis.fetch(input, init),
): Promise<SourceAlternatives> {
  const query = new URLSearchParams({ venue: target.venue, ticker: target.ticker });
  if (target.market !== undefined && target.market !== '') query.set('market', target.market);
  if (target.type !== undefined && target.type !== '') query.set('type', target.type);
  if (timeframe !== '') query.set('timeframe', timeframe);
  let response: AlternativeResponseLike;
  try {
    response = await doFetch(`${ROUTE_PREFIX}/catalog/alternatives?${query.toString()}`, {
      headers: withSessionHeader(),
    });
  } catch {
    return { candidates: [] };
  }
  if (!response.ok) return { candidates: [] };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { candidates: [] };
  }
  const record = recordOf(body);
  const raw = record?.['candidates'];
  if (!Array.isArray(raw)) return { candidates: [] };
  const candidates: SourceAlternative[] = [];
  for (const item of raw) {
    const row = recordOf(item);
    if (row === undefined) continue;
    const venue = textOf(row['venue']);
    const ticker = textOf(row['ticker']);
    if (venue === undefined || ticker === undefined) continue;
    const market = textOf(row['market']);
    candidates.push({
      venue,
      ticker,
      ...(market === undefined ? {} : { market }),
    });
  }
  const name = textOf(record?.['name']);
  return { ...(name === undefined ? {} : { name }), candidates };
}
