// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 外汇 history 切面：日线走分块 EOD，周 / 月由日线聚合。
 *
 * 与美股共用 `fetchDailyBars` 的分块与去重：FMP 的 EOD 大窗口会撞核心 10s
 * 单请求超时，外汇同样如此。外汇没有独立的盘中端点声明（免费档回 402），
 * 所以 caps 只有日 / 周 / 月。
 *
 * @module dsh-invest-provider-fmp/host/fx-history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import type { FeedBar } from 'dsh-invest';
import type { FmpAuth } from './auth.ts';
import { aggregateBars, selectWindow } from './aggregate.ts';
import { fetchDailyBars } from './daily.ts';
import { classifyFmpError, fmpError } from './errors.ts';
import { MAX_LIMIT } from '../shared/descriptor.ts';
import { FX_TIMEFRAMES, fmpFxSymbolOf } from '../shared/fx.ts';

const DAY = 86_400_000;

/** 契约周期 → 聚合用的日线周期。 */
const FEED_TIMEFRAME = { '1d': 'D', '1w': 'W', '1M': 'M' } as const;

/** 一根 K 线的跨度；只在 `from` 缺失时用来倒推窗口。 */
function barMsOf(timeframe: string): number {
  if (timeframe === '1w') return 7 * DAY;
  if (timeframe === '1M') return 30 * DAY;
  return DAY;
}

/** 旧 `FeedBar` → 契约层 `Bar`。 */
function toBar(bar: FeedBar): Bar {
  return {
    eventTime: bar.time as Bar['eventTime'],
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
    ...(bar.quoteVolume === undefined ? {} : { amount: bar.quoteVolume }),
  };
}

/**
 * 造外汇 history 切面。
 * @param options - 凭据解析与测试 origin。
 * @returns history 切面。
 */
export function fmpFxHistoryFacet(options: {
  readonly auth: FmpAuth;
  readonly base?: string;
  readonly now?: () => number;
}): HistoryFacet {
  const now = options.now ?? (() => Date.now());
  return {
    caps: {
      markets: ['fx'] as const,
      timeframes: [...FX_TIMEFRAMES],
      pageSize: MAX_LIMIT,
      adjust: ['none'],
      notCoveredStatus: [404],
      planes: { fx: 'fx:fmp' },
    },
    async fetch(q: HistoryQuery, port: EgressPort) {
      const symbol = fmpFxSymbolOf(q.series.symbol);
      if (symbol === undefined) throw fmpError('not-covered', `${q.series.symbol} 不是 fmp.fx 的货币对。`);
      const timeframe = q.series.timeframe;
      const feedTimeframe = FEED_TIMEFRAME[timeframe as keyof typeof FEED_TIMEFRAME];
      if (feedTimeframe === undefined) {
        throw fmpError('not-covered', `fmp.fx 不提供周期 ${String(timeframe)}。`);
      }
      const apiKey = await options.auth.resolve();
      const to = Number.isFinite(q.to) ? (q.to as number) : now();
      const limit = q.limit ?? 300;
      const from = Number.isFinite(q.from) ? (q.from as number) : to - limit * barMsOf(timeframe);

      const daily = await fetchDailyBars({
        http: port.fetchJson,
        apiKey,
        symbol,
        from,
        to,
        ...(options.base === undefined ? {} : { base: options.base }),
      });
      const series = feedTimeframe === 'D' ? daily : aggregateBars(daily, feedTimeframe);
      return { bars: selectWindow(series, feedTimeframe, from, to, limit).map(toBar) };
    },
    classifyError: classifyFmpError,
  };
}
