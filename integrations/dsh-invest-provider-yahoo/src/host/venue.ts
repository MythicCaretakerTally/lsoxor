/**
 * Yahoo 的 history 切面：三个市场共用一套请求与解析，只有符号写法不同。
 *
 * 分页由核心驱动（`to = 上一页最旧的一根 - 1`），这里只负责：夹进保留期、
 * 裁窗口、去重、留尾部。
 *
 * @module dsh-invest-provider-yahoo/host/venue
 */

import type { Bar, HistoryFacet, HistoryQuery } from 'dsh-invest';
import { TIMEFRAMES, USER_AGENT, type YahooMarket } from '../shared/descriptor.ts';
import { YahooError, barsOf } from './parse.ts';
import { yahooSymbolOf } from './symbol.ts';
import { chartUrl, retentionMsOf } from './url.ts';

const MINUTE = 60_000;
const DAY = 86_400_000;

/** 一个周期一根 bar 的跨度（只在 `from` 缺失时用来倒推窗口）。 */
function barMsOf(timeframe: string): number {
  switch (timeframe) {
    case '1m': return MINUTE;
    case '5m': return 5 * MINUTE;
    case '15m': return 15 * MINUTE;
    case '30m': return 30 * MINUTE;
    case '1h': return 60 * MINUTE;
    default: return DAY;
  }
}

/**
 * 造 history 切面。
 * @param market - 这个 venue 的市场。
 * @param options - 源站与时钟（测试注入）。
 * @returns `HistoryFacet`。
 */
export interface YahooHistoryOptions {
  readonly base?: string;
  readonly now?: () => number;
  /** 符号写法；缺省按 market 走 `yahooSymbolOf`。 */
  readonly symbolOf?: (raw: string) => string | undefined;
  /** 平面映射；缺省 `{ stock: 'stock:<market>' }`。 */
  readonly planes?: Readonly<Record<string, string>>;
}

export function yahooHistoryFacet(
  market: YahooMarket,
  options: YahooHistoryOptions = {},
): HistoryFacet {
  const now = options.now ?? (() => Date.now());
  const symbolOf = options.symbolOf ?? ((raw: string) => yahooSymbolOf(market, raw));

  return {
    caps: {
      timeframes: [...TIMEFRAMES],
      pageSize: 2000,
      adjust: ['none'],
      planes: options.planes ?? { stock: `stock:${market}` },
    },

    async fetch(q: HistoryQuery, port) {
      const symbol = symbolOf(q.series.symbol);
      if (symbol === undefined) {
        throw new YahooError(`${q.series.symbol} 不是 ${market} 市场的 Yahoo 代码`, 'not-covered');
      }
      const timeframe = q.series.timeframe;
      if (!(TIMEFRAMES as readonly string[]).includes(timeframe)) {
        throw new YahooError(`yahoo 不支持周期 ${timeframe}`, 'not-covered');
      }

      const nowMs = now();
      const to = Number.isFinite(q.to) ? (q.to as number) : nowMs;
      const limit = q.limit ?? 300;
      const asked = Number.isFinite(q.from) ? (q.from as number) : to - limit * barMsOf(timeframe);

      /*
       * 保留期是相对 **now** 的限制：`to - retention` 会随 `to` 一起往后挪，
       * 翻到边界时就会请求一段上游根本没有的区间（上游回错误而不是空页）。
       */
      const retention = retentionMsOf(timeframe);
      const from = retention === undefined ? asked : Math.max(asked, nowMs - retention);
      if (from >= to) return { bars: [] };

      const response = await port.fetchJson(
        chartUrl({ symbol, timeframe, from, to, ...(options.base === undefined ? {} : { base: options.base }) }),
        { headers: { 'User-Agent': USER_AGENT } },
      );
      if (response.status === 429) throw new Error('HTTP 429');
      if (response.status === 404) throw new YahooError('Yahoo 不认识这个标的', 'not-covered');
      if (response.status < 200 || response.status >= 300) throw new Error(`Yahoo 返回 HTTP ${response.status}`);

      const bars = barsOf(response.body, timeframe);
      const inside = bars.filter((bar) => bar.eventTime >= from && bar.eventTime <= to);
      const tail = inside.length > limit ? inside.slice(inside.length - limit) : inside;
      return { bars: tail as Bar[] };
    },

    classifyError(error) {
      if (error instanceof YahooError) return error.kind;
      if (error instanceof Error && /HTTP 429|rate.?limit/i.test(error.message)) return 'rate-limited';
      return undefined;
    },
  };
}
