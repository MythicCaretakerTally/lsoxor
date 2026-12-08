// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Cboe 的 history 切面。
 *
 * 上游给的是**全量**历史 CSV（VIX 从 1990 起约 9 千行），所以分页只能本地做：
 * 按 04-bars 的契约——升序、按 eventTime 去重留最后、裁 `[from,to]`、取尾部 `limit`。
 * 取头部会让图表第二页什么都没加。
 *
 * @module dsh-invest-provider-cboe/host/venue
 */

import type { Bar, HistoryFacet, HistoryQuery } from 'dsh-invest';
import { HISTORY_BASE, TIMEFRAMES, USER_AGENT, indexOf, historyUrl } from '../shared/descriptor.ts';
import { orderRows, parseCboeCsv, type CboeRow } from './csv.ts';
import { CboeError } from './errors.ts';

/**
 * 一页 bar。
 * @param rows - 整份文件的行。
 * @param from - 窗口起点（含）。
 * @param to - 窗口终点（含）。
 * @param limit - 单页上限。
 * @returns 升序、去重、窗口内、尾部 limit 根。
 */
export function pageOf(
  rows: readonly CboeRow[],
  from?: number,
  to?: number,
  limit?: number,
): Bar[] {
  const start = typeof from === 'number' && Number.isFinite(from) ? from : undefined;
  const end = typeof to === 'number' && Number.isFinite(to) ? to : undefined;
  const max = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : undefined;

  const inside = orderRows(rows).filter((row) => (
    (start === undefined || row.time >= start) && (end === undefined || row.time <= end)
  ));
  const tail = max !== undefined && inside.length > max ? inside.slice(inside.length - max) : inside;
  return tail.map((row) => ({
    eventTime: Math.floor(row.time) as unknown as Bar['eventTime'],
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    // 指数没有成交量这一说；上游的列里也没有它。
    volume: 0,
  }));
}

/**
 * 造 history 切面。
 * @param options - 源站注入（测试）。
 * @returns `HistoryFacet`。
 */
export function cboeHistoryFacet(options: { readonly base?: string } = {}): HistoryFacet {
  const base = options.base ?? HISTORY_BASE;

  return {
    caps: {
      timeframes: [...TIMEFRAMES],
      pageSize: 5000,
      // 指数没有复权：价格就是 Cboe 当天发布的口径。
      adjust: ['none'],
      // 不声明就会落回市场族 `stock`，和所有区域的个股混成一组。
      planes: { stock: 'index:us' },
    },

    async fetch(q: HistoryQuery, port) {
      const symbol = indexOf(q.series.symbol);
      if (symbol === undefined) {
        throw new CboeError('not-covered', `Cboe 不发布 ${q.series.symbol} 这个指数`);
      }
      if (!(TIMEFRAMES as readonly string[]).includes(q.series.timeframe)) {
        throw new CboeError('not-covered', `Cboe 只有日线，没有 ${q.series.timeframe}`);
      }

      const response = await port.fetchJson(historyUrl(symbol, base), {
        headers: { 'user-agent': USER_AGENT },
      });
      if (response.status === 404) {
        throw new CboeError('not-covered', `Cboe 没有 ${symbol} 的历史文件`);
      }
      if (response.status === 429) {
        throw new CboeError('rate-limited', 'Cboe 限流（HTTP 429），请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new CboeError('upstream-error', `Cboe 返回 HTTP ${response.status}`);
      }

      const rows = parseCboeCsv(response.body);
      if (rows === undefined) {
        throw new CboeError('upstream-error', `Cboe ${symbol} 的 CSV 形状不认识，接口可能已变。`);
      }
      /*
       * 窗口内一根都没有是**合法的一页**（1970 年、假期、翻到文件头之前）：
       * 返回空数组让客户端干净地停下，不要抛 not-covered。
       */
      return { bars: pageOf(rows, q.from, q.to, q.limit) };
    },

    classifyError(error) {
      return error instanceof CboeError ? error.code : undefined;
    },
  };
}
