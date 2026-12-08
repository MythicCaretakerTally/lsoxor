/** 外汇 / 加密共用的 K 线切面：上游形状与美股一致，只有路径不同。 */

import type { HistoryFacet, HistoryQuery } from 'dsh-invest';
import { NATIVE_RESOLUTIONS, PAGE_SIZE, TIMEFRAMES } from '../shared/descriptor.ts';
import type { FinnhubAuthOptions } from './auth.ts';
import type { TokenGate } from './gate.ts';
import { callFinnhub, classifyFinnhubError, endpoint, FinnhubError } from './http.ts';
import { aggregateBars, barsOf, barSpanMs, sliceWindow } from './parse.ts';

/** 一个 K 线 venue 的声明。 */
export interface CandleVenueOptions {
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  readonly base?: string;
  readonly now?: () => number;
  /** 上游路径，例如 `/forex/candle`。 */
  readonly path: string;
  /** 市场键 → K 线平面。 */
  readonly planes: Readonly<Record<string, string>>;
  /** 把用户写法归一成上游 symbol。 */
  readonly symbolOf: (raw: string) => string | undefined;
  readonly label: string;
}

function aggregated(timeframe: string): timeframe is '1w' | '1M' {
  return timeframe === '1w' || timeframe === '1M';
}

/**
 * 造 K 线切面。
 * @param options - 认证、路径、平面与标的归一。
 * @returns history facet。
 */
export function candleHistoryFacet(options: CandleVenueOptions): HistoryFacet {
  const now = options.now ?? (() => Date.now());
  return {
    caps: {
      timeframes: [...TIMEFRAMES],
      pageSize: PAGE_SIZE,
      adjust: ['none'],
      planes: { ...options.planes },
    },
    async fetch(q: HistoryQuery, port) {
      const symbol = options.symbolOf(q.series.symbol);
      if (symbol === undefined) throw new Error(`${q.series.symbol} 不是 ${options.label} 代码`);
      const timeframe = q.series.timeframe;
      if (!(TIMEFRAMES as readonly string[]).includes(timeframe)) {
        throw new Error(`${options.label} 不支持周期 ${String(timeframe)}`);
      }
      const to = Number.isFinite(q.to) ? (q.to as number) : now();
      const limit = q.limit ?? 300;
      const from = Number.isFinite(q.from) ? (q.from as number) : to - limit * barSpanMs(timeframe);
      const daily = aggregated(timeframe);
      const resolution = daily ? NATIVE_RESOLUTIONS['1d'] : NATIVE_RESOLUTIONS[timeframe as keyof typeof NATIVE_RESOLUTIONS];
      if (resolution === undefined) throw new Error(`${options.label} 不支持周期 ${timeframe}`);

      let body: unknown;
      try {
        body = await callFinnhub({
          fetch: port.fetchJson,
          url: endpoint(options.path, {
            symbol,
            resolution,
            from: String(Math.floor(from / 1000)),
            to: String(Math.floor(to / 1000)),
          }, options.base),
          auth: options.auth,
          ...(options.gate === undefined ? {} : { gate: options.gate }),
          ...(q.credentials === undefined ? {} : { supplied: q.credentials }),
        });
      } catch (error) {
        if (error instanceof FinnhubError && error.code === 'forbidden') {
          throw new FinnhubError('forbidden', `${options.label} 的 K 线要付费档（HTTP 403）。`, 403);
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
