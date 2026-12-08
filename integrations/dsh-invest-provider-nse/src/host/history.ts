// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 日线切面:逐日读 NSE 的全市场文件,拼成一页。
 *
 * 一根日线对应一个日文件,所以一页的条数就是上游请求数的上限(`PAGE_SIZE`)。
 * 日文件按日期缓存在 `days.ts` 里:同一窗口的第二只票几乎不再打上游。
 *
 * @module dsh-invest-provider-nse/host/history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import {
  CONCURRENCY,
  PAGE_SIZE,
  TIMEFRAMES,
  epochOf,
  isWeekend,
  istDateOf,
  nseSymbolOf,
  previousDate,
  type CalendarDate,
} from '../shared/descriptor.ts';
import { createDayFiles, type DayFiles } from './days.ts';
import { NseError, classifyNseError } from './errors.ts';
import type { BhavRow } from './parse.ts';

const DAY = 86_400_000;

/** 日线切面的可注入面。 */
export interface HistoryOptions {
  /** 整日文件的读取面;缺省按默认参数造一个。 */
  readonly days?: DayFiles;
  /** 时钟;测试注入。 */
  readonly now?: () => number;
  /** 同一批文件同时打开几个。 */
  readonly concurrency?: number;
}

/**
 * 一行行情 → 一根日线。
 * @param row - 全市场文件里的一行。
 * @param date - 那一天。
 * @returns 四价齐时一根 bar。
 */
function barOf(row: BhavRow, date: CalendarDate): Bar | undefined {
  if (row.open === undefined || row.high === undefined
    || row.low === undefined || row.close === undefined) return undefined;
  return {
    eventTime: epochOf(date) as unknown as Bar['eventTime'],
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    ...(row.volume === undefined ? {} : { volume: row.volume }),
  };
}

/**
 * 造日线切面。
 * @param options - 整日文件面、时钟与并发(测试)。
 * @returns `HistoryFacet`。
 */
export function nseHistoryFacet(options: HistoryOptions = {}): HistoryFacet {
  const days = options.days ?? createDayFiles();
  const now = options.now ?? (() => Date.now());
  const concurrency = Math.max(1, options.concurrency ?? CONCURRENCY);

  return {
    caps: {
      timeframes: [...TIMEFRAMES],
      pageSize: PAGE_SIZE,
      // 交易所披露的是未复权收盘价。
      adjust: ['none'],
    },

    async fetch(q: HistoryQuery, port: EgressPort) {
      const code = nseSymbolOf(q.series.symbol);
      if (code === undefined) {
        throw new NseError('not-covered', `${q.series.symbol} 不是 NSE 的代码`);
      }
      if (!(TIMEFRAMES as readonly string[]).includes(q.series.timeframe)) {
        throw new NseError('not-covered', `NSE 只有日线,没有 ${q.series.timeframe}`);
      }

      const to = Number.isFinite(q.to) ? q.to as number : now();
      const limit = Math.max(1, Math.min(PAGE_SIZE, Math.floor(q.limit ?? PAGE_SIZE)));
      const from = Number.isFinite(q.from) ? q.from as number : to - limit * DAY;
      if (from >= to) return { bars: [] };

      // 从 `to` 那天往回排交易日候选:周末直接跳过,节假日靠 404 跳过。
      const first = istDateOf(from);
      const dates: CalendarDate[] = [];
      let cursor = istDateOf(to);
      const maxDays = Math.min(limit * 2 + 15, 400);
      while (dates.length < maxDays && epochOf(cursor) >= epochOf(first)) {
        if (!isWeekend(cursor)) dates.push(cursor);
        cursor = previousDate(cursor);
      }

      const collected = new Map<number, Bar>();
      for (let index = 0; index < dates.length; index += concurrency) {
        const batch = dates.slice(index, index + concurrency);
        const loaded = await Promise.all(batch.map((date) => days.load(date, port)));
        for (const [offset, rows] of loaded.entries()) {
          const row = rows?.get(code);
          if (row === undefined) continue;
          const bar = barOf(row, batch[offset]!);
          if (bar === undefined) continue;
          if (bar.eventTime < from || bar.eventTime > to) continue;
          collected.set(bar.eventTime, bar);
        }
        if (collected.size >= limit) break;
      }

      const inside = [...collected.values()].sort((left, right) => left.eventTime - right.eventTime);
      const tail = inside.length > limit ? inside.slice(inside.length - limit) : inside;
      return { bars: tail };
    },

    classifyError: classifyNseError,
  };
}
