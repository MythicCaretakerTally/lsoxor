// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * history 切面：`/stock/candle` + 周/月本地聚合。
 *
 * Finnhub 的 K 线是**付费档**端点（免费 Key 回 403），所以 403 要说清是套餐问题，
 * 而不是「这个标的没有数据」。周/月没有直接用一个稳定锚点，改为日线聚合（见 `parse.ts`）。
 *
 * @module dsh-invest-provider-finnhub/host/history
 */

import type { HistoryFacet, HistoryQuery } from 'dsh-invest';
import { PAGE_SIZE, TIMEFRAMES } from '../shared/descriptor.ts';
import type { FinnhubAuthOptions } from './auth.ts';
import type { TokenGate } from './gate.ts';
import { callFinnhub, classifyFinnhubError, FinnhubError } from './http.ts';
import { aggregateBars, barsOf, barSpanMs, sliceWindow } from './parse.ts';
import { finnhubSymbolOf } from './symbol.ts';
import { candleUrl, dailyCandleUrl } from './url.ts';

/** 契约周期 → 是否由日线聚合。 */
function aggregated(timeframe: string): timeframe is '1w' | '1M' {
  return timeframe === '1w' || timeframe === '1M';
}

/**
 * 造 history 切面。
 * @param options - 认证面、令牌闸、origin 与时钟。
 * @returns 美股 K 线。
 */
export function finnhubHistoryFacet(options: {
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  readonly base?: string;
  readonly now?: () => number;
}): HistoryFacet {
  const now = options.now ?? (() => Date.now());
  return {
    caps: {
      timeframes: [...TIMEFRAMES],
      pageSize: PAGE_SIZE,
      // 日线按拆股调整，没有分红复权；周/月由日线聚合。
      adjust: ['none'],
      planes: { stock: 'stock:us' },
    },
    async fetch(q: HistoryQuery, port) {
      const symbol = finnhubSymbolOf(q.series.symbol);
      if (symbol === undefined) throw new Error(`${q.series.symbol} 不是美股代码`);
      const timeframe = q.series.timeframe;
      if (!(TIMEFRAMES as readonly string[]).includes(timeframe)) {
        throw new Error(`finnhub 不支持周期 ${String(timeframe)}`);
      }
      const to = Number.isFinite(q.to) ? (q.to as number) : now();
      const limit = q.limit ?? 300;
      const from = Number.isFinite(q.from) ? (q.from as number) : to - limit * barSpanMs(timeframe);
      const daily = aggregated(timeframe);
      const url = daily
        ? dailyCandleUrl({ symbol, from, to, ...(options.base === undefined ? {} : { base: options.base }) })
        : candleUrl({ symbol, timeframe: timeframe as (typeof TIMEFRAMES)[number], from, to,
          ...(options.base === undefined ? {} : { base: options.base }) });
      if (url === undefined) throw new Error(`finnhub 不支持周期 ${String(timeframe)}`);

      let body: unknown;
      try {
        body = await callFinnhub({
          fetch: port.fetchJson,
          url,
          auth: options.auth,
          ...(options.gate === undefined ? {} : { gate: options.gate }),
          ...(q.credentials === undefined ? {} : { supplied: q.credentials }),
        });
      } catch (error) {
        if (error instanceof FinnhubError && error.code === 'forbidden') {
          throw new FinnhubError(
            'forbidden',
            'Finnhub 的 K 线要付费档（HTTP 403）：免费 Key 只能取报价、简况与资讯。',
            403,
          );
        }
        throw error;
      }

      const parsed = barsOf(body, daily ? '1d' : timeframe);
      const series = daily ? aggregateBars(parsed, timeframe) : parsed;
      return { bars: sliceWindow(series, from, to, limit) };
    },
    classifyError: classifyFinnhubError,
  };
}
