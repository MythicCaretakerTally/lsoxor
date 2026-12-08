// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * catalog / history / snapshot 三个行情切面。
 *
 * 三者都从逐日盘后包读：目录与快照只读最近一个包，历史按窗口逐日拼。
 * 历史冷读一次最多补 {@link HISTORY_COLD_DAYS} 个包，剩下的交给图表的下一页，
 * 避免一次请求把几十秒到几分钟的时间花在几百个 zip 上。
 *
 * @module dsh-invest-provider-tdx/host/facets
 */

import type { Bar, CatalogFacet, EgressPort, HistoryFacet, HistoryQuery, InvestBarPage as BarPage, SnapshotFacet } from 'dsh-invest';
import type { DailyRow } from '../shared/datasets.ts';
import {
  dayOf,
  equityOf,
  isEquityRow,
  isTradingDay,
  TDX_FIRST_TS,
  TDX_PAGE_SIZE,
  tsOf,
} from '../shared/venue.ts';
import { barOf, type TdxDay } from './package.ts';
import { mapLimit, type TdxDays } from './days.ts';
import { TdxError } from './parse.ts';

/** 历史一页冷读最多下载几个盘后包。 */
export const HISTORY_COLD_DAYS = 20;

/** 缺省一次读多少根（核心也会按 pageSize 夹）。 */
const HISTORY_DEFAULT_LIMIT = 300;

/** 目录行。 */
function symbolOf(row: DailyRow): { ticker: string; description: string; type: string; mintick: number } {
  return { ticker: row.code, description: row.name, type: 'stock', mintick: 0.01 };
}

/** `tdx` 的目录：最近一个包里的 A 股股票。 */
export function tdxCatalog(days: TdxDays): CatalogFacet {
  return {
    caps: { names: true },
    async list(_market, port: EgressPort) {
      const { rows } = await days.latestRows(port);
      return rows.filter((row) => isEquityRow(row)).map(symbolOf);
    },
  };
}

/** 一天里的一根日线。 */
function barOfDay(code: string, date: string, day: TdxDay | undefined): Bar | undefined {
  if (day === undefined) return undefined;
  const bar = barOf(day, code);
  if (bar === undefined) return undefined;
  const at = tsOf(date) as unknown as Bar['eventTime'];
  return {
    eventTime: at,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
  };
}

/**
 * 从 `to` 往 `from` 走，最多取 `limit` 根。
 *
 * @param days - 逐日缓存。
 * @param port - 出站面。
 * @param code - 6 位代码。
 * @param from - 起点（epoch ms）。
 * @param to - 终点（epoch ms）。
 * @param limit - 最多几根。
 * @param cold - 最多新下载几个包；`Infinity` = 不设限（湖回填用）。
 * @returns 升序 bars。
 */
export async function barsBetween(
  days: TdxDays,
  port: EgressPort,
  code: string,
  from: number,
  to: number,
  limit: number,
  cold: number,
): Promise<Bar[]> {
  if (to < TDX_FIRST_TS) return [];
  const start = Math.max(from, TDX_FIRST_TS);
  const end = to;
  const oldest = dayOf(start);
  const limitOf = Math.max(1, Math.min(TDX_PAGE_SIZE, Math.floor(limit)));
  /*
   * 从终点往起点排出最近的 limit 个交易日；湖和图表都只要「紧邻 to 的那一页」。
   * 冷读预算按**未缓存**的日期数算，缓存命中不占额度。
   */
  const dates: string[] = [];
  for (let cursor = dayOf(end); cursor >= oldest && dates.length < limitOf; cursor = dayOf(tsOf(cursor) - 86_400_000)) {
    if (isTradingDay(cursor)) dates.push(cursor);
  }
  const chosen: string[] = [];
  let downloaded = 0;
  for (const date of dates) {
    if (!days.cached(date)) {
      if (downloaded >= cold) break;
      downloaded += 1;
    }
    chosen.push(date);
  }
  const loaded = await mapLimit(chosen, 4, async (date) => ({ date, day: await days.day(port, date) }));
  const bars: Bar[] = [];
  for (const entry of loaded) {
    const bar = barOfDay(code, entry.date, entry.day);
    // 契约要求裁到 [from, to]；日线起点固定是 UTC 零点，from 落在盘中时不能多给。
    if (bar !== undefined && bar.eventTime >= from && bar.eventTime <= to) bars.push(bar);
  }
  return bars.reverse();
}

/** `tdx` 的日线历史。 */
export function tdxHistory(days: TdxDays): HistoryFacet {
  return {
    caps: { timeframes: ['1d'], pageSize: TDX_PAGE_SIZE, adjust: ['none'], planes: { stock: 'stock:cn' } },
    async fetch(q: HistoryQuery, port: EgressPort): Promise<BarPage> {
      const ticker = q.series.symbol;
      if (equityOf(ticker) === undefined) return { bars: [] };
      const limit = Math.max(1, Math.min(TDX_PAGE_SIZE, Math.floor(q.limit ?? HISTORY_DEFAULT_LIMIT)));
      const to = q.to ?? Date.now();
      const from = q.from ?? to - limit * 86_400_000;
      const bars = await barsBetween(days, port, ticker, from, to, limit, HISTORY_COLD_DAYS);
      return { bars };
    },
    classifyError(error: unknown) {
      if (error instanceof TdxError && error.code === 'rate-limited') return 'rate-limited';
      if (error instanceof TdxError && (error.code === 'not-covered' || error.code === 'bad-args')) return 'not-covered';
      return 'upstream-error';
    },
  };
}

/** `tdx` 的横截面快照：最近一个包里的 A 股股票。 */
export function tdxSnapshot(days: TdxDays): SnapshotFacet {
  return {
    caps: {},
    async read(port: EgressPort) {
      const { rows } = await days.latestRows(port);
      const tickers = rows
        .filter((row) => isEquityRow(row))
        .map((row) => ({
          ticker: row.code,
          price: row.close,
          ...(row.prevClose > 0 ? { changePct: (row.close / row.prevClose - 1) * 100 } : {}),
          open: row.open,
          high: row.high,
          low: row.low,
          prevClose: row.prevClose,
          volume: row.volume,
          quoteVolume: row.amount,
        }));
      return { tickers, asOf: Date.now() };
    },
    classifyError(error: unknown) {
      if (error instanceof TdxError && error.code === 'rate-limited') return 'rate-limited';
      if (error instanceof TdxError && error.code === 'not-covered') return 'not-covered';
      return 'upstream-error';
    },
  };
}
