/**
 * 整日文件的读取与进程内缓存。
 *
 * NSE 只给「某个交易日的全市场」文件,一次读一页要靠若干个日文件拼;同一份日文件
 * 服务所有标的,所以这里按日期缓存,并在两次上游读之间摊平节奏。
 *
 * @module dsh-invest-provider-nse/host/days
 */

import type { EgressPort } from 'dsh-invest';
import {
  ARCHIVE_BASE,
  DAY_CACHE_DAYS,
  REQUEST_INTERVAL_MS,
  USER_AGENT,
  bhavcopyUrl,
  type CalendarDate,
} from '../shared/descriptor.ts';
import { NseError } from './errors.ts';
import { bhavRowsOf, type BhavRow } from './parse.ts';

/** 造一个整日文件的读取面。 */
export interface DayFilesOptions {
  /** 归档主机;测试注入。 */
  readonly base?: string;
  /** 两次上游读之间的最小间隔;测试传 0。 */
  readonly intervalMs?: number;
  /** 缓存多少个交易日。 */
  readonly cacheDays?: number;
}

/** 整日文件的读取面。 */
export interface DayFiles {
  /**
   * 读某一天的全市场行情。
   * @param date - 印度日历日期。
   * @param port - 出站面。
   * @returns 代码 → 行情;那一天休市(404)时 undefined。
   */
  load(date: CalendarDate, port: EgressPort): Promise<Map<string, BhavRow> | undefined>;
}

/**
 * 造整日文件的读取面。
 * @param options - 源站、节奏与缓存上限。
 * @returns 读取面。
 */
export function createDayFiles(options: DayFilesOptions = {}): DayFiles {
  const base = options.base ?? ARCHIVE_BASE;
  const interval = Math.max(0, options.intervalMs ?? REQUEST_INTERVAL_MS);
  const capacity = Math.max(1, options.cacheDays ?? DAY_CACHE_DAYS);
  const cache = new Map<string, Map<string, BhavRow>>();
  let lastAt = 0;

  const pace = async (): Promise<void> => {
    if (interval === 0) return;
    const wait = interval - (Date.now() - lastAt);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastAt = Date.now();
  };

  const keyOf = (date: CalendarDate): string =>
    `${String(date.year)}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;

  return {
    async load(date, port) {
      const key = keyOf(date);
      const hit = cache.get(key);
      if (hit !== undefined) {
        // 命中就挪到队尾,让 LRU 真的按最近使用淘汰。
        cache.delete(key);
        cache.set(key, hit);
        return hit;
      }

      await pace();
      const response = await port.fetchJson(bhavcopyUrl(date, base), {
        headers: { 'user-agent': USER_AGENT },
      });
      // 休市日没有文件:那一页少一根,不是错误。
      if (response.status === 404) return undefined;
      if (response.status === 429) {
        throw new NseError('rate-limited', 'NSE 归档限流(HTTP 429),请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new NseError('upstream-error', `NSE 全市场文件返回 HTTP ${response.status}`);
      }
      if (typeof response.body !== 'string') {
        throw new NseError('upstream-error', 'NSE 全市场文件不是 CSV 文本');
      }
      const rows = bhavRowsOf(response.body);
      if (rows.size === 0) return undefined;
      cache.set(key, rows);
      while (cache.size > capacity) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
      return rows;
    },
  };
}
