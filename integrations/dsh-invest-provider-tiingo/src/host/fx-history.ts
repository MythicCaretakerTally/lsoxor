// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Tiingo 外汇 history 切面：Token header → 闸 → `/tiingo/fx/.../prices` → 裁窗口留尾部。
 *
 * 外汇没有成交量字段，解析后 `volume` 缺席（不是 0）；日线时间戳与其它源一样
 * 落到 UTC 零点。
 *
 * @module dsh-invest-provider-tiingo/host/fx-history
 */

import type { CredentialSeam, HistoryFacet, HistoryQuery } from 'dsh-invest';
import type { TiingoAuth } from './auth.ts';
import type { TokenGate } from './gate.ts';
import { suppliedKey } from './key.ts';
import { barsOf } from './parse.ts';
import { BASE } from '../shared/descriptor.ts';
import {
  FX_PAGE_SIZE,
  FX_RESAMPLE,
  FX_TIMEFRAMES,
  tiingoFxSymbolOf,
} from '../shared/fx.ts';

const DAY = 86_400_000;

/** 一根 K 线的跨度；只在 `from` 缺失时用来倒推窗口。 */
function barMsOf(timeframe: string): number {
  if (timeframe === '1d') return DAY;
  if (timeframe === '1h') return 3_600_000;
  return 5 * 60_000;
}

/** 外汇价格 URL。 */
export function fxPricesUrl(input: {
  readonly symbol: string;
  readonly timeframe: string;
  readonly from: number;
  readonly to: number;
  readonly base?: string;
}): string {
  const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
  const freq = FX_RESAMPLE[input.timeframe as keyof typeof FX_RESAMPLE];
  if (freq === undefined) throw new Error(`tiingo.fx 不支持周期 ${input.timeframe}`);
  const params = new URLSearchParams({
    startDate: day(input.from),
    endDate: day(input.to),
    resampleFreq: freq,
  });
  return `${input.base ?? BASE}/tiingo/fx/${encodeURIComponent(input.symbol)}/prices?${params.toString()}`;
}

/**
 * 造外汇 history 切面。
 * @param options - 凭据缝、Token header、闸与测试地址。
 * @returns history 切面。
 */
export function tiingoFxHistoryFacet(options: {
  readonly auth: TiingoAuth;
  readonly gate: TokenGate;
  readonly credentials?: () => CredentialSeam | undefined;
  readonly base?: string;
  readonly now?: () => number;
}): HistoryFacet {
  const now = options.now ?? (() => Date.now());
  return {
    caps: {
      markets: ['fx'],
      timeframes: [...FX_TIMEFRAMES],
      pageSize: FX_PAGE_SIZE,
      adjust: ['none'],
      notCoveredStatus: [404],
      planes: { fx: 'fx:tiingo' },
    },
    async fetch(q: HistoryQuery, port) {
      const symbol = tiingoFxSymbolOf(q.series.symbol);
      if (symbol === undefined) throw new Error(`${q.series.symbol} 不是 tiingo.fx 的货币对`);
      const timeframe = q.series.timeframe;
      if (!(FX_TIMEFRAMES as readonly string[]).includes(timeframe)) {
        throw new Error(`tiingo.fx 不支持周期 ${String(timeframe)}`);
      }
      const headers = options.auth.headers(await suppliedKey(options, q.credentials));
      if (headers === undefined) throw new Error('缺少 TIINGO_API_KEY：在工作区凭据或启动环境里配置');
      await options.gate.take();

      const to = Number.isFinite(q.to) ? (q.to as number) : now();
      const limit = q.limit ?? 300;
      const from = Number.isFinite(q.from) ? (q.from as number) : to - limit * barMsOf(timeframe);
      const response = await port.fetchJson(fxPricesUrl({
        symbol,
        timeframe,
        from,
        to,
        ...(options.base === undefined ? {} : { base: options.base }),
      }), { headers });
      if (response.status === 429) throw new Error('HTTP 429');
      if (response.status === 401 || response.status === 403) {
        throw new Error(`Tiingo 拒绝了这个 Key（HTTP ${response.status}）`);
      }
      if (response.status === 404) throw new Error(`Tiingo 没有 ${symbol} 的价格`);
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`Tiingo 外汇价格返回 HTTP ${response.status}`);
      }
      const inside = barsOf(response.body, timeframe)
        .filter((bar) => bar.eventTime >= from && bar.eventTime <= to)
        .sort((left, right) => left.eventTime - right.eventTime);
      return { bars: inside.length > limit ? inside.slice(inside.length - limit) : inside };
    },
    classifyError(error) {
      if (error instanceof Error && /HTTP 429|rate-limited/u.test(error.message)) return 'rate-limited';
      if (error instanceof Error && /HTTP 40[13]|没有 .* 的价格/u.test(error.message)) return 'not-covered';
      return undefined;
    },
  };
}
